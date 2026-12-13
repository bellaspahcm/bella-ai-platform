'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { PremiumSelect } from '@/components/ui/PremiumSelect';
import type { WorkshopReleaseGating } from '@/products/bella-interior/domain/contract-overview.types';

interface Choice { id: string; name: string }
interface BomComponent { materialId: string; unit: string; quantityPerUnit: number }
interface Revision { id: string; factoryId: string; boqId: string; boqItemName: string; revisionCode: string; status: string; designRevisionId: string; components: BomComponent[]; componentCount: number; invalidComponentCount: number }
interface DesignAsset { type: string; fileUrl: string }
interface DesignRevision { id: string; status: string; assets: DesignAsset[] }
interface Contract { id: string; contractNumber: string; boqId: string; status: string; designRevisionId: string }
interface SelectionData { factories: Choice[]; warehouses: Choice[]; revisions: Revision[]; contracts: Contract[]; designRevisions: DesignRevision[]; contractAddenda: Array<{ status: string }> | null; canRelease: boolean }
interface GateException { id: string; status: 'pending' | 'approved' | 'rejected' | 'consumed'; reason: string; requestedAt: string; requestedBy: string; decidedBy: string | null; decidedAt: string | null; decisionNote: string | null }
interface PaymentGate {
  actorId: string;
  scheduleValid: boolean;
  requiredAmount: number | null;
  requiredMilestone: string | null;
  qualifyingPaidAmount: number;
  gateMet: boolean;
  exceptions: GateException[];
  canSubmit: boolean;
  canDecide: boolean;
  canSelfApprove: boolean;
}
const money = (value: number | null) => value === null ? 'Chưa xác định' : `${new Intl.NumberFormat('vi-VN').format(value)} đ`;
function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
function readChoices(value: unknown): Choice[] {
  return Array.isArray(value) ? value.flatMap((entry): Choice[] => {
    const row = asRecord(entry);
    return typeof row?.id === 'string' && typeof row.name === 'string' ? [{ id: row.id, name: row.name }] : [];
  }) : [];
}
function readBomRevisions(value: unknown): Revision[] {
  return Array.isArray(value) ? value.flatMap((entry): Revision[] => {
    const row = asRecord(entry);
    if (typeof row?.id !== 'string' || typeof row.factoryId !== 'string' || typeof row.boqId !== 'string'
      || typeof row.boqItemName !== 'string' || typeof row.revisionCode !== 'string' || typeof row.status !== 'string'
      || typeof row.designRevisionId !== 'string') return [];
    const rawComponents = Array.isArray(row.components) ? row.components : [];
    let invalidComponentCount = 0;
    const components = rawComponents.flatMap((component): BomComponent[] => {
      const item = asRecord(component);
      if (typeof item?.materialId === 'string' && typeof item.unit === 'string'
        && typeof item.quantityPerUnit === 'number' && Number.isFinite(item.quantityPerUnit)
      ) return [{ materialId: item.materialId, unit: item.unit, quantityPerUnit: item.quantityPerUnit }];
      invalidComponentCount += 1;
      return [];
    });
    return [{ id: row.id, factoryId: row.factoryId, boqId: row.boqId, boqItemName: row.boqItemName,
      revisionCode: row.revisionCode, status: row.status, designRevisionId: row.designRevisionId,
      components, componentCount: rawComponents.length, invalidComponentCount }];
  }) : [];
}
function readDesignRevisions(value: unknown): DesignRevision[] {
  return Array.isArray(value) ? value.flatMap((entry): DesignRevision[] => {
    const row = asRecord(entry);
    if (typeof row?.id !== 'string' || typeof row.status !== 'string') return [];
    const assets = Array.isArray(row.assets) ? row.assets.flatMap((asset): DesignAsset[] => {
      const item = asRecord(asset);
      return typeof item?.type === 'string' && typeof item.fileUrl === 'string'
        ? [{ type: item.type, fileUrl: item.fileUrl }] : [];
    }) : [];
    return [{ id: row.id, status: row.status, assets }];
  }) : [];
}

export function ProductionReleaseDialog({ projectId, initialContractId, releaseGating, onClose, onReleased }: {
  projectId: string; initialContractId?: string; releaseGating: WorkshopReleaseGating;
  onClose(): void; onReleased(orderNumber?: string): void;
}) {
  const [data,setData] = useState<SelectionData | null>(null);
  const [factoryId,setFactory] = useState('');
  const [warehouseId,setWarehouse] = useState('');
  const [bomRevisionId,setBom] = useState('');
  const [contractId,setContract] = useState(initialContractId || '');
  const [gate,setGate] = useState<PaymentGate | null>(null);
  const [reason,setReason] = useState('');
  const [decisionNote,setDecisionNote] = useState('');
  const [message,setMessage] = useState('');
  const [busy,setBusy] = useState(false);
  const [released,setReleased] = useState(false);
  const [sealSnapshotRequired,setSealSnapshotRequired] = useState(false);
  const key = useRef(crypto.randomUUID());
  const alive=useRef(true);
  const revision=data?.revisions.find(item=>item.id===bomRevisionId);

  useEffect(() => {
    alive.current=true;
    const controller = new AbortController();
    void (async () => {
      try {
        const [bomResponse,contractResponse,designResponse] = await Promise.all([
          fetch(`/api/interior/bom?projectId=${encodeURIComponent(projectId)}`,{ cache:'no-store',signal:controller.signal }),
          fetch(`/api/interior/contracts?projectId=${encodeURIComponent(projectId)}`,{ cache:'no-store',signal:controller.signal }),
          fetch(`/api/interior/design?projectId=${encodeURIComponent(projectId)}`,{ cache:'no-store',signal:controller.signal }),
        ]);
        const [bomBody,contractBody,designBody] = await Promise.all([
          bomResponse.json() as Promise<unknown>, contractResponse.json() as Promise<unknown>, designResponse.json() as Promise<unknown>,
        ]);
        const bom = asRecord(asRecord(bomBody)?.data);
        const contracts = asRecord(asRecord(contractBody)?.data);
        const design = asRecord(asRecord(designBody)?.data);
        const overview = asRecord(contracts?.overview);
        const detailedTabs = asRecord(overview?.detailedTabs);
        const rawAddenda = detailedTabs?.addenda;
        const parsedAddenda = Array.isArray(rawAddenda)
          ? rawAddenda.flatMap((item): Array<{ status: string }> => {
              const row = asRecord(item);
              return typeof row?.status === 'string' ? [{ status: row.status }] : [];
            })
          : null;
        const addendaRead = Array.isArray(rawAddenda) && parsedAddenda?.length === rawAddenda.length ? parsedAddenda : null;
        const contractRows = Array.isArray(contracts?.contracts) ? contracts.contracts.flatMap((item): Contract[] => {
          const row = asRecord(item);
          return typeof row?.id === 'string' && typeof row.contractNumber === 'string'
            && typeof row.boqId === 'string' && typeof row.status === 'string' && typeof row.designRevisionId === 'string'
            ? [{ id: row.id, contractNumber: row.contractNumber, boqId: row.boqId, status: row.status, designRevisionId: row.designRevisionId }]
            : [];
        }) : [];
        if (!bom || !contracts || !bomResponse.ok || !contractResponse.ok || !asRecord(bom.permissions)
          || !Array.isArray(bom.factories) || !Array.isArray(bom.warehouses) || !Array.isArray(bom.revisions)
          || !Array.isArray(contracts?.contracts)) throw new Error();
        if (!controller.signal.aborted) setData({ factories:readChoices(bom.factories), warehouses:readChoices(bom.warehouses),
          revisions:readBomRevisions(bom.revisions), contracts:contractRows, designRevisions:designResponse.ok ? readDesignRevisions(design?.revisions) : [],
          contractAddenda:addendaRead, canRelease:asRecord(bom.permissions)?.canRelease === true });
      } catch { if (!controller.signal.aborted) setMessage('Không tải được điều kiện phát lệnh. Kiểm tra quyền và hồ sơ dự án.'); }
    })();
    return () => {alive.current=false;controller.abort();};
  },[projectId]);

  const loadGate = useCallback(async (signal?: AbortSignal) => {
    if (!contractId || !bomRevisionId || !factoryId || !warehouseId) { setGate(null); return; }
    setGate(null);
    const params=new URLSearchParams({projectId,contractId,bomRevisionId,factoryId,warehouseId});
    try {
      const response=await fetch(`/api/interior/production/payment-gate?${params.toString()}`,{cache:'no-store',signal});
      const result=await response.json();
      if(!response.ok||result.success!==true||!result.data) throw new Error('Không tải được điều kiện thanh toán.');
      if(!signal?.aborted&&alive.current)setGate(result.data as PaymentGate);
    } catch(error) {
      if(!signal?.aborted&&alive.current)setMessage(error instanceof Error?error.message:'Không đọc được điều kiện thanh toán từ máy chủ.');
    }
  },[projectId,contractId,bomRevisionId,factoryId,warehouseId]);
  useEffect(()=>{const controller=new AbortController();void loadGate(controller.signal);return()=>controller.abort();},[loadGate]);

  const scopedExceptions=gate?.exceptions ?? [];
  const openException=scopedExceptions.find(item=>item.status==='pending'||item.status==='approved');
  const approvedException=scopedExceptions.find(item=>item.status==='approved');
  const paymentEligible=gate?.gateMet===true||Boolean(approvedException);
  const selectedContract=data?.contracts.find(item=>item.id===contractId);
  const selectedDesign=revision ? data?.designRevisions.find(item=>item.id===revision.designRevisionId) : undefined;
  const visualTypes=new Set(['concept_3d']);
  const drawingTypes=new Set(['technical_2d','cad_dwg','pdf_drawing','technical_drawing','2d_cad','technical','cad','dwg','dxf']);
  const hasVisual=selectedDesign?.assets.some(asset=>visualTypes.has(asset.type.toLowerCase())&&asset.fileUrl.trim().length>0)===true;
  const hasDrawing=selectedDesign?.assets.some(asset=>drawingTypes.has(asset.type.toLowerCase())&&asset.fileUrl.trim().length>0)===true;
  const designStatus: boolean | null = !revision || !selectedDesign ? null
    : selectedDesign.status !== 'approved' || selectedContract?.designRevisionId !== revision.designRevisionId || !hasVisual || !hasDrawing ? false : true;
  const bomStatus: boolean | null = !revision ? null : revision.status !== 'approved' || revision.componentCount === 0 || revision.invalidComponentCount > 0 ? false
    : revision.components.some(item=>!item.materialId||!item.unit.trim()||item.quantityPerUnit<=0) ? false : true;
  const addendaStatus: boolean | null = !selectedContract || data?.contractAddenda === null || !data ? null
    : data.contractAddenda.some(item=>!['approved','rejected','superseded'].includes(item.status)) ? false : true;
  const sourceEvidenceBlocked = designStatus === false || bomStatus === false || addendaStatus === false;
  const gateEvidence: Record<string, { satisfied: boolean | null; evidence: string }> = {
    'crit-design-lock': { satisfied: designStatus, evidence: designStatus === null ? 'Chưa đọc được revision thiết kế được liên kết; RPC phát lệnh vẫn kiểm tra revision nguồn.'
      : designStatus ? `Revision thiết kế ${selectedDesign?.status}; có tệp phối cảnh và bản vẽ kỹ thuật, khớp revision hợp đồng.`
        : `Revision thiết kế ${selectedDesign?.status ?? 'không tồn tại'}, không khớp revision hợp đồng hoặc thiếu tệp phối cảnh 3D/bản vẽ kỹ thuật.` },
    'crit-bom-ready': { satisfied: bomStatus, evidence: bomStatus === null ? 'Chọn một BOM để đối chiếu trạng thái và dòng vật tư.'
      : bomStatus ? `BOM ${revision?.revisionCode} đã duyệt, có ${revision?.componentCount ?? 0} dòng vật tư.`
        : `BOM ${revision?.revisionCode} chưa duyệt, rỗng hoặc có định mức/đơn vị không hợp lệ.` },
    'crit-no-open-dispute': { satisfied: addendaStatus, evidence: addendaStatus === null ? 'Chưa đọc được danh sách phụ lục của hợp đồng đã chọn.'
      : addendaStatus ? 'Không có phụ lục chờ duyệt hoặc thiếu bằng chứng chấp thuận.'
        : 'Có phụ lục chờ duyệt hoặc chưa có bằng chứng chấp thuận hợp lệ.' },
  };
  async function postGate(payload:Record<string,unknown>) {
    setBusy(true);setMessage('');
    try {
      const response=await fetch('/api/interior/production/payment-gate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
      const result=await response.json();
      if(!response.ok||result.success!==true) {
        const labels:Record<string,string>={INTERIOR_APPROVAL_SEPARATION_OF_DUTIES:'Người tạo không được tự duyệt ngoại lệ. Cần Owner/Admin hoặc người duyệt khác.',INTERIOR_PAYMENT_EXCEPTION_NOT_PENDING:'Yêu cầu đã được xử lý; hãy làm mới trạng thái.',INTERIOR_PAYMENT_EXCEPTION_REQUEST_DENIED_OR_INVALID:'Bạn thiếu quyền gửi yêu cầu hoặc thông tin nguồn chưa hợp lệ.'};
        throw new Error(labels[result.error]||'Không lưu được yêu cầu duyệt. Hãy tải lại trạng thái.');
      }
      setReason('');setDecisionNote('');
      await loadGate();
      setMessage(payload.action==='request_exception'?'Đã gửi yêu cầu ngoại lệ. Phát lệnh vẫn khóa đến khi người có quyền duyệt.':'Đã ghi nhận quyết định ngoại lệ.');
    } catch(error){setMessage(error instanceof Error?error.message:'Không lưu được yêu cầu duyệt.');}
    finally{setBusy(false);}
  }
  async function release() {
    if (!data?.canRelease || !paymentEligible || !revision || !factoryId || !warehouseId || !contractId) return;
    setBusy(true);setMessage('');
    try {
      const response=await fetch('/api/interior/production/orders',{ method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({ projectId,factoryId,warehouseId,bomRevisionId,contractId,idempotencyKey:key.current,
          paymentExceptionId:approvedException?.id ?? null }) });
      const result=await response.json();
      if(!alive.current)return;
      if (!response.ok || result.success !== true || result.data?.status !== 'released') {
        const labels:Record<string,string>={ INTERIOR_PAYMENT_GATE_EXCEPTION_REQUIRED:'Chưa đạt điều kiện thu theo hợp đồng và chưa có ngoại lệ được duyệt.',
          INTERIOR_PRODUCTION_RELEASE_CONFLICT:'Hạng mục đã được phát lệnh hoặc khóa yêu cầu bị trùng. Hãy làm mới danh sách lệnh.',
          INTERIOR_PRODUCTION_BOQ_SNAPSHOT_UNSEALED:'BOQ đã khóa cho hợp đồng nhưng chưa được niêm phong. Niêm phong snapshot rồi thử phát lệnh lại.',
          INTERIOR_PRODUCTION_SOURCE_CHAIN_INCOMPLETE:'Không khớp được BOQ, thiết kế, BOM, hợp đồng hoặc chứng cứ khách hàng đã ký/xác nhận. Hãy kiểm tra đúng phiên bản nguồn.',
          INTERIOR_PRODUCTION_DESIGN_ASSETS_REQUIRED:'Revision thiết kế được gắn với BOQ chưa có đủ phối cảnh 3D và bản vẽ kỹ thuật có tệp. Mở Design Studio đúng revision, tải đủ hai loại hồ sơ rồi phát lệnh lại.',
          INTERIOR_PRODUCTION_ADDENDUM_EVIDENCE_REQUIRED:'Hợp đồng có phụ lục đang chờ duyệt hoặc thiếu chứng từ khách hàng chấp thuận. Hoàn tất duyệt và lưu bằng chứng trước khi phát lệnh.',
          INTERIOR_PRODUCTION_FINISHED_GOOD_SOURCE_MISMATCH:'Mã hàng thành phẩm trong BOM không khớp hạng mục BOQ đang chọn. Mở BOM và liên kết đúng mã hàng của hạng mục này.',
          INTERIOR_PRODUCTION_BOM_EMPTY:'BOM đã duyệt nhưng chưa có dòng vật tư. Bổ sung thành phần BOM có định mức rồi gửi duyệt lại.',
          INTERIOR_PRODUCTION_COMPONENT_INVALID:'Một vật tư trong BOM không còn hoạt động hoặc mã hàng không tồn tại trong danh mục tenant. Sửa BOM để chọn vật tư hợp lệ.',
          INTERIOR_PRODUCTION_COMPONENT_UNIT_MISMATCH:'Đơn vị vật tư trong BOM không khớp đơn vị tồn kho. Chuẩn hóa đơn vị theo mã hàng trước khi phát lệnh.',
          INTERIOR_PRODUCTION_REQUIREMENT_INVALID:'Định mức hoặc hệ số hao hụt trong BOM tạo ra số lượng xuất không hợp lệ. Kiểm tra lại định mức BOM.',
          INTERIOR_PRODUCTION_ITEM_QUANTITY_OR_UNIT_INVALID:'Số lượng hoặc đơn vị của hạng mục BOQ không khớp đơn vị thành phẩm. Sửa nguồn BOQ/BOM cho đúng đơn vị rồi thử lại.',
          INTERIOR_PRODUCTION_STOCK_SHORTAGE:'Tồn khả dụng sau khi trừ vật tư đã giữ không đủ theo BOM. Nhập tồn thực tế hoặc giải quyết các giữ chỗ hợp lệ rồi thử lại.',
          INTERIOR_PRODUCTION_STOCK_BALANCE_INVALID:'Số dư tồn kho không hợp lệ nên máy chủ đã chặn giữ vật tư. Đối soát giao dịch kho trước khi phát lệnh.',
          INTERIOR_PRODUCTION_SERIAL_QUANTITY_INVALID:'Số lượng lô/serial không khớp với số lượng vật tư cần xuất. Kiểm tra dữ liệu lô và serial trong kho.',
          INTERIOR_PRODUCTION_FACTORY_OR_WAREHOUSE_DENIED:'Tài khoản không được cấp quyền với xưởng hoặc kho đã chọn. Chọn đơn vị được cấp quyền hoặc nhờ quản trị phân quyền.',
          INTERIOR_PAYMENT_EXCEPTION_SOURCE_MISMATCH:'Ngoại lệ thanh toán chưa được duyệt hoặc không khớp bộ hợp đồng, BOM, xưởng và kho đang chọn.',
          INTERIOR_PRODUCTION_SOURCE_OR_STOCK_INVALID:'Hồ sơ thương mại, BOM, đơn vị hoặc tồn khả dụng chưa đủ điều kiện. Kiểm tra hồ sơ và vật tư đã giữ.',
          INTERIOR_PERMISSION_DENIED:'Bạn không có quyền phát lệnh cho dự án hoặc xưởng này.' };
        if (result.error === 'INTERIOR_PRODUCTION_BOQ_SNAPSHOT_UNSEALED') setSealSnapshotRequired(true);
        throw new Error(labels[result.error] || 'Chưa xác nhận được kết quả phát lệnh. Hãy thử lại cùng yêu cầu để đối chiếu kết quả đã lưu.');
      }
      const orderNumber = typeof result.data.manufacturingOrderNumber === 'string' ? result.data.manufacturingOrderNumber : '';
      setReleased(true);setMessage(`Đã phát lệnh ${orderNumber}.`);onReleased(orderNumber || undefined);
    } catch(error){setMessage(error instanceof Error?error.message:'Chưa phát lệnh được.');}
    finally{setBusy(false);}
  }
  async function sealBoqSnapshot() {
    if (!revision || busy || released) return;
    setBusy(true);setMessage('');
    try {
      const readResponse = await fetch(`/api/interior/boq?projectId=${encodeURIComponent(projectId)}`, { cache:'no-store' });
      const readBody = await readResponse.json() as { success?: unknown; data?: { boqs?: unknown } };
      const rows = readBody?.success === true && Array.isArray(readBody.data?.boqs)
        ? readBody.data.boqs.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object' && !Array.isArray(item)))
        : [];
      const boq = rows.find((item) => item.id === revision.boqId);
      if (!readResponse.ok || !boq || typeof boq.updatedAt !== 'string') {
        throw new Error('Không đọc được đúng phiên bản BOQ. Hãy làm mới dữ liệu dự án rồi thử lại.');
      }
      const response = await fetch('/api/interior/boq', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({ action:'update_status', projectId, boqId:revision.boqId,
          expectedUpdatedAt:boq.updatedAt, transition:{targetStatus:'locked_for_contract'} }),
      });
      const result = await response.json() as { success?: unknown; error?: unknown };
      if (!response.ok || result.success !== true) {
        const code = typeof result.error === 'string' ? result.error : '';
        throw new Error(code === 'BOQ_LOCK_DENIED'
          ? 'Tài khoản cần quyền tạo/cập nhật hợp đồng để niêm phong BOQ.'
          : code === 'BOQ_CONCURRENT_EDIT'
            ? 'BOQ vừa thay đổi. Tải lại dữ liệu trước khi niêm phong.'
            : 'Chưa niêm phong được snapshot BOQ. Kiểm tra quyền và trạng thái BOQ.');
      }
      setSealSnapshotRequired(false);
      setMessage('Đã niêm phong snapshot BOQ có audit. Bấm Phát lệnh để chạy lại kiểm tra cuối.');
    } catch(error) {
      setMessage(error instanceof Error ? error.message : 'Không niêm phong được BOQ.');
    } finally { setBusy(false); }
  }
  const change=(setter:(value:string)=>void)=>(value:string)=>{setter(value);key.current=crypto.randomUUID();setGate(null);};
  const canDecideOpen=Boolean(gate?.canDecide&&openException?.status==='pending'
    &&(openException.requestedBy!==gate.actorId||gate.canSelfApprove));
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"><section role="dialog" aria-modal="true" aria-labelledby="production-release-title" className="w-full max-w-2xl max-h-[92vh] space-y-4 overflow-y-auto rounded-2xl bg-white p-6 text-slate-800 shadow-xl dark:bg-slate-900 dark:text-slate-100">
    <h2 id="production-release-title" className="text-lg font-semibold">Phát lệnh sản xuất</h2>
    <p className="text-sm text-slate-500">Chọn xưởng nhận lệnh, kho xuất, BOM đã duyệt và hợp đồng của hạng mục. Số lượng lấy từ BOQ đã chốt.</p>
    {message&&<p role="status" className="rounded-lg bg-slate-50 p-3 text-sm dark:bg-slate-800">{message}</p>}
    <section aria-label="Điều kiện phát lệnh" className="rounded-xl border border-slate-200 p-4 dark:border-slate-700">
      <p className="text-sm font-semibold">Điều kiện phát lệnh</p>
      <p className="mt-1 text-xs text-slate-500">Điều kiện thiết kế, BOM, dự án, xưởng và tồn kho được kiểm tra tại máy chủ khi phát lệnh.</p>
      <ul className="mt-3 space-y-2">
        {releaseGating.criteria.filter((criterion)=>criterion.id!=='crit-deposit').map((criterion) => {
          const evidence = gateEvidence[criterion.id];
          const satisfied = evidence?.satisfied ?? criterion.satisfied;
          const evidenceText = evidence?.evidence ?? criterion.evidence;
          return (
          <li key={criterion.id} className="flex items-start justify-between gap-3 text-xs">
            <span>{criterion.label}<span className="mt-1 block text-[11px] text-slate-500">{evidenceText}</span></span>
            <span className={satisfied === true ? 'shrink-0 font-semibold text-emerald-700' : satisfied === false ? 'shrink-0 font-semibold text-rose-700' : 'shrink-0 font-semibold text-slate-500'}>
              {satisfied === true ? 'Đạt' : satisfied === false ? 'Chưa đạt' : 'Chưa đọc'}
            </span>
          </li>);
        })}
      </ul>
      {sourceEvidenceBlocked&&<div className="mt-3 flex flex-wrap gap-2 rounded-lg bg-rose-50 p-3 text-xs text-rose-800 dark:bg-rose-950/30 dark:text-rose-200">
        <span className="w-full">Phát lệnh đang khóa vì có điều kiện nguồn chưa đạt. Hoàn thiện dữ liệu thật rồi mở lại hộp thoại để kiểm tra lại.</span>
        {designStatus===false&&<a className="font-semibold underline" href={`/dashboard/interior/design?projectId=${encodeURIComponent(projectId)}`}>Mở Design Studio</a>}
        {bomStatus===false&&<a className="font-semibold underline" href={`/dashboard/interior/boq?projectId=${encodeURIComponent(projectId)}`}>Mở BOQ / BOM</a>}
        {addendaStatus===false&&<a className="font-semibold underline" href={`/dashboard/interior/contracts?projectId=${encodeURIComponent(projectId)}`}>Mở hợp đồng và phụ lục</a>}
      </div>}
      <div className="mt-3 rounded-lg border border-slate-200 p-3 text-sm dark:border-slate-700">
        <p className="font-semibold">Điều kiện thu theo hợp đồng</p>
        {!contractId||!factoryId||!warehouseId||!bomRevisionId?<p className="mt-1 text-xs text-slate-500">Chọn hợp đồng, xưởng, kho và BOM để đọc điều khoản cùng phiếu thu thật.</p>
          :!gate?<p role="status" className="mt-1 text-xs text-slate-500">Đang tải lịch thu và phiếu thu đã ghi nhận…</p>
            :<><p className="mt-1 text-xs text-slate-600 dark:text-slate-300">{gate.scheduleValid?`${gate.requiredMilestone??'Đợt đầu'}: đã thu ${money(gate.qualifyingPaidAmount)} / ${money(gate.requiredAmount)}.`:'Chưa xác định được ngưỡng từ lịch thanh toán của hợp đồng; không dùng tỷ lệ mặc định.'}</p>
              <p className={`mt-1 text-xs font-semibold ${paymentEligible?'text-emerald-700':'text-amber-700'}`}>{paymentEligible?'Đủ điều kiện theo khoản thu hoặc ngoại lệ đã duyệt.':openException?.status==='pending'?'Đang chờ người có quyền duyệt ngoại lệ.':'Chưa đủ điều kiện thu; cần duyệt ngoại lệ thủ công nếu doanh nghiệp chấp thuận.'}</p>
              {openException&&<p className="mt-2 text-xs">Yêu cầu {openException.status}: {openException.reason}{openException.decisionNote?` · ${openException.decisionNote}`:''}</p>}</>}
      </div>
    </section>
    {data&&<div className="space-y-3">
      {!data.canRelease&&<p className="text-sm text-amber-700">Tài khoản chưa được cấp quyền phát lệnh cho dự án.</p>}
      {data.factories.length === 0 && <p className="text-sm text-amber-700">Chưa có xưởng hoạt động được cấp quyền cho tài khoản này.</p>}
      {data.warehouses.length === 0 && <p className="text-sm text-amber-700">Chưa có kho vật tư đang hoạt động trong tenant.</p>}
      <PremiumSelect label="Xưởng nhận lệnh" value={factoryId} disabled={busy||released} onChange={value=>{change(setFactory)(value);setBom('');setContract('');}} options={data.factories.map(item=>({value:item.id,label:item.name}))}/>
      <PremiumSelect label="Kho xuất vật tư" value={warehouseId} disabled={busy||released} onChange={change(setWarehouse)} options={data.warehouses.map(item=>({value:item.id,label:item.name}))}/>
      <PremiumSelect label="Hạng mục và BOM đã duyệt" value={bomRevisionId} disabled={busy||released} onChange={value=>{change(setBom)(value);const nextRev=data.revisions.find(item=>item.id===value);const matchingInitial=initialContractId&&nextRev&&data.contracts.some(c=>c.id===initialContractId&&c.boqId===nextRev.boqId&&['signed','active'].includes(c.status));setContract(matchingInitial?initialContractId:'');}} options={data.revisions.filter(item=>item.factoryId===factoryId&&item.status==='approved').map(item=>({value:item.id,label:`${item.boqItemName} · ${item.revisionCode}`}))}/>
      <PremiumSelect label="Hợp đồng đã ký" value={contractId} disabled={busy||released} onChange={change(setContract)} options={data.contracts.filter(item=>item.boqId===revision?.boqId&&['signed','active'].includes(item.status)).map(item=>({value:item.id,label:item.contractNumber}))}/>
    </div>}
    {sealSnapshotRequired&&revision&&<section className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-950/30">
      <p className="text-sm font-semibold text-amber-900 dark:text-amber-200">BOQ đã duyệt/khóa nhưng thiếu dấu niêm phong</p>
      <p className="text-xs text-amber-800 dark:text-amber-300">Thao tác này gọi lại RPC khóa BOQ theo quyền hợp đồng và ghi dấu niêm phong vào audit. Không thay đổi dòng hàng hay số liệu BOQ.</p>
      <button type="button" disabled={busy||released} onClick={()=>void sealBoqSnapshot()} className="rounded-lg border border-amber-700 px-4 py-2 text-sm font-semibold text-amber-900 disabled:opacity-40 dark:text-amber-200">Khóa và niêm phong BOQ</button>
    </section>}
    {gate&&!gate.gateMet&&gate.canSubmit&&openException?.status!=='pending'&&<section className="space-y-2 rounded-xl border border-amber-200 p-4 dark:border-amber-800">
      <label htmlFor="payment-gate-reason" className="text-sm font-semibold">Lý do xin ngoại lệ thanh toán</label>
      <textarea id="payment-gate-reason" value={reason} onChange={event=>setReason(event.target.value)} maxLength={2000} rows={3} className="w-full rounded-lg border border-slate-300 p-2 text-sm dark:border-slate-700 dark:bg-slate-950" placeholder="Ghi rõ lý do kinh doanh và căn cứ chấp thuận của người có thẩm quyền…" />
      <button type="button" disabled={busy||reason.trim().length<10} onClick={()=>void postGate({action:'request_exception',projectId,contractId,bomRevisionId,factoryId,warehouseId,reason})} className="rounded-lg border border-amber-600 px-4 py-2 text-sm font-semibold text-amber-800 disabled:opacity-40">Gửi yêu cầu duyệt ngoại lệ</button>
    </section>}
    {canDecideOpen&&<section className="space-y-3 rounded-xl border border-emerald-200 p-4 dark:border-emerald-800">
      <p className="text-sm font-semibold">Duyệt yêu cầu ngoại lệ</p><p className="text-xs text-slate-500">Chỉ bỏ qua ngưỡng thanh toán cho đúng hợp đồng/BOM/xưởng/kho này. Các điều kiện nghiệp vụ khác vẫn giữ nguyên.</p>
      <textarea aria-label="Ghi chú quyết định" value={decisionNote} onChange={event=>setDecisionNote(event.target.value)} maxLength={2000} rows={2} className="w-full rounded-lg border border-slate-300 p-2 text-sm dark:border-slate-700 dark:bg-slate-950" placeholder="Ghi căn cứ quyết định (bắt buộc nếu từ chối)…" />
      <div className="flex gap-2"><button type="button" disabled={busy} onClick={()=>void postGate({action:'decide_exception',exceptionId:openException?.id,decision:'approved',note:decisionNote})} className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40">Duyệt ngoại lệ</button><button type="button" disabled={busy||decisionNote.trim().length<5} onClick={()=>void postGate({action:'decide_exception',exceptionId:openException?.id,decision:'rejected',note:decisionNote})} className="rounded-lg border border-rose-500 px-4 py-2 text-sm font-semibold text-rose-700 disabled:opacity-40">Từ chối</button></div>
    </section>}
    <div className="flex justify-end gap-3"><button type="button" disabled={busy} onClick={onClose} className="rounded-lg border border-slate-300 px-4 py-2">Đóng</button><button type="button" disabled={busy||released||sourceEvidenceBlocked||!data?.canRelease||!paymentEligible||!revision||!factoryId||!warehouseId||!contractId} title={sourceEvidenceBlocked?'Khắc phục điều kiện thiết kế, BOM hoặc phụ lục đang hiển thị chưa đạt.':!paymentEligible?'Chưa đạt điều kiện thu hoặc chưa có ngoại lệ đã duyệt.':undefined} onClick={()=>void release()} className="rounded-lg bg-emerald-700 px-4 py-2 text-white disabled:opacity-40">{busy?'Đang xử lý…':'Phát lệnh'}</button></div>
  </section></div>;
}
