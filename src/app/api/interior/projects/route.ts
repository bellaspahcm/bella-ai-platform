import { NextResponse } from 'next/server';
import { resolveInteriorContext } from '@/products/bella-interior/lib/server-context';
import { interiorMutationRow, interiorRbacRpcClient, validInteriorUuid } from '@/products/bella-interior/lib/rbac-api';
import { SupabaseInteriorRepository } from '@/products/bella-interior/repositories/supabase.repository';
import { buildDesignCatalogue } from '@/products/bella-interior/lib/design-catalogue';

export const dynamic = 'force-dynamic';

// ─── Types ───────────────────────────────────────────────────────────────────

type ProjectStatus =
  | 'inquiry'
  | 'design'
  | 'approved'
  | 'production'
  | 'installation'
  | 'handover'
  | 'completed'
  | 'cancelled';

interface CreateProjectBody {
  name: string;
  code: string;
  clientPartyId: string;
  customerId?: string;
  customerName?: string;
  customerPhone?: string;
  siteAddress?: string;
  projectType?: string;
  targetCompletionDate?: string;
  leadArchitect?: string;
  description?: string;
  estimatedBudget: number;
  branchId?: string | null;
  branch_id?: string | null;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function validateProjectStatus(status: string): status is ProjectStatus {
  return [
    'inquiry',
    'design',
    'approved',
    'production',
    'installation',
    'handover',
    'completed',
    'cancelled',
  ].includes(status);
}

// ─── GET /api/interior/projects ───────────────────────────────────────────────

export async function GET(request: Request): Promise<NextResponse> {
  const ctx = await resolveInteriorContext(request);
  if (!ctx.ok) return ctx.response;
  const { data, error } = await interiorRbacRpcClient(ctx.supabase).rpc('interior_list_projects');
  if (error || !Array.isArray(data)) {
    return NextResponse.json({ success: false, error: 'INTERIOR_PROJECT_LOOKUP_FAILED' }, { status: 503 });
  }
  const projects = data.filter((value): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value),
  );
  if (new URL(request.url).searchParams.get('includeDesignSummary') === 'true') {
    try {
      const visibleProjects = projects.filter(p => validInteriorUuid(p.id));
      const summaries = await new SupabaseInteriorRepository(ctx.supabase).listDesignRevisionPortfolioSummaries(
        ctx.tenantId, visibleProjects.map(p => String(p.id)),
      );
      const summaryIds = new Set(summaries.map(summary => summary.projectId));
      if (summaryIds.size !== visibleProjects.length || summaries.length !== visibleProjects.length
        || visibleProjects.some(project => !summaryIds.has(String(project.id)))) {
        throw new Error('INCOMPLETE_DESIGN_SUMMARY');
      }
      return NextResponse.json({ success: true, data: {
        projects: buildDesignCatalogue(visibleProjects, summaries), total: visibleProjects.length, tenantId: ctx.tenantId,
      } }, { headers: { 'Cache-Control': 'no-store, max-age=0' } });
    } catch {
      return NextResponse.json({ success: false, error: 'INTERIOR_DESIGN_CATALOGUE_READ_FAILED' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
    }
  }
  return NextResponse.json({ success: true, data: { projects, total: projects.length } }, {
    headers: { 'Cache-Control': 'no-store, max-age=0' },
  });
}

// ─── POST /api/interior/projects ─────────────────────────────────────────────

export async function POST(request: Request): Promise<NextResponse> {
  const ctx = await resolveInteriorContext(request);
  if (!ctx.ok) return ctx.response;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { success: false, error: 'Invalid JSON body' },
      { status: 400 }
    );
  }

  const parsed = body as Partial<CreateProjectBody>;

  if (!parsed.name || typeof parsed.name !== 'string') {
    return NextResponse.json(
      { success: false, error: 'Field "name" is required and must be a string' },
      { status: 422 }
    );
  }
  if (!parsed.code || typeof parsed.code !== 'string') {
    return NextResponse.json(
      { success: false, error: 'Field "code" is required and must be a string' },
      { status: 422 }
    );
  }
  if (!parsed.clientPartyId || typeof parsed.clientPartyId !== 'string') {
    return NextResponse.json(
      { success: false, error: 'Field "clientPartyId" is required and must be a string' },
      { status: 422 }
    );
  }
  if (typeof parsed.estimatedBudget !== 'number' || !Number.isFinite(parsed.estimatedBudget) || parsed.estimatedBudget < 0) {
    return NextResponse.json(
      { success: false, error: 'Field "estimatedBudget" is required and must be a non-negative number' },
      { status: 422 }
    );
  }
  if (typeof parsed.targetCompletionDate !== 'string'
    || !/^\d{4}-\d{2}-\d{2}$/.test(parsed.targetCompletionDate)
    || !Number.isFinite(new Date(parsed.targetCompletionDate).getTime())
    || new Date(parsed.targetCompletionDate).toISOString().slice(0, 10) !== parsed.targetCompletionDate) {
    return NextResponse.json(
      { success: false, error: 'Field "targetCompletionDate" must be a valid date' },
      { status: 422 },
    );
  }
  const branchId = parsed.branchId ?? parsed.branch_id ?? null;
  if (branchId !== null && !validInteriorUuid(branchId)) {
    return NextResponse.json({ success: false, error: 'INVALID_BRANCH_SCOPE' }, { status: 422 });
  }

  const targetCustomerId = parsed.customerId || parsed.clientPartyId;
  const targetCustomerName = parsed.customerName || parsed.clientPartyId;
  const targetCustomerPhone = parsed.customerPhone ?? '';
  const targetSiteAddress = parsed.siteAddress ?? parsed.description ?? '';
  const targetProjectType = parsed.projectType ?? 'residential_villa';
  const targetCompletionDate = parsed.targetCompletionDate;

  const { data, error } = await interiorRbacRpcClient(ctx.supabase).rpc('interior_create_project', {
    p_code: parsed.code,
    p_name: parsed.name,
    p_customer_id: targetCustomerId,
    p_customer_name: targetCustomerName,
    p_customer_phone: targetCustomerPhone,
    p_site_address: targetSiteAddress,
    p_project_type: targetProjectType,
    p_estimated_budget: parsed.estimatedBudget,
    p_target_completion_date: targetCompletionDate,
    p_branch_id: branchId,
  });
  if (error) {
    return NextResponse.json(
      { success: false, error: 'INTERIOR_PROJECT_PERSISTENCE_FAILED' },
      { status: 503 },
    );
  }
  const outcome = interiorMutationRow(data);
  if (!outcome || outcome.status !== 'COMMITTED' || typeof outcome.project_id !== 'string') {
    const reason = typeof outcome?.reason === 'string' ? outcome.reason : 'PROJECT_CREATE_DENIED';
    const status = reason === 'PROJECT_CODE_ALREADY_EXISTS' ? 409
      : reason === 'INVALID_PROJECT_INPUT' || reason === 'INVALID_BRANCH' ? 422 : 403;
    return NextResponse.json({ success: false, error: 'INTERIOR_PROJECT_CREATE_DENIED', reason }, { status });
  }
  const now = new Date().toISOString();
  const creatorName = ctx.actor.full_name || ctx.actor.email || 'Quản lý dự án';
  const initialHistory = [
    {
      action: 'created',
      fromStatus: null,
      toStatus: 'design',
      timestamp: now,
      actorId: ctx.actor.id,
      actorName: creatorName,
      note: 'Khởi tạo hồ sơ dự án mới',
    },
  ];

  try {
    const db = ctx.supabase as unknown as {
      from: (tbl: string) => {
        update: (payload: Record<string, unknown>) => {
          eq: (col: string, val: string) => Promise<unknown>;
        };
      };
    };
    await db
      .from('interior_projects')
      .update({
        created_by_name: creatorName,
        status_history: initialHistory,
      })
      .eq('id', outcome.project_id);
  } catch {
    // Non-blocking audit attachment
  }

  const newProject = {
    id: outcome.project_id,
    name: parsed.name,
    code: parsed.code,
    status: 'design',
    customerId: targetCustomerId,
    customerName: targetCustomerName,
    clientName: targetCustomerName,
    customerPhone: targetCustomerPhone,
    siteAddress: targetSiteAddress,
    contractValue: parsed.estimatedBudget,
    createdAt: now,
  };

  return NextResponse.json(
    { success: true, data: { project: newProject } },
    { status: 201 }
  );
}

// Re-export validateProjectStatus for potential use by sub-routes
export { validateProjectStatus };
