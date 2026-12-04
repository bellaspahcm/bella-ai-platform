import { NextResponse } from 'next/server';
import { resolveInteriorContext, INTERIOR_PERMISSIONS } from '@/products/bella-interior/lib/server-context';
import { SupabaseInteriorRepository } from '@/products/bella-interior/repositories/supabase.repository';
import { InteriorAcceptanceService } from '@/products/bella-interior/services/interior-acceptance.service';
import { validInteriorUuid } from '@/products/bella-interior/lib/rbac-api';

export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(request: Request, context: RouteContext): Promise<NextResponse> {
  const ctx = await resolveInteriorContext(request);
  if (!ctx.ok) return ctx.response;

  const { id: sessionId } = await context.params;
  if (!sessionId || !validInteriorUuid(sessionId)) {
    return NextResponse.json({ success: false, error: 'Valid sessionId parameter is required' }, { status: 400 });
  }

  try {
    const body = await request.json();
    const { decision, approvalNotes, rejectionReason } = body;

    if (decision !== 'APPROVED' && decision !== 'REJECTED') {
      return NextResponse.json(
        { success: false, error: "decision must be either 'APPROVED' or 'REJECTED'" },
        { status: 400 }
      );
    }

    if (decision === 'REJECTED' && (!rejectionReason || typeof rejectionReason !== 'string' || !rejectionReason.trim())) {
      return NextResponse.json(
        { success: false, error: 'rejectionReason is required when decision is REJECTED' },
        { status: 400 }
      );
    }

    // resolveInteriorContext has already required the dedicated approval action.
    const actorPermissions = [INTERIOR_PERMISSIONS.acceptanceApprove];

    const repo = new SupabaseInteriorRepository(ctx.supabase);
    const service = new InteriorAcceptanceService(repo);

    const session = await service.approveSession({
      tenantId: ctx.tenantId,
      sessionId,
      actorId: ctx.actor?.id || 'unassigned',
      actorPermissions,
      decision,
      approvalNotes: typeof approvalNotes === 'string' ? approvalNotes.trim() : null,
      rejectionReason: typeof rejectionReason === 'string' ? rejectionReason.trim() : null,
    });

    return NextResponse.json({ success: true, data: session });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'ACCEPTANCE_APPROVAL_FAILED';
    if (message.includes('CLEAN_EVIDENCE_REQUIRED')) {
      return NextResponse.json({
        success: false,
        error: 'CLEAN_INSPECTION_EVIDENCE_REQUIRED',
        message: 'Tải ảnh tổng thể, chi tiết hoặc sản phẩm hoàn thiện lên trước khi duyệt kết quả QC sạch.',
      }, { status: 409 });
    }
    if (message.includes('ACCEPTANCE_CREATOR_CANNOT_SELF_APPROVE')) {
      return NextResponse.json({
        success: false,
        error: 'ACCEPTANCE_CREATOR_CANNOT_SELF_APPROVE',
        message: 'Chỉ Owner/Admin được tự duyệt. Người lập hồ sơ cần người duyệt khác.',
      }, { status: 403 });
    }
    const status = message.includes('interior:acceptance:approve')
      || message.includes('ACCEPTANCE_APPROVAL_DENIED') ? 403 : 500;
    return NextResponse.json({ success: false, error: message }, { status });
  }
}
