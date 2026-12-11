import { NextRequest, NextResponse } from 'next/server';
import { resolveInteriorContext } from '@/products/bella-interior/lib/server-context';
import { interiorJsonBody, interiorRbacRpcClient, isInteriorRbacRecord, validInteriorUuid } from '@/products/bella-interior/lib/rbac-api';

export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'no-store, max-age=0' };
const isDate = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;
const isMoney = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;

export async function POST(request: NextRequest): Promise<NextResponse> {
  const ctx = await resolveInteriorContext(request);
  if (!ctx.ok) return ctx.response;
  const body = await interiorJsonBody(request);
  if (!body || typeof body.action !== 'string' || !validInteriorUuid(body.projectId) || !validInteriorUuid(body.contractId)) {
    return NextResponse.json({ success: false, error: 'INTERIOR_ACCOUNTING_SOURCE_INPUT_INVALID' }, { status: 400, headers });
  }
  const client = interiorRbacRpcClient(ctx.supabase);
  let data: unknown;
  let error: { code?: string; message?: string } | null;
  if (body.action === 'set_basis') {
    if (!['planned_payment_schedule','actual_work_quantity'].includes(String(body.accountingBasis))
      || typeof body.evidenceReference !== 'string' || body.evidenceReference.trim().length < 4 || body.evidenceReference.trim().length > 1000) {
      return NextResponse.json({ success: false, error: 'INTERIOR_ACCOUNTING_BASIS_INPUT_INVALID' }, { status: 400, headers });
    }
    ({ data, error } = await client.rpc('interior_set_contract_accounting_basis', {
      p_project_id: body.projectId, p_contract_id: body.contractId, p_accounting_basis: body.accountingBasis,
      p_evidence_reference: body.evidenceReference.trim(),
    }));
  } else if (body.action === 'record_work_measurement') {
    if (!isDate(body.periodEnd) || typeof body.measuredNetAmount !== 'number' || !Number.isFinite(body.measuredNetAmount) || body.measuredNetAmount <= 0
      || typeof body.evidenceReference !== 'string' || body.evidenceReference.trim().length < 4 || body.evidenceReference.trim().length > 1000) {
      return NextResponse.json({ success: false, error: 'INTERIOR_WORK_MEASUREMENT_INPUT_INVALID' }, { status: 400, headers });
    }
    ({ data, error } = await client.rpc('interior_record_work_measurement', {
      p_project_id: body.projectId, p_contract_id: body.contractId, p_period_end: body.periodEnd,
      p_measured_net_amount: body.measuredNetAmount, p_evidence_reference: body.evidenceReference.trim(),
    }));
  } else if (body.action === 'issue_invoice') {
    if (!validInteriorUuid(body.milestoneId) || typeof body.invoiceNumber !== 'string' || !body.invoiceNumber.trim()
      || !isDate(body.issueDate) || (body.dueDate !== null && body.dueDate !== undefined && !isDate(body.dueDate))
      || !isMoney(body.netAmount) || body.netAmount <= 0 || !isMoney(body.vatRate) || body.vatRate > 100
      || !isMoney(body.vatAmount) || !isMoney(body.grossAmount)
      || (body.measuredWorkNetAmount !== null && body.measuredWorkNetAmount !== undefined && !isMoney(body.measuredWorkNetAmount))
      || (body.workEvidenceReference !== null && body.workEvidenceReference !== undefined && typeof body.workEvidenceReference !== 'string')
      || typeof body.invoiceEvidenceReference !== 'string' || body.invoiceEvidenceReference.trim().length < 4) {
      return NextResponse.json({ success: false, error: 'INTERIOR_ACCOUNTING_INVOICE_INPUT_INVALID' }, { status: 400, headers });
    }
    ({ data, error } = await client.rpc('interior_issue_accounting_invoice', {
      p_project_id: body.projectId, p_contract_id: body.contractId, p_milestone_id: body.milestoneId,
      p_invoice_number: body.invoiceNumber.trim(), p_issue_date: body.issueDate,
      p_due_date: isDate(body.dueDate) ? body.dueDate : null,
      p_net_amount: body.netAmount, p_vat_rate: body.vatRate, p_vat_amount: body.vatAmount,
      p_gross_amount: body.grossAmount, p_measured_work_net_amount: isMoney(body.measuredWorkNetAmount) ? body.measuredWorkNetAmount : null,
      p_work_evidence_reference: typeof body.workEvidenceReference === 'string' ? body.workEvidenceReference.trim() || null : null,
      p_invoice_evidence_reference: body.invoiceEvidenceReference.trim(),
    }));
  } else {
    return NextResponse.json({ success: false, error: 'INTERIOR_ACCOUNTING_SOURCE_ACTION_INVALID' }, { status: 400, headers });
  }
  if (error) {
    const code = error.message?.match(/INTERIOR_[A-Z0-9_]+|ACCOUNTING_[A-Z0-9_]+/)?.[0] ?? 'INTERIOR_ACCOUNTING_SOURCE_SAVE_FAILED';
    const status = error.code === '42501' ? 403 : error.code === 'P0002' ? 404 : error.code === '23505' ? 409
      : error.code === '23514' || error.code === '22023' ? 422 : 503;
    return NextResponse.json({ success: false, error: code }, { status, headers });
  }
  if (!isInteriorRbacRecord(data)) return NextResponse.json({ success: false, error: 'INTERIOR_ACCOUNTING_SOURCE_RESPONSE_INVALID' }, { status: 503, headers });
  return NextResponse.json({ success: true, data }, { status: 201, headers });
}