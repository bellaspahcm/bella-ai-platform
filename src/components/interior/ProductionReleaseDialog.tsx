'use client';
import { useEffect, useRef, useState } from 'react';
import { PremiumSelect } from '@/components/ui/PremiumSelect';
import type { WorkshopReleaseGating } from '@/products/bella-interior/domain/contract-overview.types';

interface Choice { id: string; name: string }
interface Revision { id: string; factoryId: string; boqId: string; boqItemName: string; revisionCode: string; status: string }
interface Contract { id: string; contractNumber: string; boqId: string; status: string }
interface SelectionData { factories: Choice[]; warehouses: Choice[]; revisions: Revision[]; contracts: Contract[]; canRelease: boolean }

export function ProductionReleaseDialog({
  projectId,
  initialContractId,
  releaseGating,
  onClose,
  onReleased,
}: {
  projectId: string;
  initialContractId?: string;
  releaseGating: WorkshopReleaseGating;
  onClose(): void;
  onReleased(orderNumber?: string): void;
}) {
  const [data,setData] = useState<SelectionData | null>(null);
  const [factoryId,setFactory] = useState('');
  const [warehouseId,setWarehouse] = useState('');
  const [bomRevisionId,setBom] = useState('');
  const [contractId,setContract] = useState(initialContractId || '');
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
          revisions:bom.data.revisions, contracts:contracts.data.contracts, canRelease:bom.data.permissions?.canRelease === true });
      } catch { if (!controller.signal.aborted) setMessage('Không tải được điều kiện phát lệnh. Kiểm tra quyền và hồ sơ dự án.'); }
    })();
    return () => {alive.current=false;controller.abort();};
  },[projectId]);
  const revision=data?.revisions.find(item=>item.id===bomRevisionId);
  async function release() {
    if (!data?.canRelease || !releaseGating.isEligible || !revision || !factoryId || !warehouseId || !contractId) return;
    setBusy(true);setMessage('');
    try {
      const response=await fetch('/api/interior/production/orders',{ method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({ projectId,factoryId,warehouseId,bomRevisionId,contractId,idempotencyKey:key.current }) });
      const result=await response.json();
      if(!alive.current)return;
      if (!response.ok || result.success !== true || result.data?.status !== 'released') {
        const labels:Record<string,string>={ INTERIOR_PRODUCTION_RELEASE_CONFLICT:'Hạng mục đã được phát lệnh hoặc khóa yêu cầu bị trùng. Hãy làm mới danh sách lệnh.',
          INTERIOR_PRODUCTION_SOURCE_OR_STOCK_INVALID:'Hồ sơ thương mại, BOM, đơn vị hoặc tồn khả dụng chưa đủ điều kiện. Kiểm tra hồ sơ và vật tư đã giữ.',
          INTERIOR_PERMISSION_DENIED:'Bạn không có quyền phát lệnh cho dự án hoặc xưởng này.' };
        throw new Error(labels[result.error] || 'Chưa xác nhận được kết quả phát lệnh. Hãy thử lại cùng yêu cầu để đối chiếu kết quả đã lưu.');
      }
      const orderNumber = typeof result.data.manufacturingOrderNumber === 'string' ? result.data.manufacturingOrderNumber : '';
      setReleased(true);setMessage(`Đã phát lệnh ${orderNumber}.`);onReleased(orderNumber || undefined);
    } catch(error){setMessage(error instanceof Error?error.message:'Chưa phát lệnh được.');}
    finally{setBusy(false);}
  }
  const change=(setter:(value:string)=>void)=>(value:string)=>{setter(value);key.current=crypto.randomUUID();};
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"><section role="dialog" aria-modal="true" aria-labelledby="production-release-title" className="w-full max-w-xl space-y-4 rounded-2xl bg-white p-6 text-slate-800 shadow-xl dark:bg-slate-900 dark:text-slate-100">
    <h2 id="production-release-title" className="text-lg font-semibold">Phát lệnh sản xuất</h2>
    <p className="text-sm text-slate-500">Chọn xưởng nhận lệnh, kho xuất, BOM đã duyệt và hợp đồng của hạng mục. Số lượng lấy từ BOQ đã chốt.</p>
    {message&&<p role="status" className="text-sm">{message}</p>}
    <section aria-label="Điều kiện phát lệnh" className="rounded-xl border border-slate-200 p-4 dark:border-slate-700">
      <p className="text-sm font-semibold">Điều kiện phát lệnh</p>
      <p className="mt-1 text-xs text-slate-500">Bạn có thể chọn xưởng để chuẩn bị hồ sơ. Nút Phát lệnh chỉ bật khi các điều kiện dưới đây đạt; máy chủ vẫn kiểm tra quyền, nguồn BOQ/hợp đồng, BOM và tồn vật tư.</p>
      <ul className="mt-3 space-y-2">
        {releaseGating.criteria.map((criterion) => (
          <li key={criterion.id} className="flex items-start justify-between gap-3 text-xs">
            <span>{criterion.label}</span>
            <span className={criterion.satisfied ? 'shrink-0 font-semibold text-emerald-700' : 'shrink-0 font-semibold text-amber-700'}>
              {criterion.satisfied ? 'Đạt' : 'Chưa xác minh/đáp ứng'}
            </span>
          </li>
        ))}
      </ul>
    </section>
    {data&&<div className="space-y-3">
      {!data.canRelease&&<p className="text-sm text-amber-700">Chỉ Admin/Owner có quyền duyệt workflow được phát lệnh.</p>}
      {data.factories.length === 0 && <p className="text-sm text-amber-700">Chưa có xưởng hoạt động được cấp quyền cho tài khoản này.</p>}
      {data.warehouses.length === 0 && <p className="text-sm text-amber-700">Chưa có kho vật tư đang hoạt động trong tenant.</p>}
      <PremiumSelect label="Xưởng nhận lệnh" value={factoryId} disabled={busy||released} onChange={value=>{change(setFactory)(value);setBom('');setContract('');}} options={data.factories.map(item=>({value:item.id,label:item.name}))}/>
      <PremiumSelect label="Kho xuất vật tư" value={warehouseId} disabled={busy||released} onChange={change(setWarehouse)} options={data.warehouses.map(item=>({value:item.id,label:item.name}))}/>
      <PremiumSelect label="Hạng mục và BOM đã duyệt" value={bomRevisionId} disabled={busy||released} onChange={value=>{change(setBom)(value);const nextRev=data.revisions.find(item=>item.id===value);const matchingInitial=initialContractId&&nextRev&&data.contracts.some(c=>c.id===initialContractId&&c.boqId===nextRev.boqId&&['signed','active'].includes(c.status));setContract(matchingInitial?initialContractId:'');}} options={data.revisions.filter(item=>item.factoryId===factoryId&&item.status==='approved').map(item=>({value:item.id,label:`${item.boqItemName} · ${item.revisionCode}`}))}/>
      <PremiumSelect label="Hợp đồng đã ký" value={contractId} disabled={busy||released} onChange={change(setContract)} options={data.contracts.filter(item=>item.boqId===revision?.boqId&&['signed','active'].includes(item.status)).map(item=>({value:item.id,label:item.contractNumber}))}/>
    </div>}
    <div className="flex justify-end gap-3"><button type="button" disabled={busy} onClick={onClose} className="rounded-lg border border-slate-300 px-4 py-2">Đóng</button><button type="button" disabled={busy||released||!data?.canRelease||!releaseGating.isEligible||!revision||!factoryId||!warehouseId||!contractId} title={!releaseGating.isEligible?'Chưa phát lệnh được vì còn điều kiện chưa xác minh/đáp ứng.':undefined} onClick={()=>void release()} className="rounded-lg bg-emerald-700 px-4 py-2 text-white disabled:opacity-40">{busy?'Đang phát lệnh…':'Phát lệnh'}</button></div>
  </section></div>;
}
