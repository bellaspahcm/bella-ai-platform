/**
 * Bella Interior OS — Customer 360 Detail API Route
 *
 * GET /api/interior/crm/customers/[id]
 *
 * Retrieves the comprehensive 360-degree customer profile across:
 * - Profile identity, contacts, addresses, and merged aliases
 * - Multi-project portfolio lineage
 * - Commercial lifecycle (quotations, contracts, payments)
 * - Execution progress (site diaries, QC punch lists, production orders)
 * - Handover dossiers and warranty tickets
 * - Read-only financial projections
 * - Chronologically sorted interaction timeline
 *
 * @module src/app/api/interior/crm/customers/[id]/route
 */

import { NextRequest, NextResponse } from 'next/server';
import { resolveInteriorContext } from '@/products/bella-interior/lib/server-context';
import { SupabaseCustomerRepository } from '@/products/bella-interior/repositories/crm/supabase-customer.repository';
import { SupabaseInteriorRepository } from '@/products/bella-interior/repositories/supabase.repository';
import { Customer360AggregatorService } from '@/products/bella-interior/services/crm/customer-360-aggregator.service';
import type { CustomerLeadStage } from '@/products/bella-interior/domain/crm/customer.types';
import type { SupabaseClient } from '@supabase/supabase-js';

export const dynamic = 'force-dynamic';

const CUSTOMER_LEAD_STAGES: readonly CustomerLeadStage[] = [
  'lead', 'survey', 'quotation', 'negotiating', 'transacting',
  're_engagement', 'completed', 'vip', 'inactive',
];

function isCustomerLeadStage(value: unknown): value is CustomerLeadStage {
  return typeof value === 'string' && CUSTOMER_LEAD_STAGES.includes(value as CustomerLeadStage);
}

interface RouteParams {
  params: Promise<{ id: string }>;
}

interface CustomerLeadStageHistoryRow {
  readonly id: string;
  readonly from_stage: string | null;
  readonly to_stage: string;
  readonly event_kind: 'created' | 'transition' | 'baseline';
  readonly changed_at: string;
  readonly actor_name: string;
}

// Product-local table added by the paired migration; generated shared types
// can be refreshed after that migration is present in every target schema.
type LeadHistoryDatabase = {
  public: {
    Tables: {
      interior_customer_lead_stage_history: {
        Row: CustomerLeadStageHistoryRow & { tenant_id: string; customer_id: string; changed_by_user_id: string | null };
        Insert: {
          id?: string;
          tenant_id: string;
          customer_id: string;
          from_stage?: string | null;
          to_stage: string;
          event_kind: 'created' | 'transition' | 'baseline';
          changed_at?: string;
          changed_by_user_id?: string | null;
          actor_name?: string;
        };
        Update: Partial<CustomerLeadStageHistoryRow & { tenant_id: string; customer_id: string; changed_by_user_id: string | null }>;
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: Record<string, never>;
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
};

const LEAD_STAGE_LABELS: Readonly<Record<string, string>> = {
  lead: 'Khách hàng tiềm năng',
  survey: 'Khảo sát & tư vấn',
  quotation: 'Báo giá & dự toán',
  negotiating: 'Đàm phán',
  transacting: 'Đang theo dự án',
  re_engagement: 'Chăm sóc lại',
  completed: 'Đã hoàn thành',
  vip: 'VIP',
  inactive: 'Tạm dừng',
  merged: 'Đã gộp',
};

export async function GET(
  request: NextRequest,
  segmentData: RouteParams
): Promise<NextResponse> {
  try {
    const ctx = await resolveInteriorContext(request);
    if (!ctx.ok) return ctx.response;

    const params = await segmentData.params;
    const customerId = params?.id;
    if (!customerId || !customerId.trim()) {
      return NextResponse.json({ success: false, error: 'CUSTOMER_ID_REQUIRED' }, { status: 400 });
    }

    const customerRepo = new SupabaseCustomerRepository(ctx.supabase);
    const interiorRepo = new SupabaseInteriorRepository(ctx.supabase);
    const aggregator = new Customer360AggregatorService(customerRepo, interiorRepo);

    const c360 = await aggregator.getCustomer360(ctx.tenantId, customerId.trim());
    if (!c360) {
      return NextResponse.json({ success: false, error: 'CUSTOMER_NOT_FOUND' }, { status: 404 });
    }

    const historyClient = ctx.supabase as unknown as SupabaseClient<LeadHistoryDatabase>;
    const { data: historyData, error: historyError } = await historyClient
      .from('interior_customer_lead_stage_history')
      .select('id,from_stage,to_stage,event_kind,changed_at,actor_name')
      .eq('tenant_id', ctx.tenantId)
      .eq('customer_id', customerId.trim())
      .order('changed_at', { ascending: false });
    if (historyError) throw new Error('CUSTOMER_LEAD_HISTORY_LOOKUP_FAILED');

    const leadHistory = (historyData ?? []) as unknown as CustomerLeadStageHistoryRow[];
    const leadStageEvents = leadHistory.map((event) => {
      const toLabel = LEAD_STAGE_LABELS[event.to_stage] ?? event.to_stage;
      const fromLabel = event.from_stage ? LEAD_STAGE_LABELS[event.from_stage] ?? event.from_stage : null;
      const eventType = event.event_kind === 'created'
        ? 'lead_stage_created'
        : event.event_kind === 'baseline'
          ? 'lead_stage_baseline'
          : 'lead_stage_transition';
      const description = event.event_kind === 'baseline'
        ? `Trạng thái hiện tại được ghi nhận là “${toLabel}”. Lịch sử trước mốc này không có trong dữ liệu cũ.`
        : event.event_kind === 'created'
          ? `Lead được nhập ở trạng thái “${toLabel}”.`
          : `Lead chuyển từ “${fromLabel ?? 'Chưa xác định'}” sang “${toLabel}”.`;
      return {
        id: event.id,
        eventType,
        timestamp: event.changed_at,
        title: event.event_kind === 'baseline'
          ? 'Bắt đầu lưu lịch sử Lead'
          : event.event_kind === 'created' ? 'Lead được nhập' : 'Cập nhật trạng thái Lead',
        description,
        status: toLabel,
        actorName: event.actor_name,
      };
    });
    const timeline = [...c360.timeline, ...leadStageEvents]
      .sort((left, right) => Date.parse(right.timestamp) - Date.parse(left.timestamp));

    return NextResponse.json(
      { success: true, data: { ...c360, timeline } },
      {
        status: 200,
        headers: { 'Cache-Control': 'no-store, max-age=0' },
      }
    );
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'INTERIOR_CUSTOMER_360_LOOKUP_FAILED';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

function stripLeadStageTag(text: string): string {
  return text
    .split('|')
    .map((s) => s.trim())
    .filter((s) => !s.toLowerCase().startsWith('[lead stage:'))
    .join(' | ');
}

function stripStaffTag(text: string): string {
  return text
    .split('|')
    .map((s) => s.trim())
    .filter((s) => !s.toLowerCase().startsWith('phụ trách:') && !s.toLowerCase().startsWith('kts:'))
    .join(' | ');
}

export async function PATCH(
  request: NextRequest,
  segmentData: RouteParams
): Promise<NextResponse> {
  try {
    const ctx = await resolveInteriorContext(request);
    if (!ctx.ok) return ctx.response;

    const params = await segmentData.params;
    const customerId = params?.id;
    if (!customerId || !customerId.trim()) {
      return NextResponse.json({ success: false, error: 'CUSTOMER_ID_REQUIRED' }, { status: 400 });
    }

    const body = await request.json();
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ success: false, error: 'INVALID_REQUEST_BODY' }, { status: 400 });
    }
    const requestedStage: unknown = body.status;
    if (requestedStage !== undefined && !isCustomerLeadStage(requestedStage)) {
      return NextResponse.json({ success: false, error: 'INVALID_CUSTOMER_LEAD_STAGE' }, { status: 400 });
    }

    // Protect Financial Aggregate Fields from direct mutation
    const forbiddenFinancialFields = ['totalContractValue', 'totalPaidAmount', 'receivableDebt', 'debt'];
    for (const field of forbiddenFinancialFields) {
      if (field in body) {
        return NextResponse.json(
          {
            success: false,
            error: `DIRECT_FINANCIAL_MUTATION_PROHIBITED: Cannot mutate financial field '${field}' via CRM profile API.`,
          },
          { status: 400 }
        );
      }
    }

    const customerRepo = new SupabaseCustomerRepository(ctx.supabase);
    let finalNotes = body.notes;

    if (isCustomerLeadStage(requestedStage)) {
      const stageTag = `[Lead stage: ${requestedStage}]`;
      if (typeof finalNotes === 'string') {
        const cleaned = stripLeadStageTag(finalNotes);
        finalNotes = cleaned ? `${cleaned} | ${stageTag}` : stageTag;
      } else {
        const existing = await customerRepo.findById(ctx.tenantId, customerId.trim());
        const existingNotes = existing?.notes || '';
        const cleaned = stripLeadStageTag(existingNotes);
        finalNotes = cleaned ? `${cleaned} | ${stageTag}` : stageTag;
      }
    }

    let assignedStaffId = body.assignedStaffId;
    if (typeof assignedStaffId === 'string') {
      const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      const staffVal = assignedStaffId.trim();
      if (!UUID_PATTERN.test(staffVal)) {
        const staffTag = `Phụ trách: ${staffVal}`;
        if (typeof finalNotes === 'string') {
          const cleaned = stripStaffTag(finalNotes);
          finalNotes = cleaned ? `${cleaned} | ${staffTag}` : staffTag;
        } else {
          const existing = await customerRepo.findById(ctx.tenantId, customerId.trim());
          const existingNotes = existing?.notes || '';
          const cleaned = stripStaffTag(existingNotes);
          finalNotes = cleaned ? `${cleaned} | ${staffTag}` : staffTag;
        }
        assignedStaffId = undefined;
      }
    }

    const updated = await customerRepo.update(ctx.tenantId, customerId.trim(), {
      name: body.name,
      legalName: body.legalName,
      taxCode: body.taxCode,
      type: body.type,
      tier: body.tier,
      profileStatus: body.profileStatus,
      primaryPhone: body.primaryPhone,
      primaryEmail: body.primaryEmail,
      notes: finalNotes,
      assignedStaffId,
      leadStage: isCustomerLeadStage(requestedStage) ? requestedStage : undefined,
    });

    return NextResponse.json(
      { success: true, data: updated },
      {
        status: 200,
        headers: { 'Cache-Control': 'no-store, max-age=0' },
      }
    );
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'INTERIOR_CUSTOMER_UPDATE_FAILED';
    if (message.includes('CUSTOMER_LEAD_STAGE_ROLLBACK_DENIED')) {
      return NextResponse.json(
        { success: false, error: 'Lead đã tiến lên bước mới nên không thể chuyển lùi. Vui lòng nhờ Admin hoặc Owner thực hiện.' },
        { status: 403 }
      );
    }
    if (message.includes('CUSTOMER_LEAD_STAGE_INVALID')) {
      return NextResponse.json({ success: false, error: 'Trạng thái Lead không hợp lệ.' }, { status: 400 });
    }
    const status = message.includes('Customer not found') ? 404 : 500;
    return NextResponse.json({ success: false, error: message }, { status });
  }
}

export async function DELETE(
  request: NextRequest,
  segmentData: RouteParams
): Promise<NextResponse> {
  try {
    const ctx = await resolveInteriorContext(request);
    if (!ctx.ok) return ctx.response;

    const params = await segmentData.params;
    const customerId = params?.id;
    if (!customerId || !customerId.trim()) {
      return NextResponse.json({ success: false, error: 'CUSTOMER_ID_REQUIRED' }, { status: 400 });
    }

    const { searchParams } = new URL(request.url);
    const hardDelete = searchParams.get('hard') === 'true';

    // Hard delete is strictly prohibited to preserve historical contracts, projects, and warranties
    if (hardDelete) {
      return NextResponse.json(
        {
          success: false,
          error: 'CUSTOMER_HARD_DELETE_PROHIBITED: Bella Interior preserves all customer historical data. Use archive instead.',
        },
        { status: 400 }
      );
    }

    const customerRepo = new SupabaseCustomerRepository(ctx.supabase);
    const archived = await customerRepo.archive(ctx.tenantId, customerId.trim());
    return NextResponse.json(
      {
        success: true,
        data: {
          archived: true,
          id: customerId.trim(),
          customer: archived,
          profileStatus: 'inactive',
        },
      },
      { status: 200 }
    );
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'INTERIOR_CUSTOMER_DELETE_FAILED';
    const status = message.includes('Customer not found') ? 404 : 500;
    return NextResponse.json({ success: false, error: message }, { status });
  }
}
