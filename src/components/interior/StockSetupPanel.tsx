'use client';

import { useEffect, useState } from 'react';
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

const PAGE_SIZE = 6;

function IconPlus({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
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

function IconChevronLeft({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5L8.25 12l7.5-7.5" />
    </svg>
  );
}

function IconChevronRight({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" />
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
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(0);
  const [warehouse, setWarehouse] = useState({ name: '', code: '', address: '' });

  useEffect(() => {
    const abort = new AbortController();
    void (async () => {
      try {
        const response = await fetch('/api/interior/production/stock', { cache: 'no-store', signal: abort.signal });
        const result = await response.json();
        if (!response.ok || !Array.isArray(result.data?.items) || !Array.isArray(result.data?.warehouses)) throw new Error();
        if (!abort.signal.aborted) setData(result.data);
      } catch {
        if (!abort.signal.aborted) setMessage('Chưa tải được kho. Hãy thử lại.');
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
      if (!response.ok || result.success !== true) throw new Error(result.error || 'Chưa lưu được kho.');
      if (body.action === 'create_warehouse') {
        setWarehouse({ name: '', code: '', address: '' });
        setCreateOpen(false);
      }
      setMessage('Đã lưu.');
      setVersion((value) => value + 1);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Chưa lưu được kho.');
    } finally {
      setBusy(false);
    }
  }

  const normalizedQuery = searchQuery.trim().toLocaleLowerCase('vi');
  const allItems = data?.items ?? [];
  const filteredItems = normalizedQuery
    ? allItems.filter((item) => `${item.name} ${item.code}`.toLocaleLowerCase('vi').includes(normalizedQuery))
    : allItems;
  const totalPages = Math.max(1, Math.ceil(filteredItems.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages - 1);
  const startIndex = currentPage * PAGE_SIZE;
  const pageItems = filteredItems.slice(startIndex, startIndex + PAGE_SIZE);
  const rangeStart = filteredItems.length === 0 ? 0 : startIndex + 1;
  const rangeEnd = Math.min(startIndex + PAGE_SIZE, filteredItems.length);

  return (
    <section className="rounded-2xl border border-slate-200/80 bg-white p-5 text-slate-800 shadow-2xs">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-slate-900">Kho và vật tư sản xuất</h2>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setVersion((value) => value + 1)}
            type="button"
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 transition-colors cursor-pointer"
          >
            Làm mới
          </button>
          {data?.canManage && (
            <button
              type="button"
              onClick={() => setCreateOpen((open) => !open)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
            >
              {!createOpen && <IconPlus className="w-4 h-4 text-slate-500" />}
              <span>{createOpen ? 'Đóng' : 'Tạo kho'}</span>
            </button>
          )}
        </div>
      </div>

      {message && (
        <p role="status" className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600 border border-slate-200/70">
          {message}
        </p>
      )}

      {data?.canManage && createOpen && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void mutate({ action: 'create_warehouse', ...warehouse });
          }}
          className="mt-4 grid gap-3 rounded-xl border border-slate-200/80 bg-slate-50/60 p-4 md:grid-cols-4"
        >
          {(['name', 'code', 'address'] as const).map((key) => (
            <label key={key} className="text-xs font-medium text-slate-700">
              {key === 'name' ? 'Tên kho' : key === 'code' ? 'Mã kho' : 'Địa chỉ'}
              <input
                value={warehouse[key]}
                required={key !== 'address'}
                maxLength={key === 'address' ? 500 : key === 'code' ? 40 : 160}
                onChange={(event) => setWarehouse({ ...warehouse, [key]: event.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#2D7A4F] focus:outline-none focus:ring-1 focus:ring-[#2D7A4F]"
              />
            </label>
          ))}
          <div className="flex items-end gap-2">
            <button
              disabled={busy}
              className="w-full rounded-lg bg-[#2D7A4F] px-4 py-2 text-sm font-medium text-white hover:bg-[#23603E] disabled:opacity-50 transition-colors cursor-pointer"
            >
              {busy ? 'Đang lưu…' : 'Lưu kho'}
            </button>
          </div>
        </form>
      )}

      {/* Controls: Warehouse select + Search */}
      <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="w-full sm:max-w-xs">
          {data?.canManage ? (
            <PremiumSelect
              label="Kho xuất vật tư"
              ariaLabel="Kho xuất vật tư"
              placeholder="Chọn kho xuất"
              options={data.warehouses.map((value) => ({ value: value.id, label: `${value.code} · ${value.name}` }))}
              value={warehouseId}
              onChange={setWarehouseId}
              buttonClassName="py-2 text-sm"
            />
          ) : (
            <p className="text-xs text-slate-500">Số tồn và định mức giữ theo kho vật tư hiện tại.</p>
          )}
        </div>

        <div className="relative w-full sm:max-w-xs">
          <IconSearch className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(event) => {
              setSearchQuery(event.target.value);
              setPage(0);
            }}
            placeholder="Tìm tên hoặc mã vật tư"
            aria-label="Tìm tên hoặc mã vật tư"
            className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm text-slate-800 placeholder:text-slate-400 focus:border-[#2D7A4F] focus:outline-none focus:ring-1 focus:ring-[#2D7A4F]"
          />
        </div>
      </div>

      {/* Materials Table */}
      <div className="mt-4 overflow-x-auto rounded-xl border border-slate-200/70">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="bg-[#F3F5F2] text-xs font-semibold text-slate-600">
              <th className="px-4 py-3">Vật tư</th>
              <th className="px-4 py-3 text-center">Tồn kho</th>
              <th className="px-4 py-3 text-center">Đã giữ</th>
              <th className="px-4 py-3 text-center">Khả dụng</th>
              <th className="px-4 py-3">Kho xuất</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {pageItems.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-sm text-slate-500">
                  {data ? 'Không tìm thấy vật tư phù hợp.' : 'Đang tải danh sách vật tư…'}
                </td>
              </tr>
            ) : (
              pageItems.map((item) => (
                <tr key={item.id} className="hover:bg-slate-50/70 transition-colors">
                  <td className="px-4 py-3">
                    <div className="font-semibold text-slate-900">{item.name}</div>
                    <div className="mt-0.5 font-mono text-xs text-slate-500">{item.code}</div>
                  </td>
                  <td className="px-4 py-3 text-center text-slate-700 whitespace-nowrap">
                    {item.onHand} {item.unit}
                  </td>
                  <td className="px-4 py-3 text-center text-slate-600 whitespace-nowrap">{item.reserved}</td>
                  <td className="px-4 py-3 text-center font-bold text-slate-900 whitespace-nowrap">{item.available}</td>
                  <td className="px-4 py-3 text-slate-600 whitespace-nowrap">
                    {item.warehouseId ? (
                      data?.warehouses.find((value) => value.id === item.warehouseId)?.name ?? 'Kho đã kết nối'
                    ) : data?.canManage ? (
                      <button
                        type="button"
                        disabled={busy || !warehouseId}
                        onClick={() => void mutate({ action: 'link', itemId: item.id, warehouseId })}
                        className="text-xs font-medium text-[#2D7A4F] underline hover:text-[#1F5938] disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                      >
                        Kết nối với kho đã chọn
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

      {/* Pagination Footer */}
      {filteredItems.length > 0 && (
        <div className="mt-3 flex items-center justify-between text-xs text-slate-500">
          <span>
            Hiển thị {rangeStart}–{rangeEnd} / {filteredItems.length} vật tư
          </span>
          {totalPages > 1 && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                aria-label="Trang trước"
                disabled={currentPage === 0}
                onClick={() => setPage((value) => Math.max(0, value - 1))}
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
              >
                <IconChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                aria-label="Trang sau"
                disabled={currentPage >= totalPages - 1}
                onClick={() => setPage((value) => Math.min(totalPages - 1, value + 1))}
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
              >
                <IconChevronRight className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
