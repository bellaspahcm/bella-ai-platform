import { NextRequest, NextResponse } from 'next/server';
import { resolveInteriorContext } from '@/products/bella-interior/lib/server-context';
import { interiorJsonBody, interiorRbacRpcClient, validInteriorUuid } from '@/products/bella-interior/lib/rbac-api';
import { runInteriorAccounting } from '@/products/bella-interior/services/accounting-posting.service';

export const dynamic = 'force-dynamic';
export async function POST(request: NextRequest): Promise<NextResponse> {
  const ctx = await resolveInteriorContext(request);
  if (!ctx.ok) return ctx.response;
  const body = await interiorJsonBody(request);
  if (!body || typeof body.dryRun !== 'boolean' || (body.projectId !== undefined && !validInteriorUuid(body.projectId))
    || Object.keys(body).some(key => key !== 'projectId' && key !== 'dryRun')) {
    return NextResponse.json({ success: false, error: 'INTERIOR_ACCOUNTING_INPUT_INVALID' }, { status: 400 });
  }
  try {
    const result = await runInteriorAccounting(interiorRbacRpcClient(ctx.supabase), typeof body.projectId === 'string' ? body.projectId : null, body.dryRun);
    return NextResponse.json({ success: true, data: result }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const denied = error instanceof Error && error.message === 'INTERIOR_ACCOUNTING_ACCESS_DENIED';
    return NextResponse.json({ success: false, error: denied ? 'INTERIOR_ACCOUNTING_ACCESS_DENIED' : 'INTERIOR_ACCOUNTING_UNAVAILABLE' },
      { status: denied ? 403 : 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
