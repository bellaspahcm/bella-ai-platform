'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { AlertCircle, CheckCircle2, Clock3, Factory, Loader2, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { supabase } from '@/lib/supabase-client';

type BomItem = { id: string; code: string; name: string; category: string | null; unit: string };
type BoqItem = { id: string; code: string; name: string; quantity: number; unit: string; zone: string | null };
type ApprovedBoq = { id: string; number: string; version: number; status: string; designRevisionId: string; items: BoqItem[] };
type Factory = { id: string; name: string; code: string | null };
type BomComponent = {
  materialId: string;
  materialCode: string;
  materialName: string;
  quantityPerUnit: number;
  unit: string;
  scrapAllowancePercent: number | null;
};
type BomRevision = {
  id: string;
  boqId: string;
  boqItemId: string;
  boqItemCode: string;
  boqItemName: string;
  designRevisionId: string;
  finishedGoodItemId: string;
  finishedGoodCode: string;
  finishedGoodName: string;
  finishedGoodUnit: string;
  factoryId: string;
  revisionCode: string;
  status: 'draft' | 'approved' | 'archived';
  createdAt: string;
  createdBy: string;
  approvedAt: string | null;
  approvedBy: string | null;
  components: BomComponent[];
};
type BomWorkspaceData = {
  permissions: { canCreate: boolean; canApprove: boolean };
  boqs: ApprovedBoq[];
  factories: Factory[];
  warehouses: Array<{ id: string; name: string; code: string | null }>;
  finishedGoods: BomItem[];
  materials: BomItem[];
  revisions: BomRevision[];
};
type ComponentDraft = { rowId: string; materialId: string; quantity: string; scrap: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readData(value: unknown): BomWorkspaceData | null {
  if (!isRecord(value) || !isRecord(value.data)) return null;
  const data = value.data;
  if (!isRecord(data.permissions) || !Array.isArray(data.boqs) || !Array.isArray(data.factories)
      || !Array.isArray(data.warehouses) || !Array.isArray(data.finishedGoods)
      || !Array.isArray(data.materials) || !Array.isArray(data.revisions)) return null;
  const permissions = data.permissions;
  if (typeof permissions.canCreate !== 'boolean' || typeof permissions.canApprove !== 'boolean') return null;
  return data as unknown as BomWorkspaceData;
}

function errorLabel(code: string): string {
  switch (code) {
    case 'PROJECT_REQUIRED': return 'Chọn dự án trước khi mở BOM.';
    case 'INTERIOR_BOM_PERMISSION_DENIED': return 'Tài khoản không có quyền thực hiện thao tác này trong dự án.';
    case 'INTERIOR_BOM_RESOURCE_NOT_FOUND': return 'Không tìm thấy BOQ, vật tư, xưởng hoặc BOM thuộc dự án hiện tại.';
    case 'INTERIOR_BOM_INPUT_OR_STATE_INVALID': return 'Dữ liệu chưa hợp lệ hoặc BOM đã chuyển sang trạng thái không cho phép sửa.';
    case 'INTERIOR_BOM_COMPONENT_INVALID': return 'Một hoặc nhiều dòng vật tư chưa hợp lệ.';
    case 'PROJECT_NOT_FOUND': return 'Không tìm thấy dự án trong đơn vị hiện tại.';
    case 'AMBIGUOUS_PROJECT_SELECTION': return 'Cần chọn rõ dự án trước khi lập BOM.';
    default: return 'Không thể tải hoặc lưu BOM. Hãy thử lại.';
  }
}

async function authHeaders(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token
    ? { Authorization: `Bearer ${data.session.access_token}` }
    : {};
}

export default function InteriorBOMWorkspace({ projectId }: { projectId: string }) {
  const [data, setData] = useState<BomWorkspaceData | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [selectedBoqId, setSelectedBoqId] = useState('');
  const [selectedBoqItemId, setSelectedBoqItemId] = useState('');
  const [finishedGoodItemId, setFinishedGoodItemId] = useState('');
  const [factoryId, setFactoryId] = useState('');
  const [components, setComponents] = useState<ComponentDraft[]>([{ rowId: crypto.randomUUID(), materialId: '', quantity: '', scrap: '' }]);
  const [approvalKeys, setApprovalKeys] = useState<Record<string, string>>({});
  const createKey = useRef(crypto.randomUUID());
  const loadGeneration = useRef(0);

  const selectedBoq = useMemo(() => data?.boqs.find((boq) => boq.id === selectedBoqId), [data, selectedBoqId]);
  const selectedFinishedGood = useMemo(
    () => data?.finishedGoods.find((item) => item.id === finishedGoodItemId),
    [data, finishedGoodItemId],
  );
  const selectedItem = useMemo(
    () => selectedBoq?.items.find((item) => item.id === selectedBoqItemId),
    [selectedBoq, selectedBoqItemId],
  );

  const load = useCallback(async () => {
    const generation = ++loadGeneration.current;
    if (!projectId) {
      setData(null);
      setError('Chọn dự án để xem định mức BOM.');
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const headers = await authHeaders();
      const response = await fetch(`/api/interior/bom?projectId=${encodeURIComponent(projectId)}`, {
        cache: 'no-store',
        headers,
      });
      const result: unknown = await response.json();
      const next = readData(result);
      if (!response.ok || !next) {
        const code = isRecord(result) && typeof result.error === 'string' ? result.error : '';
        throw new Error(errorLabel(code));
      }
      if (generation !== loadGeneration.current) return;
      setData(next);
      setSelectedBoqId((current) => next.boqs.some((boq) => boq.id === current) ? current : next.boqs[0]?.id ?? '');
      setFactoryId((current) => next.factories.some((factory) => factory.id === current)
        ? current
        : next.factories.length === 1 ? next.factories[0].id : '');
      setFinishedGoodItemId((current) => next.finishedGoods.some((item) => item.id === current) ? current : '');
    } catch (cause) {
      if (generation === loadGeneration.current) {
        setData(null);
        setError(cause instanceof Error ? cause.message : 'Không thể tải BOM.');
      }
    } finally {
      if (generation === loadGeneration.current) setLoading(false);
    }
  }, [projectId]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    setSelectedBoqItemId((current) => selectedBoq?.items.some((item) => item.id === current)
      ? current
      : selectedBoq?.items[0]?.id ?? '');
  }, [selectedBoq]);

  const resetCreateKey = () => { createKey.current = crypto.randomUUID(); };
  async function registerFinishedGood() {
    if (!selectedItem) return;
    setSaving(true); setError(null);
    try {
      const headers = await authHeaders();
      const response = await fetch('/api/interior/bom', { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'register_finished_good', projectId, boqItemId: selectedItem.id, idempotencyKey: crypto.randomUUID() }) });
      const result: unknown = await response.json();
      if (!response.ok || !isRecord(result) || !isRecord(result.data) || typeof result.data.id !== 'string') throw new Error('Chưa đăng ký được thành phẩm của hạng mục.');
      await load(); setFinishedGoodItemId(result.data.id);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Chưa đăng ký được thành phẩm.'); }
    finally { setSaving(false); }
  }
  const updateComponent = (rowId: string, update: Partial<ComponentDraft>) => {
    setComponents((current) => current.map((row) => row.rowId === rowId ? { ...row, ...update } : row));
    resetCreateKey();
  };
  const selectedMaterial = (id: string) => data?.materials.find((material) => material.id === id);

  async function createDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!data || !selectedBoq || !selectedItem || !UUID.test(factoryId) || !UUID.test(finishedGoodItemId)) return;
    const validComponents = components.flatMap((row) => {
      const material = selectedMaterial(row.materialId);
      const quantity = Number(row.quantity);
      const scrap = row.scrap.trim() === '' ? null : Number(row.scrap);
      if (!material || !Number.isFinite(quantity) || quantity <= 0 || (scrap !== null && (!Number.isFinite(scrap) || scrap < 0))) return [];
      return [{ materialId: material.id, unit: material.unit, quantityPerUnit: quantity, scrapAllowancePercent: scrap }];
    });
    if (validComponents.length !== components.length || validComponents.length === 0) {
      setError('Mỗi dòng vật tư cần chọn đúng mã Logistics, số lượng lớn hơn 0 và hao hụt không âm.');
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const headers = await authHeaders();
      const response = await fetch('/api/interior/bom', {
        method: 'POST',
        cache: 'no-store',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create',
          projectId,
          boqId: selectedBoq.id,
          boqItemId: selectedItem.id,
          finishedGoodItemId,
          factoryId,
          components: validComponents,
          idempotencyKey: createKey.current,
        }),
      });
      const result: unknown = await response.json();
      if (!response.ok || !isRecord(result) || result.success !== true) {
        const code = isRecord(result) && typeof result.error === 'string' ? result.error : '';
        throw new Error(errorLabel(code));
      }
      setNotice('Đã lưu BOM nháp. Dữ liệu được đọc lại từ hệ thống.');
      resetCreateKey();
      setComponents([{ rowId: crypto.randomUUID(), materialId: '', quantity: '', scrap: '' }]);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Không thể lưu BOM.');
    } finally {
      setSaving(false);
    }
  }

  async function approve(revision: BomRevision) {
    const idempotencyKey = approvalKeys[revision.id] ?? crypto.randomUUID();
    setApprovalKeys((current) => ({ ...current, [revision.id]: idempotencyKey }));
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const headers = await authHeaders();
      const response = await fetch('/api/interior/bom', {
        method: 'POST',
        cache: 'no-store',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'approve', projectId, bomRevisionId: revision.id, idempotencyKey }),
      });
      const result: unknown = await response.json();
      if (!response.ok || !isRecord(result) || result.success !== true) {
        const code = isRecord(result) && typeof result.error === 'string' ? result.error : '';
        throw new Error(errorLabel(code));
      }
      setApprovalKeys((current) => {
        const next = { ...current };
        delete next[revision.id];
        return next;
      });
      setNotice(`Đã duyệt ${revision.revisionCode}.`);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Không thể duyệt BOM.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">Định mức vật tư theo hạng mục BOQ</h2>
            <p className="mt-1 max-w-3xl text-xs leading-5 text-slate-600 dark:text-slate-300">
              Chỉ dùng BOQ và bản thiết kế đã duyệt, hàng thành phẩm và vật tư thuộc danh mục Logistics của tenant, cùng xưởng được cấp quyền.
            </p>
          </div>
          <button type="button" onClick={() => void load()} disabled={loading || saving}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800">
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Làm mới dữ liệu
          </button>
        </div>

        {error && <div role="alert" className="mt-4 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{error}</div>}
        {notice && <div role="status" className="mt-4 flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200"><CheckCircle2 className="h-4 w-4 shrink-0" />{notice}</div>}

        {loading && !data ? <div className="flex items-center gap-2 py-8 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" />Đang tải dữ liệu BOM…</div> : data && (
          <>
            {data.boqs.length === 0 && <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-3 py-3 text-xs leading-5 text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">Chưa có BOQ gắn với revision thiết kế đã duyệt. Hãy hoàn tất và duyệt BOQ trước khi lập định mức.</div>}
            {data.factories.length === 0 && <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-3 py-3 text-xs leading-5 text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">Chưa có xưởng được đăng ký hoặc tài khoản chưa được cấp quyền vào xưởng. Không thể lưu BOM.</div>}
            {data.finishedGoods.length === 0 && <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-3 py-3 text-xs leading-5 text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">Danh mục Logistics chưa có mã hàng category “finished_good”. Không thể gắn BOM với hàng thành phẩm thật.</div>}
            {data.materials.length === 0 && <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-3 py-3 text-xs leading-5 text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">Danh mục Logistics chưa có vật tư category raw_material, component, packaging hoặc consumable. Không thể tạo BOM thực từ hàng chưa phân loại.</div>}
            {data.warehouses.length === 0 && <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-xs leading-5 text-slate-700 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-200">Chưa có kho Logistics hoạt động. Đây là điều kiện còn thiếu để kiểm tra và xuất vật tư khi phát lệnh.</div>}
            {data.finishedGoods.length > 0 && data.materials.length > 0 && data.factories.length > 0 && data.boqs.length > 0 && data.permissions.canCreate && (
              <form onSubmit={createDraft} className="mt-5 space-y-4 rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-700 dark:bg-slate-800/50">
                <div className="grid gap-3 md:grid-cols-2">
                  <label className="space-y-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
                    <span>BOQ đã duyệt</span>
                    <select value={selectedBoqId} onChange={(event) => { setSelectedBoqId(event.target.value); resetCreateKey(); }} className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm shadow-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-700 dark:bg-slate-900">
                      <option value="">Chọn phiên bản BOQ</option>
                      {data.boqs.map((boq) => <option key={boq.id} value={boq.id}>{boq.number} · v{boq.version} · {boq.status}</option>)}
                    </select>
                  </label>
                  <label className="space-y-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
                    <span>Hạng mục BOQ</span>
                    <select value={selectedBoqItemId} onChange={(event) => { setSelectedBoqItemId(event.target.value); resetCreateKey(); }} disabled={!selectedBoq?.items.length} className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm shadow-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900">
                      <option value="">Chọn hạng mục</option>
                      {selectedBoq?.items.map((item) => <option key={item.id} value={item.id}>{item.code} · {item.name} ({item.quantity} {item.unit})</option>)}
                    </select>
                  </label>
                  <label className="space-y-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
                    <span>Hàng thành phẩm Logistics</span>
                    <select value={finishedGoodItemId} onChange={(event) => { setFinishedGoodItemId(event.target.value); resetCreateKey(); }} className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm shadow-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-700 dark:bg-slate-900">
                      <option value="">Chọn mã hàng thật</option>
                      {data.finishedGoods.map((item) => <option key={item.id} value={item.id}>{item.code} · {item.name} ({item.unit})</option>)}
                    </select>
                  </label>
                  <label className="space-y-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
                    <span>Xưởng</span>
                    <select value={factoryId} onChange={(event) => { setFactoryId(event.target.value); resetCreateKey(); }} className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm shadow-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-700 dark:bg-slate-900">
                      <option value="">Chọn xưởng</option>
                      {data.factories.map((factory) => <option key={factory.id} value={factory.id}>{factory.name}{factory.code ? ` · ${factory.code}` : ''}</option>)}
                    </select>
                  </label>
                </div>
                {selectedItem && <div className="space-y-2"><p className="text-[11px] text-slate-500">Hạng mục được chọn: {selectedItem.name}{selectedItem.zone ? ` · ${selectedItem.zone}` : ''} · revision thiết kế {selectedBoq?.designRevisionId}</p><button type="button" disabled={saving || !data.permissions.canCreate} onClick={() => void registerFinishedGood()} className="text-xs text-emerald-700 underline disabled:opacity-40">Đăng ký thành phẩm từ hạng mục đã chọn</button></div>}

                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-bold text-slate-800 dark:text-slate-100">Vật tư trong định mức</h3>
                    <button type="button" onClick={() => { setComponents((rows) => [...rows, { rowId: crypto.randomUUID(), materialId: '', quantity: '', scrap: '' }]); resetCreateKey(); }} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
                      <Plus className="h-3.5 w-3.5" /> Thêm dòng
                    </button>
                  </div>
                  {components.map((row) => {
                    const material = selectedMaterial(row.materialId);
                    return <div key={row.rowId} className="grid gap-2 rounded-xl border border-slate-200 bg-white p-3 sm:grid-cols-[minmax(0,2fr)_minmax(100px,1fr)_minmax(100px,1fr)_auto] dark:border-slate-700 dark:bg-slate-900">
                      <label className="space-y-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                        <span>Vật tư trong Logistics</span>
                        <select value={row.materialId} onChange={(event) => updateComponent(row.rowId, { materialId: event.target.value })} className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-900">
                          <option value="">Chọn mã vật tư thật</option>
                          {data.materials.map((item) => <option key={item.id} value={item.id}>{item.code} · {item.name} ({item.unit})</option>)}
                        </select>
                      </label>
                      <label className="space-y-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                        <span>Lượng / {selectedFinishedGood?.unit || 'đơn vị thành phẩm'}</span>
                        <input type="number" min="0.000001" step="0.000001" value={row.quantity} onChange={(event) => updateComponent(row.rowId, { quantity: event.target.value })} className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-900" />
                      </label>
                      <label className="space-y-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                        <span>Hao hụt (%)</span>
                        <input type="number" min="0" step="0.0001" value={row.scrap} onChange={(event) => updateComponent(row.rowId, { scrap: event.target.value })} className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-900" />
                      </label>
                      <div className="flex items-end justify-between gap-2 sm:flex-col sm:items-center sm:justify-center">
                        <span className="text-[10px] text-slate-500">ĐVT: {material?.unit ?? '—'}</span>
                        {components.length > 1 && <button type="button" aria-label="Xóa dòng vật tư" onClick={() => { setComponents((rows) => rows.filter((candidate) => candidate.rowId !== row.rowId)); resetCreateKey(); }} className="rounded-lg p-2 text-slate-500 hover:bg-rose-50 hover:text-rose-700 dark:hover:bg-rose-950/40"><Trash2 className="h-3.5 w-3.5" /></button>}
                      </div>
                    </div>;
                  })}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="max-w-2xl text-[11px] leading-5 text-slate-500">BOM nháp được lưu cùng người lập và revision nguồn. BOM đã duyệt không thể sửa; thay đổi phải lập revision mới. Tồn kho chỉ được xác nhận ở luồng phát lệnh.</p>
                  <button type="submit" disabled={saving || loading || !data.permissions.canCreate || !selectedBoq || !selectedItem || !factoryId || !finishedGoodItemId || data.materials.length === 0} className="inline-flex items-center gap-2 rounded-xl bg-[#0f4c3a] px-4 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-[#0b3b2d] disabled:cursor-not-allowed disabled:opacity-45">
                    {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Lưu BOM nháp
                  </button>
                </div>
              </form>
            )}
            {!data.permissions.canCreate && <p className="mt-4 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">Tài khoản hiện tại có thể xem dữ liệu BOM nhưng không có quyền lập BOM.</p>}
          </>
        )}
      </section>

      <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-4 flex items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">Các revision BOM đã lưu</h2>
            <p className="mt-1 text-[11px] text-slate-500">Nguồn dữ liệu Manufacturing, được giới hạn theo tenant và dự án.</p>
          </div>
          {loading && <Loader2 className="h-4 w-4 animate-spin text-emerald-700" />}
        </div>
        {!data?.revisions.length ? <div className="rounded-xl border border-dashed border-slate-300 px-4 py-8 text-center text-xs text-slate-500 dark:border-slate-700">Chưa có revision BOM lưu cho dự án này.</div> : (
          <div className="space-y-3">
            {data.revisions.map((revision) => (
              <article key={revision.id} className="rounded-xl border border-slate-200 p-4 dark:border-slate-700">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-bold text-slate-900 dark:text-white">{revision.revisionCode} · {revision.boqItemName}</h3>
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${revision.status === 'approved' ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200' : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200'}`}>{revision.status === 'approved' ? 'Đã duyệt' : revision.status === 'draft' ? 'Bản nháp' : 'Đã lưu trữ'}</span>
                    </div>
                    <p className="mt-1 text-[11px] text-slate-500">BOQ {revision.boqItemCode} · Hàng {revision.finishedGoodCode} — {revision.finishedGoodName} · {revision.components.length} dòng vật tư</p>
                    <p className="mt-1 text-[10px] text-slate-400">Người lập {revision.createdBy.slice(0, 8)} · {new Date(revision.createdAt).toLocaleString('vi-VN')}{revision.approvedBy ? ` · Người duyệt ${revision.approvedBy.slice(0, 8)}` : ''}{revision.approvedAt ? ` · ${new Date(revision.approvedAt).toLocaleString('vi-VN')}` : ''}</p>
                  </div>
                  {revision.status === 'draft' && data.permissions.canApprove && <button type="button" disabled={saving} onClick={() => void approve(revision)} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-2 text-[11px] font-bold text-white hover:bg-emerald-800 disabled:opacity-50"><CheckCircle2 className="h-3.5 w-3.5" />Duyệt BOM</button>}
                  {revision.status === 'draft' && !data.permissions.canApprove && <span className="inline-flex items-center gap-1 rounded-lg bg-amber-50 px-2.5 py-2 text-[10px] font-semibold text-amber-800 dark:bg-amber-950/50 dark:text-amber-200"><Clock3 className="h-3.5 w-3.5" />Chờ người có quyền duyệt</span>}
                </div>
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full min-w-[540px] text-left text-[11px]">
                    <thead className="border-y border-slate-100 text-slate-500 dark:border-slate-800"><tr><th className="py-2 pr-3">Vật tư</th><th className="py-2 px-3">Định mức / đơn vị</th><th className="py-2 px-3">ĐVT</th><th className="py-2 pl-3 text-right">Hao hụt</th></tr></thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{revision.components.map((component, index) => <tr key={`${revision.id}-${component.materialId}-${index}`}><td className="py-2 pr-3"><span className="font-mono font-bold">{component.materialCode}</span> · {component.materialName}</td><td className="py-2 px-3">{component.quantityPerUnit}</td><td className="py-2 px-3">{component.unit}</td><td className="py-2 pl-3 text-right">{component.scrapAllowancePercent ?? '—'}%</td></tr>)}</tbody>
                  </table>
                </div>
              </article>
            ))}
          </div>
        )}
        {data?.warehouses.length === 1 && <p className="mt-3 flex items-center gap-2 text-[10px] text-slate-500"><Factory className="h-3.5 w-3.5" />Kho được đăng ký: {data.warehouses[0].name}. Chỉ dùng làm vị trí kho khi luồng Logistics xác nhận tồn thực.</p>}
      </section>
    </div>
  );
}
