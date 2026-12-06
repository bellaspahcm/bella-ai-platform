'use client';
import { useState } from 'react';
import type { InteriorPostingResult } from '@/products/bella-interior/services/accounting-posting.service';

const labels = { receipt: 'Thu tiền vào công nợ khách hàng', reclassification: 'Điều chỉnh doanh thu seed sang khách trả trước', recognition: 'Ghi nhận doanh thu và VAT từ nghiệm thu' };
export function AccountingPostingPanel({ onPosted }: { onPosted(): void }) {
  const [result, setResult] = useState<InteriorPostingResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function run(dryRun: boolean) {
    setBusy(true); setError('');
    try {
      const scope = new URLSearchParams(window.location.search);
      const projectId = scope.get('projectId') || scope.get('project_id');
      const response = await fetch('/api/interior/finance/reconcile', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dryRun, ...(projectId ? { projectId } : {}) }) });
      const json = await response.json();
      if (!response.ok || !json.success || !json.data) throw new Error(response.status === 403 ? 'Tài khoản cần quyền tài chính và vai trò Owner/Admin trong phạm vi dự án.' : 'Không thể xử lý ghi sổ. Vui lòng thử lại; nguồn không đủ căn cứ sẽ được giữ để kiểm tra.');
      setResult(json.data as InteriorPostingResult);
      if (!dryRun) onPosted();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Không thể kết nối dịch vụ kế toán.'); }
    finally { setBusy(false); }
  }
  return <div className="mt-4 rounded-2xl border border-slate-200 p-4 dark:border-slate-700">
    <p className="text-sm text-slate-500">Phiếu thu và nghiệm thu mới được đưa vào hàng đợi tự động. Owner/Admin có thể xem trước và xử lý lại các chứng từ trong phạm vi truy cập.</p>
    <div className="mt-3 flex flex-wrap gap-3"><button disabled={busy} onClick={() => void run(true)} className="rounded-xl border px-4 py-2 disabled:opacity-50">{busy ? 'Đang xử lý...' : 'Xem trước ghi sổ'}</button>
      {result?.dryRun && result.items.length > 0 && <button disabled={busy} onClick={() => void run(false)} className="rounded-xl bg-emerald-700 px-4 py-2 font-semibold text-white disabled:opacity-50">Ghi sổ các chứng từ hợp lệ</button>}</div>
    {error && <p role="alert" className="mt-3 text-amber-700 dark:text-amber-300">{error}</p>}
    {result && <div role="status" className="mt-3 space-y-2 text-sm"><p>{result.dryRun ? 'Dự kiến' : 'Đã xử lý'}: {result.items.length} chứng từ. {result.issues.length} nguồn cần kiểm tra.</p>
      {result.items.map(item => <p key={`${item.kind}:${item.sourceId}`}>{labels[item.kind]} · {new Intl.NumberFormat('vi-VN').format(item.amount)} ₫ · <span className="font-mono">{item.sourceId}</span></p>)}
      {result.issues.map((issue, i) => <p className="text-amber-700 dark:text-amber-300" key={`${issue.contractId}:${i}`}>Hợp đồng {issue.contractId}: {issue.code}</p>)}</div>}
  </div>;
}
