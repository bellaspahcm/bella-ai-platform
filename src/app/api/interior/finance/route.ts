import { NextRequest, NextResponse } from 'next/server';
import { resolveInteriorContext } from '@/products/bella-interior/lib/server-context';
import { readOperationalFinance, type FinanceReader } from '@/products/bella-interior/services/operational-finance.service';
import { readInteriorAccounting } from '@/products/bella-interior/adapters/accounting-readback.adapter';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest): Promise<NextResponse> {
  const ctx = await resolveInteriorContext(request);
  if (!ctx.ok) return ctx.response;

  const quarter = request.nextUrl.searchParams.get('quarter') || undefined;
  const periodParam = request.nextUrl.searchParams.get('period');
  const period: '3_months' | '6_months' | '1_year' =
    periodParam === '6_months' || periodParam === '1_year' ? periodParam : '3_months';

  try {
    const overview = await readOperationalFinance(ctx.supabase as unknown as FinanceReader, ctx.tenantId, quarter, period, request.nextUrl.searchParams.get('projectId') || request.nextUrl.searchParams.get('project_id') || undefined);
    overview.accounting = await readInteriorAccounting(ctx.supabase, ctx.tenantId, overview,
      request.nextUrl.searchParams.get('projectId') || request.nextUrl.searchParams.get('project_id') || undefined);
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
