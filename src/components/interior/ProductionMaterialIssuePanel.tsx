'use client';
import { useEffect,useRef,useState } from 'react';
interface Material {itemId:string;legacyItemId:string|null;name:string;code:string;unit:string;quantity:number;consumed:number;remaining:number}
export function ProductionMaterialIssuePanel({projectId,orderId,onChanged,allowLegacyIssue=true,allowReturns=true}:{projectId:string;orderId:string;onChanged():void;allowLegacyIssue?:boolean;allowReturns?:boolean}) {
  const [items,setItems]=useState<Material[]>([]);
  const [canIssue,setCanIssue]=useState(false);
  const [quantities,setQuantities]=useState<Record<string,string>>({});
  const [version,setVersion]=useState(0);
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
  const running=useRef(false);
  const keys=useRef<Record<string,string>>({});
  useEffect(()=>{
    const controller=new AbortController();
    setItems([]);setCanIssue(false);setMessage('');setQuantities({});
    void(async()=>{try{
      const response=await fetch(`/api/interior/production/materials?projectId=${encodeURIComponent(projectId)}&orderId=${encodeURIComponent(orderId)}`,{cache:'no-store',signal:controller.signal});
      const result=await response.json();
      if(!response.ok||!Array.isArray(result.data?.items))throw new Error();
      if(!controller.signal.aborted){setItems(result.data.items);setCanIssue(result.data.canIssue===true);}
    }catch{if(!controller.signal.aborted){setItems([]);setCanIssue(false);setMessage('Chưa đọc được vật tư đã giữ của lệnh.');}}})();
    return()=>controller.abort();
  },[projectId,orderId,version]);
  async function issue(item:Material,action:'move'|'return'='move'){
    const quantity=Number(quantities[item.itemId]);
    if(running.current||!item.legacyItemId||!Number.isFinite(quantity)||quantity<=0||quantity>(action==='return'?item.consumed:item.remaining))return;
    running.current=true;setBusy(true);setMessage('');
    const scope=`${action}:${item.itemId}:${quantities[item.itemId]}`;
    keys.current[scope]??=crypto.randomUUID();
    try{
      const response=await fetch('/api/interior/production/stock',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
        action,projectId,orderId,itemId:item.legacyItemId,quantity,idempotencyKey:keys.current[scope],notes:action==='return'?'Hoàn vật tư theo lệnh sản xuất':'Xuất vật tư theo lệnh sản xuất',
      })});
      const result=await response.json();
      if(!response.ok||result.success!==true)throw new Error(result.error||'Chưa xuất được vật tư.');
      setMessage(`Đã ${action==='return'?'hoàn':'xuất'} ${quantity} ${item.unit} · ${item.name}.`);
      setQuantities(values=>({...values,[item.itemId]:''}));delete keys.current[scope];setVersion(value=>value+1);onChanged();
    }catch(error){setMessage(error instanceof Error?error.message:'Chưa xuất được vật tư.');}
    finally{running.current=false;setBusy(false);}
  }
  return <section className="space-y-3 rounded-xl border border-slate-200 p-3 dark:border-slate-700"><h3 className="font-semibold">Vật tư đã giữ cho lệnh</h3>
    {message&&<p role="status" className="text-xs">{message}</p>}
    {items.map(item=><div key={item.itemId} className="space-y-2 border-t border-slate-200 pt-2 text-xs dark:border-slate-700">
      <p className="font-medium">{item.code} · {item.name}</p><p>Định mức đã giữ: {item.quantity} {item.unit} · Đã xuất: {item.consumed} · Còn giữ: {item.remaining}</p>
      {canIssue&&item.legacyItemId&&(item.remaining>0||item.consumed>0)&&<div className="flex gap-2"><label className="flex items-center gap-2">Số lượng<input type="number" min="0.000001" step="0.000001" max={Math.max(item.remaining,item.consumed)} disabled={busy} value={quantities[item.itemId]??''} onChange={event=>setQuantities(values=>({...values,[item.itemId]:event.target.value}))} className="w-28 rounded border border-slate-300 bg-transparent px-2 py-1"/></label>{allowLegacyIssue&&<button type="button" disabled={busy||!(Number(quantities[item.itemId])>0)||Number(quantities[item.itemId])>item.remaining} onClick={()=>void issue(item)} className="rounded bg-emerald-700 px-3 py-1 text-white disabled:opacity-40">Xuất vật tư</button>}{allowReturns&&<button type="button" disabled={busy||!(Number(quantities[item.itemId])>0)||Number(quantities[item.itemId])>item.consumed} onClick={()=>void issue(item,'return')} className="rounded border border-emerald-700 px-3 py-1 text-emerald-700 disabled:opacity-40">Hoàn vật tư</button>}</div>}
    </div>)}
  </section>;
}
