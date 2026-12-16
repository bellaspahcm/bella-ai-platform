'use client';

import { useEffect, useRef, useState } from 'react';

interface Material {
  itemId: string;
  legacyItemId: string | null;
  name: string;
  code: string;
  unit: string;
  quantity: number;
  consumed: number;
  remaining: number;
}

export function ProductionMaterialIssuePanel({
  projectId,
  orderId,
  onChanged,
  allowLegacyIssue = true,
  allowReturns = true,
}: {
  projectId: string;
  orderId: string;
  onChanged(): void;
  allowLegacyIssue?: boolean;
  allowReturns?: boolean;
}) {
  const [items, setItems] = useState<Material[]>([]);
  const [canIssue, setCanIssue] = useState(false);
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [returnOpenFor, setReturnOpenFor] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const keys = useRef<Record<string, string>>({});

  useEffect(() => {
    const controller = new AbortController();
    setMessage('');
    void (async () => {
      try {
        const response = await fetch(
          `/api/interior/production/materials?projectId=${encodeURIComponent(projectId)}&orderId=${encodeURIComponent(orderId)}`,
          { cache: 'no-store', signal: controller.signal }
        );
        const result = await response.json();
        if (!response.ok || !Array.isArray(result.data?.items)) throw new Error();
        if (!controller.signal.aborted) {
          setItems(result.data.items);
          setCanIssue(result.data.canIssue === true);
        }
      } catch {
        if (!controller.signal.aborted) {
          setItems([]);
          setCanIssue(false);
          setMessage('Chưa đọc được vật tư đã giữ của lệnh.');
        }
      }
    })();
    return () => controller.abort();
  }, [projectId, orderId, version]);

  async function issue(item: Material, action: 'move' | 'return' = 'move') {
    const quantity = Number(quantities[item.itemId]);
    if (
      running.current ||
      !item.legacyItemId ||
      !Number.isFinite(quantity) ||
      quantity <= 0 ||
      quantity > (action === 'return' ? item.consumed : item.remaining)
    ) {
      return;
    }
    running.current = true;
    setBusy(true);
    setMessage('');
    const scope = `${action}:${item.itemId}:${quantities[item.itemId]}`;
    keys.current[scope] ??= crypto.randomUUID();
    try {
      const response = await fetch('/api/interior/production/stock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          projectId,
          orderId,
          itemId: item.legacyItemId,
          quantity,
          idempotencyKey: keys.current[scope],
          notes: action === 'return' ? 'Hoàn vật tư theo lệnh sản xuất' : 'Xuất vật tư theo lệnh sản xuất',
        }),
      });
      const result = await response.json();
      if (!response.ok || result.success !== true) throw new Error(result.error || 'Chưa cập nhật được vật tư.');
      setMessage(`Đã ${action === 'return' ? 'hoàn' : 'xuất'} ${quantity} ${item.unit} · ${item.name}.`);
      setQuantities((values) => ({ ...values, [item.itemId]: '' }));
      setReturnOpenFor(null);
      delete keys.current[scope];
      setVersion((value) => value + 1);
      onChanged();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Chưa cập nhật được vật tư.');
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  return (
    <section className="space-y-2 rounded-xl border border-slate-200/80 bg-slate-50/50 p-3 dark:border-slate-700 dark:bg-slate-800/40">
      <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-200">Vật tư đã giữ theo định mức</h4>
      {message && (
        <p role="status" className="text-xs text-emerald-700 dark:text-emerald-300">
          {message}
        </p>
      )}
      {items.length === 0 ? (
        <p className="text-xs text-slate-500">Chưa có vật tư giữ cho lệnh này.</p>
      ) : (
        <div className="divide-y divide-slate-200/70 dark:divide-slate-700">
          {items.map((item) => {
            const canLegacy = canIssue && Boolean(item.legacyItemId) && allowLegacyIssue && item.remaining > 0;
            const canReturn = canIssue && Boolean(item.legacyItemId) && allowReturns && item.consumed > 0;
            const showReturnForm = canReturn && returnOpenFor === item.itemId;
            return (
              <div key={item.itemId} className="py-2 first:pt-0 last:pb-0 text-xs space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-medium text-slate-900 dark:text-slate-100 truncate">{item.name}</p>
                    <p className="text-[11px] text-slate-500">
                      <span className="font-mono">{item.code}</span> · Giữ: {item.quantity} {item.unit} · Đã xuất:{' '}
                      <strong className="text-slate-700 dark:text-slate-200">{item.consumed}</strong> · Còn giữ:{' '}
                      <strong className="text-slate-700 dark:text-slate-200">{item.remaining}</strong>
                    </p>
                  </div>
                  {canReturn && !canLegacy && (
                    <button
                      type="button"
                      onClick={() => setReturnOpenFor(showReturnForm ? null : item.itemId)}
                      className="text-[11px] font-medium text-slate-600 underline hover:text-emerald-700 cursor-pointer"
                    >
                      {showReturnForm ? 'Đóng' : 'Hoàn vật tư'}
                    </button>
                  )}
                </div>

                {(canLegacy || showReturnForm) && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <input
                      type="number"
                      aria-label={`Số lượng ${item.name}`}
                      placeholder="Số lượng"
                      min="0.000001"
                      step="0.000001"
                      max={canLegacy ? Math.max(item.remaining, item.consumed) : item.consumed}
                      disabled={busy}
                      value={quantities[item.itemId] ?? ''}
                      onChange={(event) => setQuantities((values) => ({ ...values, [item.itemId]: event.target.value }))}
                      className="w-28 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs dark:border-slate-600 dark:bg-slate-900"
                    />
                    {canLegacy && (
                      <button
                        type="button"
                        disabled={busy || !(Number(quantities[item.itemId]) > 0) || Number(quantities[item.itemId]) > item.remaining}
                        onClick={() => void issue(item, 'move')}
                        className="rounded-lg bg-[#1E6B43] px-3 py-1 text-xs font-medium text-white disabled:opacity-40 cursor-pointer"
                      >
                        Xuất vật tư
                      </button>
                    )}
                    {canReturn && (
                      <button
                        type="button"
                        disabled={busy || !(Number(quantities[item.itemId]) > 0) || Number(quantities[item.itemId]) > item.consumed}
                        onClick={() => void issue(item, 'return')}
                        className="rounded-lg border border-emerald-700 px-3 py-1 text-xs font-medium text-emerald-700 disabled:opacity-40 cursor-pointer"
                      >
                        Xác nhận hoàn
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
