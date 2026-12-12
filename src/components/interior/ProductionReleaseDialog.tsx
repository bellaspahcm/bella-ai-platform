'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { PremiumSelect } from '@/components/ui/PremiumSelect';
import type { WorkshopReleaseGating } from '@/products/bella-interior/domain/contract-overview.types';
import {
  interiorFinishedGoodMatchesBOQItem,
  isCompleteInteriorBOMForBOQItem,
} from '@/products/bella-interior/services/interior-workshop-release-readiness.service';

interface Choice { id: string; name: string }
interface Revision {
  id: string;
  factoryId: string;
  boqId: string;
  boqItemId: string;
  boqItemName: string;
  designRevisionId: string;
  finishedGoodItemId: string;
  finishedGoodName: string;
  components: readonly unknown[];
  revisionCode: string;
  status: string;
}
interface Contract { id: string; contractNumber: string; boqId: string; status: string }
interface SelectionData {
  factories: Choice[]; warehouses: Choice[]; revisions: Revision[]; contracts: Contract[]; canRelease: boolean;
  releaseGating?: WorkshopReleaseGating;
}
interface GateException {
  id: string; status: 'pending' | 'approved' | 'rejected' | 'consumed'; reason: string;
  requestedAt: string; requestedBy: string; decidedBy: string | null; decidedAt: string | null; decisionNote: string | null;
}
interface PaymentGate {
  actorId: string; scheduleValid: boolean; requiredAmount: number | null; requiredMilestone: string | null;
  qualifyingPaidAmount: number; gateMet: boolean; exceptions: GateException[];
  canSubmit: boolean; canDecide: boolean; canSelfApprove: boolean;
}
const formatGateMoney = (value: number | null) => value === null ? 'Chưa xác định' : `${new Intl.NumberFormat('vi-VN').format(value)} đ`;

export function ProductionReleaseDialog({
  projectId,
  initialContractId,
  releaseGating: providedReleaseGating,
  onClose,
  onReleased,
}: {
  projectId: string;
  initialContractId?: string;
  releaseGating?: WorkshopReleaseGating;
  onClose(): void;
  onReleased(orderNumber?: string): void;
}) {
  const [data,setData] = useState<SelectionData | null>(null);
  const [factoryId,setFactory] = useState('');
  const [warehouseId,setWarehouse] = useState('');
  const [bomRevisionId,setBom] = useState('');
  const [contractId,setContract] = useState(initialContractId || '');
  const [gate,setGate] = useState<PaymentGate | null>(null);
  const [reason,setReason] = useState('');
  const [decisionNote,setDecisionNote] = useState('');
  const [message,setMessage] = useState('');
  const [busy,setBusy] = useState(false);
  const [released,setReleased] = useState(false);
  const key = useRef(crypto.randomUUID());
  const alive=useRef(true);
  useEffect(() => {
    alive.current=true;
    const controller = new AbortController();
    void (async () => {
      try {
        const [bomResponse,contractResponse] = await Promise.all([
          fetch(`/api/interior/bom?projectId=${encodeURIComponent(projectId)}`,{ cache:'no-store',signal:controller.signal }),
          fetch(`/api/interior/contracts?projectId=${encodeURIComponent(projectId)}`,{ cache:'no-store',signal:controller.signal }),
        ]);
        const [bom,contracts] = await Promise.all([bomResponse.json(),contractResponse.json()]);
        if (!bomResponse.ok || !contractResponse.ok || !Array.isArray(bom.data?.factories) || !Array.isArray(bom.data?.warehouses)
          || !Array.isArray(bom.data?.revisions) || !Array.isArray(contracts.data?.contracts)) throw new Error();
        if (!controller.signal.aborted) setData({ factories:bom.data.factories, warehouses:bom.data.warehouses,
          revisions:bom.data.revisions, contracts:contracts.data.contracts, canRelease:bom.data.permissions?.canRelease === true,
          releaseGating: contracts.data.overview?.workshopReleaseGating });
      } catch { if (!controller.signal.aborted) setMessage('Không tải được điều kiện phát lệnh. Kiểm tra quyền và hồ sơ dự án.'); }
    })();
    return () => {alive.current=false;controller.abort();};
  },[projectId]);

  const loadGate = useCallback(async (signal?: AbortSignal) => {
    if (!contractId || !bomRevisionId || !factoryId || !warehouseId) { setGate(null); return; }
    setGate(null);
    const params = new URLSearchParams({ projectId, contractId, bomRevisionId, factoryId, warehouseId });
    try {
      const response = await fetch(`/api/interior/production/payment-gate?${params.toString()}`, { cache: 'no-store', signal });
      const result = await response.json();
      if (!response.ok || result.success !== true || !result.data) throw new Error('Không tải được điều kiện thanh toán.');
      if (!signal?.aborted && alive.current) setGate(result.data as PaymentGate);
    } catch (error) {
      if (!signal?.aborted && alive.current) setMessage(error instanceof Error ? error.message : 'Không đọc được điều kiện thanh toán từ máy chủ.');
    }
  }, [projectId, contractId, bomRevisionId, factoryId, warehouseId]);
  useEffect(() => {
    const controller = new AbortController();
    void loadGate(controller.signal);
    return () => controller.abort();
  }, [loadGate]);

  const revision=data?.revisions.find(item=>item.id===bomRevisionId);
  const releaseGating = providedReleaseGating ?? data?.releaseGating;
  const factoryRevisions=data?.revisions.filter(item=>item.factoryId===factoryId&&item.status==='approved')??[];
  const releaseableRevisions=factoryRevisions.filter(item=>
    interiorFinishedGoodMatchesBOQItem({id:item.boqItemId,itemName:item.boqItemName},item)
    &&isCompleteInteriorBOMForBOQItem(
      {id:item.boqItemId,itemName:item.boqItemName,quantity:1},
      item,
      {boqId:item.boqId,designRevisionId:item.designRevisionId},
    ),
  );
  const scopedExceptions = gate?.exceptions ?? [];
  const openException = scopedExceptions.find(item => item.status === 'pending' || item.status === 'approved');
  const approvedException = scopedExceptions.find(item => item.status === 'approved');
  const paymentEligible = gate?.gateMet === true || Boolean(approvedException);
  const releaseBusinessConditionsMet = Boolean(releaseGating && releaseGating.criteria
    .filter(criterion => criterion.id !== 'crit-deposit')
    .every(criterion => criterion.satisfied));

  async function postGate(payload: Record<string, unknown>) {
    setBusy(true); setMessage('');
    try {
      const response = await fetch('/api/interior/production/payment-gate', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      });
      const result = await response.json();
      if (!response.ok || result.success !== true) {
        const labels: Record<string, string> = {
          INTERIOR_APPROVAL_SEPARATION_OF_DUTIES: 'Người tạo không được tự duyệt; cần Owner/Admin hoặc người duyệt khác.',
          INTERIOR_PAYMENT_EXCEPTION_NOT_PENDING: 'Yêu cầu đã được xử lý; hãy làm mới trạng thái.',
          INTERIOR_PAYMENT_EXCEPTION_REQUEST_DENIED_OR_INVALID: 'Bạn thiếu quyền gửi yêu cầu hoặc hồ sơ nguồn chưa hợp lệ.',
          INTERIOR_PAYMENT_GATE_ALREADY_MET: 'Điều kiện thanh toán đã đạt; không cần xin ngoại lệ.',
        };
        throw new Error(labels[result.error] || 'Không lưu được yêu cầu duyệt. Hãy tải lại trạng thái.');
      }
      setReason(''); setDecisionNote('');
      await loadGate();
      setMessage(payload.action === 'request_exception'
        ? 'Đã gửi yêu cầu ngoại lệ. Lệnh xưởng vẫn chờ người có quyền duyệt.'
        : 'Đã ghi nhận quyết định ngoại lệ.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Không lưu được yêu cầu duyệt.');
    } finally { setBusy(false); }
  }

  async function release() {
    if (!data?.canRelease || !paymentEligible || !revision || !releaseableRevisions.some(item=>item.id===revision.id)
      || !factoryId || !warehouseId || !contractId) return;
    setBusy(true);setMessage('');
    try {
      const response=await fetch('/api/interior/production/orders',{ method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({ projectId,factoryId,warehouseId,bomRevisionId,contractId,idempotencyKey:key.current,
          paymentExceptionId:approvedException?.id ?? null }) });
      const result=await response.json();
      if(!alive.current)return;
      if (!response.ok || result.success !== true || result.data?.status !== 'released') {
        const labels:Record<string,string>={ INTERIOR_PRODUCTION_FINISHED_GOOD_SOURCE_MISMATCH:'Thành phẩm trong BOM không khớp hạng mục BOQ. Hãy tạo BOM mới cho đúng thành phẩm.',
          INTERIOR_PAYMENT_GATE_EXCEPTION_REQUIRED:'Chưa đạt điều kiện thu theo hợp đồng và chưa có ngoại lệ được duyệt.',
          INTERIOR_PRODUCTION_DESIGN_ASSETS_REQUIRED:'Revision thiết kế chưa có phối cảnh 3D và bản vẽ kỹ thuật hợp lệ.',
          INTERIOR_PRODUCTION_ADDENDUM_EVIDENCE_REQUIRED:'Có phụ lục đang chờ hoặc thiếu bằng chứng khách hàng xác nhận.',
          INTERIOR_PRODUCTION_RELEASE_CONFLICT:'Hạng mục đã được phát lệnh hoặc khóa yêu cầu bị trùng. Hãy làm mới danh sách lệnh.',
          INTERIOR_PRODUCTION_SOURCE_OR_STOCK_INVALID:'Hồ sơ thương mại, BOM, đơn vị hoặc tồn khả dụng chưa đủ điều kiện. Kiểm tra hồ sơ và vật tư đã giữ.',
          INTERIOR_PERMISSION_DENIED:'Bạn không có quyền phát lệnh cho dự án hoặc xưởng này.' };
        throw new Error(labels[result.error] || 'Chưa xác nhận được kết quả phát lệnh. Hãy thử lại cùng yêu cầu để đối chiếu kết quả đã lưu.');
      }
      const orderNumber = typeof result.data.manufacturingOrderNumber === 'string' ? result.data.manufacturingOrderNumber : '';
      setReleased(true);setMessage(`Đã phát lệnh ${orderNumber}.`);onReleased(orderNumber || undefined);
    } catch(error){setMessage(error instanceof Error?error.message:'Chưa phát lệnh được.');}
    finally{setBusy(false);}
  }
  const change=(setter:(value:string)=>void)=>(value:string)=>{setter(value);key.current=crypto.randomUUID();setGate(null);};
  const canDecideOpen = Boolean(gate?.canDecide && openException?.status === 'pending'
    && (openException.requestedBy !== gate.actorId || gate.canSelfApprove));
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"><section role="dialog" aria-modal="true" aria-labelledby="production-release-title" className="w-full max-w-2xl max-h-[92vh] space-y-4 overflow-y-auto rounded-2xl bg-white p-6 text-slate-800 shadow-xl dark:bg-slate-900 dark:text-slate-100">
    <h2 id="production-release-title" className="text-lg font-semibold">Phát lệnh sản xuất</h2>
    <p className="text-sm text-slate-500">Chọn xưởng nhận lệnh, kho xuất, BOM đã duyệt và hợp đồng của hạng mục. Số lượng lấy từ BOQ đã chốt.</p>
    {message&&<p role="status" className="text-sm">{message}</p>}
    <section aria-label="Điều kiện phát lệnh" className="rounded-xl border border-slate-200 p-4 dark:border-slate-700">
      <p className="text-sm font-semibold">Điều kiện phát lệnh</p>
      <p className="mt-1 text-xs text-slate-500">Thiết kế, BOM, hợp đồng, xưởng và tồn kho vẫn được kiểm tra ở máy chủ khi phát lệnh.</p>
      <ul className="mt-3 space-y-2">{releaseGating?.criteria.filter(criterion => criterion.id !== 'crit-deposit').map(criterion => (
        <li key={criterion.id} className="space-y-1 text-xs">
          <div className="flex items-start justify-between gap-3"><span>{criterion.label}</span>
            <span className={criterion.satisfied ? 'shrink-0 font-semibold text-emerald-700' : 'shrink-0 font-semibold text-amber-700'}>{criterion.satisfied ? 'Đạt' : 'Chưa đạt'}</span></div>
          <p className="pr-2 text-slate-500 dark:text-slate-400">{criterion.evidence}</p>
        </li>))}</ul>
      {!releaseGating && <p role="status" className="mt-3 text-xs text-amber-700">Chưa đọc được hồ sơ hợp đồng để đối chiếu điều kiện. Lệnh vẫn bị khóa.</p>}
      <div className="mt-3 rounded-lg border border-slate-200 p-3 text-sm dark:border-slate-700">
        <p className="font-semibold">Điều kiện thu theo hợp đồng</p>
        {!contractId || !factoryId || !warehouseId || !bomRevisionId
          ? <p className="mt-1 text-xs text-slate-500">Chọn hợp đồng, xưởng, kho và BOM để đọc lịch thu cùng phiếu thu đã ghi nhận.</p>
          : !gate ? <p role="status" className="mt-1 text-xs text-slate-500">Đang tải lịch thu và phiếu thu thật…</p>
            : <><p className="mt-1 text-xs text-slate-600 dark:text-slate-300">{gate.scheduleValid
              ? `${gate.requiredMilestone ?? 'Đợt thu đầu'}: đã thu ${formatGateMoney(gate.qualifyingPaidAmount)} / ${formatGateMoney(gate.requiredAmount)}.`
              : 'Chưa xác định được ngưỡng từ lịch thanh toán hợp đồng; không dùng tỷ lệ mặc định.'}</p>
              <p className={`mt-1 text-xs font-semibold ${paymentEligible ? 'text-emerald-700' : 'text-amber-700'}`}>{paymentEligible
                ? 'Đủ điều kiện theo khoản thu hoặc ngoại lệ đã duyệt.'
                : openException?.status === 'pending' ? 'Đang chờ người có quyền duyệt ngoại lệ.'
                  : 'Chưa đủ điều kiện thu; có thể xin duyệt ngoại lệ thủ công.'}</p>
              {openException && <p className="mt-2 text-xs">Yêu cầu {openException.status}: {openException.reason}{openException.decisionNote ? ` · ${openException.decisionNote}` : ''}</p>}</>}
      </div>
    </section>
    {data&&<div className="space-y-3">
      {!data.canRelease&&<p className="text-sm text-amber-700">Chỉ Admin/Owner có quyền duyệt workflow được phát lệnh.</p>}
      <PremiumSelect label="Xưởng nhận lệnh" value={factoryId} disabled={busy||released} onChange={value=>{change(setFactory)(value);setBom('');setContract('');}} options={data.factories.map(item=>({value:item.id,label:item.name}))}/>
      <PremiumSelect label="Kho xuất vật tư" value={warehouseId} disabled={busy||released} onChange={change(setWarehouse)} options={data.warehouses.map(item=>({value:item.id,label:item.name}))}/>
      <PremiumSelect label="Hạng mục và BOM đã duyệt" value={bomRevisionId} disabled={busy||released} onChange={value=>{change(setBom)(value);const nextRev=releaseableRevisions.find(item=>item.id===value);const matchingInitial=initialContractId&&nextRev&&data.contracts.some(c=>c.id===initialContractId&&c.boqId===nextRev.boqId&&['signed','active'].includes(c.status));setContract(matchingInitial?initialContractId:'');}} options={releaseableRevisions.map(item=>({value:item.id,label:`${item.boqItemName} → ${item.finishedGoodName} · ${item.revisionCode}`}))}/>
      <PremiumSelect label="Hợp đồng đã ký" value={contractId} disabled={busy||released} onChange={change(setContract)} options={data.contracts.filter(item=>item.boqId===revision?.boqId&&['signed','active'].includes(item.status)).map(item=>({value:item.id,label:item.contractNumber}))}/>
      {factoryId&&factoryRevisions.length>releaseableRevisions.length&&<p role="status" className="text-xs text-amber-700">Đã ẩn {factoryRevisions.length-releaseableRevisions.length} BOM đã duyệt nhưng thành phẩm hoặc dòng vật tư không khớp BOQ. Hãy tạo revision BOM mới đúng hạng mục.</p>}
      {factoryId&&factoryRevisions.length===0&&<p role="status" className="text-xs text-amber-700">Xưởng này chưa có BOM đã duyệt cho hạng mục dự án.</p>}
    </div>}
    {gate && !gate.gateMet && gate.canSubmit && openException?.status !== 'pending' && <section className="space-y-2 rounded-xl border border-amber-200 p-4 dark:border-amber-800">
      <label htmlFor="payment-gate-reason" className="text-sm font-semibold">Lý do xin ngoại lệ thanh toán</label>
      <textarea id="payment-gate-reason" value={reason} onChange={event => setReason(event.target.value)} maxLength={2000} rows={3}
        className="w-full rounded-lg border border-slate-300 p-2 text-sm dark:border-slate-700 dark:bg-slate-950"
        placeholder="Ghi lý do kinh doanh và căn cứ chấp thuận của người có thẩm quyền…" />
      <button type="button" disabled={busy || reason.trim().length < 10}
        onClick={() => void postGate({ action: 'request_exception', projectId, contractId, bomRevisionId, factoryId, warehouseId, reason })}
        className="rounded-lg border border-amber-600 px-4 py-2 text-sm font-semibold text-amber-800 disabled:opacity-40">Gửi yêu cầu duyệt ngoại lệ</button>
    </section>}
    {canDecideOpen && <section className="space-y-3 rounded-xl border border-emerald-200 p-4 dark:border-emerald-800">
      <p className="text-sm font-semibold">Duyệt yêu cầu ngoại lệ</p>
      <p className="text-xs text-slate-500">Chỉ bỏ qua ngưỡng thanh toán của hợp đồng/BOM/xưởng/kho này; mọi điều kiện khác vẫn bắt buộc.</p>
      <textarea aria-label="Ghi chú quyết định" value={decisionNote} onChange={event => setDecisionNote(event.target.value)} maxLength={2000} rows={2}
        className="w-full rounded-lg border border-slate-300 p-2 text-sm dark:border-slate-700 dark:bg-slate-950" placeholder="Ghi căn cứ quyết định (bắt buộc nếu từ chối)…" />
      <div className="flex gap-2">
        <button type="button" disabled={busy} onClick={() => void postGate({ action: 'decide_exception', exceptionId: openException?.id, decision: 'approved', note: decisionNote })}
          className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40">Duyệt ngoại lệ</button>
        <button type="button" disabled={busy || decisionNote.trim().length < 5} onClick={() => void postGate({ action: 'decide_exception', exceptionId: openException?.id, decision: 'rejected', note: decisionNote })}
          className="rounded-lg border border-rose-500 px-4 py-2 text-sm font-semibold text-rose-700 disabled:opacity-40">Từ chối</button>
      </div>
    </section>}
    <div className="flex justify-end gap-3"><button type="button" disabled={busy} onClick={onClose} className="rounded-lg border border-slate-300 px-4 py-2">Đóng</button><button type="button" disabled={busy||released||!data?.canRelease||!paymentEligible||!revision||!factoryId||!warehouseId||!contractId} title={!data?.canRelease?'Bạn chưa có quyền phát lệnh.':!paymentEligible?'Chưa đạt điều kiện thu hoặc chưa có ngoại lệ đã duyệt.':!releaseBusinessConditionsMet?'Máy chủ sẽ kiểm tra lại hồ sơ thiết kế, BOQ, BOM, phụ lục và tồn kho trước khi phát lệnh.':undefined} onClick={()=>void release()} className="rounded-lg bg-emerald-700 px-4 py-2 text-white disabled:opacity-40">{busy?'Đang xử lý…':'Phát lệnh'}</button></div>
  </section></div>;
}
