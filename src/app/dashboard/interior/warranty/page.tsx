'use client';

import React, { useCallback, useState, useEffect } from 'react';
import Link from 'next/link';
import InteriorUserBar from '@/components/interior/InteriorUserBar';
import { ResilientImage } from '@/components/interior/ResilientImage';
import { useSearchParams } from 'next/navigation';
import {
  ShieldCheck,
  AlertTriangle,
  RotateCw,
  Bell,
  LayoutGrid,
  Home,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Search,
  Calendar,
  FileText,
  CheckCircle2,
  Clock,
  Headset,
  DollarSign,
  MoreHorizontal,
  Wrench,
  Star,
  Info,
  ExternalLink,
  X,
  FileCheck2,
  UserCheck,
} from 'lucide-react';
import {
  WarrantyOverviewResponse,
  WarrantyCertificateRow,
} from '@/products/bella-interior/domain/warranty-overview.types';
import OperationalAuditTrailCard from '@/components/interior/OperationalAuditTrailCard';
import { computeOperationalLeadTime, type OperationalStatusHistoryEntry } from '@/products/bella-interior/lib/operational-audit-trail';
import { toWarrantyTicketUpdateStatus } from '@/products/bella-interior/lib/warranty-ticket-status';

// ─── Ticket form state ────────────────────────────────────────────────────────

interface TicketFormState {
  certificateId: string;
  issueCategory: 'structural' | 'finishing' | 'mechanical' | 'electrical';
  priority: 'urgent' | 'high' | 'medium' | 'low';
  description: string;
  reportedByClientContact: string;
}

interface WarrantyTicketItem {
  id: string;
  tenantId: string;
  warrantyId: string;
  projectId: string;
  ticketNumber: string;
  roomZoneName: string;
  itemName: string;
  issueCategory: 'structural' | 'finishing' | 'mechanical' | 'electrical';
  description: string;
  priority: 'urgent' | 'high' | 'medium' | 'low';
  status: 'open' | 'submitted' | 'assigned' | 'in_progress' | 'resolved' | 'closed';
  assignedTechnician: string | null;
  scheduledFixDate: string | null;
  resolvedDate: string | null;
  resolutionDetails: string | null;
  supplierChargebackEligible: boolean;
  reportedByClientContact: string;
  createdAt: string;
}

interface TicketUpdateFormState {
  status: 'submitted' | 'assigned' | 'in_progress' | 'resolved' | 'closed';
  assignedTechnician: string;
  scheduledFixDate: string;
  resolutionDetails: string;
  supplierChargebackEligible: boolean;
}

const DEFAULT_TICKET_FORM: TicketFormState = {
  certificateId: '',
  issueCategory: 'finishing',
  priority: 'medium',
  description: '',
  reportedByClientContact: '',
};

export default function WarrantyDashboardPage() {
  const searchParams = useSearchParams();
  const initialProjectId = searchParams.get('projectId') || 'all';
  const [data, setData] = useState<WarrantyOverviewResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [projects, setProjects] = useState<Array<{ id: string; code: string; name: string }>>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>(initialProjectId);
  const [activeTab, setActiveTab] = useState<'certificates' | 'tickets'>('certificates');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedProjectFilter, setSelectedProjectFilter] = useState<string>('all');
  const [selectedClientFilter, setSelectedClientFilter] = useState<string>('all');
  const [selectedStatusFilter, setSelectedStatusFilter] = useState<string>('all');

  // Modals
  const [selectedCertificate, setSelectedCertificate] = useState<WarrantyCertificateRow | null>(null);
  const [issueTermsSummary, setIssueTermsSummary] = useState<string>('');
  const [issueWoodworkMonths, setIssueWoodworkMonths] = useState<number>(24);
  const [issueHardwareMonths, setIssueHardwareMonths] = useState<number>(60);
  const [issueStoneMonths, setIssueStoneMonths] = useState<number>(120);
  const [issueTermsConfirmed, setIssueTermsConfirmed] = useState<boolean>(false);
  const [issuingCertificate, setIssuingCertificate] = useState<boolean>(false);
  const [issueError, setIssueError] = useState<string | null>(null);
  const [tickets, setTickets] = useState<WarrantyTicketItem[]>([]);
  const [ticketsLoading, setTicketsLoading] = useState<boolean>(false);
  const [editingTicket, setEditingTicket] = useState<WarrantyTicketItem | null>(null);
  const [ticketUpdateForm, setTicketUpdateForm] = useState<TicketUpdateFormState>({
    status: 'submitted',
    assignedTechnician: '',
    scheduledFixDate: '',
    resolutionDetails: '',
    supplierChargebackEligible: false,
  });
  const [ticketUpdateSubmitting, setTicketUpdateSubmitting] = useState<boolean>(false);
  const [isNewTicketModalOpen, setIsNewTicketModalOpen] = useState<boolean>(false);
  const [ticketForm, setTicketForm] = useState<TicketFormState>(DEFAULT_TICKET_FORM);
  const [ticketSubmitting, setTicketSubmitting] = useState<boolean>(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const fetchProjects = useCallback(async () => {
    try {
      const res = await fetch('/api/interior/projects', { cache: 'no-store' });
      if (!res.ok) return;
      const json = (await res.json()) as {
        success?: boolean;
        data?: { projects?: Array<{ id?: string; code?: string; name?: string }> };
      };
      if (json.success && Array.isArray(json.data?.projects)) {
        setProjects(
          json.data.projects
            .filter((p): p is { id: string; code?: string; name?: string } => Boolean(p.id))
            .map((p) => ({
              id: p.id,
              code: p.code || '',
              name: p.name || p.code || p.id,
            })),
        );
      }
    } catch {
      // Optional project selector list; overview still loads without it
    }
  }, []);

  const openCertificateModal = useCallback((cert: WarrantyCertificateRow) => {
    setSelectedCertificate(cert);
    setIssueTermsSummary(cert.coverage || '');
    setIssueWoodworkMonths(cert.woodworkWarrantyMonths ?? 24);
    setIssueHardwareMonths(cert.hardwareWarrantyMonths ?? 60);
    setIssueStoneMonths(cert.stoneWarrantyMonths ?? 120);
    setIssueTermsConfirmed(false);
    setIssueError(null);
  }, []);

  const fetchOverview = useCallback(async (projectId?: string): Promise<WarrantyOverviewResponse | null> => {
    try {
      setLoading(true);
      const effectiveParam = projectId && projectId !== 'all' ? `?projectId=${encodeURIComponent(projectId)}` : '';
      const url = `/api/interior/warranty/analytics${effectiveParam}`;
      const res = await fetch(url, { cache: 'no-store' });
      const json = await res.json() as { success?: boolean; data?: { overview?: WarrantyOverviewResponse } };
      if (json.success && json.data?.overview) {
        setData(json.data.overview);
        return json.data.overview;
      } else {
        setData(null);
        return null;
      }
    } catch (err) {
      setData(null);
      console.error('Failed to fetch warranty overview:', err);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchTickets = useCallback(async (projectId?: string) => {
    try {
      setTicketsLoading(true);
      const query = projectId && projectId !== 'all'
        ? `&projectId=${encodeURIComponent(projectId)}`
        : '';
      const res = await fetch(`/api/interior/delivery/warranty?type=tickets${query}`, { cache: 'no-store' });
      if (!res.ok) {
        setTickets([]);
        return;
      }
      const json = (await res.json()) as {
        success?: boolean;
        data?: { tickets?: WarrantyTicketItem[] };
      };
      setTickets(json.success && Array.isArray(json.data?.tickets) ? json.data.tickets : []);
    } catch {
      setTickets([]);
    } finally {
      setTicketsLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchProjects();
  }, [fetchProjects]);

  useEffect(() => {
    void fetchOverview(selectedProjectId);
    void fetchTickets(selectedProjectId);
  }, [fetchOverview, fetchTickets, selectedProjectId]);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3500);
  };

  const handleIssueWarrantyCertificate = useCallback(async () => {
    if (!selectedCertificate?.id) {
      setIssueError('Không xác định được mã định danh chứng thư bảo hành.');
      return;
    }
    if (selectedCertificate.issuanceReadiness && !selectedCertificate.issuanceReadiness.isReadyToIssue) {
      setIssueError(selectedCertificate.issuanceReadiness.summaryMessage);
      return;
    }
    const trimmedSummary = issueTermsSummary.trim();
    if (!trimmedSummary) {
      setIssueError('Vui lòng nhập nội dung điều khoản & phạm vi bảo hành trước khi phát hành.');
      return;
    }
    if (!issueTermsConfirmed) {
      setIssueError('Vui lòng tích chọn xác nhận điều khoản bảo hành trước khi phát hành.');
      return;
    }

    setIssuingCertificate(true);
    setIssueError(null);
    try {
      const res = await fetch('/api/interior/warranty/issue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          certificateId: selectedCertificate.id,
          warrantySnapshot: {
            termsConfirmed: true,
            termsSummary: trimmedSummary,
            woodworkWarrantyMonths: Math.max(1, Math.min(240, Math.round(issueWoodworkMonths || 24))),
            hardwareWarrantyMonths: Math.max(1, Math.min(240, Math.round(issueHardwareMonths || 60))),
            stoneWarrantyMonths: Math.max(1, Math.min(240, Math.round(issueStoneMonths || 120))),
            confirmedAt: new Date().toISOString(),
          },
        }),
      });
      const json = (await res.json()) as {
        success?: boolean;
        error?: string;
        message?: string;
        data?: { certificateNumber?: string };
      };
      if (!res.ok || !json.success) {
        if (res.status === 403 || json.error === 'INTERIOR_PERMISSION_DENIED') {
          setIssueError('Tài khoản hiện tại chưa được cấp quyền phát hành chứng thư bảo hành (interior:warranty:issue).');
        } else {
          setIssueError(json.message || 'Không thể phát hành chứng thư bảo hành. Vui lòng kiểm tra lại các điều kiện bắt buộc.');
        }
        return;
      }

      const refreshed = await fetchOverview(selectedProjectId);
      const updatedCert = refreshed?.certificates.find(
        (item) => (item.id && item.id === selectedCertificate.id) || item.certificateNo === selectedCertificate.certificateNo,
      );
      if (updatedCert) {
        setSelectedCertificate(updatedCert);
      } else {
        setSelectedCertificate(null);
      }
      setIssueTermsConfirmed(false);
      showToast(`Đã xác nhận điều khoản và phát hành chứng thư ${json.data?.certificateNumber ?? selectedCertificate.certificateNo} thành công.`);
    } catch {
      setIssueError('Lỗi kết nối khi gửi yêu cầu phát hành chứng thư bảo hành.');
    } finally {
      setIssuingCertificate(false);
    }
  }, [
    selectedCertificate,
    issueTermsSummary,
    issueTermsConfirmed,
    issueWoodworkMonths,
    issueHardwareMonths,
    issueStoneMonths,
    fetchOverview,
    selectedProjectId,
  ]);

  const handleSubmitWarrantyTicket = useCallback(async () => {
    const matchedCert = data?.certificates.find(
      (c) => (c.id && c.id === ticketForm.certificateId) || c.certificateNo === ticketForm.certificateId,
    );
    const matchedProject = matchedCert
      ? projects.find(
        (p) => p.id === matchedCert.projectId
          || p.name === matchedCert.project
          || `${p.name} (${p.code})` === matchedCert.project,
      )
      : undefined;
    const warrantyUuid = matchedCert?.id ?? '';
    const targetProjectId = matchedCert?.projectId
      ?? (selectedProjectId !== 'all' ? selectedProjectId : (matchedProject?.id ?? ''));
    if (!targetProjectId || !warrantyUuid || !ticketForm.description.trim()) {
      showToast('Vui lòng chọn dự án và chứng thư bảo hành hợp lệ trước khi tạo phiếu.');
      return;
    }
    setTicketSubmitting(true);
    try {
      const res = await fetch('/api/interior/delivery/warranty', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          warrantyId: warrantyUuid,
          projectId: targetProjectId,
          issueCategory: ticketForm.issueCategory,
          priority: ticketForm.priority,
          description: ticketForm.description.trim(),
          reportedByClientContact: ticketForm.reportedByClientContact.trim() || undefined,
        }),
      });
      const json = await res.json() as { success?: boolean; data?: { ticketNumber?: string } };
      if (json.success) {
        setIsNewTicketModalOpen(false);
        setTicketForm(DEFAULT_TICKET_FORM);
        setActiveTab('tickets');
        showToast(`Phiếu dịch vụ ${json.data?.ticketNumber ?? ''} đã được tạo thành công.`);
        void fetchOverview(selectedProjectId);
        void fetchTickets(selectedProjectId);
      } else {
        showToast('Không thể tạo phiếu. Vui lòng kiểm tra chứng thư và thử lại.');
      }
    } catch {
      showToast('Lỗi kết nối khi gửi phiếu dịch vụ.');
    } finally {
      setTicketSubmitting(false);
    }
  }, [selectedProjectId, ticketForm, fetchOverview, fetchTickets, data, projects]);

  const handleUpdateWarrantyTicket = useCallback(async () => {
    if (!editingTicket) return;
    if ((ticketUpdateForm.status === 'resolved' || ticketUpdateForm.status === 'closed')
      && !ticketUpdateForm.resolutionDetails.trim()) {
      showToast('Vui lòng nhập nội dung xử lý trước khi hoàn tất hoặc đóng phiếu.');
      return;
    }
    setTicketUpdateSubmitting(true);
    try {
      const res = await fetch('/api/interior/delivery/warranty', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ticketId: editingTicket.id,
          projectId: editingTicket.projectId,
          status: ticketUpdateForm.status,
          assignedTechnician: ticketUpdateForm.assignedTechnician.trim() || null,
          scheduledFixDate: ticketUpdateForm.scheduledFixDate || null,
          resolutionDetails: ticketUpdateForm.resolutionDetails.trim() || null,
          supplierChargebackEligible: ticketUpdateForm.supplierChargebackEligible,
        }),
      });
      const json = (await res.json()) as { success?: boolean; error?: string; reason?: string };
      if (res.ok && json.success) {
        setEditingTicket(null);
        showToast(`Đã cập nhật trạng thái phiếu ${editingTicket.ticketNumber || editingTicket.id}.`);
        void fetchOverview(selectedProjectId);
        void fetchTickets(selectedProjectId);
      } else {
        showToast(json.reason === 'WARRANTY_CLOSE_PERMISSION_REQUIRED'
          ? 'Tài khoản chưa có quyền đóng phiếu bảo hành (interior:warranty:close).'
          : 'Không thể cập nhật phiếu bảo hành. Vui lòng kiểm tra quyền và dữ liệu.');
      }
    } catch {
      showToast('Lỗi kết nối khi cập nhật phiếu bảo hành.');
    } finally {
      setTicketUpdateSubmitting(false);
    }
  }, [editingTicket, ticketUpdateForm, fetchOverview, fetchTickets, selectedProjectId]);

  if (loading && !data) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex flex-col items-center justify-center space-y-4">
        <RotateCw className="w-8 h-8 text-emerald-600 animate-spin" />
        <p className="text-sm font-medium text-slate-600">Đang tải dữ liệu Bảo hành &amp; Chăm sóc sau bàn giao...</p>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="p-8 text-center bg-[#F8FAFC]">
        <p className="text-red-500 font-medium">Không thể tải dữ liệu bảo hành.</p>
        <button
          onClick={() => fetchOverview(selectedProjectId ?? undefined)}
          className="mt-4 px-4 py-2 bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 text-sm font-medium"
        >
          Thử lại
        </button>
      </div>
    );
  }

  // Filter certificates purely on presentation level based on search/status
  const displayedCertificates = data.certificates.filter((cert) => {
    if (searchQuery.trim() !== '') {
      const q = searchQuery.toLowerCase();
      const match =
        cert.certificateNo.toLowerCase().includes(q) ||
        cert.project.toLowerCase().includes(q) ||
        cert.client.toLowerCase().includes(q) ||
        cert.coverage.toLowerCase().includes(q);
      if (!match) return false;
    }
    if (selectedStatusFilter !== 'all' && cert.status !== selectedStatusFilter) {
      return false;
    }
    if (selectedProjectFilter !== 'all' && cert.project !== selectedProjectFilter) {
      return false;
    }
    if (selectedClientFilter !== 'all' && cert.client !== selectedClientFilter) {
      return false;
    }
    return true;
  });

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-800 font-sans p-4 sm:p-6 space-y-6">
      {/* ─── TOAST NOTIFICATION ────────────────────────────────────────── */}
      {toastMessage && (
        <div className="fixed bottom-6 right-6 z-50 bg-slate-900 text-white px-5 py-3 rounded-xl shadow-xl flex items-center space-x-3 text-sm animate-fade-in border border-slate-700">
          <CheckCircle2 className="w-5 h-5 text-emerald-400" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* ─── TOP HEADER BAR ────────────────────────────────────────────── */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5 sm:gap-3 pb-1">
        {/* Left: Home + Full-width Project Selector + Refresh */}
        <div className="flex items-center gap-2 min-w-0 w-full md:w-auto">
          <Link
            href="/dashboard/interior"
            title="Quay lại Tổng quan"
            aria-label="Quay lại Tổng quan"
            className="w-9 h-9 flex items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 shadow-2xs transition shrink-0"
          >
            <Home className="w-4 h-4" />
          </Link>

          <div className="flex items-center gap-2 px-3 py-1.5 bg-white border border-slate-200 rounded-xl shadow-2xs hover:border-slate-300 transition min-w-0 flex-1 md:flex-initial md:min-w-[260px]">
            <div className="w-6 h-6 rounded-md overflow-hidden bg-emerald-50 flex-shrink-0 flex items-center justify-center">
              <ResilientImage
                src={data.project.thumbnailUrl}
                alt={data.project.name}
                className="w-full h-full object-cover"
                fallback={<FileText className="h-3.5 w-3.5 text-emerald-600" />}
              />
            </div>
            <select
              value={selectedProjectId}
              onChange={(e) => setSelectedProjectId(e.target.value)}
              aria-label="Chọn dự án bảo hành"
              className="w-full min-w-0 bg-transparent text-xs sm:text-sm font-semibold text-slate-800 focus:outline-none cursor-pointer pr-2 truncate"
            >
              <option value="all">Tất cả dự án (Tổng quan)</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}{p.code ? ` (${p.code})` : ''}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={() => {
              void fetchOverview(selectedProjectId ?? undefined);
            }}
            title="Làm mới"
            aria-label="Làm mới dữ liệu bảo hành"
            className="h-9 px-2.5 sm:px-3.5 flex items-center justify-center gap-1.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 hover:bg-slate-50 shadow-2xs transition whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCw className="w-3.5 h-3.5 text-slate-500" />
            <span className="hidden sm:inline">Làm mới</span>
          </button>
        </div>

        {/* Right: User Bar */}
        <div className="flex items-center justify-end w-full md:w-auto">
          <InteriorUserBar />
        </div>
      </div>

      {/* ─── PAGE TITLE & EXPIRY ALERT ─────────────────────────────────── */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        {/* Title */}
        <div className="flex items-start space-x-3.5">
          <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center flex-shrink-0 shadow-sm mt-0.5">
            <ShieldCheck className="w-6 h-6 text-white" />
          </div>
          <div className="min-w-0">
            <h1 className="text-xl md:text-2xl font-bold text-slate-900 tracking-tight">
              Warranty &amp; Aftercare
            </h1>
            <p className="text-xs md:text-sm text-slate-500 mt-0.5 max-w-2xl">
              Manage warranty certificates, track service tickets, and coordinate aftercare for completed interior projects.
            </p>
          </div>
        </div>

        {/* Expiry Alert Card (Right) */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 px-4 py-2.5 bg-amber-50 border border-amber-200/90 rounded-xl text-xs md:text-sm shadow-xs max-w-md">
          <div className="flex items-center space-x-2.5 text-amber-900 font-medium">
            <AlertTriangle className="w-4 h-4 text-amber-600 flex-shrink-0" />
            <span>{data.expiryAlert.message}</span>
          </div>
          <button
            onClick={() => {
              setSelectedStatusFilter('expiring_soon');
              showToast('Đang lọc các chứng thư sắp hết hạn (≤ 90 ngày)');
            }}
            className="text-amber-800 hover:text-amber-950 font-semibold whitespace-nowrap hover:underline flex items-center text-xs"
          >
            {data.expiryAlert.linkText}
          </button>
        </div>
      </div>

      {/* ─── 6 KPI CARDS ROW ───────────────────────────────────────────── */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3.5">
        {/* 1. Tổng Chứng Thư */}
        <div className="bg-white p-4 rounded-xl border border-slate-200/80 shadow-xs flex flex-col justify-between hover:shadow-sm transition">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-semibold text-slate-600">{data.kpis.totalCertificates.label}</span>
            <div className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <FileText className="w-4 h-4" />
            </div>
          </div>
          <div className="flex items-baseline space-x-2">
            <span className="text-2xl font-bold text-slate-900">{data.kpis.totalCertificates.formattedValue}</span>
            <span className={`text-xs ${data.kpis.totalCertificates.subLabelClass}`}>
              {data.kpis.totalCertificates.subLabel}
            </span>
          </div>
        </div>

        {/* 2. Đang Hiệu Lực */}
        <div className="bg-white p-4 rounded-xl border border-slate-200/80 shadow-xs flex flex-col justify-between hover:shadow-sm transition">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-semibold text-slate-600">{data.kpis.activeCertificates.label}</span>
            <div className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <CheckCircle2 className="w-4 h-4" />
            </div>
          </div>
          <div className="flex items-center justify-between">
            <div className="flex items-baseline space-x-2">
              <span className="text-2xl font-bold text-slate-900">{data.kpis.activeCertificates.formattedValue}</span>
              <span className={`text-xs ${data.kpis.activeCertificates.subLabelClass}`}>
                {data.kpis.activeCertificates.subLabel}
              </span>
            </div>
            {/* Donut ring preview */}
            <div className="relative w-6 h-6 flex items-center justify-center">
              <svg className="w-6 h-6 transform -rotate-90">
                <circle cx="12" cy="12" r="9" stroke="#E2E8F0" strokeWidth="3" fill="transparent" />
                <circle
                  cx="12"
                  cy="12"
                  r="9"
                  stroke="#10B981"
                  strokeWidth="3"
                  strokeDasharray={56.5}
                  strokeDashoffset={56.5 * (1 - (data.kpis.activeCertificates.percentage || 91.7) / 100)}
                  fill="transparent"
                  strokeLinecap="round"
                />
              </svg>
            </div>
          </div>
        </div>

        {/* 3. Sắp Hết Hạn (≤ 90 ngày) */}
        <div className="bg-white p-4 rounded-xl border border-slate-200/80 shadow-xs flex flex-col justify-between hover:shadow-sm transition">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-semibold text-slate-600">{data.kpis.expiringCertificates.label}</span>
            <div className="w-8 h-8 rounded-lg bg-amber-50 text-amber-500 flex items-center justify-center">
              <Clock className="w-4 h-4" />
            </div>
          </div>
          <div className="flex items-center justify-between">
            <div className="flex items-baseline space-x-2">
              <span className="text-2xl font-bold text-slate-900">{data.kpis.expiringCertificates.formattedValue}</span>
              <span className={`text-xs ${data.kpis.expiringCertificates.subLabelClass}`}>
                {data.kpis.expiringCertificates.subLabel}
              </span>
            </div>
            <div className="w-5 h-5 rounded-full border border-amber-300 text-amber-500 flex items-center justify-center text-[10px]">
              L
            </div>
          </div>
        </div>

        {/* 4. Đã Hết Hạn */}
        <div className="bg-white p-4 rounded-xl border border-slate-200/80 shadow-xs flex flex-col justify-between hover:shadow-sm transition">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-semibold text-slate-600">{data.kpis.expiredCertificates.label}</span>
            <div className="w-8 h-8 rounded-lg bg-slate-50 text-slate-500 flex items-center justify-center">
              <Clock className="w-4 h-4" />
            </div>
          </div>
          <div className="flex items-center justify-between">
            <div className="flex items-baseline space-x-2">
              <span className="text-2xl font-bold text-slate-900">{data.kpis.expiredCertificates.formattedValue}</span>
              <span className={`text-xs ${data.kpis.expiredCertificates.subLabelClass}`}>
                {data.kpis.expiredCertificates.subLabel}
              </span>
            </div>
            <Calendar className="w-4 h-4 text-slate-400" />
          </div>
        </div>

        {/* 5. Ticket Đang Mở */}
        <div className="bg-white p-4 rounded-xl border border-slate-200/80 shadow-xs flex flex-col justify-between hover:shadow-sm transition">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-semibold text-slate-600">{data.kpis.openTickets.label}</span>
            <div className="w-8 h-8 rounded-lg bg-sky-50 text-sky-600 flex items-center justify-center">
              <Headset className="w-4 h-4" />
            </div>
          </div>
          <div className="flex items-center justify-between">
            <div className="flex items-baseline space-x-2">
              <span className="text-2xl font-bold text-slate-900">{data.kpis.openTickets.formattedValue}</span>
              <span className={`text-xs ${data.kpis.openTickets.subLabelClass}`}>
                {data.kpis.openTickets.subLabel}
              </span>
            </div>
            <Headset className="w-4 h-4 text-sky-300" />
          </div>
        </div>

        {/* 6. Chi Phí Bảo Hành */}
        <div className="bg-white p-4 rounded-xl border border-slate-200/80 shadow-xs flex flex-col justify-between hover:shadow-sm transition">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-semibold text-slate-600">{data.kpis.warrantyCost.label}</span>
            <div className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <DollarSign className="w-4 h-4 font-bold" />
            </div>
          </div>
          <div className="flex items-end justify-between">
            <span className="text-2xl font-bold text-slate-900">{data.kpis.warrantyCost.formattedValue}</span>
            {/* Sparkline mini bars */}
            <div className="flex items-end space-x-1 h-6 pb-0.5">
              <div className="w-1.5 h-3 bg-emerald-200 rounded-xs" />
              <div className="w-1.5 h-5 bg-emerald-400 rounded-xs" />
              <div className="w-1.5 h-6 bg-emerald-500 rounded-xs" />
              <div className="w-1.5 h-4 bg-emerald-300 rounded-xs" />
            </div>
          </div>
        </div>
      </div>

      {/* ─── TABS & CONTROLS ───────────────────────────────────────────── */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 overflow-x-auto [scrollbar-width:none] w-full sm:w-auto">
          <button
            type="button"
            onClick={() => setActiveTab('certificates')}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 transition cursor-pointer ${
              activeTab === 'certificates'
                ? 'bg-[#064E3B] text-white shadow-sm'
                : 'bg-white text-slate-700 hover:bg-slate-50 border border-slate-200'
            }`}
          >
            <ShieldCheck className="w-4 h-4 shrink-0" />
            <span>Chứng Thư Bảo Hành</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('tickets')}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 transition cursor-pointer ${
              activeTab === 'tickets'
                ? 'bg-[#064E3B] text-white shadow-sm'
                : 'bg-white text-slate-700 hover:bg-slate-50 border border-slate-200'
            }`}
          >
            <Headset className={`w-4 h-4 shrink-0 ${activeTab === 'tickets' ? 'text-white' : 'text-slate-500'}`} />
            <span>Phiếu Dịch Vụ ({tickets.length})</span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => setIsNewTicketModalOpen(true)}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-semibold bg-sky-600 hover:bg-sky-700 text-white shadow-xs transition whitespace-nowrap shrink-0 w-full sm:w-auto cursor-pointer"
        >
          <Headset className="w-3.5 h-3.5 shrink-0" />
          <span>+ Tạo Phiếu Dịch Vụ</span>
        </button>
      </div>

      {/* ─── FILTERS & SEARCH BAR ──────────────────────────────────────── */}
      <div className="flex flex-wrap items-center gap-3 bg-white p-3 rounded-xl border border-slate-200/80 shadow-xs">
        {/* Search Input */}
        <div className="relative flex-1 min-w-[240px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Tìm kiếm chứng thư, dự án, khách hàng..."
            className="w-full pl-9 pr-4 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs md:text-sm text-slate-800 placeholder-slate-400 focus:outline-hidden focus:ring-1 focus:ring-emerald-500"
          />
        </div>

        {/* Project Filter */}
        <select
          value={selectedProjectFilter}
          onChange={(e) => setSelectedProjectFilter(e.target.value)}
          className="w-full sm:w-auto sm:max-w-[220px] max-w-full truncate px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-700 hover:border-slate-300 focus:outline-hidden cursor-pointer"
        >
          <option value="all">Tất cả dự án</option>
          {data.filterOptions.projects.filter((p) => p !== 'Tất cả dự án').map((p) => (
            <option key={p} value={p}>{p}</option>
          ))}
        </select>

        {/* Client Filter */}
        <select
          value={selectedClientFilter}
          onChange={(e) => setSelectedClientFilter(e.target.value)}
          className="w-full sm:w-auto sm:max-w-[220px] max-w-full truncate px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-700 hover:border-slate-300 focus:outline-hidden cursor-pointer"
        >
          <option value="all">Tất cả khách hàng</option>
          {data.filterOptions.clients.filter((c) => c !== 'Tất cả khách hàng').map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>

        {/* Status Filter */}
        <select
          value={selectedStatusFilter}
          onChange={(e) => setSelectedStatusFilter(e.target.value)}
          className="w-full sm:w-auto max-w-full truncate px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-700 hover:border-slate-300 focus:outline-hidden cursor-pointer"
        >
          {data.filterOptions.statuses.map((s) => (
            <option key={s.value} value={s.value}>{s.label}</option>
          ))}
        </select>

        {/* Date Range Badge */}
        <div className="flex items-center space-x-1.5 px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium text-slate-600">
          <Calendar className="w-3.5 h-3.5 text-slate-400" />
          <span>{data.filterOptions.dateRangeLabel}</span>
        </div>
      </div>

      {/* ─── MAIN CONTENT: TABLE (2/3) + RIGHT COLUMN (1/3) ────────────── */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
        {/* LEFT 2 COLS: CERTIFICATES OR TICKETS TABLE */}
        <div className="lg:col-span-2 min-w-0 bg-white rounded-xl border border-slate-200/80 shadow-xs overflow-hidden flex flex-col justify-between">
          {activeTab === 'tickets' ? (
            <div className="overflow-x-auto">
              {ticketsLoading ? (
                <div className="p-8 text-center text-xs text-slate-500">Đang tải danh sách phiếu dịch vụ bảo hành...</div>
              ) : tickets.length === 0 ? (
                <div className="p-8 text-center space-y-2">
                  <p className="text-sm font-medium text-slate-600">Chưa có phiếu dịch vụ bảo hành nào.</p>
                  <button
                    type="button"
                    onClick={() => setIsNewTicketModalOpen(true)}
                    className="inline-flex items-center px-3.5 py-1.5 rounded-lg bg-sky-600 text-white text-xs font-semibold hover:bg-sky-700"
                  >
                    Tạo phiếu dịch vụ đầu tiên
                  </button>
                </div>
              ) : (
                <table className="w-full text-left text-xs border-collapse min-w-[960px]">
                  <thead className="whitespace-nowrap">
                    <tr className="bg-slate-50/75 border-b border-slate-200 text-slate-500 font-semibold tracking-wider uppercase text-[11px]">
                      <th className="py-3 px-3">Mã Phiếu</th>
                      <th className="py-3 px-3">Nội Dung Sự Cố</th>
                      <th className="py-3 px-3">Ưu Tiên</th>
                      <th className="py-3 px-3">Kỹ Thuật Viên</th>
                      <th className="py-3 px-3">Lịch Hẹn</th>
                      <th className="py-3 px-3">Trạng Thái</th>
                      <th className="py-3 px-3 text-center">Xử Lý</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {tickets.map((t) => (
                      <tr key={t.id} className="hover:bg-slate-50/60 transition">
                        <td className="py-3 px-3 font-mono font-semibold text-slate-800 whitespace-nowrap">
                          {t.ticketNumber || t.id.slice(0, 8)}
                        </td>
                        <td className="py-3 px-3 text-slate-700 max-w-[280px] truncate" title={t.description}>
                          {t.description}
                        </td>
                        <td className="py-3 px-3 uppercase font-semibold text-slate-600 whitespace-nowrap">{t.priority}</td>
                        <td className="py-3 px-3 text-slate-600 whitespace-nowrap">{t.assignedTechnician || 'Chưa phân công'}</td>
                        <td className="py-3 px-3 text-slate-600 whitespace-nowrap">{t.scheduledFixDate || '—'}</td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 text-slate-700">
                            {t.status}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-center whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingTicket(t);
                              setTicketUpdateForm({
                                status: toWarrantyTicketUpdateStatus(t.status),
                                assignedTechnician: t.assignedTechnician || '',
                                scheduledFixDate: t.scheduledFixDate || '',
                                resolutionDetails: t.resolutionDetails || '',
                                supplierChargebackEligible: t.supplierChargebackEligible,
                              });
                            }}
                            className="px-2.5 py-1 rounded-md border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 text-[11px] font-semibold"
                          >
                            Cập nhật
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse min-w-[1100px]">
              <thead className="whitespace-nowrap">
                <tr className="bg-slate-50/75 border-b border-slate-200 text-slate-500 font-semibold tracking-wider uppercase text-[11px] whitespace-nowrap">
                  <th className="py-3 px-3.5 w-10 text-center whitespace-nowrap">#</th>
                  <th className="py-3 px-3 whitespace-nowrap">Mã Chứng Thư</th>
                  <th className="py-3 px-3 whitespace-nowrap">Dự Án</th>
                  <th className="py-3 px-3 whitespace-nowrap">Khách Hàng</th>
                  <th className="py-3 px-3 whitespace-nowrap">Ngày Bàn Giao</th>
                  <th className="py-3 px-3 whitespace-nowrap">Ngày BĐ Bảo Hành</th>
                  <th className="py-3 px-3 whitespace-nowrap">Ngày Hết Hạn</th>
                  <th className="py-3 px-3 whitespace-nowrap">Phạm Vi Bảo Hành</th>
                  <th className="py-3 px-3 whitespace-nowrap">Trạng Thái</th>
                  <th className="py-3 px-3 text-center whitespace-nowrap">Thao Tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 whitespace-nowrap">
                {displayedCertificates.map((cert) => (
                  <tr
                    key={cert.certificateNo}
                    className="hover:bg-slate-50/60 transition group cursor-pointer"
                    onClick={() => openCertificateModal(cert)}
                  >
                    <td className="py-3 px-3.5 text-center font-medium text-slate-400 whitespace-nowrap">{cert.index}</td>
                    <td className="py-3 px-3 font-semibold text-slate-800 whitespace-nowrap">{cert.certificateNo}</td>
                    <td className="py-3 px-3 font-medium text-slate-800 whitespace-nowrap">
                      <div>{cert.project}</div>
                      {cert.projectCode && (
                        <div className="text-[11px] font-normal text-slate-400">{cert.projectCode}</div>
                      )}
                    </td>
                    <td className="py-3 px-3 text-slate-700 whitespace-nowrap">{cert.client}</td>
                    <td className="py-3 px-3 text-slate-600 whitespace-nowrap">{cert.handoverDate}</td>
                    <td className="py-3 px-3 text-slate-600 whitespace-nowrap">{cert.warrantyStartDate}</td>
                    <td className="py-3 px-3 text-slate-600 whitespace-nowrap">{cert.warrantyExpires}</td>
                    <td className="py-3 px-3 text-slate-600 max-w-[260px] truncate" title={cert.coverage}>
                      {cert.coverage}
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <span className={`inline-flex items-center space-x-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium whitespace-nowrap ${cert.statusBadgeClass}`}>
                        <span className={`w-1.5 h-1.5 rounded-full ${cert.statusDotClass}`} />
                        <span>{cert.statusLabel}</span>
                      </span>
                    </td>
                    <td className="py-3 px-3 text-center whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                      {cert.status === 'pending_issuance' ? (
                        <button
                          type="button"
                          onClick={() => openCertificateModal(cert)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold transition border ${
                            cert.issuanceReadiness && !cert.issuanceReadiness.isReadyToIssue
                              ? 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
                              : 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                          }`}
                        >
                          {cert.issuanceReadiness && !cert.issuanceReadiness.isReadyToIssue ? (
                            <>
                              <AlertTriangle className="w-3 h-3" />
                              <span>Thiếu {cert.issuanceReadiness.missingCount} bước</span>
                            </>
                          ) : (
                            <span>Xác nhận &amp; Phát hành</span>
                          )}
                        </button>
                      ) : (
                        <button
                          type="button"
                          title="Xem chi tiết chứng thư"
                          onClick={() => openCertificateModal(cert)}
                          className="w-7 h-7 inline-flex items-center justify-center rounded-md border border-slate-200 text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition"
                        >
                          <MoreHorizontal className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          )}

          {/* Table Footer with Pagination */}
          <div className="p-3.5 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500">
            <span>{data.pagination.displayRange}</span>
            <div className="flex items-center space-x-1">
              <button className="w-7 h-7 flex items-center justify-center rounded-md border border-slate-200 text-slate-400 hover:bg-slate-50">
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <button className="w-7 h-7 flex items-center justify-center rounded-md bg-emerald-600 text-white font-semibold shadow-xs">
                1
              </button>
              <button className="w-7 h-7 flex items-center justify-center rounded-md border border-slate-200 hover:bg-slate-50 text-slate-700">
                2
              </button>
              <button className="w-7 h-7 flex items-center justify-center rounded-md border border-slate-200 hover:bg-slate-50 text-slate-700">
                3
              </button>
              <span className="px-1 text-slate-400">...</span>
              <button className="w-7 h-7 flex items-center justify-center rounded-md border border-slate-200 hover:bg-slate-50 text-slate-700">
                5
              </button>
              <button className="w-7 h-7 flex items-center justify-center rounded-md border border-slate-200 text-slate-600 hover:bg-slate-50">
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* RIGHT 1 COL: BANNER + WARRANTY CALENDAR */}
        <div className="space-y-6">
          {/* Card 1: Reassurance Banner "Bảo hành an tâm" */}
          <div className="relative rounded-xl overflow-hidden border border-emerald-200/80 shadow-xs bg-gradient-to-br from-[#EAF5F0] via-[#E1F3EB] to-[#D1ECE0] flex flex-col justify-between min-h-[170px] p-5">
            <div className="pointer-events-none absolute -right-8 -bottom-8 w-36 h-36 rounded-full bg-emerald-500/12 blur-xl" />
            <div className="pointer-events-none absolute right-4 bottom-4 opacity-15 text-emerald-800">
              <ShieldCheck className="w-20 h-20" />
            </div>
            <div className="relative z-10 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-emerald-900 font-bold text-sm">
                  <div className="w-6 h-6 rounded-full bg-emerald-600 text-white flex items-center justify-center shrink-0">
                    <ShieldCheck className="w-3.5 h-3.5" />
                  </div>
                  <span>{data.reassuranceBanner.title}</span>
                </div>
                <span className="px-2 py-0.5 rounded-full bg-white/80 border border-emerald-200 text-[10px] font-bold text-emerald-800 whitespace-nowrap shrink-0">
                  24 tháng · 24h
                </span>
              </div>
              <p className="text-xs text-slate-700 leading-relaxed font-normal max-w-xs">
                {data.reassuranceBanner.subtitle}
              </p>
              <button
                onClick={() => showToast('Cam kết bảo hành Bella: Bảo hành 24 tháng, cam kết mặt bằng xử lý trong 24h.')}
                className="inline-flex items-center space-x-1.5 px-3.5 py-2 bg-[#064E3B] hover:bg-emerald-950 text-white text-xs font-semibold rounded-lg shadow-sm transition cursor-pointer"
              >
                <span>{data.reassuranceBanner.buttonText}</span>
              </button>
            </div>
          </div>

          {/* Card 2: Warranty Calendar */}
          <div className="bg-white p-5 rounded-xl border border-slate-200/80 shadow-xs">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center space-x-2 text-slate-800 font-bold text-sm">
                <Calendar className="w-4 h-4 text-emerald-600" />
                <span>Lịch Bảo Hành</span>
              </div>
              <button
                onClick={() => showToast('Đang mở toàn bộ lịch bảo hành dự án')}
                className="text-xs text-emerald-600 hover:text-emerald-700 font-medium flex items-center space-x-0.5"
              >
                <span>Xem tất cả</span>
                <ChevronRight className="w-3 h-3" />
              </button>
            </div>

            {/* Month Header */}
            <div className="flex items-center justify-between text-xs font-semibold text-slate-700 mb-3 px-1">
              <button className="p-1 hover:bg-slate-100 rounded text-slate-400 hover:text-slate-600">
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <span>{data.calendar.monthLabel}</span>
              <button className="p-1 hover:bg-slate-100 rounded text-slate-400 hover:text-slate-600">
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Days of week */}
            <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold text-slate-400 mb-2">
              {data.calendar.daysOfWeek.map((d) => (
                <div key={d} className="py-1">{d}</div>
              ))}
            </div>

            {/* Calendar Days */}
            <div className="grid grid-cols-7 gap-1 text-center text-xs">
              {data.calendar.days.map((day, idx) => {
                if (!day) {
                  return <div key={`empty-${idx}`} className="h-7 w-7" />;
                }
                return (
                  <div
                    key={`day-${day.dayNumber}`}
                    title={day.eventDescription || `Ngày ${day.dayNumber}`}
                    onClick={() => {
                      if (day.eventDescription) showToast(`${day.dayNumber}/11/2026: ${day.eventDescription}`);
                    }}
                    className={`h-7 w-7 mx-auto flex flex-col items-center justify-center rounded-full text-[11px] transition cursor-pointer relative ${
                      day.isHighlighted
                        ? 'bg-emerald-600 text-white font-bold shadow-xs'
                        : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <span>{day.dayNumber}</span>
                    {day.hasAmberDot && (
                      <span className="w-1 h-1 rounded-full bg-amber-500 absolute -bottom-1" />
                    )}
                    {day.hasRedDot && (
                      <span className="w-1 h-1 rounded-full bg-red-500 absolute -bottom-1" />
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* ─── BOTTOM SECTION: ROADMAP (2/3) + RECENT ACTIVITIES (1/3) ─────── */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
        {/* LEFT 2 COLS: QUY TRÌNH QUẢN LÝ BẢO HÀNH (5 STAGES) */}
        <div className="lg:col-span-2 min-w-0 bg-white p-4 sm:p-5 rounded-xl border border-slate-200/80 shadow-xs">
          <div className="flex items-center space-x-2 text-slate-800 font-bold text-sm mb-4 sm:mb-6">
            <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>Quy trình Quản lý Bảo hành</span>
            <Info className="w-3.5 h-3.5 text-slate-400 cursor-pointer shrink-0" />
          </div>

          {/* Mobile Vertical Timeline (< sm) */}
          <div className="sm:hidden relative space-y-3 pl-2">
            <div className="absolute left-[23px] top-4 bottom-4 w-0.5 bg-emerald-200" />
            {data.roadmap.map((step) => {
              const renderStepIcon = (name: string) => {
                switch (name) {
                  case 'file-text':
                    return <FileText className="w-4 h-4" />;
                  case 'headset':
                    return <Headset className="w-4 h-4" />;
                  case 'wrench':
                    return <Wrench className="w-4 h-4" />;
                  case 'check-circle':
                    return <CheckCircle2 className="w-4 h-4" />;
                  case 'star':
                    return <Star className="w-4 h-4" />;
                  default:
                    return <CheckCircle2 className="w-4 h-4" />;
                }
              };

              return (
                <div key={`mobile-step-${step.stepNumber}`} className="relative z-10 flex items-center gap-3">
                  <div className="w-8 h-8 rounded-full bg-emerald-600 text-white flex items-center justify-center shadow-xs shrink-0">
                    {renderStepIcon(step.iconName)}
                  </div>
                  <div className="flex-1 rounded-xl bg-slate-50/80 border border-slate-100 px-3 py-2">
                    <span className="text-xs font-semibold text-slate-800 leading-snug block">
                      {step.title}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop Horizontal Stepper (sm+) */}
          <div className="hidden sm:flex relative items-start justify-between px-4 md:px-8">
            {/* Connecting green line across steps */}
            <div className="absolute left-10 right-10 top-5 h-0.5 bg-emerald-500 -z-0" />

            {data.roadmap.map((step) => {
              const renderStepIcon = (name: string) => {
                switch (name) {
                  case 'file-text':
                    return <FileText className="w-4 h-4" />;
                  case 'headset':
                    return <Headset className="w-4 h-4" />;
                  case 'wrench':
                    return <Wrench className="w-4 h-4" />;
                  case 'check-circle':
                    return <CheckCircle2 className="w-4 h-4" />;
                  case 'star':
                    return <Star className="w-4 h-4" />;
                  default:
                    return <CheckCircle2 className="w-4 h-4" />;
                }
              };

              return (
                <div key={step.stepNumber} className="relative z-10 flex flex-col items-center text-center w-24">
                  <div className="w-10 h-10 rounded-full bg-emerald-600 text-white flex items-center justify-center shadow-xs mb-2 shrink-0">
                    {renderStepIcon(step.iconName)}
                  </div>
                  <span className="text-xs font-semibold text-slate-800 leading-tight">
                    {step.title}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* RIGHT 1 COL: HOẠT ĐỘNG GẦN ĐÂY */}
        <div className="bg-white p-5 rounded-xl border border-slate-200/80 shadow-xs">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center space-x-2 text-slate-800 font-bold text-sm">
              <Clock className="w-4 h-4 text-emerald-600" />
              <span>Hoạt động gần đây</span>
            </div>
            <button
              onClick={() => showToast('Đang tải toàn bộ nhật ký bảo hành')}
              className="text-xs text-emerald-600 hover:text-emerald-700 font-medium flex items-center space-x-0.5"
            >
              <span>Xem tất cả</span>
              <ChevronRight className="w-3 h-3" />
            </button>
          </div>

          <div className="space-y-3.5">
            {data.recentActivities.map((act) => (
              <div key={act.id} className="flex items-start justify-between space-x-3 text-xs">
                <div className="flex items-start space-x-2.5">
                  {act.iconName === 'check-circle' ? (
                    <div className="w-5 h-5 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center flex-shrink-0 mt-0.5">
                      <CheckCircle2 className="w-3 h-3" />
                    </div>
                  ) : (
                    <div className="w-5 h-5 rounded-full bg-amber-100 text-amber-600 flex items-center justify-center flex-shrink-0 mt-0.5">
                      <Calendar className="w-3 h-3" />
                    </div>
                  )}
                  <p className="text-slate-800 font-medium leading-relaxed">
                    {act.title}
                  </p>
                </div>
                <span className="text-[11px] text-slate-400 whitespace-nowrap flex-shrink-0 ml-2">
                  {act.timeAgo}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* ─── MODAL: CERTIFICATE DETAIL ─────────────────────────────────── */}
      {selectedCertificate && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 shadow-2xl border border-slate-100 space-y-5 animate-scale-up">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center space-x-3">
                <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
                  <FileCheck2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">Chi Tiết Chứng Thư Bảo Hành</h3>
                  <p className="text-xs text-slate-500">{selectedCertificate.certificateNo}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedCertificate(null);
                  setIssueError(null);
                }}
                className="w-8 h-8 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="bg-slate-50 p-3 rounded-lg">
                <span className="text-slate-400 block mb-1">Dự án:</span>
                <span className="font-semibold text-slate-800 block">{selectedCertificate.project}</span>
                {selectedCertificate.projectCode && (
                  <span className="text-[11px] text-slate-500">{selectedCertificate.projectCode}</span>
                )}
              </div>
              <div className="bg-slate-50 p-3 rounded-lg">
                <span className="text-slate-400 block mb-1">Khách hàng:</span>
                <span className="font-semibold text-slate-800">{selectedCertificate.client}</span>
              </div>
              <div className="bg-slate-50 p-3 rounded-lg">
                <span className="text-slate-400 block mb-1">Ngày bắt đầu:</span>
                <span className="font-semibold text-slate-800">{selectedCertificate.warrantyStartDate}</span>
              </div>
              <div className="bg-slate-50 p-3 rounded-lg">
                <span className="text-slate-400 block mb-1">Ngày hết hạn:</span>
                <span className="font-semibold text-slate-800">{selectedCertificate.warrantyExpires}</span>
              </div>
              <div className="col-span-2 bg-slate-50 p-3 rounded-lg">
                <span className="text-slate-400 block mb-1">Phạm vi bảo hành:</span>
                <span className="font-semibold text-slate-800">{selectedCertificate.coverage}</span>
              </div>
              <div className="col-span-2 bg-slate-50 p-3 rounded-lg flex items-center justify-between">
                <span className="text-slate-400">Trạng thái hiện tại:</span>
                <span className={`inline-flex items-center space-x-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium ${selectedCertificate.statusBadgeClass}`}>
                  <span className={`w-1.5 h-1.5 rounded-full ${selectedCertificate.statusDotClass}`} />
                  <span>{selectedCertificate.statusLabel}</span>
                </span>
              </div>
            </div>

            {/* ─── MANDATORY ISSUANCE CHECKLIST & TERMS CONFIRMATION ───── */}
            {selectedCertificate.status === 'pending_issuance' ? (
              <div className="space-y-4">
                {selectedCertificate.issuanceReadiness && (
                  <div
                    className={`rounded-xl border p-4 space-y-3 ${
                      selectedCertificate.issuanceReadiness.isReadyToIssue
                        ? 'border-emerald-200 bg-emerald-50/50'
                        : 'border-amber-200 bg-amber-50/60'
                    }`}
                  >
                    <div className="flex items-start gap-2.5">
                      {selectedCertificate.issuanceReadiness.isReadyToIssue ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 mt-0.5 flex-shrink-0" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 text-amber-600 mt-0.5 flex-shrink-0" />
                      )}
                      <div className="space-y-0.5">
                        <h4
                          className={`text-xs font-bold ${
                            selectedCertificate.issuanceReadiness.isReadyToIssue
                              ? 'text-emerald-900'
                              : 'text-amber-900'
                          }`}
                        >
                          {selectedCertificate.issuanceReadiness.isReadyToIssue
                            ? `Đủ điều kiện bắt buộc (${selectedCertificate.issuanceReadiness.completedCount}/${selectedCertificate.issuanceReadiness.totalCount} quy trình đã hoàn tất)`
                            : `Cảnh báo: Còn thiếu ${selectedCertificate.issuanceReadiness.missingCount}/${selectedCertificate.issuanceReadiness.totalCount} quy trình bắt buộc để phát hành`}
                        </h4>
                        <p
                          className={`text-xs leading-relaxed ${
                            selectedCertificate.issuanceReadiness.isReadyToIssue
                              ? 'text-emerald-800'
                              : 'text-amber-800'
                          }`}
                        >
                          {selectedCertificate.issuanceReadiness.summaryMessage}
                        </p>
                      </div>
                    </div>

                    <div className="space-y-2.5">
                      {selectedCertificate.issuanceReadiness.checks.map((check) => (
                        <div
                          key={check.key}
                          className={`rounded-lg border p-3 text-xs ${
                            check.passed
                              ? 'border-emerald-200/80 bg-white'
                              : 'border-rose-200 bg-white'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 font-semibold text-slate-900">
                              {check.passed ? (
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 flex-shrink-0" />
                              ) : (
                                <AlertTriangle className="w-3.5 h-3.5 text-rose-600 flex-shrink-0" />
                              )}
                              <span>{check.label}</span>
                            </div>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-semibold flex-shrink-0 ${
                                check.passed
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                  : 'bg-rose-50 text-rose-700 border border-rose-200'
                              }`}
                            >
                              {check.passed ? 'Đã đạt' : 'Còn thiếu'}
                            </span>
                          </div>
                          <p className="mt-1 text-slate-600 leading-relaxed">{check.currentState}</p>
                          {!check.passed && (
                            <div className="mt-2 rounded-md bg-amber-50/80 border border-amber-200/80 p-2.5 space-y-2">
                              <p className="text-[11px] text-amber-950 leading-relaxed">
                                <span className="font-semibold">Hướng dẫn chi tiết: </span>
                                {check.guidance}
                              </p>
                              {check.actionHref && check.actionLabel && (
                                <Link
                                  href={check.actionHref}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-semibold transition"
                                >
                                  <span>{check.actionLabel}</span>
                                  <ExternalLink className="w-3 h-3" />
                                </Link>
                              )}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3 text-xs">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-emerald-600" />
                    <h4 className="font-bold text-slate-900">Xác nhận điều khoản &amp; Phát hành chứng thư chính thức</h4>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Kết cấu gỗ (tháng)
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={240}
                        value={issueWoodworkMonths}
                        onChange={(e) => setIssueWoodworkMonths(Number(e.target.value) || 24)}
                        className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-800 focus:outline-hidden focus:ring-1 focus:ring-emerald-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Phụ kiện bản lề / ray (tháng)
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={240}
                        value={issueHardwareMonths}
                        onChange={(e) => setIssueHardwareMonths(Number(e.target.value) || 60)}
                        className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-800 focus:outline-hidden focus:ring-1 focus:ring-emerald-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Mặt đá / bề mặt (tháng)
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={240}
                        value={issueStoneMonths}
                        onChange={(e) => setIssueStoneMonths(Number(e.target.value) || 120)}
                        className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-800 focus:outline-hidden focus:ring-1 focus:ring-emerald-500"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Nội dung &amp; phạm vi điều khoản bảo hành chính thức
                    </label>
                    <textarea
                      rows={3}
                      value={issueTermsSummary}
                      onChange={(e) => setIssueTermsSummary(e.target.value)}
                      placeholder="Nhập chi tiết điều khoản bảo hành áp dụng cho khách hàng..."
                      className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs text-slate-800 focus:outline-hidden focus:ring-1 focus:ring-emerald-500"
                    />
                  </div>

                  <label className="flex items-start gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={issueTermsConfirmed}
                      onChange={(e) => setIssueTermsConfirmed(e.target.checked)}
                      disabled={Boolean(selectedCertificate.issuanceReadiness && !selectedCertificate.issuanceReadiness.isReadyToIssue)}
                      className="mt-0.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                    />
                    <span className="text-[11px] text-slate-700 leading-relaxed">
                      Tôi xác nhận đã rà soát đầy đủ điều khoản bảo hành trên và đồng ý phát hành chứng thư chính thức (điều khoản sẽ được niêm phong bất biến sau khi phát hành).
                    </span>
                  </label>

                  {issueError && (
                    <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                      {issueError}
                    </div>
                  )}

                  {selectedCertificate.issuanceReadiness && !selectedCertificate.issuanceReadiness.isReadyToIssue && (
                    <p className="text-[11px] text-amber-700 font-medium">
                      Vui lòng hoàn tất {selectedCertificate.issuanceReadiness.missingCount} quy trình bắt buộc còn thiếu ở danh sách trên để mở khóa nút phát hành.
                    </p>
                  )}
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 px-3.5 py-2.5 text-xs text-emerald-900 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
                <span>
                  Chứng thư đã được xác nhận điều khoản và phát hành chính thức
                  {selectedCertificate.issuedAt ? ` vào ngày ${selectedCertificate.issuedAt}` : ''}
                  {selectedCertificate.issuedByName ? ` bởi ${selectedCertificate.issuedByName}` : ''}.
                </span>
              </div>
            )}

            <div className="pt-1">
              <OperationalAuditTrailCard
                missingDataLabel="Chưa ghi nhận"
                createdAt={selectedCertificate.handoverDate || selectedCertificate.warrantyStartDate || null}
                createdByName="Chưa ghi nhận"
                startedAt={selectedCertificate.issuedAt || selectedCertificate.warrantyStartDate || null}
                startedByName={selectedCertificate.issuedByName || 'Chưa ghi nhận'}
                completedAt={selectedCertificate.status === 'expired' ? selectedCertificate.warrantyExpires : null}
                completedByName="Chưa ghi nhận"
                executionDuration={computeOperationalLeadTime(selectedCertificate.warrantyStartDate, selectedCertificate.status === 'expired' ? selectedCertificate.warrantyExpires : null)}
                statusHistory={[]}
                status={selectedCertificate.status}
                title="Dấu vết thời gian & Lịch sử hiệu lực chứng thư"
              />
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
              {selectedCertificate.status === 'pending_issuance' && (
                <button
                  type="button"
                  onClick={() => void handleIssueWarrantyCertificate()}
                  disabled={
                    issuingCertificate ||
                    !issueTermsConfirmed ||
                    !issueTermsSummary.trim() ||
                    Boolean(selectedCertificate.issuanceReadiness && !selectedCertificate.issuanceReadiness.isReadyToIssue)
                  }
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white rounded-lg text-xs font-semibold shadow-xs transition"
                >
                  {issuingCertificate ? 'Đang phát hành chứng thư...' : 'Xác nhận điều khoản & Phát hành chứng thư'}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  if (typeof window !== 'undefined') window.print();
                }}
                className={`px-4 py-2 rounded-lg text-xs font-semibold shadow-xs transition ${
                  selectedCertificate.status === 'pending_issuance'
                    ? 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
                    : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                }`}
              >
                In / Lưu PDF Chứng Thư
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── MODAL: NEW SERVICE TICKET ─────────────────────────────────── */}
      {isNewTicketModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-slate-100 space-y-5 animate-scale-up">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center space-x-3">
                <div className="w-10 h-10 rounded-xl bg-sky-50 text-sky-600 flex items-center justify-center">
                  <Headset className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">Tạo Phiếu Yêu Cầu Dịch Vụ</h3>
                  <p className="text-xs text-slate-500">Tiếp nhận yêu cầu bảo hành &amp; sửa chữa sau bàn giao</p>
                </div>
              </div>
              <button
                onClick={() => { setIsNewTicketModalOpen(false); setTicketForm(DEFAULT_TICKET_FORM); }}
                className="w-8 h-8 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              {/* Certificate selector */}
              <div>
                <label className="block text-slate-600 font-semibold mb-1">
                  Chứng thư bảo hành: <span className="text-red-500">*</span>
                </label>
                {data.certificates.length === 0 ? (
                  <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900">
                    Chưa có chứng thư bảo hành cho dự án này.
                  </p>
                ) : (
                  <select
                    value={ticketForm.certificateId}
                    onChange={(e) => setTicketForm((f) => ({ ...f, certificateId: e.target.value }))}
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-slate-800"
                  >
                    <option value="">— Chọn chứng thư —</option>
                    {data.certificates.map((c) => (
                      <option key={c.id ?? c.certificateNo} value={c.id ?? ''} disabled={!c.id}>
                        {c.certificateNo} — {c.client} ({c.status === 'active' ? 'Hiệu lực' : c.status === 'expiring_soon' ? 'Sắp hết hạn' : 'Hết hạn'})
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {/* Issue category */}
              <div>
                <label className="block text-slate-600 font-semibold mb-1">Loại sự cố:</label>
                <select
                  value={ticketForm.issueCategory}
                  onChange={(e) => setTicketForm((f) => ({ ...f, issueCategory: e.target.value as TicketFormState['issueCategory'] }))}
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-slate-800"
                >
                  <option value="finishing">Hoàn thiện bề mặt</option>
                  <option value="structural">Kết cấu / Kích thước</option>
                  <option value="mechanical">Phụ kiện / Cơ khí</option>
                  <option value="electrical">Điện / Chiếu sáng</option>
                </select>
              </div>

              {/* Priority */}
              <div>
                <label className="block text-slate-600 font-semibold mb-1">Mức độ ưu tiên:</label>
                <select
                  value={ticketForm.priority}
                  onChange={(e) => setTicketForm((f) => ({ ...f, priority: e.target.value as TicketFormState['priority'] }))}
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-slate-800"
                >
                  <option value="low">Thấp</option>
                  <option value="medium">Trung bình</option>
                  <option value="high">Cao</option>
                  <option value="urgent">Khẩn cấp</option>
                </select>
              </div>

              {/* Client contact */}
              <div>
                <label className="block text-slate-600 font-semibold mb-1">Người liên hệ khách hàng:</label>
                <input
                  type="text"
                  placeholder="Họ tên / số điện thoại (tuỳ chọn)"
                  value={ticketForm.reportedByClientContact}
                  onChange={(e) => setTicketForm((f) => ({ ...f, reportedByClientContact: e.target.value }))}
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-slate-800"
                />
              </div>

              {/* Description */}
              <div>
                <label className="block text-slate-600 font-semibold mb-1">
                  Mô tả sự cố: <span className="text-red-500">*</span>
                </label>
                <textarea
                  rows={3}
                  placeholder="Nhập mô tả lỗi phát sinh từ khách hàng..."
                  value={ticketForm.description}
                  onChange={(e) => setTicketForm((f) => ({ ...f, description: e.target.value }))}
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-slate-800"
                />
              </div>
            </div>

            <div className="flex justify-end space-x-3 pt-2">
              <button
                onClick={() => { setIsNewTicketModalOpen(false); setTicketForm(DEFAULT_TICKET_FORM); }}
                className="px-4 py-2 border border-slate-200 text-slate-600 hover:bg-slate-50 rounded-lg text-xs font-semibold"
              >
                Hủy
              </button>
              <button
                onClick={() => void handleSubmitWarrantyTicket()}
                disabled={ticketSubmitting || !ticketForm.certificateId || !ticketForm.description.trim()}
                className="px-4 py-2 bg-sky-600 hover:bg-sky-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white rounded-lg text-xs font-semibold shadow-xs transition"
              >
                {ticketSubmitting ? 'Đang gửi…' : 'Tạo Phiếu Dịch Vụ'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── MODAL: UPDATE WARRANTY TICKET ─────────────────────────────── */}
      {editingTicket && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-slate-100 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Cập nhật Phiếu Bảo Hành {editingTicket.ticketNumber || ''}
                </h3>
                <p className="text-xs text-slate-500 truncate max-w-[380px]">{editingTicket.description}</p>
              </div>
              <button
                type="button"
                onClick={() => setEditingTicket(null)}
                className="w-8 h-8 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-slate-600 font-semibold mb-1">Trạng thái xử lý:</label>
                <select
                  value={ticketUpdateForm.status}
                  onChange={(e) => setTicketUpdateForm((f) => ({
                    ...f,
                    status: e.target.value as TicketUpdateFormState['status'],
                  }))}
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-slate-800"
                >
                  <option value="submitted">Tiếp nhận (submitted)</option>
                  <option value="assigned">Đã phân công (assigned)</option>
                  <option value="in_progress">Đang sửa chữa (in_progress)</option>
                  <option value="resolved">Đã khắc phục (resolved)</option>
                  <option value="closed">Đóng phiếu (closed)</option>
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-600 font-semibold mb-1">Kỹ thuật viên phụ trách:</label>
                  <input
                    type="text"
                    value={ticketUpdateForm.assignedTechnician}
                    onChange={(e) => setTicketUpdateForm((f) => ({ ...f, assignedTechnician: e.target.value }))}
                    placeholder="Tên kỹ thuật viên"
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 font-semibold mb-1">Ngày hẹn sửa chữa:</label>
                  <input
                    type="date"
                    value={ticketUpdateForm.scheduledFixDate}
                    onChange={(e) => setTicketUpdateForm((f) => ({ ...f, scheduledFixDate: e.target.value }))}
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-slate-800"
                  />
                </div>
              </div>

              <div>
                <label className="block text-slate-600 font-semibold mb-1">
                  Kết quả / Ghi chú xử lý {(ticketUpdateForm.status === 'resolved' || ticketUpdateForm.status === 'closed') && <span className="text-red-500">*</span>}:
                </label>
                <textarea
                  rows={3}
                  value={ticketUpdateForm.resolutionDetails}
                  onChange={(e) => setTicketUpdateForm((f) => ({ ...f, resolutionDetails: e.target.value }))}
                  placeholder="Mô tả phương án xử lý, vật tư thay thế, nghiệm thu với khách..."
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-slate-800"
                />
              </div>

              <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={ticketUpdateForm.supplierChargebackEligible}
                  onChange={(e) => setTicketUpdateForm((f) => ({ ...f, supplierChargebackEligible: e.target.checked }))}
                />
                <span>Đủ điều kiện truy thu / bảo hành từ nhà cung cấp</span>
              </label>
            </div>

            <div className="flex justify-end space-x-3 pt-2">
              <button
                type="button"
                onClick={() => setEditingTicket(null)}
                className="px-4 py-2 border border-slate-200 text-slate-600 hover:bg-slate-50 rounded-lg text-xs font-semibold"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={() => void handleUpdateWarrantyTicket()}
                disabled={ticketUpdateSubmitting}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white rounded-lg text-xs font-semibold"
              >
                {ticketUpdateSubmitting ? 'Đang lưu…' : 'Lưu cập nhật'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
