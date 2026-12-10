'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { CheckCircle2, Copy, Eye, ExternalLink, LoaderCircle, RefreshCw, Send, X } from 'lucide-react';

type JsonRecord = Record<string, unknown>;

interface BoqOption {
  id: string;
  boqNumber: string;
  versionNumber: number;
  status: string;
  designRevisionId: string;
  totalClientPrice: number | null;
}

interface QuotationOption {
  id: string;
  boqId: string;
  boqVersionNumber: number;
  quotationNumber: string;
  versionNumber: number;
  status: string;
  grandTotal: number;
}

interface QuotationClientPreviewItem {
  itemNumber: number;
  roomZoneName: string;
  itemCode: string;
  itemName: string;
  specifications: string;
  unit: string;
  quantity: number;
  clientUnitPrice: number;
  clientTotalPrice: number;
}

interface QuotationClientPreview {
  id: string;
  projectId: string;
  quotationNumber: string;
  versionNumber: number;
  status: string;
  subtotal: number;
  discountAmount: number;
  vatPercent: number;
  vatAmount: number;
  grandTotal: number;
  paymentTerms: string;
  validityDays: number;
  items: QuotationClientPreviewItem[];
}

interface ApprovalLink {
  url: string;
  label: string;
  subjectType: 'quotation' | 'contract';
  subjectId: string;
  expiresAt: string | null;
}
interface ApprovalSummary {
  status: string;
}

interface ContractWorkflowContext {
  id: string;
  status: string;
  quotationId: string;
  quotationVersionNumber: number;
}

interface CommercialWorkflowPermissions {
  createQuotationAvailable: boolean;
  requestCustomerApprovalAvailable: boolean;
  createContractAvailable: boolean;
  staffSignContractAvailable?: boolean;
}

type ContractApprovalCheck = 'not_applicable' | 'checking' | 'clear' | 'pending' | 'unavailable';

interface PendingApprovalRecord {
  id: string;
  status: string;
  expiresAt: string | null;
  sentByActorName: string | null;
}

interface CommercialWorkflowModalProps {
  projectId: string;
  initialBoqId?: string;
  permissions: CommercialWorkflowPermissions;
  contract?: ContractWorkflowContext;
  onClose: () => void;
  onChanged: () => void | Promise<void>;
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function numberValue(value: unknown): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  if (typeof value === 'string' && value.trim() === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseBoq(value: unknown): BoqOption | null {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.status !== 'string'
    || typeof value.designRevisionId !== 'string') return null;
  const versionNumber = numberValue(value.versionNumber);
  if (versionNumber === null || !Number.isInteger(versionNumber)) return null;
  return {
    id: value.id,
    boqNumber: typeof value.boqNumber === 'string' ? value.boqNumber : value.id,
    versionNumber,
    status: value.status,
    designRevisionId: value.designRevisionId,
    totalClientPrice: numberValue(value.totalClientPrice),
  };
}

function parseQuotation(value: unknown): QuotationOption | null {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.boqId !== 'string'
    || typeof value.quotationNumber !== 'string' || typeof value.status !== 'string') return null;
  const boqVersionNumber = numberValue(value.boqVersionNumber);
  const versionNumber = numberValue(value.versionNumber);
  const grandTotal = numberValue(value.grandTotal);
  if (boqVersionNumber === null || !Number.isInteger(boqVersionNumber)
    || versionNumber === null || !Number.isInteger(versionNumber) || grandTotal === null) return null;
  return {
    id: value.id,
    boqId: value.boqId,
    boqVersionNumber,
    quotationNumber: value.quotationNumber,
    versionNumber,
    status: value.status,
    grandTotal,
  };
}

function parseQuotationClientPreview(value: unknown): QuotationClientPreview | null {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.projectId !== 'string'
    || typeof value.quotationNumber !== 'string' || typeof value.status !== 'string'
    || typeof value.paymentTerms !== 'string' || !Array.isArray(value.items)) return null;
  const versionNumber = numberValue(value.versionNumber);
  const subtotal = numberValue(value.subtotal);
  const discountAmount = numberValue(value.discountAmount);
  const vatPercent = numberValue(value.vatPercent);
  const vatAmount = numberValue(value.vatAmount);
  const grandTotal = numberValue(value.grandTotal);
  const validityDays = numberValue(value.validityDays);
  if (versionNumber === null || !Number.isInteger(versionNumber) || subtotal === null || discountAmount === null
    || vatPercent === null || vatAmount === null || grandTotal === null || validityDays === null) return null;
  const items = value.items.map((row: unknown): QuotationClientPreviewItem | null => {
    if (!isRecord(row) || typeof row.roomZoneName !== 'string' || typeof row.itemCode !== 'string'
      || typeof row.itemName !== 'string' || typeof row.unit !== 'string') return null;
    const itemNumber = numberValue(row.itemNumber);
    const quantity = numberValue(row.quantity);
    const clientUnitPrice = numberValue(row.clientUnitPrice);
    const clientTotalPrice = numberValue(row.clientTotalPrice);
    if (itemNumber === null || !Number.isInteger(itemNumber) || quantity === null
      || clientUnitPrice === null || clientTotalPrice === null) return null;
    return {
      itemNumber,
      roomZoneName: row.roomZoneName,
      itemCode: row.itemCode,
      itemName: row.itemName,
      specifications: typeof row.specifications === 'string' ? row.specifications : '',
      unit: row.unit,
      quantity,
      clientUnitPrice,
      clientTotalPrice,
    };
  });
  if (items.some((item) => item === null)) return null;
  return {
    id: value.id,
    projectId: value.projectId,
    quotationNumber: value.quotationNumber,
    versionNumber,
    status: value.status,
    subtotal,
    discountAmount,
    vatPercent,
    vatAmount,
    grandTotal,
    paymentTerms: value.paymentTerms,
    validityDays,
    items: items.filter((item): item is QuotationClientPreviewItem => item !== null),
  };
}
function errorMessage(code: unknown): string {
  if (typeof code !== 'string') return 'Không thể hoàn tất thao tác. Dữ liệu chưa được thay đổi nếu máy chủ từ chối yêu cầu.';
  const messages: Record<string, string> = {
    INTERIOR_PERMISSION_DENIED: 'Tài khoản hiện tại không có quyền thực hiện thao tác này trong dự án.',
    INTERIOR_CONTRACT_SIGN_PERMISSION_DENIED: 'Bạn chưa được cấp quyền ký hợp đồng trong dự án này. Hãy nhờ Owner/Admin cấp quyền hoặc kiểm tra phạm vi dự án.',
    INTERIOR_CONTRACT_SIGN_SEPARATION_OF_DUTIES_REQUIRED: 'Người tạo hợp đồng không thể tự duyệt. Hãy chuyển cho Owner/Admin hoặc một người duyệt khác.',
    INTERIOR_CONTRACT_CREATOR_UNKNOWN: 'Hợp đồng cũ chưa lưu người tạo. Owner/Admin có thể xử lý; vai trò khác cần bổ sung lịch sử người tạo trước khi duyệt.',
    INTERIOR_CONTRACT_NOT_FOUND: 'Không tìm thấy hợp đồng trong đúng dự án hiện tại.',
    INTERIOR_CONTRACT_NOT_SIGNABLE: 'Hợp đồng không còn ở trạng thái chờ ký. Hãy tải lại dữ liệu.',
    INTERIOR_QUOTATION_APPROVAL_EVIDENCE_REQUIRED: 'Báo giá chưa có xác nhận của khách hàng cho đúng phiên bản. Hoàn tất bước khách chấp thuận trước khi ký hợp đồng.',
    INTERIOR_CONTRACT_SIGN_EVIDENCE_MISMATCH: 'Báo giá, phiên bản hoặc căn cứ xác nhận không còn khớp. Tải lại dự án và kiểm tra hồ sơ trước khi duyệt.',
    INTERIOR_CONTRACT_PROJECT_MISMATCH: 'Hợp đồng không thuộc dự án đang chọn. Tải lại trang và mở đúng dự án trước khi thử lại.',
    INTERIOR_CONTRACT_SIGN_FEATURE_NOT_DEPLOYED: 'Tính năng này chưa được triển khai trên máy chủ. Cần cập nhật ứng dụng và migration trước khi thử lại.',
    INTERIOR_CONTRACT_SIGN_INPUT_INVALID: 'Căn cứ xác nhận không hợp lệ hoặc vượt quá 1.000 ký tự.',
    INTERIOR_STAFF_SIGN_NOTES_REQUIRED: 'Hãy ghi rõ khách hàng đã đồng ý qua kênh nào, thời điểm và người xác nhận.',
    INTERIOR_PROJECT_OR_CONTRACT_ID_INVALID: 'Mã dự án hoặc hợp đồng không hợp lệ. Tải lại hồ sơ rồi thử lại.',
    INTERIOR_CONTRACT_SIGN_FAILED: 'Không ghi nhận được xác nhận nội bộ. Tải lại hồ sơ và thử lại.',
    INTERIOR_AUTHORIZATION_UNAVAILABLE: 'Không xác minh được quyền hiện tại; yêu cầu đã bị từ chối an toàn.',
    INTERIOR_QUOTATION_REQUIRES_APPROVED_BOQ: 'Báo giá chỉ được tạo từ BOQ đã duyệt hoặc đã khóa theo hợp đồng.',
    INTERIOR_QUOTATION_ALREADY_EXISTS_FOR_BOQ: 'BOQ này đã có báo giá. Hãy dùng phiên bản báo giá hiện có.',
    INTERIOR_QUOTATION_NOT_FOUND: 'Không tìm thấy báo giá trong dự án hiện tại.',
    INTERIOR_QUOTATION_PREVIEW_UNAVAILABLE: 'Không tải được bản xem trước báo giá. Hãy thử tải lại dữ liệu.',
    INTERIOR_QUOTATION_SOURCE_NOT_FOUND: 'Không tìm thấy BOQ trong đúng dự án hoặc tenant hiện tại.',
    INTERIOR_CUSTOMER_CONTACT_REQUIRED: 'Hồ sơ dự án thiếu số điện thoại khách hàng để tạo yêu cầu duyệt.',
    INTERIOR_APPROVAL_SUBJECT_NOT_READY: 'Báo giá/hợp đồng hiện không ở trạng thái có thể gửi khách hàng.',
    INTERIOR_APPROVAL_SUBJECT_VERSION_MISMATCH: 'Phiên bản nguồn đã thay đổi; hãy tải lại dữ liệu trước khi tiếp tục.',
    INTERIOR_ACCEPTED_QUOTATION_REQUIRED: 'Cần có báo giá được khách hàng chấp thuận trước khi lập hợp đồng.',
    INTERIOR_QUOTATION_APPROVAL_EVIDENCE_REQUIRED: 'Chưa có bằng chứng chấp thuận khách hàng cho đúng phiên bản báo giá.',
    INTERIOR_CONTRACT_ALREADY_EXISTS_FOR_QUOTATION: 'Hợp đồng cho phiên bản báo giá này đã được tạo.',
    INTERIOR_CONTRACT_PRECONDITION_FAILED: 'Không thể tạo hợp đồng do điều kiện nguồn hoặc lineage chưa hợp lệ.',
  };
  return messages[code] ?? 'Thao tác chưa hoàn tất. Tải lại dữ liệu và kiểm tra điều kiện nghiệp vụ trước khi thử lại.';
}

function quotationStatusLabel(status: string): string {
  const labels: Record<string, string> = {
    draft: 'Bản nháp',
    sent_to_client: 'Yêu cầu duyệt đã tạo · chưa xác nhận khách đã nhận',
    negotiating: 'Đang thương lượng',
    accepted: 'Khách hàng đã chấp thuận',
    rejected: 'Khách hàng đã từ chối',
  };
  return labels[status] ?? 'Trạng thái chưa xác định';
}

function currency(value: number | null): string {
  return value === null ? 'Không có quyền xem giá trị' : new Intl.NumberFormat('vi-VN', {
    style: 'currency', currency: 'VND', maximumFractionDigits: 0,
  }).format(value);
}

function customerPageUrl(approvalId: unknown, apiEndpoint: unknown): string | null {
  if (typeof approvalId !== 'string' || typeof apiEndpoint !== 'string') return null;
  try {
    const endpoint = new URL(apiEndpoint, window.location.origin);
    const token = endpoint.searchParams.get('token');
    if (!token || endpoint.pathname !== `/api/interior/customer-approvals/${approvalId}`) return null;
    const page = new URL(`/interior/customer-approval/${approvalId}`, window.location.origin);
    page.searchParams.set('token', token);
    return page.toString();
  } catch {
    return null;
  }
}

export default function CommercialWorkflowModal({
  projectId,
  initialBoqId,
  permissions,
  contract,
  onClose,
  onChanged,
}: CommercialWorkflowModalProps) {
  const [boqs, setBoqs] = useState<BoqOption[]>([]);
  const [quotations, setQuotations] = useState<QuotationOption[]>([]);
  const [selectedBoqId, setSelectedBoqId] = useState(initialBoqId ?? '');
  const [loading, setLoading] = useState(true);
  const [savingAction, setSavingAction] = useState<string | null>(null);
  const approvalRequestPending = savingAction?.startsWith('approval:') === true;
  const [loadError, setLoadError] = useState('');
  const [contractApprovalCheck, setContractApprovalCheck] = useState<ContractApprovalCheck>(contract ? 'checking' : 'not_applicable');
  const [approvalLink, setApprovalLink] = useState<ApprovalLink | null>(null);
  const approvalLinkRef = useRef<HTMLElement | null>(null);
  const [activeQuotationPreviewId, setActiveQuotationPreviewId] = useState<string | null>(null);
  const [quotationPreview, setQuotationPreview] = useState<QuotationClientPreview | null>(null);
  const [quotationPreviewLoading, setQuotationPreviewLoading] = useState(false);
  const [quotationPreviewError, setQuotationPreviewError] = useState('');
  const [reissueQuotationId, setReissueQuotationId] = useState<string | null>(null);
  const [pendingApproval, setPendingApproval] = useState<PendingApprovalRecord | null>(null);
  const [staffSignNotes, setStaffSignNotes] = useState('');
  const [showStaffSignPanel, setShowStaffSignPanel] = useState(false);

  const contractId = contract?.id ?? null;

  const loadCommercialRecords = useCallback(async (options?: { preserveView?: boolean }) => {
    const preserveView = options?.preserveView === true;
    if (!preserveView) setLoading(true);
    setLoadError('');
    setContractApprovalCheck(contractId ? 'checking' : 'not_applicable');
    const results = await Promise.all([
      contractId ? Promise.resolve(null)
        : fetch(`/api/interior/boq?projectId=${encodeURIComponent(projectId)}`, { cache: 'no-store' }).catch(() => null),
      contractId ? Promise.resolve(null)
        : fetch(`/api/interior/quotations?projectId=${encodeURIComponent(projectId)}`, { cache: 'no-store' }).catch(() => null),
      contractId
        ? fetch(`/api/interior/customer-approvals?subjectId=${encodeURIComponent(contractId)}`, { cache: 'no-store' }).catch(() => null)
        : Promise.resolve(null),
    ]);
    const [boqResponse, quotationResponse, approvalsResponse] = results;
    if (!contractId && (!boqResponse || !quotationResponse)) {
      setLoadError('Không kết nối được tới dữ liệu thương mại của dự án.');
      setBoqs([]);
      setQuotations([]);
      setContractApprovalCheck('not_applicable');
      if (!preserveView) setLoading(false);
      return;
    }
    const [boqBody, quotationBody, approvalsBody] = await Promise.all([
      boqResponse ? boqResponse.json().catch(() => null) as Promise<unknown> : Promise.resolve(null),
      quotationResponse ? quotationResponse.json().catch(() => null) as Promise<unknown> : Promise.resolve(null),
      approvalsResponse ? approvalsResponse.json().catch(() => null) as Promise<unknown> : Promise.resolve(null),
    ]);
    const boqRows: unknown[] | null = isRecord(boqBody) && isRecord(boqBody.data) && Array.isArray(boqBody.data.boqs)
      ? boqBody.data.boqs as unknown[] : null;
    const quotationRows: unknown[] | null = isRecord(quotationBody) && Array.isArray(quotationBody.data)
      ? quotationBody.data as unknown[] : null;

    let nextLoadError = '';
    if (!contractId && (!boqResponse?.ok || !isRecord(boqBody) || boqBody.success !== true || !boqRows)) {
      setBoqs([]);
      nextLoadError = errorMessage(isRecord(boqBody) ? boqBody.error : null);
    } else if (!contractId && boqRows) {
      const parsedBoqs = boqRows.map((item: unknown) => parseBoq(item)).filter((item): item is BoqOption => item !== null);
      setBoqs(parsedBoqs);
      setSelectedBoqId((current) => parsedBoqs.some((boq) => boq.id === current) ? current : '');
    }

    if (!contractId && (!quotationResponse?.ok || !isRecord(quotationBody) || quotationBody.success !== true || !quotationRows)) {
      setQuotations([]);
      if (!nextLoadError) nextLoadError = errorMessage(isRecord(quotationBody) ? quotationBody.error : null);
    } else if (!contractId && quotationRows) {
      setQuotations(quotationRows.map((item: unknown) => parseQuotation(item)).filter((item): item is QuotationOption => item !== null));
    }

    if (!contractId) {
      setContractApprovalCheck('not_applicable');
    } else if (approvalsResponse?.ok && isRecord(approvalsBody) && approvalsBody.success === true
      && Array.isArray(approvalsBody.data)) {
      const pendingItem = approvalsBody.data.find((item: unknown) => isRecord(item) && item.status === 'pending');
      if (pendingItem && isRecord(pendingItem)) {
        setContractApprovalCheck('pending');
        setPendingApproval({
          id: typeof pendingItem.id === 'string' ? pendingItem.id : '',
          status: 'pending',
          expiresAt: typeof pendingItem.expiresAt === 'string' ? pendingItem.expiresAt : null,
          sentByActorName: typeof pendingItem.sentByActorName === 'string' ? pendingItem.sentByActorName : null,
        });
      } else {
        setContractApprovalCheck('clear');
        setPendingApproval(null);
      }
    } else {
      setContractApprovalCheck('unavailable');
      nextLoadError = 'Không thể xác minh yêu cầu chấp thuận đang chờ; thao tác tạo liên kết ký đã bị khóa.';
    }
    setLoadError(nextLoadError);
    if (!preserveView) setLoading(false);
  }, [contractId, projectId]);

  useEffect(() => {
    void loadCommercialRecords();
  }, [loadCommercialRecords]);

  const visibleApprovalLink = approvalLink && (
    (approvalLink.subjectType === 'quotation' && approvalLink.subjectId === activeQuotationPreviewId)
    || (approvalLink.subjectType === 'contract' && approvalLink.subjectId === contract?.id)
  ) ? approvalLink : null;
  const approvalLinkMatchesOpenSubject = visibleApprovalLink !== null;

  useEffect(() => {
    if (visibleApprovalLink) {
      approvalLinkRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [visibleApprovalLink, loading]);

  const availableBoqs = useMemo(() => boqs.filter((boq) =>
    (boq.status === 'approved' || boq.status === 'locked_for_contract')
    && !quotations.some((quotation) => quotation.boqId === boq.id)
    && (!initialBoqId || boq.id === initialBoqId),
  ), [boqs, initialBoqId, quotations]);

  const saveJson = async (url: string, body: JsonRecord): Promise<JsonRecord> => {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      cache: 'no-store',
    });
    const result: unknown = await response.json().catch(() => null);
    if (!response.ok || !isRecord(result) || result.success !== true || !isRecord(result.data)) {
      throw new Error(errorMessage(isRecord(result) ? result.error : null));
    }
    return result.data;
  };

  const createQuotation = async () => {
    if (!availableBoqs.some((boq) => boq.id === selectedBoqId)) return;
    setSavingAction('quotation');
    try {
      await saveJson('/api/interior/quotations', { projectId, boqId: selectedBoqId });
      toast.success('Đã lưu bản nháp báo giá từ đúng phiên bản BOQ.');
      await loadCommercialRecords();
      await onChanged();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : errorMessage(null));
    } finally {
      setSavingAction(null);
    }
  };

  const openQuotationPreview = async (quotationId: string) => {
    setActiveQuotationPreviewId(quotationId);
    setQuotationPreview(null);
    setQuotationPreviewError('');
    setQuotationPreviewLoading(true);
    setReissueQuotationId(null);
    try {
      const response = await fetch(`/api/interior/quotations/${encodeURIComponent(quotationId)}/preview?projectId=${encodeURIComponent(projectId)}`, { cache: 'no-store' });
      const result: unknown = await response.json().catch(() => null);
      if (!response.ok || !isRecord(result) || result.success !== true || !isRecord(result.data)) {
        throw new Error(errorMessage(isRecord(result) ? result.error : null));
      }
      const preview = parseQuotationClientPreview(result.data);
      if (!preview || preview.id !== quotationId || preview.projectId !== projectId) {
        throw new Error('Bản xem trước không khớp dự án hoặc dữ liệu báo giá chưa đầy đủ.');
      }
      setQuotationPreview(preview);
    } catch (error) {
      setQuotationPreviewError(error instanceof Error ? error.message : 'Không tải được bản xem trước báo giá.');
    } finally {
      setQuotationPreviewLoading(false);
    }
  };
  const requestApproval = async (subjectType: 'quotation' | 'contract', subjectId: string, label: string) => {
    setSavingAction(`approval:${subjectId}`);
    try {
      const result = await saveJson('/api/interior/customer-approvals', { projectId, subjectType, subjectId });
      const url = customerPageUrl(result.approvalId, result.customerApprovalEndpoint);
      if (!url) throw new Error('Máy chủ không trả về liên kết chấp thuận hợp lệ.');
      const expiresAt = typeof result.expiresAt === 'string' && Number.isFinite(Date.parse(result.expiresAt))
        ? result.expiresAt
        : null;
      setApprovalLink({ url, label, subjectType, subjectId, expiresAt });
      setReissueQuotationId(null);
      if (subjectType === 'quotation') {
        setQuotationPreview((current) => current?.id === subjectId
          ? { ...current, status: current.status === 'draft' ? 'sent_to_client' : current.status }
          : current);
      }
      if (subjectType === 'contract') {
        setContractApprovalCheck('pending');
        if (typeof result.approvalId === 'string') {
          setPendingApproval({ id: result.approvalId, status: 'pending', expiresAt: null, sentByActorName: null });
        }
      }
      toast.success(subjectType === 'quotation'
        ? 'Đã tạo link duyệt báo giá. Chưa gửi email; hãy sao chép và chia sẻ thủ công.'
        : 'Đã tạo link ký hợp đồng để chia sẻ thủ công. Chưa ghi nhận khách hàng chấp thuận.');
      void loadCommercialRecords({ preserveView: true });
      void onChanged();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : errorMessage(null));
    } finally {
      setSavingAction(null);
    }
  };

  const staffSignContract = async () => {
    if (!contract) return;
    if (!staffSignNotes.trim()) {
      toast.error('Cần ghi rõ cơ sở xác nhận (kênh liên hệ, ngày, người đại diện khách).');
      return;
    }
    setSavingAction('staff-sign');
    try {
      await saveJson('/api/interior/contracts', {
        action: 'staff-sign-contract',
        projectId,
        contractId: contract.id,
        internalNotes: staffSignNotes.trim(),
      });
      toast.success('Đã lưu căn cứ khách đồng ý; link ký khách đang chờ (nếu có) đã bị thu hồi. Hợp đồng chuyển sang Đã ký.');
      setShowStaffSignPanel(false);
      setStaffSignNotes('');
      onClose();
      await onChanged();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : errorMessage(null));
    } finally {
      setSavingAction(null);
    }
  };

  const createContract = async (quotation: QuotationOption) => {
    setSavingAction(`contract:${quotation.id}`);
    try {
      await saveJson('/api/interior/contracts', { action: 'create-contract', projectId, quotationId: quotation.id });
      toast.success('Đã tạo bản nháp hợp đồng từ đúng báo giá và bằng chứng khách hàng đã chấp thuận.');
      onClose();
      await onChanged();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : errorMessage(null));
    } finally {
      setSavingAction(null);
    }
  };

  const copyApprovalLink = async () => {
    if (!approvalLink) return;
    try {
      await navigator.clipboard.writeText(approvalLink.url);
      toast.success('Đã sao chép liên kết. Chưa gửi email; hãy chia sẻ thủ công cho đúng khách hàng.');
    } catch {
      toast.error('Trình duyệt không cấp quyền sao chép. Hãy chọn và sao chép liên kết đang hiển thị.');
    }
  };

  const contractCanRequestApproval = contract
    && (contract.status === 'draft' || contract.status === 'in_review');

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4">
      <section role="dialog" aria-modal="true" aria-labelledby="commercial-workflow-title"
        className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-3 dark:border-slate-800">
          <div>
            <h2 id="commercial-workflow-title" className="text-base font-bold text-slate-900 dark:text-white">
              Báo giá &amp; hồ sơ khách hàng
            </h2>
            <p className="mt-1 text-xs text-slate-500">Dữ liệu và giá trị lấy từ BOQ, báo giá và hợp đồng đã lưu.</p>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => void loadCommercialRecords({ preserveView: approvalLinkMatchesOpenSubject === true })} disabled={loading || savingAction !== null}
              aria-label="Tải lại dữ liệu thương mại" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 disabled:opacity-50 dark:hover:bg-slate-800">
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button type="button" onClick={onClose} aria-label="Đóng" disabled={approvalRequestPending}
              className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50 dark:hover:bg-slate-800">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {loadError ? <p role="alert" className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-300">{loadError}</p> : null}
        {loading ? <div className="flex items-center gap-2 py-8 text-sm text-slate-500"><LoaderCircle className="h-4 w-4 animate-spin" />Đang tải dữ liệu thương mại…</div> : (
          <div className="mt-4 space-y-5">
            {!contract ? (
              <section className="rounded-xl border border-slate-200 p-4 dark:border-slate-800">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Tạo báo giá từ BOQ đã duyệt</h3>
                <p className="mt-1 text-xs text-slate-500">Máy chủ chốt phiên bản BOQ, dòng hàng và phép tính. Mặc định nghiệp vụ hiện hành: VAT 8%, hiệu lực 30 ngày; điều khoản thanh toán do dịch vụ thương mại áp dụng.</p>
                <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                  <select aria-label="BOQ đã duyệt" value={selectedBoqId} onChange={(event) => setSelectedBoqId(event.target.value)}
                    className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    disabled={!permissions.createQuotationAvailable || availableBoqs.length === 0}>
                    <option value="">{availableBoqs.length ? 'Chọn BOQ đã duyệt' : 'Không có BOQ đủ điều kiện chưa được báo giá'}</option>
                    {availableBoqs.map((boq) => (
                      <option key={boq.id} value={boq.id}>
                        {boq.boqNumber} · v{boq.versionNumber} · {boq.status === 'approved' ? 'Đã duyệt' : 'Đã khóa'} · {currency(boq.totalClientPrice)}
                      </option>
                    ))}
                  </select>
                  <button type="button" onClick={() => void createQuotation()}
                    disabled={!permissions.createQuotationAvailable
                      || !availableBoqs.some((boq) => boq.id === selectedBoqId) || savingAction !== null}
                    className="inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50">
                    {savingAction === 'quotation' ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : null}
                    Tạo bản nháp báo giá
                  </button>
                </div>
                {initialBoqId && !loading && !loadError && availableBoqs.length === 0 ? (
                  <p role="alert" className="mt-2 text-xs text-amber-700 dark:text-amber-300">
                    BOQ từ liên kết trước không còn đủ điều kiện trong dự án này. Hãy quay lại BOQ để chọn revision hợp lệ.
                  </p>
                ) : null}
                {!permissions.createQuotationAvailable ? <p className="mt-2 text-xs text-slate-500">Không có quyền báo giá hoặc quyền chưa xác minh được.</p> : null}
              </section>
            ) : null}

            {!contract ? <section className="rounded-xl border border-slate-200 p-4 dark:border-slate-800">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Báo giá trong dự án</h3>
              <p className="mt-1 text-xs text-slate-500">Mở xem trước trước khi tạo link. Link không tự gửi email; bạn cần chia sẻ thủ công.</p>
              {quotations.length === 0 ? <p className="mt-2 text-xs text-slate-500">Chưa có báo giá được lưu.</p> : (
                <ul className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
                  {quotations.map((quotation) => {
                    const busy = savingAction === `approval:${quotation.id}` || savingAction === `contract:${quotation.id}`;
                    return (
                      <li key={quotation.id} className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between">
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-slate-900 dark:text-white">{quotation.quotationNumber} · v{quotation.versionNumber}</p>
                          <p className="mt-1 text-[11px] text-slate-500">BOQ {quotation.boqId} · v{quotation.boqVersionNumber} · {currency(quotation.grandTotal)}</p>
                          <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-400">Trạng thái: {quotationStatusLabel(quotation.status)}</p>
                        </div>
                        <div className="flex shrink-0 flex-wrap gap-2">
                          <button type="button" onClick={() => void openQuotationPreview(quotation.id)} disabled={busy || savingAction !== null || quotationPreviewLoading}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 px-3 py-2 text-[11px] font-semibold text-emerald-700 disabled:opacity-50 dark:border-emerald-800 dark:text-emerald-300">
                            {activeQuotationPreviewId === quotation.id && quotationPreviewLoading ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <Eye className="h-3.5 w-3.5" />}
                            Xem trước báo giá
                          </button>
                          {quotation.status === 'accepted' && permissions.createContractAvailable ? (
                            <button type="button" onClick={() => void createContract(quotation)} disabled={busy || savingAction !== null}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-2 text-[11px] font-semibold text-white disabled:opacity-50">
                              {busy ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                              Tạo hợp đồng nháp
                            </button>
                          ) : null}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section> : null}

            {!contract && activeQuotationPreviewId ? (
              <section className="rounded-xl border border-emerald-200 bg-white p-4 dark:border-emerald-900 dark:bg-slate-900" aria-labelledby="quotation-preview-title">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 id="quotation-preview-title" className="text-sm font-semibold text-slate-900 dark:text-white">Xem trước nội dung báo giá</h3>
                    <p className="mt-1 text-xs text-slate-500">Dữ liệu lấy từ snapshot báo giá đã lưu; xem trước chưa tạo liên kết và chưa gửi thông tin cho khách.</p>
                  </div>
                  <button type="button" onClick={() => { setActiveQuotationPreviewId(null); setQuotationPreview(null); setQuotationPreviewError(''); setReissueQuotationId(null); }} aria-label="Đóng xem trước báo giá"
                    className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"><X className="h-4 w-4" /></button>
                </div>
                {quotationPreviewLoading ? <div className="flex items-center gap-2 py-6 text-xs text-slate-500"><LoaderCircle className="h-4 w-4 animate-spin" />Đang tải snapshot báo giá…</div> : null}
                {quotationPreviewError ? <p role="alert" className="mt-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-300">{quotationPreviewError}</p> : null}
                {!quotationPreviewLoading && !quotationPreviewError && quotationPreview && quotationPreview.id === activeQuotationPreviewId ? (
                  <div className="mt-4 space-y-4">
                    <div className="grid gap-3 rounded-lg bg-slate-50 p-3 text-xs dark:bg-slate-800/70 sm:grid-cols-2">
                      <p><span className="text-slate-500">Báo giá:</span> <strong>{quotationPreview.quotationNumber} · v{quotationPreview.versionNumber}</strong></p>
                      <p><span className="text-slate-500">Trạng thái:</span> <strong>{quotationStatusLabel(quotationPreview.status)}</strong></p>
                      <p><span className="text-slate-500">Số dòng snapshot:</span> <strong>{quotationPreview.items.length}</strong></p>
                      <p><span className="text-slate-500">Hiệu lực:</span> <strong>{quotationPreview.validityDays} ngày</strong></p>
                    </div>
                    {quotationPreview.items.length === 0 ? (
                      <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-300">Snapshot báo giá không có dòng hàng; hãy kiểm tra dữ liệu trước khi tạo liên kết duyệt.</p>
                    ) : (
                      <ol className="space-y-2">
                        {quotationPreview.items.map((item) => (
                          <li key={`${item.itemNumber}-${item.itemCode}`} className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                            <div className="flex flex-col justify-between gap-2 sm:flex-row">
                              <div className="min-w-0">
                                <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">{item.itemNumber}. {item.roomZoneName} · {item.itemCode}</p>
                                <p className="mt-1 text-xs font-semibold text-slate-900 dark:text-white">{item.itemName}</p>
                                {item.specifications ? <p className="mt-1 text-[11px] text-slate-500">{item.specifications}</p> : null}
                              </div>
                              <div className="shrink-0 text-left text-[11px] text-slate-600 dark:text-slate-300 sm:text-right">
                                <p>{item.quantity} {item.unit} × {currency(item.clientUnitPrice)}</p>
                                <p className="mt-1 font-semibold text-slate-900 dark:text-white">{currency(item.clientTotalPrice)}</p>
                              </div>
                            </div>
                          </li>
                        ))}
                      </ol>
                    )}
                    <dl className="grid gap-x-6 gap-y-2 border-t border-slate-200 pt-3 text-xs dark:border-slate-800 sm:grid-cols-2">
                      <div className="flex justify-between gap-2"><dt className="text-slate-500">Tạm tính</dt><dd>{currency(quotationPreview.subtotal)}</dd></div>
                      <div className="flex justify-between gap-2"><dt className="text-slate-500">Chiết khấu</dt><dd>{currency(quotationPreview.discountAmount)}</dd></div>
                      <div className="flex justify-between gap-2"><dt className="text-slate-500">VAT ({quotationPreview.vatPercent}%)</dt><dd>{currency(quotationPreview.vatAmount)}</dd></div>
                      <div className="flex justify-between gap-2 font-bold"><dt>Tổng thanh toán</dt><dd>{currency(quotationPreview.grandTotal)}</dd></div>
                    </dl>
                    <div className="rounded-lg bg-slate-50 p-3 text-xs dark:bg-slate-800/70">
                      <p className="font-semibold text-slate-800 dark:text-slate-200">Điều khoản thanh toán</p>
                      <p className="mt-1 whitespace-pre-wrap text-slate-600 dark:text-slate-300">{quotationPreview.paymentTerms}</p>
                    </div>
                    {permissions.requestCustomerApprovalAvailable && quotationPreview.status === 'draft' ? (
                      <button type="button" onClick={() => void requestApproval('quotation', quotationPreview.id, `${quotationPreview.quotationNumber} v${quotationPreview.versionNumber}`)} disabled={savingAction !== null || quotationPreview.items.length === 0}
                        className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50">
                        {savingAction === `approval:${quotationPreview.id}` ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                        Tạo liên kết duyệt cho khách
                      </button>
                    ) : null}
                    {permissions.requestCustomerApprovalAvailable && quotationPreview.items.length > 0 && (quotationPreview.status === 'sent_to_client' || quotationPreview.status === 'negotiating') ? (
                      reissueQuotationId === quotationPreview.id ? (
                        <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 dark:border-amber-900 dark:bg-amber-950/30">
                          <p className="text-xs font-semibold text-amber-900 dark:text-amber-200">Nếu đang có yêu cầu duyệt chờ phản hồi, yêu cầu cũ sẽ bị thay thế và link cũ mất hiệu lực.</p>
                          <p className="mt-1 text-[11px] text-amber-800 dark:text-amber-300">Link mới chỉ được tạo trong Bella; chưa gửi email. Bạn cần chia sẻ link mới thủ công cho đúng khách hàng.</p>
                          <div className="mt-3 flex flex-wrap justify-end gap-2">
                            <button type="button" onClick={() => setReissueQuotationId(null)} disabled={savingAction !== null}
                              className="rounded-lg border border-slate-300 px-3 py-1.5 text-[11px] font-semibold text-slate-700 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200">Hủy</button>
                            <button type="button" onClick={() => void requestApproval('quotation', quotationPreview.id, `${quotationPreview.quotationNumber} v${quotationPreview.versionNumber}`)} disabled={savingAction !== null}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-[11px] font-semibold text-white disabled:opacity-50">
                              {savingAction === `approval:${quotationPreview.id}` ? <LoaderCircle className="h-3 w-3 animate-spin" /> : <Send className="h-3 w-3" />}
                              Xác nhận tạo link mới
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button type="button" onClick={() => setReissueQuotationId(quotationPreview.id)} disabled={savingAction !== null}
                          className="inline-flex items-center gap-2 rounded-lg border border-amber-400 px-4 py-2 text-xs font-semibold text-amber-800 disabled:opacity-50 dark:border-amber-700 dark:text-amber-300">
                          <RefreshCw className="h-3.5 w-3.5" /> Tạo lại liên kết duyệt
                        </button>
                      )
                    ) : null}
                    {!permissions.requestCustomerApprovalAvailable && quotationPreview.status !== 'accepted' && quotationPreview.status !== 'rejected' ? (
                      <p className="text-[11px] text-slate-500">Không có quyền tạo liên kết duyệt hoặc quyền chưa xác minh được.</p>
                    ) : null}
                  </div>
                ) : null}
              </section>
            ) : null}
            {contract ? (
              <section className="rounded-xl border border-slate-200 p-4 dark:border-slate-800">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Chữ ký hợp đồng</h3>
                <p className="mt-1 text-xs text-slate-500">Khách có thể ký qua liên kết kèm chữ ký thật, hoặc người có quyền có thể ghi nhận căn cứ khách đã đồng ý qua kênh khác.</p>

                {/* Option 1: Gửi link cho khách ký */}
                {contractCanRequestApproval && permissions.requestCustomerApprovalAvailable ? (
                  <div className="mt-3 space-y-2">
                    {contractApprovalCheck === 'pending' ? (
                      <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 dark:border-amber-900 dark:bg-amber-950/30">
                        <p className="text-xs font-semibold text-amber-800 dark:text-amber-200">
                          ⏳ Đã có yêu cầu ký đang chờ khách phản hồi
                        </p>
                        {pendingApproval?.sentByActorName ? (
                          <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-300">Gửi bởi: {pendingApproval.sentByActorName}{pendingApproval.expiresAt ? ` · Hết hạn: ${new Date(pendingApproval.expiresAt).toLocaleDateString('vi-VN')}` : ''}</p>
                        ) : null}
                        <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-300">
                          Link đã gửi trong phiên trước không thể khôi phục (token 1 lần). Nếu cần gửi lại, bấm nút bên dưới để tạo yêu cầu mới.
                        </p>
                        <button type="button"
                          onClick={() => void requestApproval('contract', contract.id, `Hợp đồng phiên bản báo giá ${contract.quotationVersionNumber}`)}
                          disabled={savingAction !== null}
                          className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-amber-400 px-3 py-1.5 text-[11px] font-semibold text-amber-800 disabled:opacity-50 dark:border-amber-700 dark:text-amber-300">
                          {savingAction === `approval:${contract.id}` ? <LoaderCircle className="h-3 w-3 animate-spin" /> : <Send className="h-3 w-3" />}
                          Thu hồi &amp; gửi link mới cho khách
                        </button>
                      </div>
                    ) : (
                      <button type="button" onClick={() => void requestApproval('contract', contract.id, `Hợp đồng phiên bản báo giá ${contract.quotationVersionNumber}`)}
                        disabled={contractApprovalCheck === 'checking' || contractApprovalCheck === 'unavailable' || savingAction !== null}
                        className="inline-flex items-center gap-2 rounded-lg border border-emerald-300 px-3 py-2 text-xs font-semibold text-emerald-700 disabled:cursor-not-allowed disabled:opacity-50 dark:border-emerald-800 dark:text-emerald-300">
                        {savingAction === `approval:${contract.id}` ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                        {contractApprovalCheck === 'checking' ? 'Đang kiểm tra yêu cầu ký…'
                          : contractApprovalCheck === 'unavailable' ? 'Không thể xác minh yêu cầu ký'
                            : 'Tạo liên kết để khách ký (Option 1)'}
                      </button>
                    )}
                  </div>
                ) : null}

                {/* Divider */}
                {contractCanRequestApproval && permissions.staffSignContractAvailable ? (
                  <div className="my-3 flex items-center gap-2">
                    <div className="h-px flex-1 bg-slate-200 dark:bg-slate-700" />
                    <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">hoặc</span>
                    <div className="h-px flex-1 bg-slate-200 dark:bg-slate-700" />
                  </div>
                ) : null}

                {/* Option 2: Duyệt nội bộ thay mặt khách */}
                {contractCanRequestApproval && permissions.staffSignContractAvailable ? (
                  <div>
                    {!showStaffSignPanel ? (
                      <button type="button" onClick={() => setShowStaffSignPanel(true)}
                        disabled={savingAction !== null}
                        className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 disabled:opacity-50 dark:border-slate-700 dark:text-slate-300">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Ghi nhận khách hàng đã đồng ý (Option 2)
                      </button>
                    ) : (
                      <div className="rounded-lg border border-slate-300 p-3 dark:border-slate-700">
                        <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">Ghi nhận xác nhận của khách — người có quyền thực hiện nội bộ</p>
                        <p className="mt-1 text-[11px] text-slate-500">Chỉ dùng khi khách đã đồng ý qua lời nói, email hoặc kênh khác. Ghi rõ kênh, thời điểm và người xác nhận. Hệ thống lưu căn cứ vào audit; không tạo chữ ký số hoặc tệp chữ ký thay khách. Link ký hợp đồng đang chờ (nếu có) sẽ bị thu hồi. Hợp đồng sẽ chuyển sang Đã ký.</p>
                        <label className="mt-3 block text-xs font-medium text-slate-700 dark:text-slate-300">
                          Cơ sở xác nhận <span className="text-rose-500">*</span>
                          <textarea
                            value={staffSignNotes}
                            onChange={(event) => setStaffSignNotes(event.target.value)}
                            maxLength={1000}
                            rows={3}
                            placeholder="Ví dụ: Khách hàng [tên đại diện] xác nhận qua [điện thoại/email] ngày [ngày], người tiếp nhận [tên], tham chiếu [mã chứng từ nếu có]."
                            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                          />
                        </label>
                        <div className="mt-2 flex justify-end gap-2">
                          <button type="button" onClick={() => { setShowStaffSignPanel(false); setStaffSignNotes(''); }}
                            className="rounded-lg px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800">
                            Huỷ
                          </button>
                          <button type="button" onClick={() => void staffSignContract()}
                            disabled={savingAction !== null || !staffSignNotes.trim()}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50 dark:bg-slate-200 dark:text-slate-900">
                            {savingAction === 'staff-sign' ? <LoaderCircle className="h-3 w-3 animate-spin" /> : <CheckCircle2 className="h-3 w-3" />}
                            Ghi nhận khách đồng ý
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ) : null}

                {!contractCanRequestApproval ? (
                  <p className="mt-2 text-xs text-slate-500">Trạng thái hợp đồng hiện tại: {contract.status}.</p>
                ) : null}
              </section>
            ) : null}

            {visibleApprovalLink ? (
              <section ref={approvalLinkRef} role="status" className="rounded-xl border border-emerald-300 bg-emerald-50 p-4 dark:border-emerald-900 dark:bg-emerald-950/30">
                <p className="text-xs font-semibold text-emerald-900 dark:text-emerald-200">Liên kết khách hàng · {visibleApprovalLink.label}</p>
                <p className="mt-1 text-[11px] text-emerald-800 dark:text-emerald-300">{visibleApprovalLink.subjectType === 'quotation' ? 'Link vừa được tạo trong Bella, chưa gửi email/SMS và chưa xác nhận khách đã nhận. Hãy sao chép để chia sẻ thủ công cho đúng khách hàng. Token chỉ được trả một lần; nếu mất link, hãy tạo link mới.' : 'Link vừa được tạo trong Bella, chưa gửi email và chưa ghi nhận khách hàng chấp thuận. Hãy sao chép để chia sẻ thủ công. Token chỉ được trả một lần.'}</p>
                <p className="mt-2 text-[11px] text-emerald-800 dark:text-emerald-300">Hạn hiệu lực: {visibleApprovalLink.expiresAt ? new Intl.DateTimeFormat('vi-VN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(visibleApprovalLink.expiresAt)) : 'Máy chủ chưa trả về; hãy xác minh trước khi chia sẻ.'}</p>
                <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                  <input aria-label="Liên kết chấp thuận khách hàng" readOnly value={visibleApprovalLink.url}
                    onFocus={(event) => event.currentTarget.select()}
                    className="min-w-0 flex-1 rounded-lg border border-emerald-200 bg-white px-3 py-2 text-[11px] text-slate-700 dark:border-emerald-900 dark:bg-slate-900 dark:text-slate-200" />
                  <button type="button" onClick={() => void copyApprovalLink()}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-2 text-[11px] font-semibold text-white">
                    <Copy className="h-3.5 w-3.5" /> Sao chép
                  </button>
                  <a href={visibleApprovalLink.url} target="_blank" rel="noreferrer"
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-emerald-300 px-3 py-2 text-[11px] font-semibold text-emerald-800 dark:border-emerald-800 dark:text-emerald-300">
                    <ExternalLink className="h-3.5 w-3.5" /> Mở trang khách
                  </a>
                </div>
              </section>
            ) : null}
          </div>
        )}
        <div className="mt-5 flex justify-end border-t border-slate-200 pt-4 dark:border-slate-800">
          <button type="button" onClick={onClose} disabled={approvalRequestPending} className="rounded-lg bg-slate-100 px-4 py-2 text-xs font-semibold text-slate-700 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-slate-800 dark:text-slate-200">Đóng</button>
        </div>
      </section>
    </div>
  );
}
