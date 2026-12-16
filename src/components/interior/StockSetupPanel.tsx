'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { PremiumSelect } from '@/components/ui/PremiumSelect';
import { useOptionalUser } from '@/lib/user-context';

interface Item {
  id: string;
  name: string;
  code: string;
  unit: string;
  onHand: number;
  reserved: number;
  available: number;
  warehouseId: string | null;
}

interface StockData {
  canManage: boolean;
  warehouses: Array<{ id: string; name: string; code: string }>;
  items: Item[];
}

function IconPlus({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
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

function IconSearch({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 15.803 7.5 7.5 0 0016.803 15.803z" />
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

export function StockSetupPanel() {
  const context = useOptionalUser();
  if (context?.isLoading) return <p className="text-sm text-slate-500">Đang tải tài khoản…</p>;
  if (context && !context.user) return null;
  return <StockSetupContent key={`${context?.user?.tenant_id}:${context?.user?.id}`} />;
}

function StockSetupContent() {
  const [data, setData] = useState<StockData | null>(null);
  const [version, setVersion] = useState(0);
  const [warehouseId, setWarehouseId] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [showAllLinked, setShowAllLinked] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [warehouse, setWarehouse] = useState({ name: '', code: '', address: '' });

  useEffect(() => {
    const abort = new AbortController();
    void (async () => {
      try {
        const response = await fetch('/api/interior/production/stock', { cache: 'no-store', signal: abort.signal });
        const result = await response.json();
        if (!response.ok || !Array.isArray(result.data?.items) || !Array.isArray(result.data?.warehouses)) throw new Error();
        if (!abort.signal.aborted) {
          setData(result.data);
          if (result.data.warehouses.length > 0) {
            setWarehouseId((current) => current || result.data.warehouses[0].id);
          }
        }
      } catch {
        if (!abort.signal.aborted) setMessage('Chưa tải được cấu hình kho xuất. Hãy thử lại.');
      }
    })();
    return () => abort.abort();
  }, [version]);

  async function mutate(body: Record<string, unknown>) {
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch('/api/interior/production/stock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const result = await response.json();
      if (!response.ok || result.success !== true) throw new Error(result.error || 'Chưa lưu được cấu hình kho.');
      if (body.action === 'create_warehouse') {
        setWarehouse({ name: '', code: '', address: '' });
        setCreateOpen(false);
      }
      setMessage('Đã lưu cấu hình kho.');
      setVersion((value) => value + 1);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Chưa lưu được cấu hình kho.');
    } finally {
      setBusy(false);
    }
  }

  const allItems = data?.items ?? [];
  const unlinkedItems = allItems.filter((item) => !item.warehouseId);
  const reservedCount = allItems.filter((item) => item.reserved > 0).length;
  const normalizedQuery = searchQuery.trim().toLocaleLowerCase('vi');
  const displayedItems = (showAllLinked ? allItems : unlinkedItems).filter((item) =>
    !normalizedQuery || `${item.name} ${item.code}`.toLocaleLowerCase('vi').includes(normalizedQuery)
  );

  return (
    <section className="rounded-2xl border border-slate-200/80 bg-white p-5 text-slate-800 shadow-2xs space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Kho xuất cho xưởng</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Quản lý tồn kho, nhập xuất và định mức được thực hiện tập trung tại <strong>Kho vật tư</strong>.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/dashboard/inventory"
            className="inline-flex items-center gap-1 rounded-lg bg-[#1E6B43] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#175535] transition-colors"
          >
            <span>Mở Kho vật tư</span>
            <IconArrowUpRight className="h-3.5 w-3.5" />
          </Link>
          {data?.canManage && (
            <button
              type="button"
              onClick={() => setCreateOpen((open) => !open)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
            >
              {!createOpen && <IconPlus className="h-3.5 w-3.5 text-slate-500" />}
              <span>{createOpen ? 'Đóng' : 'Tạo kho xuất'}</span>
            </button>
          )}
          <button
            onClick={() => setVersion((value) => value + 1)}
            type="button"
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 transition-colors cursor-pointer"
          >
            Làm mới
          </button>
        </div>
      </div>

      {message && (
        <p role="status" className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600 border border-slate-200/70">
          {message}
        </p>
      )}

      {/* Expandable Create Export Warehouse Form */}
      {data?.canManage && createOpen && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void mutate({ action: 'create_warehouse', ...warehouse });
          }}
          className="grid gap-3 rounded-xl border border-slate-200/80 bg-slate-50/60 p-4 md:grid-cols-4"
        >
          {(['name', 'code', 'address'] as const).map((key) => (
            <label key={key} className="text-xs font-medium text-slate-700">
              {key === 'name' ? 'Tên kho' : key === 'code' ? 'Mã kho' : 'Địa chỉ'}
              <input
                value={warehouse[key]}
                required={key !== 'address'}
                maxLength={key === 'address' ? 500 : key === 'code' ? 40 : 160}
                onChange={(event) => setWarehouse({ ...warehouse, [key]: event.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1E6B43] focus:outline-none focus:ring-1 focus:ring-[#1E6B43]"
              />
            </label>
          ))}
          <div className="flex items-end">
            <button
              disabled={busy}
              className="w-full rounded-lg bg-[#1E6B43] px-4 py-2 text-sm font-medium text-white hover:bg-[#175535] disabled:opacity-50 transition-colors cursor-pointer"
            >
              {busy ? 'Đang lưu…' : 'Lưu kho'}
            </button>
          </div>
        </form>
      )}

      {/* Configured Export Warehouses */}
      {data && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-medium text-slate-500">Kho xuất đang hoạt động:</span>
          {data.warehouses.length === 0 ? (
            <span className="text-amber-700">Chưa có kho xuất — bấm &ldquo;Tạo kho xuất&rdquo; để khởi tạo.</span>
          ) : (
            data.warehouses.map((wh) => (
              <span
                key={wh.id}
                className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 font-medium text-slate-800"
              >
                <span>{wh.name}</span>
                <span className="font-mono text-[11px] text-slate-500">{wh.code}</span>
              </span>
            ))
          )}
        </div>
      )}

      {/* Link Status Summary */}
      {data && (
        <div
          className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs ${
            unlinkedItems.length > 0
              ? 'border-amber-200 bg-amber-50 text-amber-900'
              : 'border-emerald-200/80 bg-emerald-50/70 text-emerald-900'
          }`}
        >
          <div className="flex items-center gap-2">
            {unlinkedItems.length === 0 && <IconCheckCircle className="h-4 w-4 shrink-0 text-[#1E6B43]" />}
            <span>
              {unlinkedItems.length === 0 ? (
                <>
                  Tất cả <strong>{allItems.length} vật tư</strong> từ Kho vật tư đã liên kết kho xuất
                  {reservedCount > 0 ? ` (${reservedCount} vật tư đang giữ cho lệnh sản xuất)` : ''}.
                </>
              ) : (
                <>
                  Có <strong>{unlinkedItems.length} / {allItems.length} vật tư</strong> chưa liên kết kho xuất — cần gắn kho trước khi phát lệnh.
                </>
              )}
            </span>
          </div>

          {allItems.length > 0 && (
            <button
              type="button"
              onClick={() => setShowAllLinked((value) => !value)}
              className="font-semibold text-[#1E6B43] hover:underline cursor-pointer"
            >
              {showAllLinked
                ? 'Thu gọn bảng đối chiếu'
                : unlinkedItems.length === 0
                  ? `Xem số đang giữ / khả dụng (${allItems.length})`
                  : `Xem tất cả (${allItems.length})`}
            </button>
          )}
        </div>
      )}

      {/* Unlinked Items or Expanded Reference Table */}
      {data && (unlinkedItems.length > 0 || showAllLinked) && (
        <div className="space-y-3 pt-1">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            {data.canManage && unlinkedItems.length > 0 ? (
              <div className="w-full sm:max-w-xs">
                <PremiumSelect
                  label="Kho xuất áp dụng khi liên kết"
                  ariaLabel="Kho xuất vật tư"
                  placeholder="Chọn kho xuất"
                  options={data.warehouses.map((value) => ({ value: value.id, label: `${value.code} · ${value.name}` }))}
                  value={warehouseId}
                  onChange={setWarehouseId}
                  buttonClassName="py-2 text-xs"
                />
              </div>
            ) : (
              <p className="text-xs text-slate-500">
                Đối chiếu nhanh số tồn kho, số đang giữ theo lệnh và số khả dụng còn lại cho xưởng.
              </p>
            )}

            <div className="relative w-full sm:max-w-xs">
              <IconSearch className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Tìm tên hoặc mã vật tư"
                aria-label="Tìm tên hoặc mã vật tư"
                className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-3 text-xs text-slate-800 placeholder:text-slate-400 focus:border-[#1E6B43] focus:outline-none focus:ring-1 focus:ring-[#1E6B43]"
              />
            </div>
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-200/70">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="bg-[#F3F5F2] font-semibold text-slate-600">
                  <th className="px-4 py-2.5">Vật tư</th>
                  <th className="px-4 py-2.5 text-center">Tồn kho</th>
                  <th className="px-4 py-2.5 text-center">Đã giữ</th>
                  <th className="px-4 py-2.5 text-center">Khả dụng</th>
                  <th className="px-4 py-2.5">Kho xuất</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {displayedItems.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-6 text-center text-slate-500">
                      Không tìm thấy vật tư phù hợp.
                    </td>
                  </tr>
                ) : (
                  displayedItems.map((item) => (
                    <tr key={item.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="px-4 py-2.5">
                        <div className="font-semibold text-slate-900">{item.name}</div>
                        <div className="mt-0.5 font-mono text-[11px] text-slate-500">{item.code}</div>
                      </td>
                      <td className="px-4 py-2.5 text-center whitespace-nowrap text-slate-700">
                        {item.onHand} {item.unit}
                      </td>
                      <td className="px-4 py-2.5 text-center whitespace-nowrap text-slate-600">{item.reserved}</td>
                      <td className="px-4 py-2.5 text-center whitespace-nowrap font-bold text-slate-900">{item.available}</td>
                      <td className="px-4 py-2.5 whitespace-nowrap text-slate-600">
                        {item.warehouseId ? (
                          data.warehouses.find((value) => value.id === item.warehouseId)?.name ?? 'Kho đã kết nối'
                        ) : data.canManage ? (
                          <button
                            type="button"
                            disabled={busy || !warehouseId}
                            onClick={() => void mutate({ action: 'link', itemId: item.id, warehouseId })}
                            className="font-semibold text-[#1E6B43] underline hover:text-[#155031] disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                          >
                            Kết nối kho xuất
                          </button>
                        ) : (
                          <span className="text-slate-400">Chưa kết nối</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
