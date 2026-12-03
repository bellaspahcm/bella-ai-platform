'use client';
import { useEffect, useState } from 'react';
import { PremiumSelect } from '@/components/ui/PremiumSelect';
import { useOptionalUser } from '@/lib/user-context';

interface Item { id: string; name: string; code: string; unit: string; onHand: number; reserved: number; available: number; warehouseId: string | null }
interface StockData { canManage: boolean; warehouses: Array<{ id: string; name: string; code: string }>; items: Item[] }

export function StockSetupPanel() {
  const context = useOptionalUser();
  if (context?.isLoading) return <p>Đang tải tài khoản…</p>;
  if (context && !context.user) return null;
  return <StockSetupContent key={`${context?.user?.tenant_id}:${context?.user?.id}`} />;
}

function StockSetupContent() {
  const [data, setData] = useState<StockData | null>(null);
  const [version, setVersion] = useState(0);
  const [warehouseId, setWarehouseId] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [warehouse, setWarehouse] = useState({ name: '', code: '', address: '' });
  useEffect(() => {
    const abort = new AbortController();
    void (async () => {
      try {
        const response = await fetch('/api/interior/production/stock', { cache: 'no-store', signal: abort.signal });
        const result = await response.json();
        if (!response.ok || !Array.isArray(result.data?.items) || !Array.isArray(result.data?.warehouses)) throw new Error();
        if (!abort.signal.aborted) setData(result.data);
      } catch { if (!abort.signal.aborted) setMessage('Chưa tải được kho. Hãy thử lại.'); }
    })();
    return () => abort.abort();
  }, [version]);
  async function mutate(body: Record<string, unknown>) {
    setBusy(true); setMessage('');
    try {
      const response = await fetch('/api/interior/production/stock', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const result = await response.json();
      if (!response.ok || result.success !== true) throw new Error(result.error || 'Chưa lưu được kho.');
      setMessage('Đã lưu.'); setVersion(value => value + 1);
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Chưa lưu được kho.'); }
    finally { setBusy(false); }
  }
  return <section className="mb-4 rounded-2xl border border-slate-200 bg-white p-5 text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
    <div className="flex justify-between gap-3"><h2 className="font-semibold">Kho và vật tư sản xuất</h2><button onClick={() => setVersion(value => value + 1)} type="button" className="text-sm underline">Làm mới</button></div>
    <p className="mt-2 text-sm text-slate-500">Kết nối vật tư đang có với kho xuất cho xưởng. Số tồn tiếp tục lấy từ Kho vật tư hiện tại.</p>
    {message && <p role="status" className="mt-3 text-sm">{message}</p>}
    {data?.canManage && <>
      <form onSubmit={event => { event.preventDefault(); void mutate({ action: 'create_warehouse', ...warehouse }); }} className="my-4 grid gap-3 md:grid-cols-4">
        {(['name','code','address'] as const).map(key => <label key={key} className="text-sm">{key === 'name' ? 'Tên kho' : key === 'code' ? 'Mã kho' : 'Địa chỉ'}<input value={warehouse[key]} required={key !== 'address'} maxLength={key === 'address' ? 500 : key === 'code' ? 40 : 160} onChange={event => setWarehouse({ ...warehouse, [key]: event.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 bg-transparent p-2" /></label>)}
        <button disabled={busy} className="self-end rounded-lg bg-emerald-700 p-2 text-sm text-white disabled:opacity-50">Tạo kho</button>
      </form>
      <PremiumSelect label="Kho xuất vật tư" ariaLabel="Kho xuất vật tư" options={data.warehouses.map(value => ({ value: value.id, label: `${value.code} · ${value.name}` }))} value={warehouseId} onChange={setWarehouseId} />
    </>}
    <div className="mt-4 overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr><th className="p-2">Vật tư</th><th className="p-2">Tồn</th><th className="p-2">Đã giữ</th><th className="p-2">Khả dụng</th><th className="p-2">Kho xuất</th></tr></thead><tbody>
      {data?.items.map(item => <tr key={item.id} className="border-t border-slate-200 dark:border-slate-700"><td className="p-2">{item.code} · {item.name}</td><td className="p-2">{item.onHand} {item.unit}</td><td className="p-2">{item.reserved}</td><td className="p-2">{item.available}</td><td className="p-2">{item.warehouseId ? data.warehouses.find(value => value.id === item.warehouseId)?.name ?? 'Kho đã kết nối' : data.canManage ? <button type="button" disabled={busy || !warehouseId} onClick={() => void mutate({ action: 'link', itemId: item.id, warehouseId })} className="underline disabled:opacity-40">Kết nối với kho đã chọn</button> : 'Chưa kết nối'}</td></tr>)}
    </tbody></table></div>
  </section>;
}
