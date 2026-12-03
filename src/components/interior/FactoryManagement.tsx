'use client';

import { useCallback, useEffect, useState } from 'react';
import { useOptionalUser } from '@/lib/user-context';

interface Factory { id: string; name: string; code: string; address: string | null; phone: string | null; contact: string | null; active: boolean }
const empty = { name: '', code: '', address: '', phone: '', contact: '' };

export function FactoryManagement() {
  const context = useOptionalUser();
  if (context?.isLoading) return <p>Đang tải tài khoản…</p>;
  if (context && !context.user) return null;
  return <FactoryManagementContent key={`${context?.user?.tenant_id}:${context?.user?.id}`} />;
}

function FactoryManagementContent() {
  const [factories, setFactories] = useState<Factory[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [form, setForm] = useState(empty);
  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/interior/production/factories', { cache: 'no-store' });
      const result = await response.json();
      if (!response.ok || !Array.isArray(result.data?.factories)) throw new Error('Không tải được danh sách xưởng.');
      setFactories(result.data.factories);
      setCanManage(result.data.canManage === true);
      return true;
    } catch { setMessage('Không tải được danh sách xưởng.'); return false; }
  }, []);
  useEffect(() => { void load(); }, [load]);
  async function save(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setMessage('');
    try {
      const response = await fetch('/api/interior/production/factories', { method: editingId ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...form, ...(editingId ? { id: editingId } : {}) }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Không lưu được xưởng.');
      setForm(empty); setOpen(false); setEditingId(null);
      const refreshed=await load();
      setMessage(refreshed ? editingId ? 'Đã cập nhật xưởng.' : 'Đã tạo xưởng.' : 'Đã lưu xưởng nhưng chưa tải lại được danh sách. Hãy làm mới.');
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Không lưu được xưởng.'); }
    finally { setBusy(false); }
  }
  return <section className="mb-4 rounded-2xl border border-slate-200 bg-white p-5">
    <div className="flex items-center justify-between gap-3"><h2 className="font-semibold text-slate-900">Xưởng sản xuất</h2>{canManage && <button type="button" onClick={() => { setOpen(!open); setEditingId(null); setForm(empty); }} className="rounded-lg border border-slate-300 px-3 py-2 text-sm">{open ? 'Đóng' : 'Thêm xưởng'}</button>}</div>
    {message && <p role="status" className="mt-3 text-sm text-slate-600">{message}</p>}
    {open && <form onSubmit={save} className="mt-4 grid gap-3 md:grid-cols-2">
      {([['name', 'Tên xưởng'], ['code', 'Mã xưởng'], ['address', 'Địa chỉ'], ['contact', 'Người liên hệ'], ['phone', 'Số điện thoại']] as const).map(([key, label]) => <label key={key} className="text-sm text-slate-700">{label}<input className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" value={form[key]} required={key === 'name' || key === 'code'} maxLength={key === 'address' ? 500 : key === 'code' ? 40 : key === 'phone' ? 50 : 160} onChange={event => setForm({ ...form, [key]: event.target.value })} /></label>)}
      <div className="md:col-span-2"><button disabled={busy} className="rounded-lg bg-emerald-700 px-4 py-2 text-sm text-white disabled:opacity-50">{busy ? 'Đang lưu…' : 'Lưu xưởng'}</button></div>
    </form>}
    <div className="mt-4 space-y-2">{factories.length === 0 ? <p className="text-sm text-slate-500">Chưa có xưởng được cấp quyền truy cập.</p> : factories.map(factory => <div key={factory.id} className="rounded-lg bg-slate-50 p-3 text-sm"><strong>{factory.name}</strong> <span className="text-slate-500">({factory.code}) · {factory.active ? 'Đang hoạt động' : 'Ngừng hoạt động'}</span>{canManage && <button type="button" className="ml-3 text-emerald-700 underline" onClick={() => { setEditingId(factory.id); setForm({ name: factory.name, code: factory.code, address: factory.address ?? '', phone: factory.phone ?? '', contact: factory.contact ?? '' }); setOpen(true); }}>Sửa</button>}<p className="mt-1 text-slate-600">{[factory.address, factory.contact, factory.phone].filter(Boolean).join(' · ') || 'Chưa có thông tin liên hệ'}</p></div>)}</div>
  </section>;
}
