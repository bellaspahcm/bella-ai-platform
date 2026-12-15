'use client';

import { useState } from 'react';
import Link from 'next/link';
import { PremiumSelect } from '@/components/ui/PremiumSelect';
import { AccountingPostingPanel } from './AccountingPostingPanel';
import { InteriorTt99AccountingPanel } from './InteriorTt99AccountingPanel';
import type { OperationalFinanceOverview } from '@/products/bella-interior/domain/operational-finance.types';

type ProjectFilter = 'with_balance' | 'all' | 'zero';
type MilestoneFilter = 'attention' | 'overdue' | 'remaining' | 'all';
type ReconcileFilter = 'issues' | 'all';

const money = (value: number) => new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(value);
const cardClass = 'rounded-2xl border border-slate-200/80 bg-white p-5 shadow-2xs dark:border-slate-800 dark:bg-slate-900';

function IconAlertCircle({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m9-.75a9 9 0 11-18 0 9 9 0 0118 0zm-9 3.75h.008v.008H12v-.008z" />
    </svg>
  );
}

function IconInfo({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M11.25 11.25l.041-.02a.75.75 0 011.063.852l-.708 2.836a.75.75 0 001.063.853l.041-.021M21 12a9 9 0 11-18 0 9 9 0 0118 0zm-9-3.75h.008v.008H12V8.25z" />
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

function IconSearch({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 15.803 7.5 7.5 0 0016.803 15.803z" />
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

function IconDocument({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={1.75} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m0 12.75h7.5m-7.5 3H12M10.5 2.25H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z" />
    </svg>
  );
}

function IconBookOpen({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={1.75} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 6.042A8.967 8.967 0 006 3.75c-1.052 0-2.062.18-3 .512v14.25A8.987 8.987 0 016 18c2.305 0 4.408.867 6 2.292m0-14.25a8.966 8.966 0 016-2.292c1.052 0 2.062.18 3 .512v14.25A8.987 8.987 0 0018 18a8.967 8.967 0 00-6 2.292m0-14.25v14.25" />
    </svg>
  );
}

export function OperationalFinanceView({
  data,
  refreshing,
  onRefresh,
  period,
  onPeriod,
}: {
  data: OperationalFinanceOverview;
  refreshing: boolean;
  onRefresh(): void;
  period: string;
  onPeriod(value: '3_months' | '6_months' | '1_year'): void;
}) {
  const hasProjectsWithBalance = data.projects.some((item) => item.remaining > 0 || item.contractValue > 0);
  const [projectSearch, setProjectSearch] = useState('');
  const [projectFilter, setProjectFilter] = useState<ProjectFilter>(hasProjectsWithBalance ? 'with_balance' : 'all');
  const [milestoneFilter, setMilestoneFilter] = useState<MilestoneFilter>('attention');
  const [milestoneSearch, setMilestoneSearch] = useState('');
  const [showAllMilestones, setShowAllMilestones] = useState(false);
  const [receiptSearch, setReceiptSearch] = useState('');
  const [reconcileFilter, setReconcileFilter] = useState<ReconcileFilter>('issues');
  const [showTt99Setup, setShowTt99Setup] = useState(false);
  const [showReconcilePanel, setShowReconcilePanel] = useState(false);

  const discrepancies = data.contracts.filter(
    (item) => Math.abs(item.scheduleVariance) > 0.01 || Math.abs(item.receiptVariance) > 0.01
  );
  const names = new Map(data.projects.map((item) => [item.id, item.name]));
  const contractNames = new Map(data.contracts.map((item) => [item.id, item.number]));

  const pendingReconcileRows =
    data.accounting?.status === 'available'
      ? data.accounting.rows.filter((row) => row.status !== 'matched' || row.policyMismatch)
      : [];
  const waitingAcceptanceContracts =
    data.accounting?.status === 'available'
      ? (data.accounting.contracts ?? []).filter((item) => item.status !== 'posted')
      : [];

  // Filter & sort projects (highest remaining balance first)
  const projectQuery = projectSearch.trim().toLocaleLowerCase('vi');
  const filteredProjects = data.projects
    .filter((item) => {
      if (projectFilter === 'with_balance' && item.remaining <= 0 && item.contractValue <= 0) return false;
      if (projectFilter === 'zero' && (item.remaining > 0 || item.contractValue > 0)) return false;
      if (projectQuery && !item.name.toLocaleLowerCase('vi').includes(projectQuery)) return false;
      return true;
    })
    .sort((a, b) => b.remaining - a.remaining || b.contractValue - a.contractValue);

  // Filter & sort milestones (overdue first, then highest remaining)
  const milestoneQuery = milestoneSearch.trim().toLocaleLowerCase('vi');
  const overdueMilestones = data.milestones.filter((item) => item.overdue);
  const filteredMilestones = data.milestones
    .filter((item) => {
      if (milestoneFilter === 'overdue' && !item.overdue) return false;
      if (milestoneFilter === 'remaining' && item.remaining <= 0) return false;
      if (milestoneFilter === 'attention' && !item.overdue && item.remaining <= 0) return false;
      if (milestoneQuery) {
        const text = `${contractNames.get(item.contractId) ?? ''} ${item.name} ${names.get(item.projectId) ?? ''}`.toLocaleLowerCase('vi');
        if (!text.includes(milestoneQuery)) return false;
      }
      return true;
    })
    .sort((a, b) => Number(b.overdue) - Number(a.overdue) || b.remaining - a.remaining);
  const visibleMilestones = showAllMilestones ? filteredMilestones : filteredMilestones.slice(0, 6);

  // Period receipts
  const periodReceipts = data.receipts.filter((item) => item.date >= data.period.from && item.date <= data.period.to);
  const receiptQuery = receiptSearch.trim().toLocaleLowerCase('vi');
  const filteredReceipts = receiptQuery
    ? periodReceipts.filter((item) =>
        `${item.reference} ${contractNames.get(item.contractId) ?? ''} ${item.date}`.toLocaleLowerCase('vi').includes(receiptQuery)
      )
    : periodReceipts;

  // Accounting rows
  const accountingRows = data.accounting?.status === 'available' ? data.accounting.rows : [];
  const filteredAccountingRows =
    reconcileFilter === 'issues'
      ? accountingRows.filter((row) => row.status !== 'matched' || row.policyMismatch)
      : accountingRows;

  function scrollToElement(id: string) {
    setTimeout(() => {
      document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 50);
  }

  function jumpToOverdueMilestones() {
    setMilestoneFilter('overdue');
    setShowAllMilestones(true);
    scrollToElement('finance-milestones');
  }

  function jumpToReconcile(targetId: string) {
    setShowReconcilePanel(true);
    scrollToElement(targetId);
  }

  const recognizedRevenueDisplay =
    data.tt99?.status === 'available' && typeof data.tt99.totals.recognizedRevenue === 'number'
      ? money(data.tt99.totals.recognizedRevenue)
      : 'Chưa xác định';

  return (
    <div className="min-h-screen bg-[#F8FAFC] p-4 text-slate-900 dark:bg-slate-950 dark:text-slate-100 md:p-6">
      <div className="mx-auto max-w-6xl space-y-4">
        {/* ═══ HEADER ════════════════════════════════════════════════════════ */}
        <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <p className="text-xs font-medium text-slate-500">Tài chính dự án</p>
            <h1 className="mt-0.5 text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              Hợp đồng, lịch thu &amp; phiếu thu
            </h1>
            <p className="mt-0.5 text-xs text-slate-500">{data.period.label}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="w-32">
              <PremiumSelect
                ariaLabel="Khoảng thời gian phiếu thu"
                value={period}
                options={[
                  { value: '3_months', label: '3 tháng' },
                  { value: '6_months', label: '6 tháng' },
                  { value: '1_year', label: '12 tháng' },
                ]}
                onChange={(value) => onPeriod(value as '3_months' | '6_months' | '1_year')}
                buttonClassName="py-2 text-sm"
              />
            </div>
            <button
              type="button"
              disabled={refreshing}
              onClick={onRefresh}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E6B43] px-3.5 py-2 text-sm font-medium text-white hover:bg-[#175535] disabled:opacity-50 transition-colors cursor-pointer"
            >
              <IconRefresh className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
              <span>{refreshing ? 'Đang tải...' : 'Làm mới'}</span>
            </button>
          </div>
        </header>

        {/* ═══ TOP PRIORITY OVERDUE BANNER ═══════════════════════════════════ */}
        {data.totals.overdue > 0 && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200/90 bg-amber-50 px-4 py-3 text-amber-950"
          >
            <div className="flex items-center gap-2.5 text-sm font-semibold text-amber-900">
              <IconAlertCircle className="h-5 w-5 shrink-0 text-amber-600" />
              <span>{money(data.totals.overdue)} lịch thu quá hạn</span>
            </div>
            <button
              type="button"
              onClick={jumpToOverdueMilestones}
              className="inline-flex items-center gap-1 text-sm font-semibold text-[#1E6B43] hover:underline cursor-pointer"
            >
              <span>Xem các đợt quá hạn</span>
              <IconArrowRight className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* ═══ 4 PRIMARY KPI CARDS ═══════════════════════════════════════════ */}
        <section className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
          {[
            { label: 'Giá trị hợp đồng đã ký', value: money(data.totals.contractValue) },
            { label: 'Đã thu theo lịch', value: money(data.totals.collectedBySchedule) },
            { label: 'Còn phải thu theo lịch', value: money(data.totals.remaining) },
            { label: 'Doanh thu đã ghi nhận', value: recognizedRevenueDisplay },
          ].map((kpi) => (
            <div key={kpi.label} className={cardClass}>
              <p className="text-xs font-medium text-slate-500">{kpi.label}</p>
              <p className="mt-2 text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100 sm:text-2xl">
                {kpi.value}
              </p>
            </div>
          ))}
        </section>

        {/* ═══ CLARIFYING CUSTOMER ADVANCES BAR (TT99) ══════════════════════ */}
        {data.tt99?.status === 'available' ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200/80 bg-emerald-50/80 px-4 py-2.5 text-sm text-emerald-950">
            <div className="flex items-center gap-2">
              <IconInfo className="h-4 w-4 shrink-0 text-[#1E6B43]" />
              <span>
                Tiền nhận trước chưa đối trừ{' '}
                <strong className="font-bold">
                  {typeof data.tt99.totals.customerAdvances === 'number'
                    ? money(data.tt99.totals.customerAdvances)
                    : 'Chưa xác định'}
                </strong>
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-emerald-800/90">
              <span>
                Phải thu theo hóa đơn:{' '}
                <strong>
                  {typeof data.tt99.totals.issuedReceivable === 'number'
                    ? money(data.tt99.totals.issuedReceivable)
                    : 'Chưa xác định'}
                </strong>
              </span>
              <span>
                Chưa xuất hóa đơn:{' '}
                <strong>
                  {typeof data.tt99.totals.unbilledContractValue === 'number'
                    ? money(data.tt99.totals.unbilledContractValue)
                    : 'Chưa xác định'}
                </strong>
              </span>
            </div>
          </div>
        ) : (
          <section
            role="status"
            className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200"
          >
            Chưa đọc được nguồn hóa đơn theo TT99; số lịch hợp đồng phía trên chỉ là số vận hành, không được hiểu là phải thu kế toán.
          </section>
        )}

        {/* ═══ DISCREPANCY ALERT (IF ANY) ════════════════════════════════════ */}
        {discrepancies.length > 0 && (
          <section
            role="alert"
            className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 dark:bg-amber-950 dark:text-amber-100"
          >
            <h2 className="font-bold">Cần đối chiếu {discrepancies.length} hợp đồng</h2>
            <div className="mt-2 space-y-1">
              {discrepancies.map((item) => (
                <p key={item.id}>
                  <span className="font-medium">{item.number}:</span> chênh lịch thu {money(item.scheduleVariance)} · chênh số đã thu và phiếu thu {money(item.receiptVariance)}.
                </p>
              ))}
            </div>
            <p className="mt-2 text-xs text-amber-900/80">
              Số đã thu trong lịch và tổng phiếu thu được giữ riêng để đối chiếu dữ liệu đầu kỳ, không cộng hai lần.
            </p>
          </section>
        )}

        {/* ═══ ƯU TIÊN XỬ LÝ ═════════════════════════════════════════════════ */}
        <section className={cardClass}>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Ưu tiên xử lý</h2>
          <div className="mt-3 divide-y divide-slate-100 dark:divide-slate-800 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <span className="text-slate-700 dark:text-slate-300">
                Lịch thu <strong className="font-semibold text-slate-900 dark:text-slate-100">quá hạn</strong>
              </span>
              <div className="flex items-center gap-4">
                <span className={data.totals.overdue > 0 ? 'font-bold text-amber-700' : 'text-slate-500'}>
                  {money(data.totals.overdue)}
                  {overdueMilestones.length > 0 ? ` (${overdueMilestones.length} đợt)` : ''}
                </span>
                <button
                  type="button"
                  onClick={jumpToOverdueMilestones}
                  className="inline-flex items-center gap-1 font-medium text-[#1E6B43] hover:underline cursor-pointer"
                >
                  <span>Xem đợt thu</span>
                  <IconArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <span className="text-slate-700 dark:text-slate-300">Phiếu thu chờ đối chiếu</span>
              <div className="flex items-center gap-4">
                <span className={pendingReconcileRows.length > 0 ? 'font-semibold text-amber-700' : 'text-slate-500'}>
                  {data.accounting?.status === 'available'
                    ? `${pendingReconcileRows.length} phiếu`
                    : 'Chưa xác minh'}
                </span>
                <button
                  type="button"
                  onClick={() => jumpToReconcile('finance-reconcile')}
                  className="inline-flex items-center gap-1 font-medium text-[#1E6B43] hover:underline cursor-pointer"
                >
                  <span>Xem chứng từ</span>
                  <IconArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <span className="text-slate-700 dark:text-slate-300">Chờ chứng cứ nghiệm thu</span>
              <div className="flex items-center gap-4">
                <span className={waitingAcceptanceContracts.length > 0 ? 'font-semibold text-slate-800' : 'text-slate-500'}>
                  {data.accounting?.status === 'available'
                    ? `${waitingAcceptanceContracts.length} hợp đồng`
                    : 'Chưa xác minh'}
                </span>
                <button
                  type="button"
                  onClick={() => jumpToReconcile('finance-contracts-recognition')}
                  className="inline-flex items-center gap-1 font-medium text-[#1E6B43] hover:underline cursor-pointer"
                >
                  <span>Xem hợp đồng</span>
                  <IconArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* ═══ TỔNG HỢP THEO DỰ ÁN ═══════════════════════════════════════════ */}
        <section className={cardClass}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Tổng hợp theo dự án</h2>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <IconSearch className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={projectSearch}
                  onChange={(event) => setProjectSearch(event.target.value)}
                  placeholder="Tìm dự án"
                  aria-label="Tìm dự án"
                  className="w-48 rounded-lg border border-slate-200 bg-white py-1.5 pl-9 pr-3 text-sm text-slate-800 placeholder:text-slate-400 focus:border-[#1E6B43] focus:outline-none focus:ring-1 focus:ring-[#1E6B43]"
                />
              </div>
              <div className="w-40">
                <PremiumSelect
                  ariaLabel="Lọc dự án theo công nợ"
                  value={projectFilter}
                  onChange={(value) => setProjectFilter(value as ProjectFilter)}
                  options={[
                    { value: 'with_balance', label: 'Có công nợ' },
                    { value: 'all', label: 'Tất cả dự án' },
                    { value: 'zero', label: 'Chưa phát sinh (0 đ)' },
                  ]}
                  buttonClassName="py-1.5 text-sm"
                />
              </div>
            </div>
          </div>

          {!data.projects.length ? (
            <p className="mt-4 text-sm text-slate-500">Chưa có dự án trong phạm vi truy cập.</p>
          ) : (
            <div className="mt-4 overflow-x-auto rounded-xl border border-slate-200/70">
              <table className="w-full text-left text-sm">
                <thead className="sticky top-0 bg-[#F3F5F2] text-xs font-semibold text-slate-600">
                  <tr>
                    <th className="px-4 py-3">Dự án</th>
                    <th className="px-4 py-3 text-right">Đã ký</th>
                    <th className="px-4 py-3 text-right">Đã thu</th>
                    <th className="px-4 py-3 text-right">Còn phải thu</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredProjects.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-4 py-6 text-center text-sm text-slate-500">
                        Không có dự án phù hợp với bộ lọc hiện tại.
                      </td>
                    </tr>
                  ) : (
                    filteredProjects.map((item) => (
                      <tr key={item.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="px-4 py-3">
                          <Link
                            className="font-semibold text-slate-900 hover:text-[#1E6B43] hover:underline dark:text-slate-100"
                            href={`/dashboard/interior/contracts?projectId=${encodeURIComponent(item.id)}`}
                          >
                            {item.name}
                          </Link>
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap text-slate-700">{money(item.contractValue)}</td>
                        <td className="px-4 py-3 text-right whitespace-nowrap text-slate-700">{money(item.collected)}</td>
                        <td className={`px-4 py-3 text-right whitespace-nowrap ${item.remaining > 0 ? 'font-semibold text-slate-900' : 'text-slate-500'}`}>
                          {money(item.remaining)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* ═══ LỊCH THU CẦN THEO DÕI ═════════════════════════════════════════ */}
        <section id="finance-milestones" className={cardClass}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Lịch thu cần theo dõi</h2>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <IconSearch className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={milestoneSearch}
                  onChange={(event) => setMilestoneSearch(event.target.value)}
                  placeholder="Tìm hợp đồng, đợt thu"
                  aria-label="Tìm hợp đồng, đợt thu"
                  className="w-48 rounded-lg border border-slate-200 bg-white py-1.5 pl-9 pr-3 text-sm text-slate-800 placeholder:text-slate-400 focus:border-[#1E6B43] focus:outline-none focus:ring-1 focus:ring-[#1E6B43]"
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    ['attention', 'Cần theo dõi'],
                    ['overdue', `Quá hạn (${overdueMilestones.length})`],
                    ['remaining', 'Còn phải thu'],
                    ['all', `Tất cả (${data.milestones.length})`],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setMilestoneFilter(key)}
                    className={`rounded-full px-3 py-1 text-xs font-medium transition-colors cursor-pointer ${
                      milestoneFilter === key
                        ? 'bg-emerald-50 text-emerald-800 border border-emerald-200/80'
                        : 'bg-white text-slate-600 border border-slate-200/80 hover:bg-slate-50'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {!data.milestones.length ? (
            <p className="mt-4 text-sm text-slate-500">Chưa có lịch thu của hợp đồng đã ký.</p>
          ) : (
            <>
              <div className="mt-4 overflow-x-auto rounded-xl border border-slate-200/70">
                <table className="w-full text-left text-sm">
                  <thead className="sticky top-0 bg-[#F3F5F2] text-xs font-semibold text-slate-600">
                    <tr>
                      <th className="px-4 py-3">Hợp đồng / Đợt thu</th>
                      <th className="px-4 py-3">Đến hạn</th>
                      <th className="px-4 py-3 text-right">Giá trị</th>
                      <th className="px-4 py-3 text-right">Đã thu</th>
                      <th className="px-4 py-3 text-right">Còn lại</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {visibleMilestones.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-4 py-6 text-center text-sm text-slate-500">
                          Không có đợt thu phù hợp với bộ lọc hiện tại.
                        </td>
                      </tr>
                    ) : (
                      visibleMilestones.map((item) => (
                        <tr key={item.id} className="hover:bg-slate-50/70 transition-colors">
                          <td className="px-4 py-3">
                            <div className="font-medium text-slate-900 dark:text-slate-100">
                              {contractNames.get(item.contractId)} · {item.name}
                            </div>
                            <p className="mt-0.5 text-xs text-slate-500">{names.get(item.projectId)}</p>
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap text-slate-700">
                            <div>{item.dueDate ?? 'Chưa xác định'}</div>
                            {item.overdue && (
                              <span className="mt-0.5 inline-flex rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 border border-amber-200/70">
                                Quá hạn
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap text-slate-600">{money(item.amount)}</td>
                          <td className="px-4 py-3 text-right whitespace-nowrap text-slate-600">{money(item.collected)}</td>
                          <td className={`px-4 py-3 text-right whitespace-nowrap ${item.remaining > 0 ? 'font-semibold text-slate-900' : 'text-slate-500'}`}>
                            {money(item.remaining)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {filteredMilestones.length > 6 && (
                <div className="mt-3 flex justify-end">
                  <button
                    type="button"
                    onClick={() => setShowAllMilestones((value) => !value)}
                    className="inline-flex items-center gap-1 text-sm font-medium text-[#1E6B43] hover:underline cursor-pointer"
                  >
                    <span>
                      {showAllMilestones
                        ? 'Thu gọn danh sách'
                        : `Xem toàn bộ lịch thu (${filteredMilestones.length})`}
                    </span>
                    <IconArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </>
          )}
        </section>

        {/* ═══ PHIẾU THU TRONG KỲ & CHỈ SỐ CHỜ ĐỐI SOÁT ══════════════════════ */}
        <section className="grid gap-4 lg:grid-cols-12">
          <div className={`${cardClass} lg:col-span-7`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Phiếu thu đã ghi nhận trong kỳ</h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Tổng phiếu thu lũy kế: {money(data.totals.recordedReceipts)} (tiền ghi nhận thu, không phải doanh thu kế toán).
                </p>
              </div>
              <p className="text-lg font-bold text-[#1E6B43]">{money(data.totals.periodReceipts)}</p>
            </div>

            {data.monthlyCollections.length > 0 && (
              <dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
                {data.monthlyCollections.map((item) => (
                  <div key={item.month} className="rounded-lg border border-slate-100 bg-slate-50/70 px-3 py-2 text-xs">
                    <dt className="text-slate-500">{item.month}</dt>
                    <dd className="mt-0.5 font-semibold text-slate-800">{money(item.amount)}</dd>
                  </div>
                ))}
              </dl>
            )}

            <div className="mt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-800">Chi tiết phiếu thu trong kỳ</h3>
                {periodReceipts.length > 0 && (
                  <div className="relative">
                    <IconSearch className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={receiptSearch}
                      onChange={(event) => setReceiptSearch(event.target.value)}
                      placeholder="Tìm mã phiếu, hợp đồng"
                      aria-label="Tìm phiếu thu"
                      className="w-44 rounded-lg border border-slate-200 bg-white py-1 pl-8 pr-2.5 text-xs text-slate-800 placeholder:text-slate-400 focus:border-[#1E6B43] focus:outline-none"
                    />
                  </div>
                )}
              </div>

              {periodReceipts.length === 0 ? (
                <p className="mt-3 text-sm text-slate-500">Chưa có phiếu thu trong kỳ này.</p>
              ) : (
                <div className="mt-3 overflow-x-auto rounded-xl border border-slate-200/70">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 bg-[#F3F5F2] font-semibold text-slate-600">
                      <tr>
                        <th className="px-3 py-2.5">Ngày thu</th>
                        <th className="px-3 py-2.5">Mã tham chiếu</th>
                        <th className="px-3 py-2.5">Hợp đồng</th>
                        <th className="px-3 py-2.5 text-right">Số tiền</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredReceipts.map((item) => (
                        <tr key={item.id} className="hover:bg-slate-50/70">
                          <td className="px-3 py-2.5 whitespace-nowrap text-slate-600">{item.date}</td>
                          <td className="px-3 py-2.5 font-mono text-slate-800">{item.reference}</td>
                          <td className="px-3 py-2.5 text-slate-700">{contractNames.get(item.contractId)}</td>
                          <td className="px-3 py-2.5 text-right font-semibold text-slate-900 whitespace-nowrap">
                            {money(item.amount)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          <div className={`${cardClass} lg:col-span-5`}>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Chỉ số chờ nguồn đối soát</h2>
            <ul className="mt-3 divide-y divide-slate-100 text-sm">
              {data.unavailable.map((item) => (
                <li key={item} className="flex items-center justify-between gap-3 py-2.5">
                  <span className="text-slate-700">{item}</span>
                  <span className="shrink-0 text-xs text-slate-500">Chưa có nguồn đối soát</span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* ═══ CĂN CỨ KẾ TOÁN & ĐỐI CHIẾU (COLLAPSIBLE WORKSPACE) ════════════ */}
        <section className={cardClass}>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Căn cứ kế toán &amp; đối chiếu</h2>
          <div className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
            {data.tt99 && (
              <div className="py-2.5">
                <button
                  type="button"
                  aria-expanded={showTt99Setup}
                  onClick={() => setShowTt99Setup((value) => !value)}
                  className="flex w-full items-center justify-between gap-3 text-left text-sm font-medium text-slate-800 hover:text-[#1E6B43] transition-colors cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2.5">
                    <IconDocument className="h-4 w-4 text-slate-500" />
                    <span>Thiết lập căn cứ hợp đồng &amp; hóa đơn TT99</span>
                  </span>
                  <span className="inline-flex items-center gap-1 text-[#1E6B43]">
                    <span>{showTt99Setup ? 'Thu gọn' : 'Mở'}</span>
                    <IconArrowRight className={`h-3.5 w-3.5 transition-transform ${showTt99Setup ? 'rotate-90' : ''}`} />
                  </span>
                </button>
                {showTt99Setup && (
                  <div className="mt-4">
                    <InteriorTt99AccountingPanel data={data.tt99} milestones={data.milestones} onRefresh={onRefresh} />
                  </div>
                )}
              </div>
            )}

            <div id="finance-reconcile" className="py-2.5">
              <button
                type="button"
                aria-expanded={showReconcilePanel}
                onClick={() => setShowReconcilePanel((value) => !value)}
                className="flex w-full items-center justify-between gap-3 text-left text-sm font-medium text-slate-800 hover:text-[#1E6B43] transition-colors cursor-pointer"
              >
                <span className="inline-flex items-center gap-2.5">
                  <IconBookOpen className="h-4 w-4 text-slate-500" />
                  <span>Xem trước ghi sổ &amp; đối chiếu phiếu thu với sổ kế toán</span>
                </span>
                <span className="inline-flex items-center gap-1 text-[#1E6B43]">
                  <span>{showReconcilePanel ? 'Thu gọn' : 'Mở'}</span>
                  <IconArrowRight className={`h-3.5 w-3.5 transition-transform ${showReconcilePanel ? 'rotate-90' : ''}`} />
                </span>
              </button>

              {showReconcilePanel && (
                <div className="mt-4 space-y-5">
                  <p className="text-xs text-slate-500">
                    Tiền thu trước được theo dõi riêng. Chỉ xét ghi nhận doanh thu khi có nghiệm thu đủ điều kiện; trạng thái đã xử lý sự kiện chưa thay thế bằng chứng bút toán.
                  </p>

                  {data.accounting?.canReconcile && <AccountingPostingPanel onPosted={onRefresh} />}

                  {data.accounting?.status !== 'available' ? (
                    <p role="status" className="text-sm text-amber-700 dark:text-amber-300">
                      Chưa đọc đủ bằng chứng ghi sổ để đối chiếu. Các số thu theo hợp đồng phía trên vẫn là dữ liệu vận hành.
                    </p>
                  ) : !data.accounting.rows.length ? (
                    <p className="text-sm text-slate-500">Chưa có phiếu thu cần đối chiếu.</p>
                  ) : (
                    <div>
                      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-sm font-semibold text-slate-800">Đối chiếu phiếu thu (lũy kế)</h3>
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => setReconcileFilter('issues')}
                            className={`rounded-full px-3 py-1 text-xs font-medium cursor-pointer ${
                              reconcileFilter === 'issues'
                                ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                : 'bg-white text-slate-600 border border-slate-200'
                            }`}
                          >
                            Cần kiểm tra ({pendingReconcileRows.length})
                          </button>
                          <button
                            type="button"
                            onClick={() => setReconcileFilter('all')}
                            className={`rounded-full px-3 py-1 text-xs font-medium cursor-pointer ${
                              reconcileFilter === 'all'
                                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                : 'bg-white text-slate-600 border border-slate-200'
                            }`}
                          >
                            Tất cả ({accountingRows.length})
                          </button>
                        </div>
                      </div>

                      <div className="overflow-x-auto rounded-xl border border-slate-200/70">
                        <table className="w-full text-left text-xs">
                          <thead className="sticky top-0 bg-[#F3F5F2] font-semibold text-slate-600">
                            <tr>
                              <th className="px-3 py-2.5">Phiếu thu</th>
                              <th className="px-3 py-2.5">Ghi sổ</th>
                              <th className="px-3 py-2.5 text-right">Tiền ghi sổ</th>
                              <th className="px-3 py-2.5 text-right">Doanh thu</th>
                              <th className="px-3 py-2.5 text-right">Khách trả (Có 131)</th>
                              <th className="px-3 py-2.5">Điều kiện nghiệm thu</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {filteredAccountingRows.length === 0 ? (
                              <tr>
                                <td colSpan={6} className="px-3 py-6 text-center text-slate-500">
                                  Không có phiếu thu bất thường trong bộ lọc này.
                                </td>
                              </tr>
                            ) : (
                              filteredAccountingRows.map((row) => (
                                <tr key={row.receiptId} className="hover:bg-slate-50/70">
                                  <td className="px-3 py-2.5 font-mono text-slate-800">{row.reference}</td>
                                  <td className="px-3 py-2.5">
                                    <span>
                                      {row.status === 'matched'
                                        ? 'Đã khớp bút toán'
                                        : row.status === 'missing_journal'
                                          ? 'Chưa có bút toán đối chiếu'
                                          : 'Bằng chứng bút toán chưa hợp lệ'}
                                    </span>
                                    {row.policyMismatch && (
                                      <p className="mt-0.5 font-semibold text-amber-700">
                                        Đã ghi doanh thu khi chưa đủ bằng chứng nghiệm thu — cần kế toán kiểm tra.
                                      </p>
                                    )}
                                  </td>
                                  <td className="px-3 py-2.5 text-right whitespace-nowrap">
                                    {row.postedCash === null ? 'Chưa xác nhận' : money(row.postedCash)}
                                  </td>
                                  <td className="px-3 py-2.5 text-right whitespace-nowrap">
                                    {row.postedRevenue === null ? 'Chưa xác nhận' : money(row.postedRevenue)}
                                  </td>
                                  <td className="px-3 py-2.5 text-right whitespace-nowrap">
                                    {row.postedAdvance === null ? 'Chưa xác nhận' : money(row.postedAdvance)}
                                  </td>
                                  <td className="px-3 py-2.5 text-slate-600">
                                    {row.recognition === 'advance_only'
                                      ? 'Chờ nghiệm thu đủ điều kiện'
                                      : row.recognition === 'unverified'
                                        ? 'Chưa xác minh được hồ sơ'
                                        : 'Có bằng chứng nghiệm thu — chờ kế toán xét ghi nhận'}
                                  </td>
                                </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {data.accounting?.status === 'available' && (data.accounting.contracts?.length ?? 0) > 0 && (
                    <div id="finance-contracts-recognition" className="pt-2">
                      <h3 className="text-sm font-semibold text-slate-800">Doanh thu từ nghiệm thu theo hợp đồng</h3>
                      <p className="mt-1 text-xs text-slate-500">
                        Theo dõi riêng bút toán nghiệm thu; tiền khách trả được ghi Có 131 và không cộng thành doanh thu lần nữa.
                      </p>
                      <div className="mt-2.5 divide-y divide-slate-100 rounded-xl border border-slate-200/70">
                        {data.accounting.contracts?.map((item) => (
                          <div key={item.contractId} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs">
                            <span className="font-medium text-slate-800">{contractNames.get(item.contractId)}</span>
                            <span className="text-slate-600">
                              {item.status === 'posted'
                                ? `Đã ghi sổ doanh thu ${money(item.revenue ?? 0)} · VAT ${money(item.vat ?? 0)}`
                                : item.status === 'invalid'
                                  ? 'Bằng chứng ghi nhận chưa hợp lệ — cần kiểm tra'
                                  : item.status === 'ready_for_review'
                                    ? 'Đủ hồ sơ nghiệm thu — chờ kiểm tra căn cứ tiền và thuế'
                                    : 'Chờ nghiệm thu đủ chứng cứ'}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div>
                    <Link href="/dashboard/accounting" className="inline-flex items-center gap-1 text-sm font-semibold text-[#1E6B43] hover:underline">
                      <span>Mở sổ kế toán để kiểm tra chứng từ</span>
                      <IconArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                </div>
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
