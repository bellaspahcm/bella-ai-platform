'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ResilientImage } from '@/components/interior/ResilientImage';
import {
  FolderKanban,
  Plus,
  ArrowLeft,
  Search,
  Filter,
  Calendar,
  TrendingUp,
  MoreHorizontal,
  ChevronRight,
  ChevronLeft,
  Play,
  AlertTriangle,
  Coins,
  BarChart3,
  CircleDollarSign,
  Bell,
  ChevronDown,
  CheckCircle2,
  Info,
  Clock,
  ShieldCheck,
  LayoutGrid,
  List,
  X,
  Sparkles,
  Building2,
  MapPin,
  UserCheck,
  Check,
  Users,
  Loader2,
  ExternalLink as ExternalLinkIcon,
} from 'lucide-react';
import type {
  PortfolioOverviewResponse,
  PortfolioProjectItem,
} from '@/products/bella-interior/domain/portfolio-overview.types';
import InteriorUserBar from '@/components/interior/InteriorUserBar';

const EMPTY_PORTFOLIO: PortfolioOverviewResponse = {
  kpis: {
    totalProjects: { value: 0, trend: '—', isPositiveTrend: false, label: 'Tổng dự án' },
    inProgress: { value: 0, trend: '—', isPositiveTrend: false, label: 'Đang triển khai' },
    delayedRisk: { value: 0, trend: '—', isPositiveTrend: false, label: 'Quá hạn' },
    averageGrossMargin: { value: 'Chưa có dữ liệu', trend: '—', isPositiveTrend: false, label: 'Biên lợi nhuận TB' },
  },
  projects: [],
  progressOverview: {
    overallProgressPercent: null,
    onTrackPercent: null,
    delayedPercent: null,
    completedPercent: null,
    specialAttentionCount: 0,
    specialAttentionNote: 'Chưa có dữ liệu tiến độ thực tế',
  },
  financialSummary: {
    period: 'Tổng hợp hiện có',
    totalContractValue: null,
    totalContractFormatted: 'Chưa có dữ liệu hợp đồng',
    contractGrowthPercent: null,
    collectedAmount: null,
    collectedFormatted: 'Chưa có dữ liệu thu tiền',
    collectedGrowthPercent: null,
    receivableAmount: null,
    receivableFormatted: 'Chưa đối chiếu lịch thanh toán',
    actualProfit: null,
    actualProfitFormatted: 'Chưa có dữ liệu hạch toán',
    profitGrowthPercent: null,
    averageMarginPercent: null,
    averageMarginFormatted: 'Chưa đủ dữ liệu',
    averageMarginNote: 'Chưa đủ chi phí thực tế để tính biên lợi nhuận',
    costDataReliable: false,
  },
  actionAlerts: [],
};
const PROJECT_TYPES: Record<string, string> = {
  residential_villa: 'Biệt thự cao cấp',
  residential_penthouse: 'Penthouse / Duplex',
  residential_apartment: 'Căn hộ chung cư cao cấp',
  commercial_office: 'Văn phòng / Trụ sở',
  hospitality: 'Khách sạn / Showroom',
};

function inferCustomerSegment(name: string, projectType?: string): string {
  const lower = (name || '').toLowerCase();
  if (lower.includes('sky villa')) return 'Sky Villa cao cấp';
  if (lower.includes('penthouse')) return 'Căn hộ Penthouse';
  if (lower.includes('duplex')) return 'Căn hộ Duplex';
  if (lower.includes('biệt thự') || lower.includes('villa')) return 'Biệt thự cao cấp';
  if (lower.includes('shophouse')) return 'Nhà phố thương mại (Shophouse)';
  if (lower.includes('nhà phố') || lower.includes('townhouse')) return 'Nhà phố liền kề';
  if (lower.includes('căn hộ') || lower.includes('apartment') || lower.includes('chủ hộ')) return 'Căn hộ cao cấp';
  if (lower.includes('office') || lower.includes('văn phòng') || lower.includes('tower')) return 'Văn phòng làm việc';
  if (projectType === 'villa') return 'Biệt thự cao cấp';
  if (projectType === 'dinh_thu') return 'Dinh thự sang trọng';
  if (projectType === 'penthouse') return 'Căn hộ Penthouse';
  if (projectType === 'duplex') return 'Căn hộ Duplex';
  if (projectType === 'residential') return 'Nhà ở dân dụng';
  return 'Công trình cao cấp';
}

interface CrmCustomerOption {
  id: string;
  name: string;
  code: string;
  primaryPhone?: string;
  primaryEmail?: string;
  status?: string;
}

export default function ProjectsPage() {
  const [data, setData] = useState<PortfolioOverviewResponse>(EMPTY_PORTFOLIO);
  const [projectsLoadError, setProjectsLoadError] = useState<string | null>(null);
  const [projectsRefreshKey, setProjectsRefreshKey] = useState(0);
  const [filterStage, setFilterStage] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list');

  // Pagination State
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(10);

  // Tự động quay về trang 1 khi lọc hoặc tìm kiếm hoặc đổi số lượng dòng/trang
  useEffect(() => {
    setCurrentPage(1);
  }, [filterStage, searchQuery, pageSize]);

  // Project Creation Modal State
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [createSubmitting, setCreateSubmitting] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [createdSuccessProject, setCreatedSuccessProject] = useState<{
    id: string;
    name: string;
    code: string;
  } | null>(null);

  // CRM Customer Picker state
  const [selectedCustomer, setSelectedCustomer] = useState<CrmCustomerOption | null>(null);
  const [customerSearchQuery, setCustomerSearchQuery] = useState('');
  const [customerSearchResults, setCustomerSearchResults] = useState<CrmCustomerOption[]>([]);
  const [customerSearchLoading, setCustomerSearchLoading] = useState(false);
  const [showCustomerDropdown, setShowCustomerDropdown] = useState(false);
  const customerSearchRef = useRef<HTMLDivElement>(null);

  const [formData, setFormData] = useState({
    code: '',
    name: '',
    projectType: 'residential_villa',
    customerPhone: '',
    siteAddress: '',
    estimatedBudget: '',
    targetCompletionDate: '',
  });

  // Debounced CRM customer search (cookie-based auth — same-origin request)
  const searchCustomers = useCallback(async (query: string) => {
    if (!query.trim()) {
      setCustomerSearchResults([]);
      setShowCustomerDropdown(false);
      return;
    }
    setCustomerSearchLoading(true);
    try {
      const res = await fetch(
        `/api/interior/crm/customers?search=${encodeURIComponent(query)}&limit=10`,
        { headers: { 'Content-Type': 'application/json' } }
      );
      if (!res.ok) return;
      const json = await res.json();
      const customers: CrmCustomerOption[] = (json?.data?.customers ?? []).map(
        (c: Record<string, unknown>) => ({
          id: typeof c.id === 'string' ? c.id : '',
          name: typeof c.name === 'string' ? c.name : '',
          code: typeof c.code === 'string' ? c.code : '',
          primaryPhone: typeof c.primaryPhone === 'string' ? c.primaryPhone : undefined,
          primaryEmail: typeof c.primaryEmail === 'string' ? c.primaryEmail : undefined,
          status: typeof c.status === 'string' ? c.status : undefined,
        })
      );
      setCustomerSearchResults(customers);
      setShowCustomerDropdown(customers.length > 0);
    } catch {
      setCustomerSearchResults([]);
    } finally {
      setCustomerSearchLoading(false);
    }
  }, []);

  // Trigger debounced search when query changes (skip if customer already selected)
  useEffect(() => {
    if (!customerSearchQuery.trim() || selectedCustomer) return;
    const timer = setTimeout(() => { searchCustomers(customerSearchQuery); }, 300);
    return () => clearTimeout(timer);
  }, [customerSearchQuery, searchCustomers, selectedCustomer]);

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (customerSearchRef.current && !customerSearchRef.current.contains(e.target as Node)) {
        setShowCustomerDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const openCreateModal = () => {
    setFormData({
      code: '',
      name: '',
      projectType: 'residential_villa',
      customerPhone: '',
      siteAddress: '',
      estimatedBudget: '',
      targetCompletionDate: '',
    });
    setSelectedCustomer(null);
    setCustomerSearchQuery('');
    setCustomerSearchResults([]);
    setShowCustomerDropdown(false);
    setCreateError(null);
    setCreatedSuccessProject(null);
    setIsCreateModalOpen(true);
  };

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.name.trim()) {
      setCreateError('Vui lòng nhập tên dự án');
      return;
    }
    if (!selectedCustomer) {
      setCreateError('Vui lòng chọn khách hàng từ danh sách CRM. Nếu chưa có, hãy tạo khách hàng trước tại trang Quản lý Khách hàng.');
      return;
    }
    if (!formData.code.trim() || formData.estimatedBudget === '' || !Number.isFinite(Number(formData.estimatedBudget)) || Number(formData.estimatedBudget) < 0 || !formData.targetCompletionDate) {
      setCreateError('Vui lòng nhập mã dự án, ngân sách dự kiến và hạn hoàn thành thực tế.');
      return;
    }

    setCreateSubmitting(true);
    setCreateError(null);

    try {
      const response = await fetch('/api/interior/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: formData.name.trim(),
          code: formData.code.trim(),
          customerId: selectedCustomer.id,
          customerName: selectedCustomer.name,
          clientPartyId: selectedCustomer.id,
          customerPhone: formData.customerPhone.trim() || selectedCustomer.primaryPhone || '',
          siteAddress: formData.siteAddress.trim(),
          projectType: formData.projectType,
          targetCompletionDate: formData.targetCompletionDate,
          estimatedBudget: Number(formData.estimatedBudget),
        }),
      });
      const result = await response.json().catch(() => null) as {
        success?: boolean;
        error?: string;
        reason?: string;
        data?: { project?: { id?: unknown; name?: unknown; code?: unknown } };
      } | null;
      const project = result?.data?.project;
      if (!response.ok || result?.success !== true || typeof project?.id !== 'string') {
        setCreateError(result?.reason || result?.error || 'Không thể lưu dự án. Vui lòng thử lại.');
        return;
      }

      setCreatedSuccessProject({
        id: project.id,
        name: typeof project.name === 'string' ? project.name : formData.name.trim(),
        code: typeof project.code === 'string' ? project.code : formData.code.trim(),
      });
      setProjectsRefreshKey((key) => key + 1);
    } catch {
      setCreateError('Không thể kết nối máy chủ. Dự án chưa được xác nhận đã lưu.');
    } finally {
      setCreateSubmitting(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    setProjectsLoadError(null);
    fetch('/api/interior/portfolio/analytics', { cache: 'no-store' })
      .then(async (portfolioResponse) => {
        if (portfolioResponse.ok) {
          const portfolioPayload = await portfolioResponse.json();
          if (portfolioPayload?.success && Array.isArray(portfolioPayload.data?.projects)) {
            if (!cancelled) setData(portfolioPayload.data as PortfolioOverviewResponse);
            return null;
          }
        }
        const [projectsResponse, snapshotResponse] = await Promise.all([
          fetch('/api/interior/projects', { cache: 'no-store' }),
          fetch('/api/interior/analytics/snapshot', { cache: 'no-store' }).catch(() => null),
        ]);
        if (!projectsResponse.ok) throw new Error('Không thể tải danh sách dự án.');
        const [projectsPayload, snapshotPayload] = await Promise.all([
          projectsResponse.json(),
          snapshotResponse && snapshotResponse.ok ? snapshotResponse.json().catch(() => null) : Promise.resolve(null),
        ]);
        return { projectsPayload, snapshotPayload };
      })
      .then((combined) => {
        if (cancelled || combined === null) return;
        const payload = combined.projectsPayload;
        const snapshotData = combined.snapshotPayload?.success ? combined.snapshotPayload.data?.snapshot : null;
        const snapshotMap = new Map<string, { stage?: PortfolioProjectItem['stage']; stageLabel?: string; stageBadgeClass?: string; progressPercent?: number | null }>(
          Array.isArray(snapshotData?.projects)
            ? snapshotData.projects.map((item: Record<string, unknown>) => [
                String(item.projectId ?? ''),
                {
                  stage: item.stage as PortfolioProjectItem['stage'],
                  stageLabel: typeof item.stageLabel === 'string' ? item.stageLabel : undefined,
                  stageBadgeClass: typeof item.stageBadgeClass === 'string' ? item.stageBadgeClass : undefined,
                  progressPercent: typeof item.progressPercent === 'number' ? item.progressPercent : null,
                },
              ])
            : [],
        );
        if (!Array.isArray(payload?.data?.projects)) throw new Error('Dữ liệu dự án không hợp lệ.');
        const mappedProjects: PortfolioProjectItem[] = payload.data.projects
          .filter((project: Record<string, unknown>) => typeof project.id === 'string' && project.id.length > 0)
          .map((project: Record<string, unknown>) => {
            const id = project.id as string;
            const name = typeof project.name === 'string' ? project.name : 'Dự án chưa đặt tên';
            const code = typeof project.code === 'string' ? project.code : '—';
            const status = typeof project.status === 'string' ? project.status : '';
            const projectType = typeof project.projectType === 'string' ? project.projectType : '';
            const parsedBudget = project.estimatedBudget == null ? null : Number(project.estimatedBudget);
            const estimatedBudget = parsedBudget !== null && Number.isFinite(parsedBudget) ? parsedBudget : null;
            const targetDate = typeof project.targetCompletionDate === 'string' ? new Date(project.targetCompletionDate) : null;
            const validTarget = targetDate && Number.isFinite(targetDate.getTime()) ? targetDate : null;
            const today = new Date();
            const daysRemaining = validTarget
              ? Math.ceil((new Date(validTarget.getFullYear(), validTarget.getMonth(), validTarget.getDate()).getTime()
                - new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) / 86400000)
              : null;
            const completed = ['completed', 'handover', 'warranty'].includes(status);
            const cancelledProject = status === 'cancelled';
            const overdue = !completed && !cancelledProject && daysRemaining !== null && daysRemaining < 0;
            const stage: PortfolioProjectItem['stage'] = completed ? 'handover'
              : ['production', 'in_production'].includes(status) ? 'production'
              : ['installation', 'installing', 'in_progress', 'active'].includes(status) ? 'installation' : 'design';
            const stageLabels: Record<string, string> = {
              lead: 'Tiếp nhận', inquiry: 'Tiếp nhận', survey: 'Khảo sát', design: 'Thiết kế',
              quotation: 'Báo giá', negotiating: 'Đàm phán', approved: 'Đã duyệt',
              production: 'Sản xuất', in_production: 'Sản xuất', in_progress: 'Thi công', active: 'Thi công',
              installation: 'Lắp đặt', installing: 'Lắp đặt', handover: 'Bàn giao', warranty: 'Bảo hành',
              completed: 'Hoàn thành', cancelled: 'Đã hủy',
            };
            const snap = snapshotMap.get(id);
            return {
              id, name, code,
              customerName: typeof project.customerName === 'string' && project.customerName.trim() ? project.customerName : 'Chưa liên kết khách hàng',
              customerSegment: inferCustomerSegment(name, projectType),
              leadArchitect: typeof project.leadArchitectName === 'string' && project.leadArchitectName.trim() ? project.leadArchitectName : 'Chưa phân công',
              leadArchitectAvatar: '',
              stage: snap?.stage ?? stage,
              stageLabel: snap?.stageLabel ?? stageLabels[status] ?? 'Chưa xác định',
              stageBadgeClass: snap?.stageBadgeClass ?? 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
              progressPercent: snap?.progressPercent ?? null,
              scheduleStatus: overdue ? 'delayed' : 'unknown',
              scheduleStatusLabel: overdue ? 'Quá hạn hoàn thành' : 'Chưa đối chiếu tiến độ',
              scheduleStatusClass: overdue ? 'text-rose-600 dark:text-rose-400' : 'text-slate-500 dark:text-slate-400',
              deadlineDate: validTarget ? validTarget.toLocaleDateString('vi-VN') : 'Chưa có hạn',
              daysRemaining,
              daysRemainingLabel: completed ? 'Đã hoàn thành' : cancelledProject ? 'Đã hủy'
                : daysRemaining === null ? 'Chưa có hạn hoàn thành' : overdue ? `Quá hạn ${Math.abs(daysRemaining)} ngày`
                : daysRemaining === 0 ? 'Hạn hôm nay' : `Còn ${daysRemaining} ngày`,
              isDeadlineUrgent: overdue || (daysRemaining !== null && daysRemaining >= 0 && daysRemaining <= 7),
              daysRemainingClass: overdue ? 'text-rose-600 dark:text-rose-400' : 'text-slate-500 dark:text-slate-400',
              contractValue: null,
              contractValueFormatted: 'Chưa có dữ liệu hợp đồng',
              estimatedBudget,
              estimatedBudgetFormatted: estimatedBudget === null ? 'Chưa có ngân sách dự kiến' : `${estimatedBudget.toLocaleString('vi-VN')} đ`,
              grossMarginPercent: null,
              grossMarginFormatted: 'Chưa đủ dữ liệu',
              nextAction: 'Chưa có công việc được ghi nhận',
              imageUrl: null,
            };
          });
        const inProgress = mappedProjects.filter((project) => !['Bảo hành', 'Hoàn thành', 'Đã hủy'].includes(project.stageLabel)).length;
        const delayed = mappedProjects.filter((project) => project.scheduleStatus === 'delayed').length;
        setData({
          ...EMPTY_PORTFOLIO,
          projects: mappedProjects,
          progressOverview: {
            ...EMPTY_PORTFOLIO.progressOverview,
            overallProgressPercent: typeof snapshotData?.overallProgressPercent === 'number'
              ? snapshotData.overallProgressPercent
              : null,
          },
          kpis: {
            ...EMPTY_PORTFOLIO.kpis,
            totalProjects: { ...EMPTY_PORTFOLIO.kpis.totalProjects, value: mappedProjects.length },
            inProgress: { ...EMPTY_PORTFOLIO.kpis.inProgress, value: inProgress },
            delayedRisk: { ...EMPTY_PORTFOLIO.kpis.delayedRisk, value: delayed },
          },
        });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setData(EMPTY_PORTFOLIO);
        setProjectsLoadError(error instanceof Error ? error.message : 'Không thể tải danh sách dự án.');
      });
    return () => { cancelled = true; };
  }, [projectsRefreshKey]);

  const filteredProjects = (Array.isArray(data?.projects) ? data.projects : []).filter((p: PortfolioProjectItem) => {
    const matchesFilter = filterStage === 'all' || p.stage === filterStage;
    const matchesSearch =
      searchQuery.trim() === '' ||
      (p.name || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
      (p.code || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
      (p.customerName || '').toLowerCase().includes(searchQuery.toLowerCase());
    return matchesFilter && matchesSearch;
  });

  const totalItems = filteredProjects.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safeCurrentPage = Math.min(Math.max(1, currentPage), totalPages);
  const startIndex = (safeCurrentPage - 1) * pageSize;
  const endIndex = Math.min(startIndex + pageSize, totalItems);
  const paginatedProjects = filteredProjects.slice(startIndex, endIndex);

  const getPageNumbers = (current: number, total: number): (number | string)[] => {
    if (total <= 7) {
      return Array.from({ length: total }, (_, i) => i + 1);
    }
    const pages: (number | string)[] = [];
    if (current <= 4) {
      pages.push(1, 2, 3, 4, 5, '...', total);
    } else if (current >= total - 3) {
      pages.push(1, '...', total - 4, total - 3, total - 2, total - 1, total);
    } else {
      pages.push(1, '...', current - 1, current, current + 1, '...', total);
    }
    return pages;
  };

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-6 max-w-7xl mx-auto">
      {/* ─── 00. TOP HEADER ──────────────────────────────────────────────── */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <Link
            href="/dashboard/interior"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-900 dark:hover:text-white mb-2 transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Quay lại Tổng quan
          </Link>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white flex items-center gap-2.5">
            <span className="p-1.5 rounded-lg bg-amber-500/10 border border-amber-500/20 text-amber-600 dark:text-amber-400">
              <FolderKanban className="w-5 h-5" />
            </span>
            Danh mục Dự án Nội thất
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
            Quản trị chuỗi giá trị toàn diện từ Thiết kế, BOQ, Sản xuất xưởng đến Thi công &amp; Bàn giao
          </p>
        </div>

        {/* User bar & Actions */}
        <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2.5 sm:gap-3 w-full sm:w-auto">
          <InteriorUserBar />

          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-amber-600 to-amber-700 hover:from-amber-700 hover:to-amber-800 text-white font-semibold text-xs sm:text-sm whitespace-nowrap shrink-0 w-full sm:w-auto shadow-sm transition-all cursor-pointer"
          >
            <Plus className="w-4 h-4 shrink-0" />
            Tạo dự án mới
          </button>
        </div>
      </div>

      {projectsLoadError && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{projectsLoadError}</div>}

      {/* ─── 01. TẦNG 1: 4 KPI CARDS ĐIỀU HÀNH ───────────────────────────── */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Card 1: Tổng dự án */}
        <div className="relative bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-2xs overflow-hidden flex flex-col justify-between">
          <div className="flex items-start justify-between">
            <div className="p-2.5 rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400">
              <FolderKanban className="w-5 h-5" />
            </div>
            <span className="inline-flex items-center gap-0.5 text-xs font-bold text-emerald-600 dark:text-emerald-400">
              {data.kpis.totalProjects.trend}
            </span>
          </div>
          <div className="mt-4 flex items-end justify-between">
            <div>
              <p className="text-3xl font-black text-slate-900 dark:text-white leading-none">
                {data.kpis.totalProjects.value}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-medium mt-1">
                {data.kpis.totalProjects.label}
              </p>
            </div>
          </div>
        </div>

        {/* Card 2: Đang triển khai */}
        <div className="relative bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-2xs overflow-hidden flex flex-col justify-between">
          <div className="flex items-start justify-between">
            <div className="p-2.5 rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400">
              <Play className="w-5 h-5 fill-current" />
            </div>
            <span className="inline-flex items-center gap-0.5 text-xs font-bold text-emerald-600 dark:text-emerald-400">
              {data.kpis.inProgress.trend}
            </span>
          </div>
          <div className="mt-4 flex items-end justify-between">
            <div>
              <p className="text-3xl font-black text-slate-900 dark:text-white leading-none">
                {data.kpis.inProgress.value}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-medium mt-1">
                {data.kpis.inProgress.label}
              </p>
            </div>
          </div>
        </div>

        {/* Card 3: Có nguy cơ trễ hạn */}
        <div className="relative bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-2xs overflow-hidden flex flex-col justify-between">
          <div className="flex items-start justify-between">
            <div className="p-2.5 rounded-xl bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-400">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <span className="inline-flex items-center gap-0.5 text-xs font-bold text-rose-500 dark:text-rose-400">
              {data.kpis.delayedRisk.trend}
            </span>
          </div>
          <div className="mt-4 flex items-end justify-between">
            <div>
              <p className="text-3xl font-black text-slate-900 dark:text-white leading-none">
                {data.kpis.delayedRisk.value}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-medium mt-1">
                {data.kpis.delayedRisk.label}
              </p>
            </div>
          </div>
        </div>

        {/* Card 4: Biên lợi nhuận TB */}
        <div className="relative bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-2xs overflow-hidden flex flex-col justify-between">
          <div className="flex items-start justify-between">
            <div className="p-2.5 rounded-xl bg-purple-50 text-purple-600 dark:bg-purple-950/60 dark:text-purple-400">
              <Coins className="w-5 h-5" />
            </div>
            <span className="inline-flex items-center gap-0.5 text-xs font-bold text-emerald-600 dark:text-emerald-400">
              {data.kpis.averageGrossMargin.trend}
            </span>
          </div>
          <div className="mt-4 flex items-end justify-between">
            <div>
              <p className="text-3xl font-black text-slate-900 dark:text-white leading-none">
                {data.kpis.averageGrossMargin.value}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-medium mt-1">
                {data.kpis.averageGrossMargin.label}
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* ─── 02. TẦNG 2: BỘ LỌC &amp; DANH MỤC DỰ ÁN ─────────────────────────── */}
      <div className="space-y-3">
        {/* Controls Bar */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-white dark:bg-slate-900 p-3.5 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-2xs">
          {/* Stage Filter Tabs: single-row horizontal segmented bar */}
          <div className="flex items-center gap-1 bg-slate-100/90 dark:bg-slate-800 p-1 rounded-xl overflow-x-auto [scrollbar-width:none] w-full lg:w-auto max-w-full">
            {[
              { id: 'all', label: 'Tất cả' },
              { id: 'design', label: 'Thiết kế' },
              { id: 'production', label: 'Xưởng sản xuất' },
              { id: 'installation', label: 'Lắp đặt' },
              { id: 'handover', label: 'Bàn giao' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterStage(tab.id)}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-all cursor-pointer ${
                  filterStage === tab.id
                    ? 'bg-[#1B365D] text-white shadow-2xs dark:bg-blue-600'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 hover:bg-white/70 dark:hover:bg-slate-700/60'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Search, Filter &amp; View Controls */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 w-full lg:w-auto">
            <div className="relative flex-1 sm:w-64 min-w-0">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm tên dự án, khách hàng..."
                className="w-full min-w-0 pl-9 pr-3.5 py-2 sm:py-1.5 rounded-xl text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
              />
            </div>

            <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setFilterStage((prev) => (prev === 'all' ? 'design' : 'all'))}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                  filterStage !== 'all'
                    ? 'bg-amber-50 border-amber-300 text-amber-900 dark:bg-amber-950/40 dark:border-amber-700 dark:text-amber-300'
                    : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <Filter className="w-3.5 h-3.5 text-slate-500" />
                Bộ lọc
              </button>

              <div className="flex items-center bg-slate-100 dark:bg-slate-800 p-0.5 rounded-xl border border-slate-200/80 dark:border-slate-700 shrink-0">
                <button
                  type="button"
                  onClick={() => setViewMode('grid')}
                  className={`p-1.5 rounded-lg text-xs transition-colors ${
                    viewMode === 'grid'
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-2xs'
                      : 'text-slate-500 hover:text-slate-900'
                  }`}
                  aria-label="Grid view"
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('list')}
                  className={`p-1.5 rounded-lg text-xs transition-colors ${
                    viewMode === 'list'
                      ? 'bg-[#1B365D] text-white shadow-2xs dark:bg-blue-600'
                      : 'text-slate-500 hover:text-slate-900'
                  }`}
                  aria-label="List view"
                >
                  <List className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* 10-Column Projects Table / Grid */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 overflow-hidden shadow-2xs">
          {viewMode === 'list' ? (
            <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm min-w-[1200px]">
              <thead className="bg-slate-50/70 dark:bg-slate-800/50 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-800 whitespace-nowrap">
                <tr>
                  <th className="py-3 px-4 whitespace-nowrap">Dự án</th>
                  <th className="py-3 px-4 whitespace-nowrap">Khách hàng</th>
                  <th className="py-3 px-4 whitespace-nowrap">Phụ trách</th>
                  <th className="py-3 px-4 whitespace-nowrap">Giai đoạn</th>
                  <th className="py-3 px-4 whitespace-nowrap">Tiến độ</th>
                  <th className="py-3 px-4 whitespace-nowrap">Hạn hoàn thành</th>
                  <th className="py-3 px-4 whitespace-nowrap">Ngân sách dự kiến</th>
                  <th className="py-3 px-4 whitespace-nowrap">Biên lợi nhuận</th>
                  <th className="py-3 px-4 whitespace-nowrap">Công việc tiếp theo</th>
                  <th className="py-3 px-4 text-center whitespace-nowrap">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                {paginatedProjects.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="py-12 text-center text-slate-400">
                      <FolderKanban className="w-10 h-10 mx-auto mb-2 text-slate-300 dark:text-slate-600" />
                      <p className="font-medium text-slate-600 dark:text-slate-400">Không tìm thấy dự án nào phù hợp</p>
                      <p className="text-xs text-slate-400 mt-1">Thử thay đổi bộ lọc giai đoạn hoặc từ khóa tìm kiếm</p>
                    </td>
                  </tr>
                ) : (
                  paginatedProjects.map((project: PortfolioProjectItem) => (
                  <tr
                    key={project.id}
                    className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    {/* Cột 1: Dự án */}
                    <td className="py-3.5 px-4 font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                      <div>
                        <Link
                          href={`/dashboard/interior/projects/${project.id}`}
                          className="font-bold text-slate-900 dark:text-white hover:text-amber-600 dark:hover:text-amber-400 leading-tight transition-colors whitespace-nowrap block"
                        >
                          {project.name}
                        </Link>
                        <p className="text-[11px] text-slate-400 font-mono mt-0.5 whitespace-nowrap">
                          {project.code}
                        </p>
                      </div>
                    </td>

                    {/* Cột 2: Khách hàng */}
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      <p className="font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap">
                        {project.customerName}
                      </p>
                      <p className="text-[11px] text-slate-400 whitespace-nowrap">
                        {project.customerSegment}
                      </p>
                    </td>

                    {/* Cột 3: Phụ trách */}
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      <span className="font-medium text-slate-700 dark:text-slate-300 text-xs whitespace-nowrap">
                        {project.leadArchitect}
                      </span>
                    </td>

                    {/* Cột 4: Giai đoạn */}
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border whitespace-nowrap ${project.stageBadgeClass}`}>
                        ● {project.stageLabel}
                      </span>
                    </td>

                    {/* Cột 5: Tiến độ */}
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      <div className="space-y-1 min-w-[170px]">
                        <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                          {project.progressPercent === null ? 'Chưa có dữ liệu' : `${project.progressPercent}%`}
                        </span>
                        <div className="h-1.5 w-28 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-blue-600 rounded-full"
                            style={{ width: `${project.progressPercent ?? 0}%` }}
                          />
                        </div>
                        <p className={`text-[11px] whitespace-nowrap ${project.scheduleStatusClass}`}>
                          {project.scheduleStatusLabel}
                        </p>
                      </div>
                    </td>

                    {/* Cột 6: Hạn hoàn thành */}
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                          <Calendar className="w-3.5 h-3.5 text-slate-400" />
                          <span className="whitespace-nowrap">{project.deadlineDate}</span>
                        </div>
                        <p className={`text-[11px] whitespace-nowrap ${project.daysRemainingClass}`}>
                          {project.daysRemainingLabel}
                        </p>
                      </div>
                    </td>

                    {/* Cột 7: Ngân sách dự kiến */}
                    <td className="py-3.5 px-4 font-bold text-slate-900 dark:text-white whitespace-nowrap">
                      {project.estimatedBudgetFormatted}
                    </td>

                    {/* Cột 8: Biên lợi nhuận */}
                    <td className="py-3.5 px-4 font-bold text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      {project.grossMarginFormatted}
                    </td>

                    {/* Cột 9: Công việc tiếp theo */}
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      <span className="text-xs font-medium text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {project.nextAction}
                      </span>
                    </td>

                    {/* Cột 10: Thao tác */}
                    <td className="py-3.5 px-4 text-center whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                          aria-label="Tùy chọn khác"
                        >
                          <MoreHorizontal className="w-4 h-4" />
                        </button>
                        <Link
                          href={`/dashboard/interior/projects/${project.id}`}
                          className="p-1.5 rounded-lg text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/60 transition-colors"
                          aria-label="Xem chi tiết"
                        >
                          <ChevronRight className="w-4 h-4" />
                        </Link>
                      </div>
                    </td>
                  </tr>
                )))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="p-4 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {paginatedProjects.length === 0 ? (
              <div className="col-span-full py-12 text-center text-slate-400">
                <FolderKanban className="w-10 h-10 mx-auto mb-2 text-slate-300 dark:text-slate-600" />
                <p className="font-medium text-slate-600 dark:text-slate-400">Không tìm thấy dự án nào phù hợp</p>
                <p className="text-xs text-slate-400 mt-1">Thử thay đổi bộ lọc giai đoạn hoặc từ khóa tìm kiếm</p>
              </div>
            ) : (
              paginatedProjects.map((project: PortfolioProjectItem) => (
                <div
                  key={project.id}
                  className="p-4 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xs space-y-3 flex flex-col justify-between"
                >
                  <div className="space-y-3">
                    <div className="relative h-40 w-full rounded-xl overflow-hidden bg-slate-100 dark:bg-slate-800">
                      <ResilientImage
                        src={project.imageUrl}
                        alt={project.name}
                        className="w-full h-full object-cover"
                        fallback={
                          <div className="flex h-full flex-col items-center justify-center gap-1.5 text-slate-400 dark:text-slate-500">
                            <FolderKanban className="w-7 h-7 opacity-60" />
                            <span className="text-xs font-medium">Chưa có ảnh dự án</span>
                          </div>
                        }
                      />
                      <div className="absolute top-2.5 right-2.5">
                        <span className={`px-2.5 py-1 rounded-full text-[10px] font-bold shadow-xs ${project.stageBadgeClass}`}>
                          {project.stageLabel}
                        </span>
                      </div>
                    </div>

                    <div>
                      <div className="text-[11px] font-mono font-bold text-slate-400">{project.code}</div>
                      <h3 className="font-bold text-sm text-slate-900 dark:text-white leading-snug">
                        {project.name}
                      </h3>
                      <div className="text-xs text-slate-500 mt-1">
                        Chủ đầu tư: <strong className="text-slate-700 dark:text-slate-300">{project.customerName}</strong>
                      </div>
                    </div>

                    <div className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
                      <div className="flex justify-between">
                        <span className="text-slate-500">KTS chủ trì:</span>
                        <span className="font-medium text-slate-800 dark:text-slate-200">{project.leadArchitect}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-500">Ngân sách dự kiến:</span>
                        <span className="font-bold font-mono text-slate-900 dark:text-white">{project.estimatedBudgetFormatted}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-500">Biên lợi nhuận:</span>
                        <span className="font-semibold text-slate-600 dark:text-slate-400">{project.grossMarginFormatted}</span>
                      </div>
                    </div>

                    <div>
                      <div className="flex justify-between text-xs text-slate-500 mb-1">
                        <span>Tiến độ thực tế</span>
                        <span className="font-bold text-slate-800 dark:text-slate-200">{project.progressPercent === null ? 'Chưa có dữ liệu' : `${project.progressPercent}%`}</span>
                      </div>
                      <div className="w-full bg-slate-100 dark:bg-slate-800 h-2 rounded-full overflow-hidden">
                        <div
                          className="bg-amber-600 h-full rounded-full transition-all"
                          style={{ width: `${project.progressPercent ?? 0}%` }}
                        />
                      </div>
                    </div>
                  </div>

                  <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between">
                    <div className="text-[11px] text-slate-400 truncate max-w-[160px]">
                      Hạn: {project.deadlineDate}
                    </div>
                    <Link
                      href={`/dashboard/interior/projects/${project.id}`}
                      className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold shadow-2xs transition-colors inline-flex items-center gap-1"
                    >
                      Xem chi tiết <ChevronRight className="w-3.5 h-3.5" />
                    </Link>
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {/* Thanh điều hướng phân trang (Pagination Toolbar) */}
        <div className="px-4 py-3.5 sm:px-6 border-t border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
            <span>
              Hiển thị <strong className="font-semibold text-slate-800 dark:text-slate-200">{totalItems === 0 ? 0 : startIndex + 1}</strong> – <strong className="font-semibold text-slate-800 dark:text-slate-200">{endIndex}</strong> trên tổng số <strong className="font-semibold text-slate-800 dark:text-slate-200">{totalItems}</strong> dự án
            </span>
            <div className="h-4 w-px bg-slate-200 dark:bg-slate-700 hidden sm:block" />
            <div className="flex items-center gap-1.5">
              <label htmlFor="pageSizeSelect" className="text-slate-500 text-xs">Mỗi trang:</label>
              <select
                id="pageSizeSelect"
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setCurrentPage(1);
                }}
                className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-800 dark:text-slate-200 font-medium focus:outline-hidden focus:ring-2 focus:ring-amber-500 cursor-pointer"
              >
                <option value={10}>10 dự án</option>
                <option value={20}>20 dự án</option>
                <option value={50}>50 dự án</option>
              </select>
            </div>
          </div>

          {totalPages > 1 && (
            <div className="flex items-center gap-1 text-xs">
              {/* Nút Previous */}
              <button
                type="button"
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                disabled={safeCurrentPage === 1}
                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                title="Trang trước"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>

              {/* Danh sách trang */}
              {getPageNumbers(safeCurrentPage, totalPages).map((p, idx) => {
                if (p === '...') {
                  return (
                    <span key={`ellipsis-${idx}`} className="px-2 py-1 text-slate-400 select-none">
                      ...
                    </span>
                  );
                }
                const pageNum = Number(p);
                const isActive = pageNum === safeCurrentPage;
                return (
                  <button
                    key={`page-${pageNum}`}
                    type="button"
                    onClick={() => setCurrentPage(pageNum)}
                    className={`min-w-[32px] h-8 px-2 rounded-lg font-medium text-xs transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-amber-600 text-white font-bold shadow-2xs'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    {pageNum}
                  </button>
                );
              })}

              {/* Nút Next */}
              <button
                type="button"
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                disabled={safeCurrentPage >= totalPages}
                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                title="Trang kế tiếp"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
      </div>
      </div>

      {/* ─── 03. TẦNG 3: 3 THẺ ĐIỀU HÀNH &amp; PHÂN TÍCH ─────────────────────── */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Card 1: Tổng quan tiến độ */}
        <div className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-2xs flex flex-col justify-between">
          <div className="flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-blue-600" />
            <h2 className="font-bold text-sm text-slate-900 dark:text-white">
              Tổng quan tiến độ
            </h2>
          </div>

          <div className="py-4 flex items-center justify-between gap-4">
            {/* Donut Chart */}
            <div className="relative w-28 h-28 flex-shrink-0">
              {data.progressOverview.overallProgressPercent !== null && <svg className="w-full h-full transform -rotate-90" viewBox="0 0 100 100">
                {/* Background Ring */}
                <circle
                  cx="50"
                  cy="50"
                  r="38"
                  fill="transparent"
                  stroke="#E2E8F0"
                  strokeWidth="9"
                  className="dark:stroke-slate-800"
                />
              </svg>}
              <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                <span className="text-xl font-black text-slate-900 dark:text-white leading-none">
                  {data.progressOverview.overallProgressPercent === null ? '—' : `${data.progressOverview.overallProgressPercent}%`}
                </span>
                <span className="text-[10px] text-slate-400 font-medium mt-0.5">
                  Tổng tiến độ
                </span>
              </div>
            </div>

            {/* Legend */}
            <div className="space-y-2 text-xs flex-1">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-slate-600 dark:text-slate-400">
                  <span className="w-2.5 h-2.5 rounded-full bg-blue-600" />
                  Đúng tiến độ
                </span>
                <span className="font-bold text-slate-900 dark:text-white">
                  {data.progressOverview.onTrackPercent === null ? '—' : `${data.progressOverview.onTrackPercent}%`}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-slate-600 dark:text-slate-400">
                  <span className="w-2.5 h-2.5 rounded-full bg-amber-500" />
                  Chậm tiến độ
                </span>
                <span className="font-bold text-slate-900 dark:text-white">
                  {data.progressOverview.delayedPercent === null ? '—' : `${data.progressOverview.delayedPercent}%`}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-slate-600 dark:text-slate-400">
                  <span className="w-2.5 h-2.5 rounded-full bg-slate-400" />
                  Hoàn thành
                </span>
                <span className="font-bold text-slate-900 dark:text-white">
                  {data.progressOverview.completedPercent === null ? '—' : `${data.progressOverview.completedPercent}%`}
                </span>
              </div>
            </div>
          </div>

          <div className="p-2.5 rounded-xl bg-blue-50/70 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 text-xs font-semibold flex items-center gap-2">
            <Info className="w-4 h-4 text-blue-600 flex-shrink-0" />
            <span>{data.progressOverview.specialAttentionNote}</span>
          </div>
        </div>

        {/* Card 2: Tình hình tài chính dự án */}
        <div className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-2xs flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <CircleDollarSign className="w-4 h-4 text-emerald-600" />
              <h2 className="font-bold text-sm text-slate-900 dark:text-white">
                Tình hình tài chính dự án
              </h2>
            </div>
            <button
              type="button"
              className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
            >
              {data.financialSummary.period}
              <ChevronDown className="w-3 h-3" />
            </button>
          </div>

          {/* 2x2 Financial Summary Grid (prevents overlap inside 1/3-width card) */}
          <div className="grid grid-cols-2 gap-3 py-4">
            <div className="min-w-0 space-y-1 rounded-xl bg-slate-50/70 dark:bg-slate-800/50 p-3">
              <p className="text-[11px] text-slate-500 dark:text-slate-400 font-medium truncate">
                Tổng giá trị HĐ
              </p>
              <p className="text-sm font-bold text-slate-900 dark:text-white tabular-nums break-words leading-snug">
                {data.financialSummary.totalContractFormatted}
              </p>
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                <Coins className="w-3 h-3 text-amber-500 shrink-0" />
                {data.financialSummary.contractGrowthPercent === null ? '—' : `${data.financialSummary.contractGrowthPercent}%`}
              </span>
            </div>

            <div className="min-w-0 space-y-1 rounded-xl bg-slate-50/70 dark:bg-slate-800/50 p-3">
              <p className="text-[11px] text-slate-500 dark:text-slate-400 font-medium truncate">
                Đã thu
              </p>
              <p className="text-sm font-bold text-slate-900 dark:text-white tabular-nums break-words leading-snug">
                {data.financialSummary.collectedFormatted}
              </p>
              <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                {data.financialSummary.collectedGrowthPercent !== null && <TrendingUp className="w-3 h-3 shrink-0" />}
                {data.financialSummary.collectedGrowthPercent === null ? '—' : `${data.financialSummary.collectedGrowthPercent}%`}
              </span>
            </div>

            <div className="min-w-0 space-y-1 rounded-xl bg-slate-50/70 dark:bg-slate-800/50 p-3">
              <p className="text-[11px] text-slate-500 dark:text-slate-400 font-medium truncate">
                Còn phải thu
              </p>
              <p className="text-xs font-bold text-slate-900 dark:text-white tabular-nums break-words leading-snug">
                {data.financialSummary.receivableFormatted}
              </p>
              <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                <Clock className="w-3 h-3 shrink-0" />
              </span>
            </div>

            <div className="min-w-0 space-y-1 rounded-xl bg-slate-50/70 dark:bg-slate-800/50 p-3">
              <p className="text-[11px] text-slate-500 dark:text-slate-400 font-medium truncate">
                Lợi nhuận thực tế
              </p>
              <p className="text-xs font-bold text-slate-900 dark:text-white tabular-nums break-words leading-snug">
                {data.financialSummary.actualProfitFormatted}
              </p>
              <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                {data.financialSummary.profitGrowthPercent !== null && <TrendingUp className="w-3 h-3 shrink-0" />}
                {data.financialSummary.profitGrowthPercent === null ? '—' : `${data.financialSummary.profitGrowthPercent}%`}
              </span>
            </div>
          </div>

          {/* Average Margin Footer */}
          <div className="p-2.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 text-xs font-semibold flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-600 flex-shrink-0" />
            <span>{data.financialSummary.averageMarginNote}</span>
          </div>
        </div>

        {/* Card 3: Cảnh báo &amp; Công việc cần làm */}
        <div className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-2xs flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Bell className="w-4 h-4 text-amber-500" />
              <h2 className="font-bold text-sm text-slate-900 dark:text-white">
                Cảnh báo &amp; Công việc cần làm
              </h2>
            </div>
            <Link
              href="/dashboard/interior/schedule"
              className="text-xs font-semibold text-blue-600 hover:underline inline-flex items-center gap-1"
            >
              Xem tất cả →
            </Link>
          </div>

          <div className="py-2 space-y-2.5 max-h-56 overflow-y-auto pr-1">
            {data.actionAlerts.map((alert) => (
              <div
                key={alert.id}
                className="flex items-center justify-between gap-2.5 text-xs"
              >
                <div className="flex items-center gap-2 min-w-0">
                  {alert.type === 'critical' ? (
                    <span className="w-5 h-5 rounded-full bg-rose-100 text-rose-600 dark:bg-rose-950 dark:text-rose-400 flex items-center justify-center flex-shrink-0">
                      <AlertTriangle className="w-3 h-3" />
                    </span>
                  ) : alert.type === 'warning' ? (
                    <span className="w-5 h-5 rounded-full bg-amber-100 text-amber-600 dark:bg-amber-950 dark:text-amber-400 flex items-center justify-center flex-shrink-0">
                      <Info className="w-3 h-3" />
                    </span>
                  ) : alert.type === 'info' ? (
                    <span className="w-5 h-5 rounded-full bg-blue-100 text-blue-600 dark:bg-blue-950 dark:text-blue-400 flex items-center justify-center flex-shrink-0">
                      <Info className="w-3 h-3" />
                    </span>
                  ) : (
                    <span className="w-5 h-5 rounded-full bg-emerald-100 text-emerald-600 dark:bg-emerald-950 dark:text-emerald-400 flex items-center justify-center flex-shrink-0">
                      <CheckCircle2 className="w-3 h-3" />
                    </span>
                  )}
                  <p className="text-slate-800 dark:text-slate-200 truncate font-medium">
                    {alert.title}
                  </p>
                </div>
                <span className="text-[11px] text-slate-400 whitespace-nowrap flex-shrink-0">
                  {alert.timeAgo}
                </span>
              </div>
            ))}
          </div>

          <div className="pt-2" />
        </div>
      </div>

      {/* ─── 05. MODAL KHỞI TẠO DỰ ÁN MỚI (PROJECT INTAKE MODAL) ───────────────────── */}
      {isCreateModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="relative w-full max-w-2xl bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-2xl p-6 sm:p-8 my-8 text-slate-900 dark:text-slate-100 animate-in fade-in zoom-in-95 duration-200">
            {/* Header */}
            <div className="flex items-start justify-between pb-4 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-amber-500 to-amber-600 text-white flex items-center justify-center shadow-md">
                  <FolderKanban className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    Khởi tạo Dự án Nội thất
                    <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200 dark:bg-amber-950/60 dark:text-amber-400 dark:border-amber-800">
                      Bước 1: Intake
                    </span>
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Khởi tạo hồ sơ tổng thầu trước khi chuyển sang Design Studio và bóc tách BOQ/BOM
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsCreateModalOpen(false)}
                className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                aria-label="Đóng"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Content: Success State vs Form State */}
            {createdSuccessProject ? (
              <div className="py-8 space-y-6 text-center">
                <div className="w-16 h-16 rounded-full bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto border border-emerald-200 dark:border-emerald-800 shadow-sm">
                  <Check className="w-8 h-8 stroke-[3]" />
                </div>
                <div className="space-y-2">
                  <h4 className="text-xl font-bold text-slate-900 dark:text-white">
                    Khởi tạo dự án thành công!
                  </h4>
                  <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                    Hồ sơ dự án <span className="font-semibold text-slate-900 dark:text-slate-100">{createdSuccessProject.name}</span> (<span className="font-mono text-amber-600 font-bold">{createdSuccessProject.code}</span>) đã được lưu vào hệ thống.
                  </p>
                </div>

                {/* Workflow Guidance Box */}
                <div className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60 rounded-2xl p-4 text-left space-y-2 max-w-lg mx-auto">
                  <p className="text-xs font-bold uppercase tracking-wider text-slate-400">
                    Luồng nghiệp vụ kế tiếp theo chuẩn Bella Interior:
                  </p>
                  <div className="flex items-center gap-3 text-xs text-slate-700 dark:text-slate-300">
                    <span className="w-5 h-5 rounded-full bg-blue-100 dark:bg-blue-900/60 text-blue-700 dark:text-blue-300 flex items-center justify-center font-bold text-[10px]">2</span>
                    <span><strong>Bước 2: Design Studio:</strong> Duyệt mặt bằng 2D &amp; phối cảnh 3D (Design Lock R1.0)</span>
                  </div>
                  <div className="flex items-center gap-3 text-xs text-slate-700 dark:text-slate-300">
                    <span className="w-5 h-5 rounded-full bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300 flex items-center justify-center font-bold text-[10px]">3</span>
                    <span><strong>Bước 3: Chỉ định vật liệu:</strong> Bảng mẫu thực tế (Spec Lock - Gỗ, Đá, Phụ kiện)</span>
                  </div>
                  <div className="flex items-center gap-3 text-xs text-slate-700 dark:text-slate-300">
                    <span className="w-5 h-5 rounded-full bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300 flex items-center justify-center font-bold text-[10px]">4</span>
                    <span><strong>Bước 4: BOQ &amp; BOM:</strong> Lập bảng giá thương mại &amp; bóc tách xưởng sản xuất</span>
                  </div>
                </div>

                {/* Next Actions */}
                <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
                  <Link
                    href={`/dashboard/interior/design?projectId=${createdSuccessProject.id}`}
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-semibold text-xs sm:text-sm shadow-md transition-all cursor-pointer"
                  >
                    <Sparkles className="w-4 h-4" />
                    Chuyển sang Design Studio (Bước 2)
                  </Link>
                  <Link
                    href={`/dashboard/interior/projects/${createdSuccessProject.id}`}
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold text-xs sm:text-sm transition-all cursor-pointer"
                  >
                    Xem chi tiết hồ sơ
                  </Link>
                  <button
                    type="button"
                    onClick={() => setIsCreateModalOpen(false)}
                    className="w-full sm:w-auto px-4 py-2.5 rounded-xl text-slate-500 hover:text-slate-900 dark:hover:text-white text-xs sm:text-sm font-semibold transition-all cursor-pointer"
                  >
                    Ở lại danh sách
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleCreateProject} className="space-y-4 pt-4">
                {createError && (
                  <div className="p-3 rounded-xl bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300 border border-rose-200 dark:border-rose-800 text-xs flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 flex-shrink-0" />
                    <span>{createError}</span>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {/* Mã dự án */}
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Mã dự án (Hệ thống tự cấp)
                    </label>
                    <input
                      type="text"
                      value={formData.code}
                      onChange={(e) => setFormData({ ...formData, code: e.target.value })}
                      required
                      className="w-full px-3.5 py-2 rounded-xl text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono font-bold text-amber-600 dark:text-amber-400 focus:outline-none focus:ring-2 focus:ring-amber-500/20"
                    />
                  </div>

                  {/* Phân loại công trình */}
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Loại hình công trình
                    </label>
                    <select
                      value={formData.projectType}
                      onChange={(e) => setFormData({ ...formData, projectType: e.target.value })}
                      className="w-full px-3.5 py-2 rounded-xl text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500/20"
                    >
                      {Object.entries(PROJECT_TYPES).map(([val, label]) => (
                        <option key={val} value={val}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Tên dự án */}
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Tên dự án nội thất <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      placeholder="VD: Villa Thảo Điền Riverside, Penthouse Serenity Sky..."
                      value={formData.name}
                      onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                      required
                      className="w-full px-3.5 py-2 rounded-xl text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/20"
                    />
                  </div>

                  {/* CRM Customer Picker */}
                  <div className="sm:col-span-2" ref={customerSearchRef}>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Khách hàng CRM <span className="text-rose-500">*</span>
                      <span className="ml-1.5 font-normal text-slate-400">(Bắt buộc tạo khách hàng trước)</span>
                    </label>

                    {selectedCustomer ? (
                      /* Selected customer chip */
                      <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800">
                        <div className="w-7 h-7 rounded-lg bg-emerald-600 text-white flex items-center justify-center font-bold text-xs flex-shrink-0">
                          {selectedCustomer.name.charAt(0)}
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-xs font-semibold text-emerald-800 dark:text-emerald-200 truncate">{selectedCustomer.name}</p>
                          <p className="text-[10px] text-emerald-600 dark:text-emerald-400">
                            {selectedCustomer.code}
                            {selectedCustomer.primaryPhone && ` · ${selectedCustomer.primaryPhone}`}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedCustomer(null);
                            setCustomerSearchQuery('');
                            setFormData({ ...formData, customerPhone: '' });
                          }}
                          className="p-1 rounded-lg text-emerald-600 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors flex-shrink-0"
                          aria-label="Xóa khách hàng đã chọn"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : (
                      /* Search input + dropdown */
                      <div className="relative">
                        <div className="relative">
                          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 pointer-events-none" />
                          {customerSearchLoading && (
                            <Loader2 className="absolute right-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 animate-spin" />
                          )}
                          <input
                            type="text"
                            placeholder="Tìm kiếm theo tên, mã KH, số điện thoại..."
                            value={customerSearchQuery}
                            onChange={(e) => {
                              setCustomerSearchQuery(e.target.value);
                              setShowCustomerDropdown(false);
                            }}
                            onFocus={() => {
                              if (customerSearchResults.length > 0) setShowCustomerDropdown(true);
                            }}
                            className="w-full pl-9 pr-8 py-2 rounded-xl text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-400"
                          />
                        </div>

                        {showCustomerDropdown && customerSearchResults.length > 0 && (
                          <div className="absolute z-50 w-full mt-1 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-700 shadow-xl max-h-56 overflow-y-auto">
                            {customerSearchResults.map((c) => (
                              <button
                                key={c.id}
                                type="button"
                                className="w-full flex items-center gap-2.5 px-3 py-2.5 hover:bg-amber-50 dark:hover:bg-amber-950/30 transition-colors text-left first:rounded-t-xl last:rounded-b-xl"
                                onClick={() => {
                                  setSelectedCustomer(c);
                                  setCustomerSearchQuery('');
                                  setShowCustomerDropdown(false);
                                  if (c.primaryPhone) {
                                    setFormData((prev) => ({ ...prev, customerPhone: c.primaryPhone! }));
                                  }
                                }}
                              >
                                <div className="w-7 h-7 rounded-lg bg-blue-600 text-white flex items-center justify-center font-bold text-xs flex-shrink-0">
                                  {c.name.charAt(0)}
                                </div>
                                <div className="flex-1 min-w-0">
                                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">{c.name}</p>
                                  <p className="text-[10px] text-slate-500 dark:text-slate-400">
                                    {c.code}
                                    {c.primaryPhone && ` · ${c.primaryPhone}`}
                                  </p>
                                </div>
                                {c.status === 'active' && (
                                  <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 font-semibold flex-shrink-0">Đang hoạt động</span>
                                )}
                              </button>
                            ))}
                          </div>
                        )}

                        {/* No results hint */}
                        {customerSearchQuery.trim().length >= 2 && !customerSearchLoading && customerSearchResults.length === 0 && (
                          <div className="mt-1.5 flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                            <Users className="w-3.5 h-3.5" />
                            <span>Không tìm thấy khách hàng.</span>
                            <Link
                              href="/dashboard/interior/customers"
                              target="_blank"
                              className="text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-0.5"
                            >
                              Tạo mới tại đây
                              <ExternalLinkIcon className="w-2.5 h-2.5" />
                            </Link>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Số điện thoại */}
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Số điện thoại liên hệ
                    </label>
                    <input
                      type="text"
                      placeholder="VD: 0912 345 678"
                      value={formData.customerPhone}
                      onChange={(e) => setFormData({ ...formData, customerPhone: e.target.value })}
                      className="w-full px-3.5 py-2 rounded-xl text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/20"
                    />
                  </div>

                  {/* Địa chỉ công trình */}
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Địa chỉ thi công công trình
                    </label>
                    <input
                      type="text"
                      placeholder="VD: Căn 12A-04 Tháp B, Khu đô thị Sala, TP. Thủ Đức, TP.HCM"
                      value={formData.siteAddress}
                      onChange={(e) => setFormData({ ...formData, siteAddress: e.target.value })}
                      className="w-full px-3.5 py-2 rounded-xl text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/20"
                    />
                  </div>

                  {/* KTS chủ trì */}
                  {/* Ngân sách dự kiến */}
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Ngân sách dự kiến (VNĐ)
                    </label>
                    <input
                      type="number"
                      step={50000000}
                      value={formData.estimatedBudget}
                      onChange={(e) => setFormData({ ...formData, estimatedBudget: e.target.value })}
                      className="w-full px-3.5 py-2 rounded-xl text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 font-bold focus:outline-none focus:ring-2 focus:ring-amber-500/20"
                    />
                  </div>

                  {/* Hạn hoàn thành kỳ vọng */}
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Hạn hoàn thành kỳ vọng
                    </label>
                    <input
                      type="date"
                      value={formData.targetCompletionDate}
                      onChange={(e) => setFormData({ ...formData, targetCompletionDate: e.target.value })}
                      className="w-full px-3.5 py-2 rounded-xl text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500/20"
                    />
                  </div>
                </div>

                {/* Footer Buttons */}
                <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => setIsCreateModalOpen(false)}
                    disabled={createSubmitting}
                    className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold transition-colors cursor-pointer"
                  >
                    Hủy bỏ
                  </button>
                  <button
                    type="submit"
                    disabled={createSubmitting}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-amber-600 to-amber-700 hover:from-amber-700 hover:to-amber-800 text-white font-semibold text-xs shadow-sm transition-all disabled:opacity-50 cursor-pointer"
                  >
                    {createSubmitting ? (
                      <>
                        <span className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                        Đang khởi tạo...
                      </>
                    ) : (
                      <>
                        <Plus className="w-4 h-4" />
                        Khởi tạo dự án
                      </>
                    )}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
