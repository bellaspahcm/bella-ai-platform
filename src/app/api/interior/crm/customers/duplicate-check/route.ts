import { NextRequest, NextResponse } from 'next/server';
import { resolveInteriorContext } from '@/products/bella-interior/lib/server-context';
import type { CustomerProfile } from '@/products/bella-interior/domain/crm/customer.types';
import { SupabaseCustomerRepository } from '@/products/bella-interior/repositories/crm/supabase-customer.repository';
import { CustomerDuplicateDetectionService } from '@/products/bella-interior/services/crm/customer-duplicate-detection.service';

export const dynamic = 'force-dynamic';

interface DuplicateCheckBody {
  readonly name?: unknown;
  readonly phone?: unknown;
}

function isRecord(value: unknown): value is DuplicateCheckBody {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const ctx = await resolveInteriorContext(request);
    if (!ctx.ok) return ctx.response;

    const bodyValue: unknown = await request.json();
    if (!isRecord(bodyValue)) {
      return NextResponse.json({ success: false, error: 'INVALID_REQUEST_BODY' }, { status: 400 });
    }

    const name = typeof bodyValue.name === 'string' ? bodyValue.name.trim().slice(0, 120) : '';
    const phone = typeof bodyValue.phone === 'string' ? bodyValue.phone.trim().slice(0, 32) : '';
    if (!name && !phone) {
      return NextResponse.json({ success: true, data: { candidates: [] } }, { status: 200 });
    }

    const repository = new SupabaseCustomerRepository(ctx.supabase);
    const pool = await repository.listForDuplicateCheck(ctx.tenantId);
    const target: CustomerProfile = {
      id: 'draft-customer-entry',
      tenantId: ctx.tenantId,
      code: 'DRAFT',
      name,
      type: 'individual',
      tier: 'standard',
      profileStatus: 'active',
      primaryPhone: phone || undefined,
      createdAt: '',
      updatedAt: '',
    };
    const candidates = CustomerDuplicateDetectionService.findPotentialMatches(target, pool)
      .slice(0, 5)
      .map((match) => {
        const customer = pool.find((profile) => profile.id === match.candidateCustomerId);
        return {
          id: match.candidateCustomerId,
          name: customer?.name ?? 'Khách hàng hiện có',
          code: customer?.code ?? '',
          matchScore: match.matchScore,
          matchedCriteria: match.matchedCriteria,
        };
      });

    return NextResponse.json(
      { success: true, data: { candidates } },
      { status: 200, headers: { 'Cache-Control': 'no-store, max-age=0' } }
    );
  } catch {
    return NextResponse.json(
      { success: false, error: 'CUSTOMER_DUPLICATE_CHECK_FAILED' },
      { status: 500, headers: { 'Cache-Control': 'no-store, max-age=0' } }
    );
  }
}
