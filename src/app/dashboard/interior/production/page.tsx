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

function IconArrowLeft({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M10.5 19.5L3 12m0 0l7.5-7.5M3 12h18" />
    </svg>
  );
}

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
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M9.594 3.94c.09-.542.56-.94 1.11-.94h2.593c.55 0 1.02.398 1.11.94l.213 1.281c.063.374.313.686.645.87.074.04.147.083.22.127.325.196.72.257 1.075.124l1.217-.456a1.125 1.125 0 011.37.49l1.296 2.247a1.125 1.125 0 01-.26 1.431l-1.003.827c-.293.241-.438.613-.43.992a7.723 7.723 0 010 .255c-.008.378.137.75.43.991l1.004.827c.424.35.534.955.26 1.43l-1.298 2.247a1.125 1.125 0 01-1.369.491l-1.217-.456c-.355-.133-.75-.072-1.076.124a6.47 6.47 0 01-.22.128c-.331.183-.581.495-.644.869l-.213 1.281c-.09.543-.56.94-1.11.94h-2.594c-.55 0-1.019-.398-1.11-.94l-.213-1.281c-.062-.374-.312-.686-.644-.87a6.52 6.52 0 01-.22-.127c-.325-.196-.72-.257-1.076-.124l-1.217.456a1.125 1.125 0 01-1.369-.49l-1.297-2.247a1.125 1.125 0 01.26-1.431l1.004-.827c.292-.24.437-.613.43-.991a6.932 6.932 0 010-.255c.007-.38-.138-.751-.43-.992l-1.004-.827a1.125 1.125 0 01-.26-1.43l1.297-2.247a1.125 1.125 0 011.37-.491l1.216.456c.356.133.751.072 1.076-.124.072-.044.146-.086.22-.128.332-.183.582-.495.644-.869l.214-1.28z" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
    </svg>
  );
}

function IconGrid({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 6A2.25 2.25 0 016 3.75h2.25A2.25 2.25 0 0110.5 6v2.25a2.25 2.25 0 01-2.25 2.25H6a2.25 2.25 0 01-2.25-2.25V6zM3.75 15.75A2.25 2.25 0 016 13.5h2.25a2.25 2.25 0 012.25 2.25V18a2.25 2.25 0 01-2.25 2.25H6A2.25 2.25 0 013.75 18v-2.25zM13.5 6a2.25 2.25 0 012.25-2.25H18A2.25 2.25 0 0120.25 6v2.25A2.25 2.25 0 0118 10.5h-2.25a2.25 2.25 0 01-2.25-2.25V6zM13.5 15.75a2.25 2.25 0 012.25-2.25H18a2.25 2.25 0 012.25 2.25V18A2.25 2.25 0 0118 20.25h-2.25A2.25 2.25 0 0113.5 18v-2.25z" />
    </svg>
  );
}

function IconPackage({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M20.25 7.5l-.625 10.632a2.25 2.25 0 01-2.247 2.118H6.622a2.25 2.25 0 01-2.247-2.118L3.75 7.5M10 11.25h4M3.375 7.5h17.25c.621 0 1.125-.504 1.125-1.125v-1.5c0-.621-.504-1.125-1.125-1.125H3.375c-.621 0-1.125.504-1.125 1.125v1.5c0 .621.504 1.125 1.125 1.125z" />
    </svg>
  );
}

function IconTruck({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 18.75a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m3 0h6m-9 0H3.375a1.125 1.125 0 01-1.125-1.125V14.25m17.25 4.5a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m3 0h1.125c.621 0 1.129-.504 1.09-1.124a17.902 17.902 0 00-3.213-9.193 2.056 2.056 0 00-1.58-.86H14.25M16.5 18.75h-2.25m0-11.177v-.958c0-.568-.422-1.048-.987-1.106a48.554 48.554 0 00-10.026 0 1.106 1.106 0 00-.987 1.106v7.635m12-6.677v6.677m0 4.5v-4.5m0 0h-12" />
    </svg>
  );
}

function IconLock({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z" />
    </svg>
  );
}

function IconCpu({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 3v1.5M4.5 8.25H3m18 0h-1.5M4.5 12H3m18 0h-1.5m-15 3.75H3m18 0h-1.5M8.25 19.5V21M12 3v1.5m0 15V21m3.75-18v1.5m0 15V21m-9-1.5h10.5a2.25 2.25 0 002.25-2.25V6.75a2.25 2.25 0 00-2.25-2.25H6.75A2.25 2.25 0 004.5 6.75v10.5a2.25 2.25 0 002.25 2.25zm.75-12h9v9h-9v-9z" />
    </svg>
  );
}

function IconClipboardCheck({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M11.35 3.836c-.065.21-.1.433-.1.664 0 .414.336.75.75.75h4.5a.75.75 0 00.75-.75 2.25 2.25 0 00-.1-.664m-5.8 0A2.251 2.251 0 0113.5 2.25H15c1.012 0 1.867.668 2.15 1.586m-5.8 0c-.376.023-.75.05-1.124.08C9.095 4.01 8.25 4.973 8.25 6.108V8.25m8.9-4.414c.376.023.75.05 1.124.08 1.131.094 1.976 1.057 1.976 2.192V16.5A2.25 2.25 0 0118 18.75h-2.25m-7.5-10.5H4.875c-.621 0-1.125.504-1.125 1.125v11.25c0 .621.504 1.125 1.125 1.125h9.75c.621 0 1.125-.504 1.125-1.125V18.75m-7.5-10.5h6.375c.621 0 1.125.504 1.125 1.125v9.375m-8.25-3l1.5 1.5 3-3.75" />
    </svg>
  );
}

function IconShield({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75m-3-7.036A11.959 11.959 0 013.598 6 11.99 11.99 0 003 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285z" />
    </svg>
  );
}

function IconBarChart2({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 013 19.875v-6.75zM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V8.625zM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V4.125z" />
    </svg>
  );
}

function IconLineChart({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 18L9 11.25l4.306 4.307a11.95 11.95 0 015.814-5.519l2.74-1.22m0 0l-5.94-2.28m5.94 2.28l-2.28 5.941" />
    </svg>
  );
}

function IconList({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 6.75h12M8.25 12h12m-12 5.25h12M3.75 6.75h.007v.008H3.75V6.75zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0zM3.75 12h.007v.008H3.75V12zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0zm-.375 5.25h.007v.008H3.75v-.008zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0z" />
    </svg>
  );
}

function IconBell({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M14.857 17.082a23.848 23.848 0 005.454-1.31A8.967 8.967 0 0118 9.75v-.7V9A6 6 0 006 9v.75a8.967 8.967 0 01-2.312 6.022c1.733.64 3.56 1.085 5.455 1.31m5.714 0a24.255 24.255 0 01-5.714 0m5.714 0a3 3 0 11-5.714 0" />
    </svg>
  );
}

function IconMoreHorizontal({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M6.75 12a.75.75 0 11-1.5 0 .75.75 0 011.5 0zM12.75 12a.75.75 0 11-1.5 0 .75.75 0 011.5 0zM18.75 12a.75.75 0 11-1.5 0 .75.75 0 011.5 0z" />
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

function IconHistory({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z" />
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
    case 'lock': return <IconLock className={className} />;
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
    return (
      <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" />
      </svg>
    );
  }
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M11.25 11.25l.041-.02a.75.75 0 011.063.852l-.708 2.836a.75.75 0 001.063.853l.041-.021M21 12a9 9 0 11-18 0 9 9 0 0118 0zm-9-3.75h.008v.008H12V8.25z" />
    </svg>
  );
}

function MissingMeasurement({ reason }: { reason?: string }) {
  return <div className="flex min-h-40 flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/50 px-6 py-8 text-center">
    <p className="text-sm font-medium text-slate-600">Chưa có dữ liệu</p>
    <p className="mt-2 max-w-sm text-xs text-slate-500 leading-relaxed">{reason}</p>
  </div>;
}

// ─── Main Page Component ──────────────────────────────────────────────────────

export default function ProductionDashboardPage() {
  const { data, availableProjects, hasLoaded, error, selectedProjectId, selectProject, refresh, connection, reconnect } = useProductionOverview();
  const [activeTab, setActiveTab] = useState('all');
  const [releaseOpen,setReleaseOpen] = useState(false);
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
      <div className="min-h-screen bg-[#F8FAFC] p-8">
        <FactoryManagement />
        <StockSetupPanel />
        <div role="alert" className="max-w-lg text-center text-sm text-slate-600 space-y-3">
          <p>{error ? 'Không thể tải dữ liệu sản xuất hoặc tài khoản chưa được cấp quyền.' : availableProjects.length > 0 ? 'Chọn dự án để xem dữ liệu sản xuất.' : 'Chưa có dự án trong phạm vi tài khoản.'}</p>
          <button type="button" onClick={() => void refresh()} className="px-4 py-2 rounded-lg border border-slate-200">Thử lại</button>
          {availableProjects.length > 0 && <PremiumSelect ariaLabel="Chọn dự án khác" value={selectedProjectId}
            onChange={selectProject} options={availableProjects.map(project => ({ value: project.id, label: project.label }))} />}
        </div>
      </div>
    );
  }

  const { kpis, workflowStages, efficiencyMetrics, timelineChart, ordersTable, alerts, workshopCapacities, architectureNotice } = data;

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

  return (
    <div className="min-h-screen bg-[#F8FAFC] p-4 md:p-6">
      <FactoryManagement />
      <StockSetupPanel />
      {releaseOpen && data.projectHeader.id && releaseGating?.projectId === data.projectHeader.id && <ProductionReleaseDialog key={data.projectHeader.id} projectId={data.projectHeader.id} releaseGating={releaseGating.gating} onClose={()=>setReleaseOpen(false)} onReleased={(orderNumber)=>{setReleaseOpen(false);toast.success(orderNumber?`Đã phát lệnh sản xuất ${orderNumber}.`:'Đã phát lệnh sản xuất thành công.');void refresh();}} />}
      {/* ═══ HEADER ══════════════════════════════════════════════════════════ */}
      <div className="flex flex-wrap items-center gap-3 mb-4">
        {/* Back button */}
        <Link
          href="/dashboard/interior"
          className="flex items-center justify-center w-8 h-8 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 transition-colors"
          title="Quay lại Tổng quan"
        >
          <IconArrowLeft className="w-4 h-4 text-slate-600" />
        </Link>

        {/* Title */}
        <div className="flex items-center gap-2 flex-1 min-w-0">
          <h1 className="text-lg font-semibold text-slate-800 truncate">
            Điều phối Sản xuất xưởng (Platform Manufacturing)
          </h1>
          <span className="shrink-0 inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-amber-100 text-amber-700 border border-amber-200">
            {architectureNotice.bridgeBadgeLabel}
          </span>
        </div>

        {/* Interactive Project Selector Dropdown */}
        <div className="relative" ref={dropdownRef}>
          <button
            type="button"
            onClick={() => setShowProjectDropdown((prev) => !prev)}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 hover:border-slate-300 rounded-lg text-xs font-medium text-slate-700 hover:bg-slate-50 transition-all shadow-2xs cursor-pointer"
            title="Nhấp để chuyển đổi dự án sản xuất"
          >
            <span className="text-slate-400 font-normal">Dự án:</span>
            <span className="font-semibold text-slate-900 max-w-[200px] truncate">
              {data.projectHeader.selectorLabel || data.projectHeader.name}
            </span>
            <IconChevronDown className={`w-3.5 h-3.5 text-slate-400 transition-transform ${showProjectDropdown ? 'rotate-180' : ''}`} />
          </button>

          {showProjectDropdown && (
            <div className="interior-project-selector-menu absolute left-0 sm:right-0 sm:left-auto mt-1.5 w-80 max-w-[92vw] bg-white rounded-xl border border-slate-200 shadow-xl z-50 overflow-hidden animate-in fade-in zoom-in-95 duration-100">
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

        {/* Action buttons */}
        <button
          onClick={() => void refresh()}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-sm text-slate-600 hover:bg-slate-50 transition-colors cursor-pointer"
        >
          <IconRefresh className="w-4 h-4" />
          Làm mới
        </button>
        <button
          type="button"
          disabled={!data.projectHeader.id || openingRelease}
          onClick={()=>void openReleaseDialog()}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-700 text-white rounded-lg text-sm font-medium disabled:opacity-40"
        >
          <IconPlus className="w-4 h-4" />
          {openingRelease ? 'Đang tải điều kiện…' : 'Phát lệnh'}
        </button>
        <Link
          href={selectedProjectId ? `/dashboard/interior/installation?projectId=${encodeURIComponent(selectedProjectId)}` : '/dashboard/interior/installation'}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 text-white rounded-lg text-sm font-medium hover:bg-blue-700 transition-colors"
        >
          <IconBarChart2 className="w-4 h-4" />
          Tiến Độ Lắp Đặt Hiện Trường
        </Link>
        {releaseGateError && <p role="alert" className="basis-full text-xs text-rose-700">{releaseGateError}</p>}
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-slate-500" role="status">
        <span>{connection === 'live' ? 'Đang cập nhật trực tiếp' : connection === 'connecting' ? 'Đang kết nối cập nhật trực tiếp…' : 'Mất kết nối cập nhật trực tiếp'}</span>
        {connection === 'disconnected' && <button type="button" onClick={reconnect} className="underline">Kết nối lại</button>}
        {error && <span role="alert" className="text-amber-700">Chưa tải được dữ liệu mới. Đang hiển thị lần tải trước; hãy thử Làm mới.</span>}
      </div>

      {/* ═══ ARCHITECTURE NOTICE BANNER ═══════════════════════════════════════ */}
      <div className="mb-5 flex items-start gap-3 px-4 py-3 bg-green-50 border border-green-200 rounded-xl">
        <div className="shrink-0 mt-0.5">
          <div className="w-8 h-8 rounded-full bg-green-100 flex items-center justify-center">
            <IconShield className="w-4 h-4 text-[#2D7A4F]" />
          </div>
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold text-green-800 mb-0.5">{architectureNotice.title}</p>
          <p className="text-xs text-green-700 leading-relaxed">
            {architectureNotice.description.split('Interior OS').map((part, i) => (
              <Fragment key={`io-part-${i}`}>
                {i > 0 && <span className="underline cursor-pointer text-green-800">Interior OS</span>}
                {part.split('Platform Manufacturing OS').map((sub, j) => (
                  <Fragment key={`pm-sub-${j}`}>
                    {j > 0 && <span className="underline cursor-pointer text-green-800">Platform Manufacturing OS</span>}
                    {sub.split('Approved Design Lock').map((s2, k) => (
                      <Fragment key={`al-s2-${k}`}>
                        {k > 0 && <span className="underline cursor-pointer text-green-800 font-medium">Approved Design Lock</span>}
                        {s2}
                      </Fragment>
                    ))}
                  </Fragment>
                ))}
              </Fragment>
            ))}
          </p>
        </div>
      </div>

      {/* ═══ KPI CARDS ═══════════════════════════════════════════════════════ */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-5">
        {[kpis.totalOrders, kpis.inProductionOrders, kpis.completedOrders, kpis.needsAttentionOrders].map((kpi) => (
          <div key={kpi.label} className="bg-white rounded-xl border border-slate-100 p-4 shadow-sm">
            <div className="flex items-start justify-between mb-2">
              <div className={`w-9 h-9 rounded-lg ${kpi.bgClass} flex items-center justify-center`}>
                {kpi.iconName === 'list-checks' && <IconList className={`w-5 h-5 ${kpi.iconClass}`} />}
                {kpi.iconName === 'play-circle' && (
                  <svg className={`w-5 h-5 ${kpi.iconClass}`} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                    <path strokeLinecap="round" strokeLinejoin="round" d="M15.91 11.672a.375.375 0 010 .656l-5.603 3.113a.375.375 0 01-.557-.328V8.887c0-.286.307-.466.557-.327l5.603 3.112z" />
                  </svg>
                )}
                {kpi.iconName === 'check-circle' && (
                  <svg className={`w-5 h-5 ${kpi.iconClass}`} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                )}
                {kpi.iconName === 'alert-triangle' && (
                  <svg className={`w-5 h-5 ${kpi.iconClass}`} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" />
                  </svg>
                )}
              </div>
              {/* Sparkline */}
              {kpi.sparklineSvgPath && <svg width="80" height="28" viewBox="0 0 80 28" className="opacity-50">
                <path d={kpi.sparklineSvgPath} fill="none"
                  stroke={kpi.iconName === 'alert-triangle' ? '#f59e0b' : '#2D7A4F'}
                  strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>}
            </div>
            <div className="text-3xl font-bold text-slate-800 mb-1">{kpi.formattedValue}</div>
            <div className="text-xs text-slate-500 mb-1">{kpi.label}</div>
            {kpi.trendLabel && <div className={`text-xs font-medium ${kpi.trendColorClass} flex items-center gap-0.5`}>
              <span>{kpi.trendDirection === 'up' ? '↑' : '↓'}</span>
              <span>{kpi.trendLabel}</span>
            </div>}
          </div>
        ))}
      </div>

      {/* ═══ 7-STAGE WORKFLOW PIPELINE ═══════════════════════════════════════ */}
      <div className="bg-white rounded-xl border border-slate-100 p-5 mb-5 shadow-sm">
        <div className="flex items-center justify-between mb-5">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-green-100 flex items-center justify-center">
              <IconSettings className="w-4 h-4 text-[#2D7A4F]" />
            </div>
            <h2 className="text-sm font-semibold text-slate-800">Phân bố hạng mục theo công đoạn</h2>
          </div>
          <a href="#production-orders" className="text-xs text-[#2D7A4F] hover:underline font-medium">Xem lệnh sản xuất →</a>
        </div>

        <div className="flex items-center justify-between gap-1 overflow-x-auto pb-2">
          {workflowStages.map((stage) => (
            <div key={stage.key} className="flex items-center">
              {/* Stage node */}
              <div className="flex flex-col items-center gap-2 min-w-[72px]">
                <div className={`relative w-12 h-12 rounded-full ${stage.iconBgClass} border-2 ${stage.borderClass} flex items-center justify-center transition-all`}>
                  {stage.status === 'completed' ? (
                    <IconCheck className={`w-5 h-5 ${stage.iconColorClass}`} />
                  ) : (
                    <StageIcon iconName={stage.iconName} className={`w-5 h-5 ${stage.iconColorClass}`} />
                  )}
                </div>
                <div className="text-center">
                  <div className="text-[10px] font-medium text-slate-700 leading-tight text-center whitespace-nowrap">
                    {stage.label}
                  </div>
                  {stage.statusBadge && (
                    <span className="mt-0.5 inline-block px-1.5 py-0.5 text-[9px] font-medium bg-green-100 text-green-700 rounded-full">
                      {stage.statusBadge}
                    </span>
                  )}
                </div>
              </div>


            </div>
          ))}
        </div>
      </div>

      {/* Measurement panels preserve missing data rather than draw sample series. */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 mb-5">
        <div className="lg:col-span-5 bg-white rounded-xl border border-slate-100 p-5 shadow-sm">
          <div className="flex items-center gap-2 mb-4">
            <IconBarChart2 className="w-5 h-5 text-[#2D7A4F]" />
            <h2 className="text-sm font-semibold text-slate-800">{efficiencyMetrics.title}</h2>
          </div>
          <MissingMeasurement reason={efficiencyMetrics.unavailableReason} />
        </div>
        <div className="lg:col-span-7 bg-white rounded-xl border border-slate-100 p-5 shadow-sm">
          <div className="flex items-center justify-between mb-4 gap-3">
            <div className="flex items-center gap-2">
              <IconLineChart className="w-5 h-5 text-[#2D7A4F]" />
              <h2 className="text-sm font-semibold text-slate-800">{timelineChart.title}</h2>
            </div>
            <button type="button" disabled title="Chưa có dữ liệu chuỗi thời gian" className="flex items-center gap-1 px-2 py-1 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-500 cursor-not-allowed">
              {timelineChart.range}<IconChevronDown className="w-3 h-3" />
            </button>
          </div>
          <MissingMeasurement reason={timelineChart.unavailableReason} />
        </div>
      </div>

      {/* ═══ PRODUCTION ORDERS TABLE ══════════════════════════════════════════ */}
      <div id="production-orders" className="bg-white rounded-xl border border-slate-100 shadow-sm mb-5">
        {/* Table header */}
        <div className="p-4 border-b border-slate-100">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-lg bg-green-100 flex items-center justify-center">
                <IconList className="w-4 h-4 text-[#2D7A4F]" />
              </div>
              <h2 className="text-sm font-semibold text-slate-800">{ordersTable.title}</h2>
            </div>
            <div className="flex items-center gap-2">
              {/* Search */}
              <div className="relative">
                <IconSearch className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
                <input
                  type="text"
                  placeholder={ordersTable.searchPlaceholder}
                  aria-label="Tìm kiếm lệnh sản xuất"
                  value={orderSearch}
                  onChange={event => setOrderSearch(event.target.value)}
                  className="pl-8 pr-3 py-1.5 text-xs border border-slate-200 rounded-lg bg-slate-50 focus:outline-none focus:ring-1 focus:ring-[#2D7A4F] w-52"
                />
              </div>
              {/* Filter */}
              <button type="button" aria-expanded={showFilters} onClick={() => setShowFilters(value => !value)} className="flex items-center gap-1.5 px-3 py-1.5 border border-slate-200 rounded-lg text-xs text-slate-600 hover:bg-slate-50">
                <IconFilter className="w-3.5 h-3.5" />
                {ordersTable.filterLabel}
              </button>
            </div>
          </div>

          {showFilters && <div className="mb-3 max-w-xs">
            <PremiumSelect ariaLabel="Lọc trạng thái lệnh" value={statusFilter} onChange={setStatusFilter}
              options={[{ value: 'all', label: 'Tất cả trạng thái' }, ...[...new Map(ordersTable.rows.map(row => [row.status, row.statusLabel])).entries()].map(([value, label]) => ({ value, label }))]}
              buttonClassName="py-2 text-xs" />
          </div>}
          {/* Tabs */}
          <div className="flex gap-1">
            {ordersTable.tabs.map((tab) => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                  activeTab === tab.id
                    ? 'bg-[#2D7A4F] text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {tab.label} ({tab.count})
              </button>
            ))}
          </div>
        </div>

        {/* Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-xs min-w-[950px]">
            <thead className="whitespace-nowrap">
              <tr className="border-b border-slate-100 bg-slate-50">
                <th className="px-4 py-3 text-left text-slate-500 font-medium whitespace-nowrap">Mã lệnh SX</th>
                <th className="px-4 py-3 text-left text-slate-500 font-medium whitespace-nowrap">Dự án</th>
                <th className="px-4 py-3 text-left text-slate-500 font-medium whitespace-nowrap">Hạng mục</th>
                <th className="px-4 py-3 text-left text-slate-500 font-medium whitespace-nowrap">Công đoạn</th>
                <th className="px-4 py-3 text-left text-slate-500 font-medium whitespace-nowrap">Tiến độ</th>
                <th className="px-4 py-3 text-left text-slate-500 font-medium whitespace-nowrap">Khởi tạo &amp; Phụ trách</th>
                <th className="px-4 py-3 text-left text-slate-500 font-medium whitespace-nowrap">Hạn hoàn thành</th>
                <th className="px-4 py-3 text-left text-slate-500 font-medium whitespace-nowrap">Dấu vết &amp; Lead Time</th>
                <th className="px-4 py-3 text-left text-slate-500 font-medium whitespace-nowrap">Trạng thái</th>
                <th className="px-4 py-3 text-left text-slate-500 font-medium whitespace-nowrap">Thao tác</th>
              </tr>
            </thead>
            <tbody className="whitespace-nowrap">
              {filteredRows.length === 0 && <tr><td colSpan={10} className="p-8 text-center text-sm text-slate-500">Không có lệnh sản xuất phù hợp.</td></tr>}
              {filteredRows.map((row, idx) => (
                  <tr key={row.recordId} className={`border-b border-slate-50 hover:bg-slate-50 transition-colors ${idx % 2 === 0 ? '' : 'bg-slate-50/40'}`}>
                    <td className="px-4 py-3 font-mono text-slate-700 whitespace-nowrap">{row.id}</td>
                    <td className="px-4 py-3 font-medium text-slate-800 whitespace-nowrap">{row.project}</td>
                    <td className="px-4 py-3 text-slate-600 whitespace-nowrap">{row.roomCategory}</td>
                    <td className="px-4 py-3 text-slate-600 whitespace-nowrap">{row.currentStageName}</td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        {row.progressPercent !== null && <div className="w-16 h-1.5 bg-slate-200 rounded-full overflow-hidden">
                          <div
                            className="h-full rounded-full"
                            style={{ width: row.progressFormatted, backgroundColor: row.progressBarColor }}
                          />
                        </div>}
                        <span className="text-slate-700 font-medium">{row.progressFormatted}</span>
                      </div>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-xs">
                      <div className="font-semibold text-slate-800">{row.workshopManagerName || 'Chưa có dữ liệu'}</div>
                      <div className="text-[10px] text-slate-400">Tạo: {row.createdByName || 'Chưa có dữ liệu'}</div>
                    </td>
                    <td className="px-4 py-3 text-slate-600 whitespace-nowrap">{row.deadlineFormatted}</td>
                    <td className="px-4 py-3 whitespace-nowrap text-xs">
                      <button
                        type="button"
                        onClick={() => setSelectedAuditOrder(row)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-[11px] font-semibold border border-emerald-200 transition-colors cursor-pointer"
                      >
                        <IconHistory className="w-3.5 h-3.5 text-emerald-600" />
                        <span>{row.executionDuration ? row.executionDuration : 'Chi tiết'}</span>
                      </button>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-semibold ${row.statusBadgeClass}`}>
                        {row.statusLabel}
                      </span>
                      {row.isDelayed && <span className="block mt-1 text-[10px] text-amber-700">Trễ hạn</span>}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => setSelectedAuditOrder(row)}
                        className="p-1 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
                        title="Xem chi tiết dấu vết lịch sử"
                      >
                        <IconMoreHorizontal className="w-4 h-4 text-slate-400" />
                      </button>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* ═══ ALERTS + WORKSHOP CAPACITY ROW ══════════════════════════════════ */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Alerts */}
        <div className="lg:col-span-7 bg-white rounded-xl border border-slate-100 p-5 shadow-sm">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-lg bg-amber-100 flex items-center justify-center">
                <IconBell className="w-4 h-4 text-amber-600" />
              </div>
              <h2 className="text-sm font-semibold text-slate-800">{alerts.title}</h2>
            </div>
            <a href="#production-orders" onClick={() => { setActiveTab('delayed'); setStatusFilter('all'); setOrderSearch(''); }} className="text-xs text-[#2D7A4F] hover:underline font-medium">{alerts.viewAllLabel}</a>
          </div>

          <div className="space-y-3">
            {alerts.items.length === 0 && <p className="text-xs text-slate-500 py-8 text-center">Không có lệnh trễ hạn trong dữ liệu hiện tại.</p>}
            {alerts.items.map((alert) => (
              <div
                key={alert.id}
                className={`flex items-start gap-3 p-3 rounded-lg ${
                  alert.severity === 'danger'
                    ? 'bg-red-50 border border-red-100'
                    : alert.severity === 'warning'
                      ? 'bg-amber-50 border border-amber-100'
                      : 'bg-blue-50 border border-blue-100'
                }`}
              >
                <AlertIcon iconType={alert.iconType} className={`w-4 h-4 shrink-0 mt-0.5 ${alert.iconClass}`} />
                <div className="flex-1 min-w-0">
                  <p className="text-xs text-slate-700">{alert.message}</p>
                </div>
                <span className="text-[10px] text-slate-600 shrink-0">{alert.timeFormatted}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Workshop Capacity Bar Chart */}
        <div className="lg:col-span-5 bg-white rounded-xl border border-slate-100 p-5 shadow-sm">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-lg bg-green-100 flex items-center justify-center">
                <IconBarChart2 className="w-4 h-4 text-[#2D7A4F]" />
              </div>
              <h2 className="text-sm font-semibold text-slate-800">{workshopCapacities.title}</h2>
            </div>
            <button type="button" disabled className="text-xs text-slate-400 cursor-not-allowed">{workshopCapacities.detailLabel}</button>
          </div>

          <MissingMeasurement reason={workshopCapacities.unavailableReason} />
        </div>
      </div>

      {/* ═══ MODAL: DẤU VẾT THỜI GIAN & LỊCH SỬ LỆNH SẢN XUẤT ══════════════ */}
      {selectedAuditOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150 p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="font-bold text-slate-900 text-base">
                  Dấu Vết Thời Gian &amp; Lịch Sử Lệnh Sản Xuất
                </h3>
                <p className="text-xs text-slate-500">
                  Lệnh: #{selectedAuditOrder.id} — {selectedAuditOrder.project} ({selectedAuditOrder.roomCategory})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedAuditOrder(null)}
                className="p-1.5 rounded-xl hover:bg-slate-100 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <IconX className="w-5 h-5" />
              </button>
            </div>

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
              title="Dấu vết thời gian &amp; Lịch sử sản xuất xưởng"
            />
            {!selectedAuditOrder.statusHistory?.length && <p className="text-xs text-slate-500">Chưa có lịch sử chuyển trạng thái được ghi nhận.</p>}
            {selectedAuditOrder.sourceKind==='manufacturing'&&<ProductionExecutionPanel key={selectedAuditOrder.recordId} projectId={data.projectHeader.id} orderId={selectedAuditOrder.recordId} refreshToken={data} onChanged={()=>void refresh()}/>}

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
