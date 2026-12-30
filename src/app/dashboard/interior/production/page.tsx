'use client';

/**
 * Bella Interior OS — Điều phối Sản xuất xưởng (Platform Manufacturing)
 *
 * Production tracking dashboard with persisted stage distribution.
 * Canonical truth: InteriorProductionAnalyticsService → /api/interior/production/analytics
 * Zero UI Calculation: all formatting, colors, SVG paths pre-computed server-side.
 *
 * HARD CONSTRAINTS:
 * - DO NOT modify src/components/layout/sidebar.tsx
 * - No math in this file; all numbers come pre-formatted from the API
 * - Light theme: bg-[#F8FAFC], green primary #2D7A4F
 */

import React, { Fragment, useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import type { ProductionOrderTableRow } from '@/products/bella-interior/domain/production-overview.types';
import OperationalAuditTrailCard from '@/components/interior/OperationalAuditTrailCard';
import { useProductionOverview } from '@/products/bella-interior/lib/use-production-overview';
import { PremiumSelect } from '@/components/ui/PremiumSelect';
import { FactoryManagement } from '@/components/interior/FactoryManagement';
import { StockSetupPanel } from '@/components/interior/StockSetupPanel';
import { ProductionReleaseDialog } from '@/components/interior/ProductionReleaseDialog';
import { ProductionExecutionPanel } from '@/components/interior/ProductionExecutionPanel';
import type { WorkshopReleaseGating } from '@/products/bella-interior/domain/contract-overview.types';

type SectionTab = 'overview' | 'orders' | 'warehouse' | 'reports';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isWorkshopReleaseGating(value: unknown): value is WorkshopReleaseGating {
  return isRecord(value)
    && typeof value.isEligible === 'boolean'
    && typeof value.statusBadge === 'string'
    && typeof value.statusText === 'string'
    && typeof value.releaseConditionsNote === 'string'
    && Array.isArray(value.criteria)
    && value.criteria.length > 0
    && value.criteria.every((criterion: unknown) => isRecord(criterion)
      && typeof criterion.id === 'string'
      && typeof criterion.label === 'string'
      && (typeof criterion.satisfied === 'boolean' || criterion.satisfied === null)
      && typeof criterion.evidence === 'string');
}

function releaseGatingFromOverview(overview: Record<string, unknown>): WorkshopReleaseGating | null {
  const persistedGating = overview.workshopReleaseGating;
  if (isWorkshopReleaseGating(persistedGating)) return persistedGating;

  const unavailableReason = overview.hasContract === false
    ? 'Chưa có hợp đồng trong hồ sơ dự án.'
    : overview.financeAccess === false
      ? 'Chưa có quyền đọc điều kiện hợp đồng và thanh toán.'
      : null;
  if (!unavailableReason) return null;

  return {
    isEligible: false,
    statusBadge: overview.hasContract === false ? 'Chưa có hợp đồng' : 'Chưa xác minh',
    statusText: 'Chưa thể xác nhận điều kiện phát lệnh.',
    criteria: [{
      id: 'crit-contract',
      label: 'Hồ sơ hợp đồng và điều kiện thanh toán đã xác minh',
      satisfied: false,
      evidence: unavailableReason,
    }],
    releaseConditionsNote: 'Lệnh sản xuất chỉ được phát khi điều kiện hợp đồng và các kiểm tra phía máy chủ đạt.',
  };
}

// ─── Icon Components (inline SVG, zero deps) ─────────────────────────────────

function IconRefresh({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0l3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182m0-4.991v4.99" />
    </svg>
  );
}

function IconPlus({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
    </svg>
  );
}

function IconChevronDown({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" />
    </svg>
  );
}

function IconCheck({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2.5} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
    </svg>
  );
}

function IconSettings({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={1.75} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M9.594 3.94c.09-.542.56-.94 1.11-.94h2.593c.55 0 1.02.398 1.11.94l.213 1.281c.063.374.313.686.645.87.074.04.147.083.22.127.325.196.72.257 1.075.124l1.217-.456a1.125 1.125 0 011.37.49l1.296 2.247a1.125 1.125 0 01-.26 1.431l-1.003.827c-.293.241-.438.613-.43.992a7.723 7.723 0 010 .255c-.008.378.137.75.43.991l1.004.827c.424.35.534.955.26 1.43l-1.298 2.247a1.125 1.125 0 01-1.369.491l-1.217-.456c-.355-.133-.75-.072-1.076.124a6.47 6.47 0 01-.22.128c-.331.183-.581.495-.644.869l-.213 1.281c-.09.543-.56.94-1.11.94h-2.594c-.55 0-1.019-.398-1.11-.94l-.213-1.281c-.062-.374-.312-.686-.644-.87a6.52 6.52 0 01-.22-.127c-.325-.196-.72-.257-1.076-.124l-1.217.456a1.125 1.125 0 01-1.369-.49l-1.297-2.247a1.125 1.125 0 01.26-1.431l1.004-.827c.292-.24.437-.613.43-.991a6.932 6.932 0 010-.255c.007-.38-.138-.751-.43-.992l-1.004-.827a1.125 1.125 0 01-.26-1.43l1.297-2.247a1.125 1.125 0 011.37-.491l1.216.456c.356.133.751.072 1.076-.124.072-.044.146-.086.22-.128.332-.183.582-.495.644-.869l.214-1.28z" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
    </svg>
  );
}

function IconGrid({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={1.75} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 6A2.25 2.25 0 016 3.75h2.25A2.25 2.25 0 0110.5 6v2.25a2.25 2.25 0 01-2.25 2.25H6a2.25 2.25 0 01-2.25-2.25V6zM3.75 15.75A2.25 2.25 0 016 13.5h2.25a2.25 2.25 0 012.25 2.25V18a2.25 2.25 0 01-2.25 2.25H6A2.25 2.25 0 013.75 18v-2.25zM13.5 6a2.25 2.25 0 012.25-2.25H18A2.25 2.25 0 0120.25 6v2.25A2.25 2.25 0 0118 10.5h-2.25a2.25 2.25 0 01-2.25-2.25V6zM13.5 15.75a2.25 2.25 0 012.25-2.25H18a2.25 2.25 0 012.25 2.25V18A2.25 2.25 0 0118 20.25h-2.25A2.25 2.25 0 0113.5 18v-2.25z" />
    </svg>
  );
}

function IconPackage({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={1.75} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M20.25 7.5l-.625 10.632a2.25 2.25 0 01-2.247 2.118H6.622a2.25 2.25 0 01-2.247-2.118L3.75 7.5M10 11.25h4M3.375 7.5h17.25c.621 0 1.125-.504 1.125-1.125v-1.5c0-.621-.504-1.125-1.125-1.125H3.375c-.621 0-1.125.504-1.125 1.125v1.5c0 .621.504 1.125 1.125 1.125z" />
    </svg>
  );
}

function IconTruck({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={1.75} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 18.75a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m3 0h6m-9 0H3.375a1.125 1.125 0 01-1.125-1.125V14.25m17.25 4.5a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m3 0h1.125c.621 0 1.129-.504 1.09-1.124a17.902 17.902 0 00-3.213-9.193 2.056 2.056 0 00-1.58-.86H14.25M16.5 18.75h-2.25m0-11.177v-.958c0-.568-.422-1.048-.987-1.106a48.554 48.554 0 00-10.026 0 1.106 1.106 0 00-.987 1.106v7.635m12-6.677v6.677m0 4.5v-4.5m0 0h-12" />
    </svg>
  );
}

function IconCalendar({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={1.75} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M6.75 3v2.25M17.25 3v2.25M3 18.75V7.5a2.25 2.25 0 012.25-2.25h13.5A2.25 2.25 0 0121 7.5v11.25m-18 0A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75m-18 0v-7.5A2.25 2.25 0 015.25 9h13.5A2.25 2.25 0 0121 11.25v7.5" />
    </svg>
  );
}

function IconCpu({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={1.75} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 3v1.5M4.5 8.25H3m18 0h-1.5M4.5 12H3m18 0h-1.5m-15 3.75H3m18 0h-1.5M8.25 19.5V21M12 3v1.5m0 15V21m3.75-18v1.5m0 15V21m-9-1.5h10.5a2.25 2.25 0 002.25-2.25V6.75a2.25 2.25 0 00-2.25-2.25H6.75A2.25 2.25 0 004.5 6.75v10.5a2.25 2.25 0 002.25 2.25zm.75-12h9v9h-9v-9z" />
    </svg>
  );
}

function IconClipboardCheck({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={1.75} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75m-3-7.036A11.959 11.959 0 013.598 6 11.99 11.99 0 003 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285z" />
    </svg>
  );
}

function IconDocument({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={1.75} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m0 12.75h7.5m-7.5 3H12M10.5 2.25H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z" />
    </svg>
  );
}

function IconCheckCircle({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={1.75} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
    </svg>
  );
}

function IconClock({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={1.75} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z" />
    </svg>
  );
}

function IconAlertTriangle({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={1.75} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" />
    </svg>
  );
}

function IconSearch({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 15.803 7.5 7.5 0 0016.803 15.803z" />
    </svg>
  );
}

function IconFilter({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 3c2.755 0 5.455.232 8.083.678.533.09.917.556.917 1.096v1.044a2.25 2.25 0 01-.659 1.591l-5.432 5.432a2.25 2.25 0 00-.659 1.591v2.927a2.25 2.25 0 01-1.244 2.013L9.75 21v-6.568a2.25 2.25 0 00-.659-1.591L3.659 7.409A2.25 2.25 0 013 5.818V4.774c0-.54.384-1.006.917-1.096A48.32 48.32 0 0112 3z" />
    </svg>
  );
}

function IconArrowUpRight({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 19.5l15-15m0 0H8.25m11.25 0v11.25" />
    </svg>
  );
}

function IconArrowRight({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M13.5 4.5L21 12m0 0l-7.5 7.5M21 12H3" />
    </svg>
  );
}

function IconX({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
    </svg>
  );
}

// ─── Stage Icon Selector ──────────────────────────────────────────────────────

function StageIcon({ iconName, className }: { iconName: string; className?: string }) {
  switch (iconName) {
    case 'lock': return <IconCalendar className={className} />;
    case 'cpu': return <IconCpu className={className} />;
    case 'settings': return <IconSettings className={className} />;
    case 'grid': return <IconGrid className={className} />;
    case 'clipboard-check': return <IconClipboardCheck className={className} />;
    case 'package': return <IconPackage className={className} />;
    case 'truck': return <IconTruck className={className} />;
    default: return <IconSettings className={className} />;
  }
}

// ─── Alert Icon Selector ──────────────────────────────────────────────────────

function AlertIcon({ iconType, className }: { iconType: string; className?: string }) {
  if (iconType === 'circle-alert') {
    return (
      <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m9-.75a9 9 0 11-18 0 9 9 0 0118 0zm-9 3.75h.008v.008H12v-.008z" />
      </svg>
    );
  }
  if (iconType === 'triangle-alert') {
    return <IconAlertTriangle className={className} />;
  }
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M11.25 11.25l.041-.02a.75.75 0 011.063.852l-.708 2.836a.75.75 0 001.063.853l.041-.021M21 12a9 9 0 11-18 0 9 9 0 0118 0zm-9-3.75h.008v.008H12V8.25z" />
    </svg>
  );
}

// ─── Main Page Component ──────────────────────────────────────────────────────

export default function ProductionDashboardPage() {
  const { data, availableProjects, hasLoaded, error, selectedProjectId, selectProject, refresh, connection, reconnect } = useProductionOverview();
  const [sectionTab, setSectionTab] = useState<SectionTab>('overview');
  const [activeTab, setActiveTab] = useState('all');
  const [releaseOpen, setReleaseOpen] = useState(false);
  const [releaseGating, setReleaseGating] = useState<{ projectId: string; gating: WorkshopReleaseGating } | null>(null);
  const [openingRelease, setOpeningRelease] = useState(false);
  const [releaseGateError, setReleaseGateError] = useState('');
  const [auditOrderId, setAuditOrderId] = useState<string | null>(null);
  const [showProjectDropdown, setShowProjectDropdown] = useState(false);
  const [projectSearchQuery, setProjectSearchQuery] = useState('');
  const [orderSearch, setOrderSearch] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [statusFilter, setStatusFilter] = useState('all');
  const dropdownRef = useRef<HTMLDivElement>(null);
  const selectedAuditOrder = data?.ordersTable.rows.find(row => row.recordId === auditOrderId) ?? null;
  const setSelectedAuditOrder = (row: ProductionOrderTableRow | null) => setAuditOrderId(row?.recordId ?? null);

  // Click outside listener for project selector dropdown
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setShowProjectDropdown(false);
      }
    }
    if (showProjectDropdown) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [showProjectDropdown]);

  useEffect(() => {
    setReleaseOpen(false);
    setReleaseGating(null);
    setReleaseGateError('');
  }, [data?.projectHeader.id]);

  async function openReleaseDialog() {
    const projectId = data?.projectHeader.id;
    if (!projectId || openingRelease) return;
    setOpeningRelease(true);
    setReleaseGateError('');
    try {
      const response = await fetch(`/api/interior/contracts?projectId=${encodeURIComponent(projectId)}`, { cache: 'no-store' });
      const payload: unknown = await response.json();
      if (!response.ok || !isRecord(payload) || payload.success !== true
        || !isRecord(payload.data) || !isRecord(payload.data.overview)) {
        throw new Error('RELEASE_GATING_UNAVAILABLE');
      }
      const gating = releaseGatingFromOverview(payload.data.overview);
      if (!gating) throw new Error('RELEASE_GATING_UNAVAILABLE');
      setReleaseGating({ projectId, gating });
      setReleaseOpen(true);
    } catch {
      setReleaseGateError('Không tải được điều kiện chuyển xưởng từ hồ sơ hợp đồng. Kiểm tra hợp đồng và quyền truy cập rồi thử lại.');
    } finally {
      setOpeningRelease(false);
    }
  }

  if (!hasLoaded) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-[#F8FAFC]">
        <div className="animate-spin rounded-full h-10 w-10 border-4 border-[#2D7A4F] border-t-transparent" />
      </div>
    );
  }

  if (!data) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] p-4 md:p-6">
        <div className="mx-auto max-w-6xl space-y-5">
          <div>
            <nav className="mb-1 flex items-center gap-1.5 text-xs text-slate-500">
              <Link href="/dashboard/interior" className="hover:text-slate-700">Sản xuất &amp; thi công</Link>
              <span>/</span>
              <span className="font-medium text-slate-800">Sản xuất xưởng</span>
            </nav>
            <h1 className="text-2xl font-bold text-slate-900">Điều phối sản xuất xưởng</h1>
            <p className="mt-0.5 text-sm text-slate-500">Theo dõi lệnh, công đoạn và tiến độ tại xưởng.</p>
          </div>

          <div role="alert" className="rounded-2xl border border-slate-200/80 bg-white p-4 sm:p-5 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-3.5">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-slate-900">
                {error ? 'Không thể tải dữ liệu sản xuất' : 'Chọn dự án sản xuất'}
              </p>
              <p className="text-xs text-slate-500 mt-0.5">
                {error ? 'Không thể tải dữ liệu sản xuất hoặc tài khoản chưa được cấp quyền.' : availableProjects.length > 0 ? 'Chọn dự án để xem dữ liệu sản xuất.' : 'Chưa có dự án trong phạm vi tài khoản.'}
              </p>
            </div>
            <div className="flex items-center gap-2 w-full sm:w-auto">
              {availableProjects.length > 0 && (
                <div className="flex-1 sm:w-64 min-w-0 text-left">
                  <PremiumSelect
                    ariaLabel="Chọn dự án khác"
                    placeholder="Chọn dự án sản xuất..."
                    value={selectedProjectId}
                    onChange={selectProject}
                    options={availableProjects.map(project => ({ value: project.id, label: project.label }))}
                  />
                </div>
              )}
              <button
                type="button"
                onClick={() => void refresh()}
                className="inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs sm:text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {error ? 'Thử lại' : 'Làm mới'}
              </button>
            </div>
          </div>

          <div className="space-y-4">
            <FactoryManagement />
            <StockSetupPanel />
          </div>
        </div>
      </div>
    );
  }

  const { kpis, workflowStages, efficiencyMetrics, timelineChart, ordersTable, alerts, workshopCapacities } = data;

  const unknownStage = workflowStages.find((stage) => stage.key === 'unknown') ?? null;
  const pipelineStages = workflowStages.filter((stage) => stage.key !== 'unknown');

  // Filter project dropdown list
  const filteredProjects = (data.availableProjects || []).filter((p) => {
    const q = projectSearchQuery.toLowerCase().trim();
    if (!q) return true;
    return p.label.toLowerCase().includes(q) || p.code.toLowerCase().includes(q);
  });

  const search = orderSearch.trim().toLocaleLowerCase('vi');
  const filteredRows = ordersTable.rows.filter(row =>
    (activeTab === 'all' || (activeTab === 'delayed' ? row.isDelayed : row.status === activeTab || (activeTab === 'completed' && row.status === 'manufacturing_completed'))) &&
    (statusFilter === 'all' || row.status === statusFilter) &&
    (!search || `${row.id} ${row.project} ${row.roomCategory} ${row.currentStageName}`.toLocaleLowerCase('vi').includes(search))
  );

  function jumpToUnknownOrders() {
    setActiveTab('all');
    setStatusFilter('all');
    const hasOtherRows = ordersTable.rows.some((row) => !row.currentStageName.toLocaleLowerCase('vi').includes('chưa xác định'));
    setOrderSearch(hasOtherRows ? 'Chưa xác định' : '');
    if (sectionTab !== 'overview' && sectionTab !== 'orders') {
      setSectionTab('orders');
    } else {
      document.getElementById('production-orders')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function jumpToDelayedOrders() {
    setActiveTab('delayed');
    setStatusFilter('all');
    setOrderSearch('');
    setSectionTab('orders');
  }

  const kpiCards = [
    { item: kpis.totalOrders, shortLabel: 'Tổng lệnh', icon: <IconDocument className="w-5 h-5" /> },
    { item: kpis.inProductionOrders, shortLabel: 'Đang sản xuất', icon: <IconSettings className="w-5 h-5" /> },
    { item: kpis.completedOrders, shortLabel: 'Hoàn thành', icon: <IconCheckCircle className="w-5 h-5" /> },
    { item: kpis.needsAttentionOrders, shortLabel: 'Trễ hạn', icon: <IconClock className="w-5 h-5" /> },
  ];

  const navTabs: Array<{ id: SectionTab; label: string }> = [
    { id: 'overview', label: 'Tổng quan' },
    { id: 'orders', label: 'Lệnh sản xuất' },
    { id: 'warehouse', label: 'Kho & xưởng' },
    { id: 'reports', label: 'Báo cáo' },
  ];

  const ordersSection = (
    <div id="production-orders" className="rounded-2xl border border-slate-200/80 bg-white shadow-2xs">
      {/* Header + Search + Filter */}
      <div className="p-5 pb-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-slate-900">Lệnh sản xuất</h2>
          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            <div className="relative flex-1 sm:flex-initial min-w-0">
              <IconSearch className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                placeholder="Tìm mã lệnh, hạng mục"
                aria-label="Tìm kiếm lệnh sản xuất"
                value={orderSearch}
                onChange={event => setOrderSearch(event.target.value)}
                className="w-full sm:w-56 rounded-lg border border-slate-200 bg-white py-1.5 pl-9 pr-3 text-sm text-slate-800 placeholder:text-slate-400 focus:border-[#2D7A4F] focus:outline-none focus:ring-1 focus:ring-[#2D7A4F]"
              />
            </div>
            <button
              type="button"
              aria-expanded={showFilters}
              onClick={() => setShowFilters(value => !value)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors cursor-pointer ${
                showFilters || statusFilter !== 'all'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <IconFilter className="h-4 w-4" />
              <span>{ordersTable.filterLabel}</span>
            </button>
          </div>
        </div>

        {showFilters && (
          <div className="mt-3 max-w-xs">
            <PremiumSelect
              ariaLabel="Lọc trạng thái lệnh"
              value={statusFilter}
              onChange={setStatusFilter}
              options={[
                { value: 'all', label: 'Tất cả trạng thái' },
                ...[...new Map(ordersTable.rows.map(row => [row.status, row.statusLabel])).entries()].map(([value, label]) => ({ value, label })),
              ]}
              buttonClassName="py-2 text-xs"
            />
          </div>
        )}

        {/* Filter pills */}
        <div className="mt-4 flex flex-wrap gap-2">
          {ordersTable.tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                activeTab === tab.id
                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-200/80'
                  : 'bg-white text-slate-600 border border-slate-200/80 hover:bg-slate-50'
              }`}
            >
              {tab.label} ({tab.count})
            </button>
          ))}
        </div>
      </div>

      {/* Compact 6-column Table */}
      <div className="overflow-x-auto border-t border-slate-100">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="bg-[#F3F5F2] text-xs font-semibold text-slate-600">
              <th className="px-5 py-3">Hạng mục</th>
              <th className="px-4 py-3">Công đoạn</th>
              <th className="px-4 py-3">Tiến độ</th>
              <th className="px-4 py-3">Hạn hoàn thành</th>
              <th className="px-4 py-3">Trạng thái</th>
              <th className="px-5 py-3 text-right"><span className="sr-only">Chi tiết</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filteredRows.length === 0 && (
              <tr>
                <td colSpan={6} className="px-5 py-10 text-center text-sm text-slate-500">
                  Không có lệnh sản xuất phù hợp.
                </td>
              </tr>
            )}
            {filteredRows.map((row) => {
              const isUnknownStage = row.currentStageName.toLocaleLowerCase('vi').includes('chưa xác định');
              return (
                <tr key={row.recordId} className="hover:bg-slate-50/70 transition-colors">
                  <td className="px-5 py-3.5">
                    <div className="font-semibold text-slate-900">{row.roomCategory}</div>
                    <div className="mt-0.5 text-xs text-slate-500">{row.project}</div>
                  </td>
                  <td className="px-4 py-3.5 whitespace-nowrap">
                    <span
                      className={`inline-flex items-center rounded-md px-2.5 py-1 text-xs font-medium ${
                        isUnknownStage
                          ? 'bg-amber-50 text-amber-800 border border-amber-200/70'
                          : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {row.currentStageName}
                    </span>
                  </td>
                  <td className="px-4 py-3.5 whitespace-nowrap">
                    <div className="flex items-center gap-2">
                      {row.progressPercent !== null && (
                        <div className="w-16 h-1.5 bg-slate-200 rounded-full overflow-hidden">
                          <div
                            className="h-full rounded-full transition-all"
                            style={{ width: `${row.progressPercent}%`, backgroundColor: row.progressBarColor }}
                          />
                        </div>
                      )}
                      <span className="text-sm text-slate-700">{row.progressFormatted}</span>
                    </div>
                  </td>
                  <td className="px-4 py-3.5 text-slate-600 whitespace-nowrap">
                    {row.deadlineFormatted || '—'}
                  </td>
                  <td className="px-4 py-3.5 whitespace-nowrap">
                    <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium ${row.statusBadgeClass}`}>
                      {row.statusLabel}
                    </span>
                    {row.isDelayed && <span className="ml-1.5 text-xs font-medium text-amber-700">Trễ hạn</span>}
                  </td>
                  <td className="px-5 py-3.5 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => setSelectedAuditOrder(row)}
                      className="inline-flex items-center gap-1 text-sm font-medium text-[#2D7A4F] hover:text-[#1F5938] hover:underline cursor-pointer"
                    >
                      <span>Chi tiết</span>
                      <IconArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F8FAFC] p-4 md:p-6">
      {releaseOpen && data.projectHeader.id && releaseGating?.projectId === data.projectHeader.id && (
        <ProductionReleaseDialog
          key={data.projectHeader.id}
          projectId={data.projectHeader.id}
          releaseGating={releaseGating.gating}
          onClose={() => setReleaseOpen(false)}
          onReleased={(orderNumber) => {
            setReleaseOpen(false);
            toast.success(orderNumber ? `Đã phát lệnh sản xuất ${orderNumber}.` : 'Đã phát lệnh sản xuất thành công.');
            void refresh();
          }}
        />
      )}

      <div className="mx-auto max-w-6xl space-y-5">
        {/* ═══ HEADER ════════════════════════════════════════════════════════ */}
        <div className="space-y-3">
          <nav className="flex items-center gap-1.5 text-xs text-slate-500">
            <Link href="/dashboard/interior" className="hover:text-slate-700 transition-colors">
              Sản xuất &amp; thi công
            </Link>
            <span className="text-slate-300">/</span>
            <span className="font-medium text-slate-800">Sản xuất xưởng</span>
          </nav>

          <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
            <div className="min-w-0">
              <h1 className="text-2xl font-bold tracking-tight text-slate-900">
                Điều phối sản xuất xưởng
              </h1>
              <p className="mt-0.5 text-sm text-slate-500">
                Theo dõi lệnh, công đoạn và tiến độ tại xưởng.
              </p>
            </div>

            {/* Project Selector + Refresh + Phát lệnh */}
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative" ref={dropdownRef}>
                <button
                  type="button"
                  onClick={() => setShowProjectDropdown((prev) => !prev)}
                  className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-800 hover:border-slate-300 hover:bg-slate-50 transition-colors shadow-2xs cursor-pointer"
                  title="Nhấp để chuyển đổi dự án sản xuất"
                >
                  <span className="text-slate-400 font-normal sm:hidden">Dự án:</span>
                  <span className="max-w-[200px] truncate">
                    {data.projectHeader.selectorLabel || data.projectHeader.name}
                  </span>
                  <IconChevronDown className={`h-4 w-4 text-slate-400 transition-transform ${showProjectDropdown ? 'rotate-180' : ''}`} />
                </button>

                {showProjectDropdown && (
                  <div className="interior-project-selector-menu absolute left-0 md:right-0 md:left-auto mt-1.5 w-80 max-w-[92vw] bg-white rounded-xl border border-slate-200 shadow-xl z-50 overflow-hidden animate-in fade-in zoom-in-95 duration-100">
                    <div className="p-2 border-b border-slate-100 bg-slate-50/50">
                      <input
                        type="text"
                        placeholder="Tìm kiếm dự án..."
                        value={projectSearchQuery}
                        onChange={(e) => setProjectSearchQuery(e.target.value)}
                        className="interior-project-selector-search w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-emerald-500 font-medium"
                        autoFocus
                      />
                    </div>
                    <div className="max-h-60 overflow-y-auto divide-y divide-slate-50 p-1">
                      {filteredProjects.length === 0 ? (
                        <div className="p-4 text-center text-xs text-slate-400">
                          Không tìm thấy dự án phù hợp
                        </div>
                      ) : (
                        filteredProjects.map((p) => {
                          const isSelected = p.id === selectedProjectId || p.code === data.projectHeader.code;
                          return (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() => {
                                selectProject(p.id);
                                setAuditOrderId(null);
                                setActiveTab('all');
                                setStatusFilter('all');
                                setOrderSearch('');
                                setShowProjectDropdown(false);
                                setProjectSearchQuery('');
                              }}
                              className={`w-full text-left p-2 rounded-lg flex items-center justify-between transition-colors text-xs cursor-pointer ${
                                isSelected
                                  ? 'bg-emerald-50 text-emerald-900 font-semibold'
                                  : 'hover:bg-slate-50 text-slate-700'
                              }`}
                            >
                              <div className="min-w-0 pr-2">
                                <p className="truncate font-medium">{p.label}</p>
                                <p className="text-[10px] text-slate-400 font-mono">{p.code}</p>
                              </div>
                              {isSelected && <IconCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />}
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => void refresh()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
                title="Làm mới dữ liệu"
              >
                <IconRefresh className="h-4 w-4 text-slate-500" />
                <span>Làm mới</span>
              </button>

              <button
                type="button"
                disabled={!data.projectHeader.id || openingRelease}
                onClick={() => void openReleaseDialog()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E6B43] px-4 py-2 text-sm font-medium text-white hover:bg-[#175535] disabled:opacity-40 transition-colors shadow-2xs cursor-pointer disabled:cursor-not-allowed"
              >
                <IconPlus className="h-4 w-4" />
                <span>{openingRelease ? 'Đang tải…' : 'Phát lệnh'}</span>
              </button>
            </div>
          </div>

          {releaseGateError && (
            <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {releaseGateError}
            </p>
          )}

          {/* ═══ HORIZONTAL SECTION TABS ═══════════════════════════════════ */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200">
            <div className="flex items-center gap-5 sm:gap-6 overflow-x-auto [scrollbar-width:none] max-w-full" role="tablist" aria-label="Điều hướng sản xuất xưởng">
              {navTabs.map((tab) => {
                const isActive = sectionTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => setSectionTab(tab.id)}
                    className={`relative whitespace-nowrap pb-3 text-sm transition-colors cursor-pointer ${
                      isActive
                        ? 'font-semibold text-slate-900'
                        : 'font-medium text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    {tab.label}
                    {isActive && (
                      <span className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-[#1E6B43]" />
                    )}
                  </button>
                );
              })}
            </div>

            <Link
              href={selectedProjectId ? `/dashboard/interior/installation?projectId=${encodeURIComponent(selectedProjectId)}` : '/dashboard/interior/installation'}
              className="inline-flex items-center gap-1 pb-3 text-sm font-medium text-[#1E6B43] hover:text-[#155031] transition-colors"
            >
              <span>Tiến độ lắp đặt</span>
              <IconArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          {/* Connection / Stale data subtle status */}
          {(connection !== 'live' || error) && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500" role="status">
              {connection !== 'live' && (
                <span>
                  {connection === 'connecting' ? 'Đang kết nối cập nhật trực tiếp…' : 'Mất kết nối cập nhật trực tiếp'}
                </span>
              )}
              {connection === 'disconnected' && (
                <button type="button" onClick={reconnect} className="font-medium text-[#1E6B43] underline cursor-pointer">
                  Kết nối lại
                </button>
              )}
              {error && (
                <span role="alert" className="text-amber-700">
                  Chưa tải được dữ liệu mới. Đang hiển thị lần tải trước; hãy thử Làm mới.
                </span>
              )}
            </div>
          )}
        </div>

        {/* ═══ TAB 1: TỔNG QUAN ═════════════════════════════════════════════ */}
        {sectionTab === 'overview' && (
          <div className="space-y-4">
            {/* 4 KPI Cards */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
              {kpiCards.map(({ item, shortLabel, icon }) => (
                <div
                  key={item.label}
                  className="flex items-center justify-between rounded-2xl border border-slate-200/80 bg-white p-4 shadow-2xs"
                >
                  <div>
                    <div className="text-xs font-medium text-slate-500">{shortLabel}</div>
                    <div className="mt-1.5 text-3xl font-bold tracking-tight text-slate-900">
                      {item.formattedValue}
                    </div>
                  </div>
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-[#2D7A4F]">
                    {icon}
                  </div>
                </div>
              ))}
            </div>

            {/* Highlighted Unknown-Stage Warning Banner */}
            {unknownStage && unknownStage.itemCount > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200/90 bg-amber-50 px-4 py-3">
                <div className="flex items-center gap-2.5 text-sm font-semibold text-amber-900">
                  <IconAlertTriangle className="h-5 w-5 shrink-0 text-amber-700" />
                  <span>{unknownStage.itemCount} hạng mục chưa xác định công đoạn</span>
                </div>
                <button
                  type="button"
                  onClick={jumpToUnknownOrders}
                  className="inline-flex items-center gap-1 text-sm font-semibold text-amber-900 hover:text-amber-950 hover:underline cursor-pointer"
                >
                  <span>Xem lệnh</span>
                  <IconArrowRight className="h-4 w-4" />
                </button>
              </div>
            )}

            {/* Công đoạn sản xuất */}
            <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-2xs">
              <h2 className="text-base font-semibold text-slate-900">Công đoạn sản xuất</h2>

              {/* Desktop horizontal stepper */}
              <div className="mt-5 hidden lg:flex items-start justify-between">
                {pipelineStages.map((stage, index) => {
                  const isCompleted = stage.status === 'completed';
                  const isInProgress = stage.status === 'in_progress';
                  return (
                    <Fragment key={stage.key}>
                      <div className="flex flex-col items-center text-center min-w-[76px]">
                        <div
                          className={`flex h-11 w-11 items-center justify-center rounded-xl transition-colors ${
                            isCompleted
                              ? 'bg-[#1E6B43] text-white shadow-xs'
                              : isInProgress
                                ? 'bg-emerald-100 text-[#1E6B43] ring-2 ring-[#1E6B43]/30'
                                : 'bg-slate-100 text-slate-400'
                          }`}
                        >
                          {isCompleted ? (
                            <IconCheck className="h-5 w-5" />
                          ) : (
                            <StageIcon iconName={stage.iconName} className="h-5 w-5" />
                          )}
                        </div>
                        <div
                          className={`mt-2 text-xs leading-tight whitespace-nowrap ${
                            isCompleted || isInProgress ? 'font-semibold text-slate-900' : 'font-medium text-slate-500'
                          }`}
                        >
                          {stage.label}
                        </div>
                        <div
                          className={`mt-1 text-[11px] whitespace-nowrap ${
                            isCompleted
                              ? 'font-semibold text-[#1E6B43]'
                              : isInProgress
                                ? 'font-semibold text-emerald-700'
                                : 'text-slate-400'
                          }`}
                        >
                          {stage.statusBadge ?? stage.itemCount}
                        </div>
                      </div>
                      {index < pipelineStages.length - 1 && (
                        <div
                          className={`mt-5 h-px flex-1 mx-1 ${isCompleted ? 'bg-[#1E6B43]/50' : 'bg-slate-200'}`}
                          aria-hidden="true"
                        />
                      )}
                    </Fragment>
                  );
                })}
              </div>

              {/* Mobile / Tablet compact grid */}
              <div className="mt-4 grid grid-cols-2 sm:grid-cols-3 gap-2.5 lg:hidden">
                {pipelineStages.map((stage) => {
                  const isCompleted = stage.status === 'completed';
                  const isInProgress = stage.status === 'in_progress';
                  return (
                    <div
                      key={stage.key}
                      className={`flex items-center gap-2.5 rounded-xl border p-3 ${
                        isCompleted
                          ? 'border-emerald-200 bg-emerald-50/50'
                          : isInProgress
                            ? 'border-emerald-200 bg-white ring-1 ring-[#1E6B43]/20'
                            : 'border-slate-200/80 bg-white'
                      }`}
                    >
                      <div
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                          isCompleted
                            ? 'bg-[#1E6B43] text-white'
                            : isInProgress
                              ? 'bg-emerald-100 text-[#1E6B43]'
                              : 'bg-slate-100 text-slate-400'
                        }`}
                      >
                        {isCompleted ? (
                          <IconCheck className="h-4 w-4" />
                        ) : (
                          <StageIcon iconName={stage.iconName} className="h-4 w-4" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div
                          className={`truncate text-xs ${
                            isCompleted || isInProgress ? 'font-semibold text-slate-900' : 'font-medium text-slate-500'
                          }`}
                        >
                          {stage.label}
                        </div>
                        <div
                          className={`text-[11px] truncate ${
                            isCompleted
                              ? 'font-semibold text-[#1E6B43]'
                              : isInProgress
                                ? 'font-semibold text-emerald-700'
                                : 'text-slate-400'
                          }`}
                        >
                          {stage.statusBadge ?? stage.itemCount}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Lệnh sản xuất */}
            {ordersSection}
          </div>
        )}

        {/* ═══ TAB 2: LỆNH SẢN XUẤT ═════════════════════════════════════════ */}
        {sectionTab === 'orders' && (
          <div className="space-y-4">
            {unknownStage && unknownStage.itemCount > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200/90 bg-amber-50 px-4 py-3">
                <div className="flex items-center gap-2.5 text-sm font-semibold text-amber-900">
                  <IconAlertTriangle className="h-5 w-5 shrink-0 text-amber-700" />
                  <span>{unknownStage.itemCount} hạng mục chưa xác định công đoạn</span>
                </div>
                <button
                  type="button"
                  onClick={jumpToUnknownOrders}
                  className="inline-flex items-center gap-1 text-sm font-semibold text-amber-900 hover:text-amber-950 hover:underline cursor-pointer"
                >
                  <span>Lọc lệnh</span>
                  <IconArrowRight className="h-4 w-4" />
                </button>
              </div>
            )}
            {ordersSection}
          </div>
        )}

        {/* ═══ TAB 3: KHO & XƯỞNG ═══════════════════════════════════════════ */}
        {sectionTab === 'warehouse' && (
          <div className="space-y-4">
            <FactoryManagement />
            <StockSetupPanel />
          </div>
        )}

        {/* ═══ TAB 4: BÁO CÁO ═══════════════════════════════════════════════ */}
        {sectionTab === 'reports' && (
          <div className="space-y-4">
            {/* Cảnh báo sản xuất */}
            <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-2xs">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-base font-semibold text-slate-900">{alerts.title}</h2>
                <button
                  type="button"
                  onClick={jumpToDelayedOrders}
                  className="inline-flex items-center gap-1 text-sm font-medium text-[#1E6B43] hover:underline cursor-pointer"
                >
                  <span>Xem lệnh trễ hạn</span>
                  <IconArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>

              {alerts.items.length === 0 ? (
                <div className="mt-3 flex items-center gap-2 text-sm text-slate-600">
                  <IconCheckCircle className="h-5 w-5 shrink-0 text-[#2D7A4F]" />
                  <span>Không có lệnh trễ hạn</span>
                </div>
              ) : (
                <div className="mt-3 space-y-2.5">
                  {alerts.items.map((alert) => (
                    <div
                      key={alert.id}
                      className={`flex items-start gap-3 rounded-xl p-3 text-sm ${
                        alert.severity === 'danger'
                          ? 'bg-red-50 border border-red-100'
                          : alert.severity === 'warning'
                            ? 'bg-amber-50 border border-amber-100'
                            : 'bg-blue-50 border border-blue-100'
                      }`}
                    >
                      <AlertIcon iconType={alert.iconType} className={`w-4 h-4 shrink-0 mt-0.5 ${alert.iconClass}`} />
                      <div className="flex-1 min-w-0 text-slate-700">{alert.message}</div>
                      <span className="text-xs text-slate-500 shrink-0">{alert.timeFormatted}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Báo cáo sản xuất (compact unavailable notice) */}
            <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-2xs">
              <h2 className="text-base font-semibold text-slate-900">Báo cáo sản xuất</h2>
              <div className="mt-4 divide-y divide-slate-100">
                {[
                  { title: efficiencyMetrics.title || 'Hiệu suất sản xuất', reason: efficiencyMetrics.unavailableReason },
                  { title: timelineChart.title || 'Tiến độ theo thời gian', reason: timelineChart.unavailableReason },
                  { title: workshopCapacities.title || 'Năng suất theo xưởng', reason: workshopCapacities.unavailableReason },
                ].map((metric) => (
                  <div key={metric.title} className="flex flex-col gap-1 py-3.5 sm:flex-row sm:items-center sm:justify-between">
                    <div className="font-medium text-sm text-slate-800">{metric.title}</div>
                    <div className="text-sm text-slate-500 sm:text-right">
                      <span className="font-medium text-slate-600">Chưa có dữ liệu</span>
                      {metric.reason && (
                        <p className="mt-0.5 text-xs text-slate-400 max-w-md">{metric.reason}</p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ═══ MODAL: CHI TIẾT & DẤU VẾT THỜI GIAN LỆNH SẢN XUẤT ══════════════ */}
      {selectedAuditOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto animate-in fade-in zoom-in-95 duration-150 p-6 space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
              <div className="min-w-0">
                <h3 className="font-bold text-slate-900 text-base">
                  {selectedAuditOrder.roomCategory} — {selectedAuditOrder.project}
                </h3>
                <p className="mt-0.5 text-xs text-slate-500 break-all">
                  Mã lệnh: <span className="font-mono">#{selectedAuditOrder.id}</span> · Phụ trách:{' '}
                  <span className="font-medium text-slate-700">{selectedAuditOrder.workshopManagerName || 'Chưa có dữ liệu'}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedAuditOrder(null)}
                className="p-1.5 rounded-xl hover:bg-slate-100 text-slate-400 hover:text-slate-600 cursor-pointer shrink-0"
              >
                <IconX className="w-5 h-5" />
              </button>
            </div>

            {selectedAuditOrder.sourceKind === 'manufacturing' ? (
              <ProductionExecutionPanel
                key={selectedAuditOrder.recordId}
                projectId={data.projectHeader.id}
                orderId={selectedAuditOrder.recordId}
                refreshToken={data}
                onChanged={() => void refresh()}
                auditTrail={
                  <div className="space-y-3">
                    <OperationalAuditTrailCard
                      createdAt={selectedAuditOrder.createdAt}
                      createdByName={selectedAuditOrder.createdByName || 'Chưa có dữ liệu'}
                      startedAt={selectedAuditOrder.startedAt}
                      startedByName={selectedAuditOrder.startedByName || 'Chưa có dữ liệu'}
                      completedAt={selectedAuditOrder.completedAt}
                      completedByName={selectedAuditOrder.completedByName || 'Chưa có dữ liệu'}
                      executionDuration={selectedAuditOrder.executionDuration || 'Chưa có dữ liệu'}
                      missingDataLabel="Chưa có dữ liệu"
                      statusHistory={selectedAuditOrder.statusHistory}
                      status={selectedAuditOrder.status}
                      title="Dấu vết thời gian & Lịch sử sản xuất xưởng"
                    />
                    {!selectedAuditOrder.statusHistory?.length && (
                      <p className="text-xs text-slate-500">Chưa có lịch sử chuyển trạng thái được ghi nhận.</p>
                    )}
                  </div>
                }
              />
            ) : (
              <>
                <OperationalAuditTrailCard
                  createdAt={selectedAuditOrder.createdAt}
                  createdByName={selectedAuditOrder.createdByName || 'Chưa có dữ liệu'}
                  startedAt={selectedAuditOrder.startedAt}
                  startedByName={selectedAuditOrder.startedByName || 'Chưa có dữ liệu'}
                  completedAt={selectedAuditOrder.completedAt}
                  completedByName={selectedAuditOrder.completedByName || 'Chưa có dữ liệu'}
                  executionDuration={selectedAuditOrder.executionDuration || 'Chưa có dữ liệu'}
                  missingDataLabel="Chưa có dữ liệu"
                  statusHistory={selectedAuditOrder.statusHistory}
                  status={selectedAuditOrder.status}
                  title="Dấu vết thời gian & Lịch sử sản xuất xưởng"
                />
                {!selectedAuditOrder.statusHistory?.length && (
                  <p className="text-xs text-slate-500">Chưa có lịch sử chuyển trạng thái được ghi nhận.</p>
                )}
              </>
            )}

            <div className="pt-2 flex justify-end">
              <button
                type="button"
                onClick={() => setSelectedAuditOrder(null)}
                className="px-4 py-2 rounded-xl bg-slate-900 text-white hover:bg-slate-800 text-xs font-semibold cursor-pointer"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
