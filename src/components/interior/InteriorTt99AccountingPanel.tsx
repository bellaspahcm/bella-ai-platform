'use client';

import { useEffect, useState } from 'react';
import type { OperationalFinanceOverview } from '@/products/bella-interior/domain/operational-finance.types';

type Tt99 = NonNullable<OperationalFinanceOverview['tt99']>;
type Basis = 'planned_payment_schedule' | 'actual_work_quantity';
const basisLabel = (basis: Basis | null) => basis === 'planned_payment_schedule' ? 'Thanh toán theo tiến độ kế hoạch'
  : basis === 'actual_work_quantity' ? 'Thanh toán theo khối lượng khách hàng xác nhận' : 'Chưa xác định từ hợp đồng';
const money = (value: number) => `${new Intl.NumberFormat('vi-VN').format(value)} đ`;
const asAmount = (value: string) => value.trim() === '' ? null : Number(value);

export function InteriorTt99AccountingPanel({ data, milestones, onRefresh }: {
  data: Tt99; milestones: OperationalFinanceOverview['milestones']; onRefresh(): void;
}) {
  const [contractId,setContractId]=useState(data.contracts[0]?.id??'');
  const [basis,setBasis]=useState<Basis>('planned_payment_schedule');
  const [basisEvidence,setBasisEvidence]=useState('');
  const [periodEnd,setPeriodEnd]=useState('');
  const [measuredNet,setMeasuredNet]=useState('');
  const [measurementEvidence,setMeasurementEvidence]=useState('');
  const [milestoneId,setMilestoneId]=useState('');
  const [invoiceNumber,setInvoiceNumber]=useState('');
  const [issueDate,setIssueDate]=useState('');
  const [dueDate,setDueDate]=useState('');
  const [net,setNet]=useState('');
  const [vatRate,setVatRate]=useState('');
  const [vat,setVat]=useState('');
  const [gross,setGross]=useState('');
  const [actualWorkNet,setActualWorkNet]=useState('');
  const [workEvidence,setWorkEvidence]=useState('');
  const [invoiceEvidence,setInvoiceEvidence]=useState('');
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const contract=data.contracts.find(item=>item.id===contractId);
  const schedule=milestones.filter(item=>item.contractId===contractId);
  const availableMilestones=schedule.filter(item=>!data.invoices.some(invoice=>invoice.milestoneId===item.id));
  const invoiceAmounts={net:asAmount(net),vatRate:asAmount(vatRate),vat:asAmount(vat),gross:asAmount(gross)};

  useEffect(()=>{
    if (!data.contracts.some(item=>item.id===contractId)) setContractId(data.contracts[0]?.id??'');
  },[data.contracts,contractId]);
  useEffect(()=>{
    if (!availableMilestones.some(item=>item.id===milestoneId)) setMilestoneId(availableMilestones[0]?.id??'');
  },[availableMilestones,milestoneId]);

  async function submit(action:string,payload:Record<string,unknown>) {
    setBusy(true);setMessage('');
    try {
      const response=await fetch('/api/interior/finance/accounting-sources',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,projectId:contract?.projectId,contractId,...payload})});
      const result=await response.json();
      if(!response.ok||result.success!==true){
        const labels:Record<string,string>={INTERIOR_ACCOUNTING_BASIS_DENIED_OR_INVALID:'Chỉ Owner/Admin có quyền ghi căn cứ kế toán cho hợp đồng.',
          INTERIOR_ACCOUNTING_BASIS_ALREADY_LOCKED:'Căn cứ kế toán đã khóa sau khi ghi nhận nguồn; không thể tự đổi.',
          INTERIOR_ACCOUNTING_BASIS_REQUIRED:'Cần xác định căn cứ kế toán từ điều khoản hợp đồng trước.',
          INTERIOR_ACCOUNTING_ACTUAL_QUANTITY_EVIDENCE_INVALID:'Mã hồ sơ nghiệm thu khách hàng không khớp chứng từ đã ký hoặc số tiền khối lượng.',
          INTERIOR_ACCOUNTING_INVOICE_EXCEEDS_SIGNED_GROSS_VALUE:'Tổng hóa đơn vượt giá trị hợp đồng đã ký.',
          INTERIOR_ACCOUNTING_INVOICE_MILESTONE_ALREADY_ISSUED:'Đợt thanh toán này đã có hóa đơn được ghi nhận.'};
        throw new Error(labels[result.error]??'Không lưu được nguồn kế toán. Kiểm tra chứng từ, kỳ kế toán và quyền.');
      }
      setMessage('Đã ghi nguồn. Bút toán đang chờ bộ xử lý kế toán xác nhận.');
      if(action==='set_basis')setBasisEvidence('');
      if(action==='record_work_measurement'){setMeasuredNet('');setMeasurementEvidence('');}
      if(action==='issue_invoice'){setInvoiceNumber('');setNet('');setVatRate('');setVat('');setGross('');setActualWorkNet('');setWorkEvidence('');setInvoiceEvidence('');}
      onRefresh();
    } catch(error){setMessage(error instanceof Error?error.message:'Không lưu được nguồn kế toán.');}
    finally{setBusy(false);}
  }

  if(data.status==='unavailable') return <section className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
    <h2 className="font-bold">Đối chiếu công nợ theo TT99 chưa sẵn sàng</h2><p className="mt-2">Nguồn hóa đơn và chứng từ chưa đọc được; màn hình không thay bằng số tiền hợp đồng trừ tiền đã thu.</p>
  </section>;

  return <section className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
    <div><h2 className="text-lg font-bold">Hóa đơn, doanh thu và công nợ theo TT99</h2>
      <p className="mt-1 text-sm text-slate-500">Chỉ hóa đơn đã phát hành mới tạo phải thu. Khoản nhận trước, doanh thu đã ghi nhận và phần hợp đồng chưa xuất hóa đơn được theo dõi riêng.</p></div>
    {message&&<p role="status" className="rounded-lg bg-slate-50 p-3 text-sm dark:bg-slate-800">{message}</p>}
    {contract&&<div className="grid gap-5 xl:grid-cols-2">
      <div className="space-y-3 rounded-xl border border-slate-200 p-4 dark:border-slate-700">
        <h3 className="font-semibold">Căn cứ thanh toán trong hợp đồng</h3>
        <label className="block text-sm">Hợp đồng<select className="mt-1 w-full rounded-lg border border-slate-300 bg-white p-2 dark:border-slate-700 dark:bg-slate-950" value={contractId} onChange={event=>setContractId(event.target.value)}>
          {data.contracts.map(item=><option key={item.id} value={item.id}>{item.number} · {money(item.value)}</option>)}</select></label>
        <p className="text-sm">Hiện tại: <strong>{basisLabel(contract.basis)}</strong></p>
        {contract.basisEvidenceReference&&<p className="break-all text-xs text-slate-500">Căn cứ: {contract.basisEvidenceReference}</p>}
        {!contract.basis&&contract.canSetBasis&&<>
          <label className="block text-sm">Loại điều khoản<select className="mt-1 w-full rounded-lg border border-slate-300 bg-white p-2 dark:border-slate-700 dark:bg-slate-950" value={basis} onChange={event=>setBasis(event.target.value as Basis)}>
            <option value="planned_payment_schedule">Thanh toán theo tiến độ kế hoạch</option><option value="actual_work_quantity">Thanh toán theo khối lượng khách xác nhận</option></select></label>
          <label className="block text-sm">Điều khoản / trang của hợp đồng đã ký<input value={basisEvidence} onChange={event=>setBasisEvidence(event.target.value)} maxLength={1000} className="mt-1 w-full rounded-lg border border-slate-300 p-2 dark:border-slate-700 dark:bg-slate-950" placeholder="Ví dụ: Điều 4.2, trang 6 của hợp đồng đã ký" /></label>
          <button type="button" disabled={busy||basisEvidence.trim().length<4} onClick={()=>void submit('set_basis',{accountingBasis:basis,evidenceReference:basisEvidence.trim()})} className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40">Lưu căn cứ kế toán</button>
        </>}
      </div>
      <div className="space-y-3 rounded-xl border border-slate-200 p-4 dark:border-slate-700">
        <h3 className="font-semibold">Ghi nhận khối lượng hoàn thành</h3>
        {contract.basis==='planned_payment_schedule'&&contract.canWrite?<>
          <p className="text-xs text-slate-500">Theo TT99, doanh thu theo tiến độ dựa trên chứng từ đo lường phần việc hoàn thành trong kỳ, độc lập với hóa đơn.</p>
          <label className="block text-sm">Ngày cuối kỳ<input type="date" value={periodEnd} onChange={event=>setPeriodEnd(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 p-2 dark:border-slate-700 dark:bg-slate-950" /></label>
          <label className="block text-sm">Giá trị khối lượng hoàn thành chưa VAT<input type="number" min="0.01" step="0.01" value={measuredNet} onChange={event=>setMeasuredNet(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 p-2 dark:border-slate-700 dark:bg-slate-950" /></label>
          <label className="block text-sm">Mã/đường dẫn chứng từ đo lường<input value={measurementEvidence} onChange={event=>setMeasurementEvidence(event.target.value)} maxLength={1000} className="mt-1 w-full rounded-lg border border-slate-300 p-2 dark:border-slate-700 dark:bg-slate-950" /></label>
          <button type="button" disabled={busy||!periodEnd||!asAmount(measuredNet)||measurementEvidence.trim().length<4} onClick={()=>void submit('record_work_measurement',{periodEnd,measuredNetAmount:asAmount(measuredNet),evidenceReference:measurementEvidence.trim()})} className="rounded-lg border border-emerald-700 px-4 py-2 text-sm font-semibold text-emerald-800 disabled:opacity-40">Ghi nhận khối lượng</button>
        </>:<p className="text-sm text-slate-500">Chọn căn cứ theo tiến độ kế hoạch để nhập đo lường kỳ. Nếu hợp đồng thanh toán theo khối lượng khách xác nhận, dùng hồ sơ nghiệm thu khách hàng ở mục hóa đơn.</p>}
      </div>
    </div>}
    {contract?.basis&&contract.canWrite&&<div className="space-y-3 rounded-xl border border-slate-200 p-4 dark:border-slate-700">
      <h3 className="font-semibold">Ghi hóa đơn đã phát hành</h3>
      <p className="text-xs text-slate-500">Nhập đúng số, ngày, tiền và mã tham chiếu của hóa đơn đã phát hành. Màn hình không phát hành hay kiểm tra nội dung tệp hóa đơn; mỗi hóa đơn hiện hỗ trợ một mức VAT.</p>
      <div className="grid gap-3 md:grid-cols-2">
        <label className="text-sm">Đợt thanh toán<select value={milestoneId} onChange={event=>setMilestoneId(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 bg-white p-2 dark:border-slate-700 dark:bg-slate-950">
          {availableMilestones.map(item=><option key={item.id} value={item.id}>{item.name} · {money(item.amount)}</option>)}</select></label>
        <label className="text-sm">Số hóa đơn<input value={invoiceNumber} onChange={event=>setInvoiceNumber(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 p-2 dark:border-slate-700 dark:bg-slate-950" /></label>
        <label className="text-sm">Ngày phát hành<input type="date" value={issueDate} onChange={event=>setIssueDate(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 p-2 dark:border-slate-700 dark:bg-slate-950" /></label>
        <label className="text-sm">Hạn thanh toán (nếu có)<input type="date" value={dueDate} onChange={event=>setDueDate(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 p-2 dark:border-slate-700 dark:bg-slate-950" /></label>
        <label className="text-sm">Giá trị chưa VAT<input type="number" min="0.01" step="0.01" value={net} onChange={event=>setNet(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 p-2 dark:border-slate-700 dark:bg-slate-950" /></label>
        <label className="text-sm">Thuế suất VAT theo hóa đơn<input type="number" min="0" max="100" step="0.01" value={vatRate} onChange={event=>setVatRate(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 p-2 dark:border-slate-700 dark:bg-slate-950" /></label>
        <label className="text-sm">Tiền VAT thực tế trên hóa đơn<input type="number" min="0" step="0.01" value={vat} onChange={event=>setVat(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 p-2 dark:border-slate-700 dark:bg-slate-950" /></label>
        <label className="text-sm">Tổng tiền thanh toán<input type="number" min="0.01" step="0.01" value={gross} onChange={event=>setGross(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 p-2 dark:border-slate-700 dark:bg-slate-950" /></label>
        {contract.basis==='actual_work_quantity'&&<>
          <label className="text-sm">Giá trị khối lượng khách đã xác nhận<input type="number" min="0.01" step="0.01" value={actualWorkNet} onChange={event=>setActualWorkNet(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 p-2 dark:border-slate-700 dark:bg-slate-950" /></label>
          <label className="text-sm">UUID hồ sơ nghiệm thu khách hàng đã ký<input value={workEvidence} onChange={event=>setWorkEvidence(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 p-2 dark:border-slate-700 dark:bg-slate-950" /></label>
        </>}
        <label className="text-sm md:col-span-2">Mã/đường dẫn chứng từ hóa đơn<input value={invoiceEvidence} onChange={event=>setInvoiceEvidence(event.target.value)} maxLength={1000} className="mt-1 w-full rounded-lg border border-slate-300 p-2 dark:border-slate-700 dark:bg-slate-950" /></label>
      </div>
      <p className="text-xs text-slate-500">Số liệu kiểm tra: {invoiceAmounts.net!==null&&invoiceAmounts.vat!==null?money(invoiceAmounts.net+invoiceAmounts.vat):'nhập giá trị hóa đơn'} · Nhánh: {basisLabel(contract.basis)}.</p>
      <button type="button" disabled={busy||!milestoneId||!invoiceNumber.trim()||!issueDate||invoiceAmounts.net===null||invoiceAmounts.net<=0||invoiceAmounts.vatRate===null||invoiceAmounts.vat===null||invoiceAmounts.gross===null||invoiceEvidence.trim().length<4||(contract.basis==='actual_work_quantity'&&(!actualWorkNet||!workEvidence))}
        onClick={()=>void submit('issue_invoice',{milestoneId,invoiceNumber,issueDate,dueDate:dueDate||null,netAmount:invoiceAmounts.net,vatRate:invoiceAmounts.vatRate,vatAmount:invoiceAmounts.vat,grossAmount:invoiceAmounts.gross,
          measuredWorkNetAmount:contract.basis==='actual_work_quantity'?asAmount(actualWorkNet):null,workEvidenceReference:contract.basis==='actual_work_quantity'?workEvidence.trim():null,invoiceEvidenceReference:invoiceEvidence.trim()})}
        className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40">Lưu hóa đơn đã phát hành</button>
      {availableMilestones.length===0&&<p className="text-sm text-slate-500">Các đợt thanh toán của hợp đồng đã có hóa đơn hoặc chưa có lịch thu.</p>}
    </div>}
    <div className="grid gap-4 xl:grid-cols-2">
      <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700"><h3 className="p-4 font-semibold">Hóa đơn và phải thu chưa thu</h3>{data.invoices.length===0?<p className="p-4 text-sm text-slate-500">Chưa có hóa đơn đã phát hành được ghi nhận.</p>:<table className="w-full text-left text-sm"><thead className="bg-slate-50 dark:bg-slate-800"><tr><th className="p-3">Hóa đơn / đợt</th><th>Giá trị</th><th>Đã thu</th><th>Phải thu</th><th>Ghi sổ</th></tr></thead><tbody>{data.invoices.map(item=><tr key={item.id} className="border-t border-slate-100 dark:border-slate-800"><td className="p-3">{item.invoiceNumber}<span className="block text-xs text-slate-500">{item.milestoneName} · {item.issueDate}</span></td><td>{money(item.gross)}</td><td>{money(item.received)}</td><td>{money(item.receivable)}</td><td>{item.accountingStatus==='COMPLETED'?'Đã ghi sổ':`Chờ xử lý (${item.accountingStatus})`}</td></tr>)}</tbody></table>}</div>
      <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700"><h3 className="p-4 font-semibold">Khối lượng và doanh thu theo tiến độ</h3>{data.measurements.length===0?<p className="p-4 text-sm text-slate-500">Chưa có chứng từ đo lường được ghi nhận.</p>:<table className="w-full text-left text-sm"><thead className="bg-slate-50 dark:bg-slate-800"><tr><th className="p-3">Kỳ đến</th><th>Khối lượng net</th><th>Ghi sổ</th></tr></thead><tbody>{data.measurements.map(item=><tr key={item.id} className="border-t border-slate-100 dark:border-slate-800"><td className="p-3">{item.periodEnd}</td><td>{money(item.amount)}</td><td>{item.accountingStatus==='COMPLETED'?'Đã ghi doanh thu':'Chờ xử lý'}</td></tr>)}</tbody></table>}</div>
    </div>
  </section>;
}
