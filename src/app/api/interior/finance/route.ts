import { NextRequest, NextResponse } from 'next/server';
import { resolveInteriorContext } from '@/products/bella-interior/lib/server-context';
import { readOperationalFinance, type FinanceReader } from '@/products/bella-interior/services/operational-finance.service';
import { readInteriorAccounting } from '@/products/bella-interior/adapters/accounting-readback.adapter';
import { interiorRbacRpcClient, isInteriorRbacRecord } from '@/products/bella-interior/lib/rbac-api';
import type { OperationalFinanceOverview } from '@/products/bella-interior/domain/operational-finance.types';

type Tt99Readback = NonNullable<OperationalFinanceOverview['tt99']>;
const numeric = (row: Record<string, unknown>, key: string): number | null => {
  const value = row[key];
  if ((typeof value !== 'number' && typeof value !== 'string') || String(value).trim() === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};
const stringValue = (row: Record<string, unknown>, key: string): string | null => typeof row[key] === 'string' ? row[key] as string : null;

function parseTt99Readback(value: unknown, overview: OperationalFinanceOverview): Tt99Readback | null {
  if (!isInteriorRbacRecord(value) || !Array.isArray(value.contracts) || !Array.isArray(value.invoices) || !Array.isArray(value.measurements)) return null;
  const contracts: Tt99Readback['contracts'] = [];
  for (const item of value.contracts) {
    if (!isInteriorRbacRecord(item)) return null;
    const id=stringValue(item,'contractId'),projectId=stringValue(item,'projectId'),number=stringValue(item,'contractNumber'),contractValue=numeric(item,'contractValue');
    const basis=item.accountingBasis;
    if (!id||!projectId||!number||contractValue===null||!(basis===null||basis==='planned_payment_schedule'||basis==='actual_work_quantity')
      ||typeof item.canWrite!=='boolean'||typeof item.canSetBasis!=='boolean') return null;
    contracts.push({id,projectId,number,value:contractValue,basis,basisEvidenceReference:stringValue(item,'basisEvidenceReference'),canWrite:item.canWrite,canSetBasis:item.canSetBasis});
  }
  const invoices: Tt99Readback['invoices'] = [];
  for (const item of value.invoices) {
    if (!isInteriorRbacRecord(item)) return null;
    const id=stringValue(item,'id'),projectId=stringValue(item,'projectId'),contractId=stringValue(item,'contractId'),milestoneId=stringValue(item,'milestoneId');
    const invoiceNumber=stringValue(item,'invoiceNumber'),issueDate=stringValue(item,'issueDate'),milestoneName=stringValue(item,'milestoneName');
    const basis=item.accountingBasis, net=numeric(item,'netAmount'),vatRate=numeric(item,'vatRate'),vat=numeric(item,'vatAmount'),gross=numeric(item,'grossAmount'),received=numeric(item,'appliedReceipts'),receivable=numeric(item,'receivable');
    const accountingStatus=stringValue(item,'accountingStatus'),recognizedRevenue=numeric(item,'recognizedRevenue');
    if (!id||!projectId||!contractId||!milestoneId||!invoiceNumber||!issueDate||!milestoneName||!accountingStatus||net===null||vatRate===null||vat===null||gross===null||received===null||receivable===null||recognizedRevenue===null
      ||!(basis==='planned_payment_schedule'||basis==='actual_work_quantity')) return null;
    invoices.push({id,projectId,contractId,milestoneId,milestoneName,invoiceNumber,issueDate,dueDate:stringValue(item,'dueDate'),net,vatRate,vat,gross,received,receivable,basis,accountingStatus,recognizedRevenue});
  }
  const measurements: Tt99Readback['measurements'] = [];
  for (const item of value.measurements) {
    if (!isInteriorRbacRecord(item)) return null;
    const id=stringValue(item,'id'),projectId=stringValue(item,'projectId'),contractId=stringValue(item,'contractId'),periodEnd=stringValue(item,'periodEnd');
    const amount=numeric(item,'amount'),evidenceReference=stringValue(item,'evidenceReference'),accountingStatus=stringValue(item,'accountingStatus');
    if (!id||!projectId||!contractId||!periodEnd||amount===null||!evidenceReference||!accountingStatus) return null;
    measurements.push({id,projectId,contractId,periodEnd,amount,evidenceReference,accountingStatus});
  }
  const invoicedByContract=new Map<string,number>();
  for (const invoice of invoices) invoicedByContract.set(invoice.contractId,(invoicedByContract.get(invoice.contractId)??0)+invoice.gross);
  const milestoneInvoices=new Map(invoices.map(invoice=>[invoice.milestoneId,invoice.gross]));
  const receiptsByMilestone=new Map<string,number>();
  for (const receipt of overview.receipts) receiptsByMilestone.set(receipt.milestoneId,(receiptsByMilestone.get(receipt.milestoneId)??0)+receipt.amount);
  const customerAdvances=overview.milestones.reduce((sum,milestone)=>sum+Math.max(0,(receiptsByMilestone.get(milestone.id)??0)-(milestoneInvoices.get(milestone.id)??0)),0);
  return {status:'available',totals:{
    issuedReceivable:invoices.reduce((sum,item)=>sum+item.receivable,0),
    unbilledContractValue:contracts.reduce((sum,item)=>sum+Math.max(0,item.value-(invoicedByContract.get(item.id)??0)),0),
    customerAdvances,recognizedRevenue:invoices.reduce((sum,item)=>sum+item.recognizedRevenue,0)+measurements.filter(item=>item.accountingStatus==='COMPLETED').reduce((sum,item)=>sum+item.amount,0),
  },contracts,invoices,measurements};
}

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest): Promise<NextResponse> {
  const ctx = await resolveInteriorContext(request);
  if (!ctx.ok) return ctx.response;

  const quarter = request.nextUrl.searchParams.get('quarter') || undefined;
  const periodParam = request.nextUrl.searchParams.get('period');
  const period: '3_months' | '6_months' | '1_year' =
    periodParam === '6_months' || periodParam === '1_year' ? periodParam : '3_months';

  try {
    const projectId=request.nextUrl.searchParams.get('projectId') || request.nextUrl.searchParams.get('project_id') || undefined;
    const overview = await readOperationalFinance(ctx.supabase as unknown as FinanceReader, ctx.tenantId, quarter, period, projectId);
    overview.accounting = await readInteriorAccounting(ctx.supabase, ctx.tenantId, overview,
      projectId);
    const tt99Read=await interiorRbacRpcClient(ctx.supabase).rpc('interior_read_finance_receivables',{p_project_id:projectId??null});
    overview.tt99=tt99Read.error ? {status:'unavailable',reason:'INTERIOR_TT99_READBACK_UNAVAILABLE',totals:{issuedReceivable:null,unbilledContractValue:null,customerAdvances:null,recognizedRevenue:null},contracts:[],invoices:[],measurements:[]}
      : parseTt99Readback(tt99Read.data,overview) ?? {status:'unavailable',reason:'INTERIOR_TT99_READBACK_INVALID',totals:{issuedReceivable:null,unbilledContractValue:null,customerAdvances:null,recognizedRevenue:null},contracts:[],invoices:[],measurements:[]};
    return NextResponse.json(
      {
        success: true,
        data: { overview },
      },
      {
        headers: { 'Cache-Control': 'no-store, max-age=0' },
      }
    );
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Unknown finance overview error';
    if (msg.startsWith('INTERIOR_FINANCE_SOURCE_NOT_AUTHORITATIVE')) {
      return NextResponse.json({
        success: false,
        error: 'INTERIOR_FINANCE_SOURCE_NOT_AUTHORITATIVE',
        message: msg.replace('INTERIOR_FINANCE_SOURCE_NOT_AUTHORITATIVE: ', ''),
      }, {
        status: 503,
        headers: { 'Cache-Control': 'no-store, max-age=0' },
      });
    }
    return NextResponse.json(
      { success: false, error: 'INTERIOR_FINANCE_READ_FAILED' },
      { status: msg === 'INTERIOR_FINANCE_PERIOD_INVALID' ? 400 : 503, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
