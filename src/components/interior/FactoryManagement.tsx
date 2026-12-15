'use client';

import { useCallback, useEffect, useState } from 'react';
import { useOptionalUser } from '@/lib/user-context';

interface Factory {
  id: string;
  name: string;
  code: string;
  address: string | null;
  phone: string | null;
  contact: string | null;
  active: boolean;
}

const empty = { name: '', code: '', address: '', phone: '', contact: '' };

function IconFactory({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={1.75} stroke="currentColor">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M3.75 21h16.5M4.5 21V9.75l4.5 3v-3l4.5 3V6.75a.75.75 0 01.75-.75h4.5a.75.75 0 01.75.75V21"
      />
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

export function FactoryManagement() {
  const context = useOptionalUser();
  if (context?.isLoading) return <p className="text-sm text-slate-500">Đang tải tài khoản…</p>;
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
    } catch {
      setMessage('Không tải được danh sách xưởng.');
      return false;
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch('/api/interior/production/factories', {
        method: editingId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, ...(editingId ? { id: editingId } : {}) }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Không lưu được xưởng.');
      setForm(empty);
      setOpen(false);
      setEditingId(null);
      const refreshed = await load();
      setMessage(
        refreshed
          ? editingId
            ? 'Đã cập nhật xưởng.'
            : 'Đã tạo xưởng.'
          : 'Đã lưu xưởng nhưng chưa tải lại được danh sách. Hãy làm mới.'
      );
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Không lưu được xưởng.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-2xs">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-slate-900">Xưởng sản xuất</h2>
        {canManage && (
          <button
            type="button"
            onClick={() => {
              setOpen(!open);
              setEditingId(null);
              setForm(empty);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
          >
            {!open && <IconPlus className="w-4 h-4 text-slate-500" />}
            <span>{open ? 'Đóng' : 'Thêm xưởng'}</span>
          </button>
        )}
      </div>

      {message && (
        <p role="status" className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600 border border-slate-200/70">
          {message}
        </p>
      )}

      {open && (
        <form onSubmit={save} className="mt-4 grid gap-3 rounded-xl border border-slate-200/80 bg-slate-50/60 p-4 md:grid-cols-2">
          {(
            [
              ['name', 'Tên xưởng'],
              ['code', 'Mã xưởng'],
              ['address', 'Địa chỉ'],
              ['contact', 'Người liên hệ'],
              ['phone', 'Số điện thoại'],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="text-xs font-medium text-slate-700">
              {label}
              <input
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#2D7A4F] focus:outline-none focus:ring-1 focus:ring-[#2D7A4F]"
                value={form[key]}
                required={key === 'name' || key === 'code'}
                maxLength={key === 'address' ? 500 : key === 'code' ? 40 : key === 'phone' ? 50 : 160}
                onChange={(event) => setForm({ ...form, [key]: event.target.value })}
              />
            </label>
          ))}
          <div className="md:col-span-2 flex items-center gap-2 pt-1">
            <button
              disabled={busy}
              className="rounded-lg bg-[#2D7A4F] px-4 py-2 text-sm font-medium text-white hover:bg-[#23603E] disabled:opacity-50 transition-colors cursor-pointer"
            >
              {busy ? 'Đang lưu…' : 'Lưu xưởng'}
            </button>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setEditingId(null);
                setForm(empty);
              }}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-600 hover:bg-slate-50 transition-colors cursor-pointer"
            >
              Hủy
            </button>
          </div>
        </form>
      )}

      <div className="mt-4 space-y-2.5">
        {factories.length === 0 ? (
          <p className="rounded-xl border border-dashed border-slate-200 py-6 text-center text-sm text-slate-500">
            Chưa có xưởng được cấp quyền truy cập.
          </p>
        ) : (
          factories.map((factory) => (
            <div
              key={factory.id}
              className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200/80 bg-white px-4 py-3 transition-colors hover:border-slate-300/80"
            >
              <div className="flex items-center gap-3 min-w-[200px]">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-[#2D7A4F]">
                  <IconFactory className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-slate-900">{factory.name}</p>
                  <p className="truncate text-xs font-mono uppercase tracking-wide text-slate-500">{factory.code}</p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 flex-1 min-w-[220px] md:justify-center">
                <span
                  className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium ${
                    factory.active ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {factory.active ? 'Đang hoạt động' : 'Ngừng hoạt động'}
                </span>
                <span className="hidden md:inline-block h-4 w-px bg-slate-200" aria-hidden="true" />
                <p className="text-sm text-slate-500 truncate">
                  {[factory.address, factory.contact, factory.phone].filter(Boolean).join(' · ') || 'Chưa có thông tin liên hệ'}
                </p>
              </div>

              {canManage && (
                <div className="flex items-center gap-3">
                  <span className="hidden md:inline-block h-4 w-px bg-slate-200" aria-hidden="true" />
                  <button
                    type="button"
                    className="text-sm font-medium text-[#2D7A4F] hover:text-[#1F5938] hover:underline cursor-pointer"
                    onClick={() => {
                      setEditingId(factory.id);
                      setForm({
                        name: factory.name,
                        code: factory.code,
                        address: factory.address ?? '',
                        phone: factory.phone ?? '',
                        contact: factory.contact ?? '',
                      });
                      setOpen(true);
                    }}
                  >
                    Chỉnh sửa
                  </button>
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </section>
  );
}
