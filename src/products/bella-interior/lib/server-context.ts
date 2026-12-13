/**
 * Bella Interior OS — Server Request Context
 *
 * Canonical auth pattern for all Interior OS API route handlers.
 * Mirrors the pattern established in src/app/api/construction/schedule/route.ts.
 *
 * Security invariants enforced here:
 *   1. Forbidden client-controlled headers are blocked (Gate 0 preamble).
 *   2. Identity verified via auth.getUser() — NOT getSession().
 *   3. Tenant resolved via platform_current_actor_profile RPC — NOT from headers/metadata.
 *   4. auth.id cross-verified with profile.id before tenantId is trusted.
 *
 * @module src/products/bella-interior/lib/server-context
 */

import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase-server';
import {
  CURRENT_ACTOR_PROFILE_RPC,
  reconcileCurrentActorProfile,
  type ActiveCurrentActor,
} from '@/platform/security/current-actor.contract';
import { SupabaseInteriorRoleAuthorization } from './role-authorization';
import { interiorRbacRpcClient } from './rbac-api';
import type { Database } from '@/types/database.types';
import type { SupabaseClient } from '@supabase/supabase-js';

export const INTERIOR_PERMISSIONS = {
  projectRead: 'interior:project:read',
  projectCreate: 'interior:project:create',
  projectUpdate: 'interior:project:update',
  projectWrite: 'interior:project:write',
  branchManage: 'interior:branch:manage',
  customerRead: 'interior:customer:read',
  customerCreate: 'interior:customer:create',
  customerUpdate: 'interior:customer:update',
  customerStageOverride: 'interior:customer:stage:override',
  customerArchive: 'interior:customer:update',
  customerMerge: 'interior:customer:merge',
  customerContactRead: 'interior:customer_contact:read',
  customerContactCreate: 'interior:customer_contact:create',
  customerContactUpdate: 'interior:customer_contact:update',
  customerContactDelete: 'interior:customer_contact:delete',
  customerAddressRead: 'interior:customer_address:read',
  customerAddressCreate: 'interior:customer_address:create',
  customerAddressUpdate: 'interior:customer_address:update',
  customerAddressDelete: 'interior:customer_address:delete',
  designRead: 'interior:design:read',
  designCreate: 'interior:design:create',
  designUpdate: 'interior:design:update',
  designWrite: 'interior:design:write',
  designApprove: 'interior:design:approve',
  designUpload: 'interior:design:upload',
  boqRead: 'interior:boq:read',
  boqCreate: 'interior:boq:create',
  boqUpdate: 'interior:boq:update',
  boqWrite: 'interior:boq:write',
  boqApprove: 'interior:boq:approve',
  bomCreate: 'interior:bom:create',
  bomApprove: 'interior:bom:approve',
  contractRead: 'interior:contract:read',
  contractCreate: 'interior:contract:create',
  contractUpdate: 'interior:contract:update',
  contractWrite: 'interior:contract:write',
  contractApprove: 'interior:contract:approve',
  contractSign: 'interior:contract:sign',
  contractAmend: 'interior:contract:amend',
  financeRead: 'interior:finance:read',
  financeWrite: 'interior:finance:write',
  paymentRecord: 'interior:payment:record',
  paymentApprove: 'interior:payment:approve',
  paymentRefund: 'interior:payment:refund',
  scheduleRead: 'interior:schedule:read',
  scheduleCreate: 'interior:schedule:create',
  scheduleUpdate: 'interior:schedule:update',
  scheduleWrite: 'interior:schedule:write',
  productionRead: 'interior:production:read',
  productionCreate: 'interior:production:create',
  productionUpdate: 'interior:production:update',
  productionWrite: 'interior:production:write',
  productionRelease: 'interior:production_order:release',
  approvalRead: 'interior:approval:read',
  approvalSubmit: 'interior:approval:submit',
  approvalDecide: 'interior:approval:decide',
  installationRead: 'interior:installation:read',
  installationCreate: 'interior:installation:create',
  installationUpdate: 'interior:installation:update',
  installationWrite: 'interior:installation:write',
  qcRead: 'interior:qc:read',
  qcCreate: 'interior:qc:create',
  qcUpdate: 'interior:qc:update',
  qcWrite: 'interior:qc:write',
  qcApprove: 'interior:qc:approve',
  deliveryRead: 'interior:delivery:read',
  deliveryCreate: 'interior:delivery:create',
  deliveryUpdate: 'interior:delivery:update',
  deliveryWrite: 'interior:delivery:write',
  handoverApprove: 'interior:handover:approve',
  acceptanceCampaignRead: 'interior:acceptance_campaign:read',
  acceptanceCampaignCreate: 'interior:acceptance_campaign:create',
  acceptanceSessionRead: 'interior:acceptance_session:read',
  acceptanceSessionCreate: 'interior:acceptance_session:create',
  acceptanceSessionUpdate: 'interior:acceptance_session:update',
  acceptanceNoteRead: 'interior:acceptance_note:read',
  acceptanceNoteCreate: 'interior:acceptance_note:create',
  acceptanceEvidenceRead: 'interior:acceptance_evidence:read',
  acceptanceEvidenceUpload: 'interior:acceptance_evidence:upload',
  evidenceDelete: 'interior:evidence:delete',
  acceptanceApprove: 'interior:acceptance:approve',
  reportsRead: 'interior:reports:read',
  warrantyRead: 'interior:warranty:read',
  warrantyCreate: 'interior:warranty:create',
  warrantyUpdate: 'interior:warranty:update',
  warrantyWrite: 'interior:warranty:write',
  warrantyIssue: 'interior:warranty:issue',
  warrantyClose: 'interior:warranty:close',
  usersRead: 'interior:users:read',
  usersManage: 'interior:users:manage',
  rolesRead: 'interior:roles:read',
  rolesAssign: 'interior:roles:assign',
  rolesManage: 'interior:roles:manage',
  auditRead: 'interior:audit:read_limited',
  executiveApprove: 'interior:executive:approve',
} as const;

export type InteriorPermissionId = (typeof INTERIOR_PERMISSIONS)[keyof typeof INTERIOR_PERMISSIONS];

type JsonRecord = Record<string, unknown>;

function isJsonRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nestedRecord(value: unknown, key: string): JsonRecord | null {
  if (!isJsonRecord(value)) return null;
  return isJsonRecord(value[key]) ? value[key] as JsonRecord : null;
}

export function requiredInteriorPermission(request: Request, body: JsonRecord | null): InteriorPermissionId | null {
  const url = new URL(request.url);
  const pathname = url.pathname.replace(/\/+$/, '');
  const method = request.method.toUpperCase();
  const isMethod = (...methods: readonly string[]) => methods.includes(method);

  if (pathname === '/api/interior/rbac' && method === 'GET') return INTERIOR_PERMISSIONS.rolesRead;
  if (pathname === '/api/interior/rbac/audit' && method === 'GET') return INTERIOR_PERMISSIONS.auditRead;
  if (pathname === '/api/interior/users' && method === 'GET') return INTERIOR_PERMISSIONS.usersRead;
  if (pathname === '/api/interior/users/invite' && method === 'POST') return INTERIOR_PERMISSIONS.usersManage;
  if (pathname === '/api/interior/users/roles' && method === 'POST') return INTERIOR_PERMISSIONS.rolesAssign;
  if (/^\/api\/interior\/users\/roles\/[^/]+$/.test(pathname) && method === 'DELETE') return INTERIOR_PERMISSIONS.rolesAssign;
  if (pathname === '/api/interior/users/project-assignments' && isMethod('POST', 'DELETE')) return INTERIOR_PERMISSIONS.usersManage;
  if (pathname === '/api/interior/users/delegations' && isMethod('POST', 'DELETE')) return INTERIOR_PERMISSIONS.rolesManage;
  if (pathname === '/api/interior/users/direct-grants' && method === 'POST') return INTERIOR_PERMISSIONS.rolesManage;
  if (/^\/api\/interior\/users\/direct-grants\/[^/]+$/.test(pathname) && method === 'DELETE') return INTERIOR_PERMISSIONS.rolesManage;

  if (pathname === '/api/interior/projects') {
    if (method === 'GET') return INTERIOR_PERMISSIONS.projectRead;
    if (method === 'POST') return INTERIOR_PERMISSIONS.projectCreate;
  }
  if (/^\/api\/interior\/projects\/[^/]+$/.test(pathname) && method === 'GET') {
    return INTERIOR_PERMISSIONS.projectRead;
  }
  if (/^\/api\/interior\/projects\/[^/]+\/branch$/.test(pathname) && method === 'PATCH') {
    return INTERIOR_PERMISSIONS.branchManage;
  }
  if (pathname === '/api/interior/customers') {
    if (method === 'GET') return INTERIOR_PERMISSIONS.customerRead;
    if (method === 'POST') return INTERIOR_PERMISSIONS.customerCreate;
  }
  if (pathname === '/api/interior/crm/customers') {
    if (method === 'GET') return INTERIOR_PERMISSIONS.customerRead;
    if (method === 'POST') return INTERIOR_PERMISSIONS.customerCreate;
  }
  if (pathname === '/api/interior/crm/customers/duplicate-check' && method === 'POST') {
    return INTERIOR_PERMISSIONS.customerRead;
  }
  if (pathname === '/api/interior/crm/customers/merge' && method === 'POST') {
    return INTERIOR_PERMISSIONS.customerMerge;
  }
  if (/^\/api\/interior\/crm\/customers\/[^/]+$/.test(pathname)) {
    if (method === 'GET') return INTERIOR_PERMISSIONS.customerRead;
    if (method === 'PATCH' || method === 'DELETE') return INTERIOR_PERMISSIONS.customerUpdate;
  }
  if (/^\/api\/interior\/crm\/customers\/[^/]+\/contacts$/.test(pathname)) {
    if (method === 'GET') return INTERIOR_PERMISSIONS.customerContactRead;
    if (method === 'POST') return INTERIOR_PERMISSIONS.customerContactCreate;
  }
  if (/^\/api\/interior\/crm\/customers\/[^/]+\/contacts\/[^/]+$/.test(pathname)) {
    if (method === 'GET') return INTERIOR_PERMISSIONS.customerContactRead;
    if (method === 'PATCH') return INTERIOR_PERMISSIONS.customerContactUpdate;
    if (method === 'DELETE') return INTERIOR_PERMISSIONS.customerContactDelete;
  }
  if (/^\/api\/interior\/crm\/customers\/[^/]+\/addresses$/.test(pathname)) {
    if (method === 'GET') return INTERIOR_PERMISSIONS.customerAddressRead;
    if (method === 'POST') return INTERIOR_PERMISSIONS.customerAddressCreate;
  }
  if (/^\/api\/interior\/crm\/customers\/[^/]+\/addresses\/[^/]+$/.test(pathname)) {
    if (method === 'GET') return INTERIOR_PERMISSIONS.customerAddressRead;
    if (method === 'PATCH') return INTERIOR_PERMISSIONS.customerAddressUpdate;
    if (method === 'DELETE') return INTERIOR_PERMISSIONS.customerAddressDelete;
  }
  if (pathname === '/api/interior/delivery/acceptance/campaigns') {
    if (method === 'GET') return INTERIOR_PERMISSIONS.acceptanceCampaignRead;
    if (method === 'POST') return INTERIOR_PERMISSIONS.acceptanceCampaignCreate;
  }
  if (pathname === '/api/interior/delivery/acceptance/sessions') {
    if (method === 'GET') return INTERIOR_PERMISSIONS.acceptanceSessionRead;
    if (method === 'POST') return INTERIOR_PERMISSIONS.acceptanceSessionCreate;
  }
  if (/^\/api\/interior\/delivery\/acceptance\/sessions\/[^/]+\/notes$/.test(pathname)) {
    if (method === 'GET') return INTERIOR_PERMISSIONS.acceptanceNoteRead;
    if (method === 'POST') return INTERIOR_PERMISSIONS.acceptanceNoteCreate;
  }
  if (/^\/api\/interior\/delivery\/acceptance\/sessions\/[^/]+\/evidence$/.test(pathname)) {
    if (method === 'GET') return INTERIOR_PERMISSIONS.acceptanceEvidenceRead;
    if (method === 'POST') return INTERIOR_PERMISSIONS.acceptanceEvidenceUpload;
  }
  if (pathname === '/api/interior/delivery/evidence-deletions' && (method === 'GET' || method === 'POST')) {
    return INTERIOR_PERMISSIONS.evidenceDelete;
  }
  if (/^\/api\/interior\/delivery\/acceptance\/sessions\/[^/]+\/approval$/.test(pathname)
      && method === 'POST') {
    return INTERIOR_PERMISSIONS.acceptanceApprove;
  }
  if (pathname === '/api/interior/materials') {
    if (method === 'GET') return INTERIOR_PERMISSIONS.designRead;
    if (method === 'POST') {
      if (body?.action === 'toggle_spec_lock') return INTERIOR_PERMISSIONS.designApprove;
      if (body?.action === 'confirm_sample') return INTERIOR_PERMISSIONS.designUpdate;
      return INTERIOR_PERMISSIONS.designCreate;
    }
  }
  if (/^\/api\/interior\/materials\/[^/]+\/image$/.test(pathname)) {
    if (method === 'GET') return INTERIOR_PERMISSIONS.designRead;
    if (method === 'POST') return INTERIOR_PERMISSIONS.designUpdate;
  }
  if (/^\/api\/interior\/design\/files\/[^/]+\/[^/]+$/.test(pathname) && method === 'GET') return INTERIOR_PERMISSIONS.designRead;
  if (pathname === '/api/interior/design') {
    if (method === 'GET') return INTERIOR_PERMISSIONS.designRead;
    if (method === 'POST') {
      return body?.action === 'toggle_lock'
        ? INTERIOR_PERMISSIONS.designApprove
        : INTERIOR_PERMISSIONS.designCreate;
    }
    if (method === 'PATCH' || method === 'DELETE') return INTERIOR_PERMISSIONS.designUpdate;
  }
  if (pathname === '/api/interior/design/drawings' && method === 'GET') {
    return INTERIOR_PERMISSIONS.designRead;
  }
  if (pathname === '/api/interior/design/revisions') {
    if (method === 'GET') return INTERIOR_PERMISSIONS.designRead;
    if (method === 'POST') return INTERIOR_PERMISSIONS.designCreate;
  }
  if (/^\/api\/interior\/design\/revisions\/[^/]+\/approve$/.test(pathname) && method === 'POST') {
    return INTERIOR_PERMISSIONS.designApprove;
  }
  if (/^\/api\/interior\/design\/revisions\/[^/]+$/.test(pathname) && method === 'GET') {
    return INTERIOR_PERMISSIONS.designRead;
  }
  if (pathname === '/api/interior/bom') {
    if (method === 'GET') return INTERIOR_PERMISSIONS.boqRead;
    if (method === 'POST' && (body?.action === 'create' || body?.action === 'register_finished_good')) return INTERIOR_PERMISSIONS.bomCreate;
    if (method === 'POST' && body?.action === 'approve') return INTERIOR_PERMISSIONS.bomApprove;
    return null;
  }
  if (pathname === '/api/interior/boq') {
    if (method === 'GET') return INTERIOR_PERMISSIONS.boqRead;
    if (method === 'POST') {
      if (body?.action === 'update_status') {
        const transition = nestedRecord(body, 'transition');
        if (transition?.targetStatus === 'approved') return INTERIOR_PERMISSIONS.boqApprove;
        if (transition?.targetStatus === 'locked_for_contract') return INTERIOR_PERMISSIONS.contractCreate;
        return INTERIOR_PERMISSIONS.boqUpdate;
      }
      if (body?.action === 'create_revision') return INTERIOR_PERMISSIONS.boqCreate;
      if (body?.action === 'add_zone') return INTERIOR_PERMISSIONS.designCreate;
      if (body?.action === 'delete_zone') return INTERIOR_PERMISSIONS.designUpdate;
      if (['add_item', 'update_item', 'delete_item', 'duplicate_item'].includes(String(body?.action))) {
        return INTERIOR_PERMISSIONS.boqUpdate;
      }
      const header = nestedRecord(body, 'boq_header') ?? nestedRecord(body, 'header');
      const id = header?.id ?? body?.boq_id ?? body?.id;
      return typeof id === 'string' && id.length > 0
        ? INTERIOR_PERMISSIONS.boqUpdate
        : INTERIOR_PERMISSIONS.boqCreate;
    }
  }
  if (/^\/api\/interior\/boq\/[^/]+\/approve$/.test(pathname) && method === 'POST') {
    return INTERIOR_PERMISSIONS.boqApprove;
  }
  if (pathname === '/api/interior/contracts') {
    if (method === 'GET') return INTERIOR_PERMISSIONS.contractRead;
    if (method === 'POST') {
      switch (body?.action) {
        case 'create-contract': return INTERIOR_PERMISSIONS.contractCreate;
        case 'release-to-workshop': return INTERIOR_PERMISSIONS.productionRelease;
        case 'record-payment': return INTERIOR_PERMISSIONS.paymentRecord;
        case 'create-addendum': return INTERIOR_PERMISSIONS.contractAmend;
        case 'staff-sign-contract': return INTERIOR_PERMISSIONS.contractSign;
        default: return null;
      }
    }
  }
  if (pathname === '/api/interior/quotations') {
    if (method === 'GET') return INTERIOR_PERMISSIONS.contractRead;
    if (method === 'POST') return INTERIOR_PERMISSIONS.contractCreate;
  }
  if (/^\/api\/interior\/quotations\/[^/]+\/preview$/.test(pathname) && method === 'GET') {
    return INTERIOR_PERMISSIONS.contractRead;
  }
  if (pathname === '/api/interior/customer-approvals') {
    if (method === 'GET') return INTERIOR_PERMISSIONS.contractRead;
    if (method === 'POST') return INTERIOR_PERMISSIONS.contractWrite;
  }
  if (pathname === '/api/interior/portfolio/analytics' && method === 'GET') return INTERIOR_PERMISSIONS.financeRead;
  if (pathname === '/api/interior/analytics/snapshot' && method === 'GET') return INTERIOR_PERMISSIONS.projectRead;
  if (pathname === '/api/interior/finance' && method === 'GET') return INTERIOR_PERMISSIONS.financeRead;
  if (pathname === '/api/interior/finance/reconcile' && method === 'POST') return INTERIOR_PERMISSIONS.financeWrite;
  if (pathname === '/api/interior/reports/analytics' && method === 'GET') return INTERIOR_PERMISSIONS.reportsRead;
  if (pathname === '/api/interior/schedule') {
    if (method === 'GET') return INTERIOR_PERMISSIONS.scheduleRead;
    if (method === 'POST') return INTERIOR_PERMISSIONS.scheduleCreate;
    if (method === 'PATCH') return INTERIOR_PERMISSIONS.scheduleUpdate;
    if (method === 'DELETE') return INTERIOR_PERMISSIONS.scheduleUpdate;
  }
  if (pathname === '/api/interior/installation/analytics' && method === 'GET') return INTERIOR_PERMISSIONS.installationRead;
  if (pathname === '/api/interior/installation/plans') {
    if (method === 'GET') return INTERIOR_PERMISSIONS.installationRead;
    if (method === 'POST') return INTERIOR_PERMISSIONS.installationCreate;
    if (method === 'PATCH') return INTERIOR_PERMISSIONS.installationUpdate;
  }
  if (pathname === '/api/interior/production/analytics' && method === 'GET') return INTERIOR_PERMISSIONS.productionRead;
  if (pathname === '/api/interior/production/factories') {
    if (method === 'GET') return INTERIOR_PERMISSIONS.productionRead;
    if (method === 'POST' || method === 'PATCH') return INTERIOR_PERMISSIONS.branchManage;
  }
  if (pathname === '/api/interior/production/stock') {
    if (method === 'GET') return INTERIOR_PERMISSIONS.productionRead;
    if (method === 'POST') return ['move','return'].includes(String(body?.action)) ? INTERIOR_PERMISSIONS.productionUpdate : INTERIOR_PERMISSIONS.branchManage;
  }
  if (pathname === '/api/interior/production/materials' && method === 'GET') return INTERIOR_PERMISSIONS.productionRead;
  if(pathname==='/api/interior/production/execution') {
    if(method==='GET')return INTERIOR_PERMISSIONS.productionUpdate;
    if(method==='POST')return body?.action==='quality'?INTERIOR_PERMISSIONS.qcApprove:['approve_routing','complete'].includes(String(body?.action))?INTERIOR_PERMISSIONS.productionRelease:INTERIOR_PERMISSIONS.productionUpdate;
  }
  if (pathname === '/api/interior/production/payment-gate') {
    if (method === 'GET') return INTERIOR_PERMISSIONS.approvalRead;
    if (method === 'POST') return body?.action === 'decide_exception' ? INTERIOR_PERMISSIONS.approvalDecide : INTERIOR_PERMISSIONS.approvalSubmit;
  }
  if (pathname === '/api/interior/production/orders') {
    if (method === 'GET') return INTERIOR_PERMISSIONS.productionRead;
    // This endpoint issues an actual production order; draft preparation must
    // not be confused with the high-risk workflow release command.
    if (method === 'POST') return INTERIOR_PERMISSIONS.productionRelease;
  }
  if (pathname === '/api/interior/finance/accounting-sources' && method === 'POST') return INTERIOR_PERMISSIONS.financeWrite;
  if (pathname === '/api/interior/qc-handover/analytics' && method === 'GET') return INTERIOR_PERMISSIONS.qcRead;
  if (pathname === '/api/interior/delivery/handover') {
    if (method === 'GET') return INTERIOR_PERMISSIONS.deliveryRead;
    // This handler writes a completed, client-accepted dossier. The request
    // body cannot downgrade that approval into an ordinary create action.
    if (method === 'POST') return INTERIOR_PERMISSIONS.handoverApprove;
  }
  if (pathname === '/api/interior/delivery/punch-list') {
    if (method === 'GET') return INTERIOR_PERMISSIONS.qcRead;
    if (method === 'POST') return INTERIOR_PERMISSIONS.qcCreate;
  }
  if (/^\/api\/interior\/delivery\/punch-list\/[^/]+$/.test(pathname)) {
    if (method === 'GET') return INTERIOR_PERMISSIONS.qcRead;
    if (method === 'PATCH' && ['approved', 'verified', 'accepted'].includes(String(body?.status ?? '').toLowerCase())) {
      return INTERIOR_PERMISSIONS.qcApprove;
    }
    if (method === 'PATCH') return INTERIOR_PERMISSIONS.qcUpdate;
  }
  if (pathname === '/api/interior/delivery/site-diary') {
    if (method === 'GET') return INTERIOR_PERMISSIONS.installationRead;
    if (method === 'POST') return INTERIOR_PERMISSIONS.installationCreate;
    if (method === 'PATCH') return INTERIOR_PERMISSIONS.installationUpdate;
  }
  if (
    (pathname === '/api/interior/delivery/site-diary/upload' || pathname === '/api/interior/upload/site-photo')
    && method === 'POST'
  ) {
    return INTERIOR_PERMISSIONS.installationCreate;
  }
  if (pathname === '/api/interior/delivery/warranty') {
    if (method === 'GET') return INTERIOR_PERMISSIONS.warrantyRead;
    if (method === 'POST') return INTERIOR_PERMISSIONS.warrantyCreate;
    if (method === 'PATCH') {
      return body?.status === 'closed'
        ? INTERIOR_PERMISSIONS.warrantyClose
        : INTERIOR_PERMISSIONS.warrantyUpdate;
    }
  }
  if (pathname === '/api/interior/warranty/analytics' && method === 'GET') return INTERIOR_PERMISSIONS.warrantyRead;
  if (pathname === '/api/interior/warranty/issue' && method === 'POST') return INTERIOR_PERMISSIONS.warrantyIssue;
  if (pathname === '/api/interior/upload' && method === 'POST') return INTERIOR_PERMISSIONS.designUpload;

  return null;
}

// ─── Forbidden headers ────────────────────────────────────────────────────────
// These headers must NEVER be accepted from the client — tenant/user identity is
// resolved exclusively from the authenticated session, not from request metadata.

const FORBIDDEN_HEADERS: readonly string[] = [
  'x-tenant-id',
  'x-user-id',
  'x-role',
  'x-actor-id',
  'x-impersonate',
];

// ─── Error response helpers ───────────────────────────────────────────────────

function interiorFailure(
  code: string,
  status: 400 | 401 | 403 | 404 | 409 | 422 | 503,
): NextResponse {
  return NextResponse.json({ success: false, error: code }, { status });
}

type ProjectRequestScope =
  | { readonly status: 'OK'; readonly projectId?: string; readonly branchId?: string; readonly body: JsonRecord | null }
  | { readonly status: 'INVALID' };

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function projectIdCandidates(request: Request, body: JsonRecord | null): string[] {
  const url = new URL(request.url);
  const candidates: string[] = [];
  const projectRoute = url.pathname.replace(/\/+$/, '').match(/^\/api\/interior\/projects\/([^/]+)$/);
  const pathValue = projectRoute?.[1];
  const queryValues = [url.searchParams.get('project_id'), url.searchParams.get('projectId')];
  if (pathValue) {
    try {
      candidates.push(decodeURIComponent(pathValue));
    } catch {
      candidates.push('invalid-project-id');
    }
  }
  for (const queryValue of queryValues) {
    if (queryValue) candidates.push(queryValue);
  }

  const bodyRecords = [
    body,
    nestedRecord(body, 'project'),
    nestedRecord(body, 'header'),
    nestedRecord(body, 'boq_header'),
    nestedRecord(body, 'payload'),
  ];
  for (const row of bodyRecords) {
    for (const value of [row?.project_id, row?.projectId]) {
      if (typeof value === 'string' && value.trim().length > 0) candidates.push(value.trim());
    }
  }
  return candidates;
}

export async function requestedProjectScope(request: Request): Promise<ProjectRequestScope> {
  let body: JsonRecord | null = null;
  const contentType = request.headers.get('content-type')?.toLowerCase() ?? '';
  if (request.method.toUpperCase() !== 'GET' && request.method.toUpperCase() !== 'HEAD'
      && contentType.includes('application/json') && scopedProjectResource(request) === null) {
    try {
      const parsed: unknown = await request.clone().json();
      body = isJsonRecord(parsed) ? parsed : null;
    } catch {
      body = null;
    }
  }
  const candidates = projectIdCandidates(request, body);
  if (candidates.some((value) => !UUID_PATTERN.test(value))) return { status: 'INVALID' };
  const distinct = [...new Set(candidates.map((value) => value.toLowerCase()))];
  if (distinct.length > 1) return { status: 'INVALID' };
  const url = new URL(request.url);
  const branchCandidates = [url.searchParams.get('branch_id'), url.searchParams.get('branchId')].filter(
    (value): value is string => typeof value === 'string' && value.trim().length > 0,
  );
  for (const record of [body, nestedRecord(body, 'project'), nestedRecord(body, 'payload')]) {
    const value = record?.branch_id ?? record?.branchId;
    if (typeof value === 'string' && value.trim().length > 0) branchCandidates.push(value.trim());
  }
  if (branchCandidates.some((value) => !UUID_PATTERN.test(value))) return { status: 'INVALID' };
  const distinctBranches = [...new Set(branchCandidates.map((value) => value.toLowerCase()))];
  if (distinctBranches.length > 1) return { status: 'INVALID' };
  return {
    status: 'OK',
    body,
    ...(distinct.length === 1 ? { projectId: distinct[0] } : {}),
    ...(distinctBranches.length === 1 ? { branchId: distinctBranches[0] } : {}),
  };
}

function scopedProjectResource(request: Request): {
  resourceKey: 'boq' | 'design_revision' | 'qc_item' | 'acceptance_session';
  resourceId: string;
} | null {
  const pathname = new URL(request.url).pathname.replace(/\/+$/, '');
  const boq = pathname.match(/^\/api\/interior\/boq\/([^/]+)\/approve$/);
  if (boq) return { resourceKey: 'boq', resourceId: boq[1] };
  const revision = pathname.match(/^\/api\/interior\/design\/revisions\/([^/]+)\/approve$/);
  if (revision) return { resourceKey: 'design_revision', resourceId: revision[1] };
  const qcItem = pathname.match(/^\/api\/interior\/delivery\/punch-list\/([^/]+)$/);
  if (qcItem) return { resourceKey: 'qc_item', resourceId: qcItem[1] };
  const acceptanceSession = pathname.match(/^\/api\/interior\/delivery\/acceptance\/sessions\/([^/]+)\/(?:notes|evidence|approval)$/);
  if (acceptanceSession) return { resourceKey: 'acceptance_session', resourceId: acceptanceSession[1] };
  return null;
}

// ─── Resolved context type ────────────────────────────────────────────────────

export type InteriorServerContext = {
  ok: true;
  actor: ActiveCurrentActor;
  tenantId: string;
  supabase: ReturnType<typeof createClient>;
  authorization: SupabaseInteriorRoleAuthorization;
};

export type InteriorContextFailure = {
  ok: false;
  response: NextResponse;
};

export type InteriorContextResult = InteriorServerContext | InteriorContextFailure;

// ─── resolveInteriorActorAccess (Self-Identity Only, No Module Permission Gate) ─

export type InteriorActorContext = {
  ok: true;
  actor: ActiveCurrentActor;
  tenantId: string;
  supabase: ReturnType<typeof createClient>;
  authorization: SupabaseInteriorRoleAuthorization;
};

export type InteriorActorContextResult = InteriorActorContext | InteriorContextFailure;

/**
 * Authenticates the caller and resolves their verified tenant identity without
 * gating on a specific feature permission. Used by self-access endpoints such
 * as GET /api/interior/me/access.
 */
export async function resolveInteriorActorAccess(
  request: Request,
): Promise<InteriorActorContextResult> {
  if (FORBIDDEN_HEADERS.some((name) => request.headers.has(name))) {
    return { ok: false, response: interiorFailure('INTERIOR_ACCESS_DENIED', 403) };
  }

  const authorization = request.headers.get('authorization');
  if (authorization !== null && !/^Bearer [^\s]+$/.test(authorization)) {
    return { ok: false, response: interiorFailure('INTERIOR_UNAUTHENTICATED', 401) };
  }

  try {
    const supabase = createClient();
    const auth = authorization
      ? await supabase.auth.getUser(authorization.slice(7))
      : await supabase.auth.getUser();

    if (auth.error || !auth.data.user) {
      return { ok: false, response: interiorFailure('INTERIOR_UNAUTHENTICATED', 401) };
    }

    const profile = await supabase.rpc(CURRENT_ACTOR_PROFILE_RPC);
    if (profile.error) {
      return { ok: false, response: interiorFailure('INTERIOR_UNAVAILABLE', 503) };
    }

    const actor = reconcileCurrentActorProfile(auth.data.user.id, profile.data);
    if (!actor?.tenant_id) {
      return { ok: false, response: interiorFailure('INTERIOR_ACCESS_DENIED', 403) };
    }

    return {
      ok: true,
      actor,
      tenantId: actor.tenant_id,
      supabase,
      authorization: new SupabaseInteriorRoleAuthorization(
        supabase as unknown as SupabaseClient<Database>,
      ),
    };
  } catch {
    return { ok: false, response: interiorFailure('INTERIOR_UNAVAILABLE', 503) };
  }
}

// ─── resolveInteriorContext ───────────────────────────────────────────────────

/**
 * Resolve an authenticated Interior OS request context.
 *
 * Usage in route handlers:
 * ```typescript
 * const ctx = await resolveInteriorContext(request);
 * if (!ctx.ok) return ctx.response;
 * const { actor, tenantId, supabase } = ctx;
 * ```
 *
 * @param request - The incoming NextRequest or Request object
 * @returns InteriorServerContext on success, InteriorContextFailure on any auth failure
 */
export async function resolveInteriorContext(
  request: Request,
): Promise<InteriorContextResult> {
  const baseAccess = await resolveInteriorActorAccess(request);
  if (!baseAccess.ok) return baseAccess;

  const { actor, tenantId, supabase, authorization: authorization_helper } = baseAccess;

  try {
    const scope = await requestedProjectScope(request);
    if (scope.status === 'INVALID') {
      return { ok: false, response: interiorFailure('INTERIOR_PROJECT_SCOPE_INVALID', 403) };
    }
    let projectId = scope.projectId;
    const scopedResource = scopedProjectResource(request);
    if (!projectId && scopedResource) {
      if (!UUID_PATTERN.test(scopedResource.resourceId)) {
        return { ok: false, response: interiorFailure('INTERIOR_RESOURCE_NOT_FOUND', 404) };
      }
      const resolvedProject = await interiorRbacRpcClient(supabase as unknown as SupabaseClient<Database>).rpc('interior_resolve_project_id', {
        p_tenant_id: tenantId,
        p_resource_key: scopedResource.resourceKey,
        p_resource_id: scopedResource.resourceId,
        p_parent_id: null,
        p_project_id: null,
      });
      if (resolvedProject.error) {
        return { ok: false, response: interiorFailure('INTERIOR_AUTHORIZATION_UNAVAILABLE', 503) };
      }
      if (typeof resolvedProject.data !== 'string' || !UUID_PATTERN.test(resolvedProject.data)) {
        return { ok: false, response: interiorFailure('INTERIOR_RESOURCE_NOT_FOUND', 404) };
      }
      projectId = resolvedProject.data;
    }
    const permissionId = requiredInteriorPermission(request, scope.body);
    if (!permissionId) {
      return { ok: false, response: interiorFailure('INTERIOR_ACTION_NOT_CONFIGURED', 403) };
    }

    const normalizedPathname = new URL(request.url).pathname.replace(/\/+$/, '');
    const isProjectList = normalizedPathname === '/api/interior/projects'
      && request.method.toUpperCase() === 'GET';
    const isCustomerList = normalizedPathname === '/api/interior/customers'
      && request.method.toUpperCase() === 'GET';
    const isScheduleCollection = normalizedPathname === '/api/interior/schedule'
      && ['GET', 'POST', 'PATCH', 'DELETE'].includes(request.method.toUpperCase())
      && projectId === undefined;
    const isAuditRead = normalizedPathname === '/api/interior/rbac/audit'
      && request.method.toUpperCase() === 'GET';
    const isBomRead = normalizedPathname === '/api/interior/bom'
      && request.method.toUpperCase() === 'GET';
    const isPaymentGateRead = normalizedPathname === '/api/interior/production/payment-gate'
      && request.method.toUpperCase() === 'GET';
    const isSitePhotoUpload = (
      normalizedPathname === '/api/interior/delivery/site-diary/upload'
      || normalizedPathname === '/api/interior/upload/site-photo'
    ) && request.method.toUpperCase() === 'POST';
    const isBoqLockAction = new URL(request.url).pathname.replace(/\/+$/, '') === '/api/interior/boq'
      && request.method.toUpperCase() === 'POST'
      && scope.body?.action === 'update_status'
      && nestedRecord(scope.body, 'transition')?.targetStatus === 'locked_for_contract';

    const authorizeAnyPermission = async (permissionIds: readonly string[], reasonLabel: string) => {
      const decisions = await Promise.all(
        permissionIds.map((perm) =>
          authorization_helper.authorize({
            permissionId: perm,
            tenantId,
            projectId,
            branchId: scope.branchId,
          }),
        ),
      );
      if (decisions.some((item) => item.status === 'ALLOW')) {
        return { status: 'ALLOW' as const, reason: reasonLabel };
      }
      if (decisions.some((item) => item.status === 'UNAVAILABLE')) {
        return { status: 'UNAVAILABLE' as const, reason: 'RESOLVER_UNAVAILABLE' };
      }
      return { status: 'DENY' as const, reason: 'NO_GRANT' };
    };

    const decision = isProjectList
      ? await authorization_helper.authorizeProjectList(tenantId)
      : isCustomerList
        ? await authorization_helper.authorizeCustomerList(tenantId)
        : isScheduleCollection
          ? await authorization_helper.authorizeScheduleList(tenantId)
      : isAuditRead
        ? await authorizeAnyPermission(['interior:audit:read', 'interior:audit:read_limited'], 'AUDIT_READ')
        : isPaymentGateRead
          ? await authorizeAnyPermission([INTERIOR_PERMISSIONS.approvalRead, INTERIOR_PERMISSIONS.approvalDecide, INTERIOR_PERMISSIONS.productionRelease], 'PAYMENT_GATE_READ')
        : isBomRead
          ? await authorizeAnyPermission(
              [
                INTERIOR_PERMISSIONS.boqRead,
                INTERIOR_PERMISSIONS.bomCreate,
                INTERIOR_PERMISSIONS.bomApprove,
                INTERIOR_PERMISSIONS.productionRelease,
              ],
              'BOM_READ',
            )
        : isSitePhotoUpload
          ? await authorizeAnyPermission(
              [
                INTERIOR_PERMISSIONS.installationCreate,
                INTERIOR_PERMISSIONS.installationUpdate,
                INTERIOR_PERMISSIONS.qcCreate,
                INTERIOR_PERMISSIONS.acceptanceEvidenceUpload,
              ],
              'SITE_PHOTO_UPLOAD',
            )
          : isBoqLockAction
            ? await authorizeAnyPermission(
                [INTERIOR_PERMISSIONS.contractCreate, INTERIOR_PERMISSIONS.contractUpdate],
                'BOQ_CONTRACT_LOCK',
              )
          : await authorization_helper.authorize({
              permissionId,
              tenantId,
              projectId,
              branchId: scope.branchId,
            });
    if (decision.status === 'DENY') {
      return { ok: false, response: interiorFailure('INTERIOR_PERMISSION_DENIED', 403) };
    }
    if (decision.status === 'UNAVAILABLE') {
      return { ok: false, response: interiorFailure('INTERIOR_AUTHORIZATION_UNAVAILABLE', 503) };
    }

    return {
      ok: true,
      actor,
      tenantId,
      supabase,
      authorization: authorization_helper,
    };
  } catch {
    return { ok: false, response: interiorFailure('INTERIOR_UNAVAILABLE', 503) };
  }
}
