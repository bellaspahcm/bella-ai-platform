import { NextResponse } from 'next/server';
import { resolveInteriorContext } from '@/products/bella-interior/lib/server-context';
import { validInteriorUuid } from '@/products/bella-interior/lib/rbac-api';
import { SupabaseInteriorRepository } from '@/products/bella-interior/repositories/supabase.repository';

export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ quotationId: string }> };

export async function GET(_request: Request, { params }: RouteContext): Promise<NextResponse> {
  const { quotationId } = await params;
  const projectId = new URL(_request.url).searchParams.get('projectId');
  if (!validInteriorUuid(quotationId)) {
    return NextResponse.json({ success: false, error: 'INTERIOR_QUOTATION_NOT_FOUND' }, { status: 404 });
  }
  if (!validInteriorUuid(projectId)) {
    return NextResponse.json({ success: false, error: 'projectId must be a valid UUID' }, { status: 400 });
  }

  const ctx = await resolveInteriorContext(_request);
  if (!ctx.ok) return ctx.response;

  try {
    const repository = new SupabaseInteriorRepository(ctx.supabase);
    const preview = await repository.getQuotationClientPreview(ctx.tenantId, quotationId);
    if (!preview || preview.projectId !== projectId) {
      return NextResponse.json({ success: false, error: 'INTERIOR_QUOTATION_NOT_FOUND' }, { status: 404 });
    }
    const customerSafePreview = {
      id: preview.id,
      projectId: preview.projectId,
      quotationNumber: preview.quotationNumber,
      versionNumber: preview.versionNumber,
      status: preview.status,
      subtotal: preview.subtotal,
      discountAmount: preview.discountAmount,
      vatPercent: preview.vatPercent,
      vatAmount: preview.vatAmount,
      grandTotal: preview.grandTotal,
      paymentTerms: preview.paymentTerms,
      validityDays: preview.validityDays,
      items: preview.items,
    };
    return NextResponse.json({ success: true, data: customerSafePreview }, {
      headers: {
        'Cache-Control': 'no-store, max-age=0',
        'Referrer-Policy': 'no-referrer',
        'X-Robots-Tag': 'noindex, nofollow',
      },
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes('AuthorizationViolation')) {
      return NextResponse.json({ success: false, error: 'INTERIOR_PERMISSION_DENIED' }, { status: 403 });
    }
    return NextResponse.json({ success: false, error: 'INTERIOR_QUOTATION_PREVIEW_UNAVAILABLE' }, { status: 503 });
  }
}
