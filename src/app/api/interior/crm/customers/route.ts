/**
 * Bella Interior OS — CRM Customers API Route
 *
 * GET  /api/interior/crm/customers — Paginated Customer Overview with KPIs & Filters
 * POST /api/interior/crm/customers — Create new Customer Profile
 *
 * @module src/app/api/interior/crm/customers/route
 */

import { NextRequest, NextResponse } from 'next/server';
import { INTERIOR_PERMISSIONS, resolveInteriorContext } from '@/products/bella-interior/lib/server-context';
import { SupabaseInteriorRoleAuthorization } from '@/products/bella-interior/lib/role-authorization';
import { SupabaseCustomerRepository } from '@/products/bella-interior/repositories/crm/supabase-customer.repository';
import { SupabaseInteriorRepository } from '@/products/bella-interior/repositories/supabase.repository';
import { Customer360AggregatorService } from '@/products/bella-interior/services/crm/customer-360-aggregator.service';
import type { CustomerLeadStage, CustomerType, CustomerTier, CustomerProfileStatus, CustomerProfile } from '@/products/bella-interior/domain/crm/customer.types';
import { stripLeadStageTags } from '@/products/bella-interior/domain/crm/lead-stage-tag';
import { CustomerDuplicateDetectionService } from '@/products/bella-interior/services/crm/customer-duplicate-detection.service';

export const dynamic = 'force-dynamic';

const CUSTOMER_LEAD_STAGES: readonly CustomerLeadStage[] = [
  'lead', 'survey', 'quotation', 'negotiating', 'transacting',
  're_engagement', 'completed', 'vip', 'inactive',
];

function isCustomerLeadStage(value: unknown): value is CustomerLeadStage {
  return typeof value === 'string' && CUSTOMER_LEAD_STAGES.includes(value as CustomerLeadStage);
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const ctx = await resolveInteriorContext(request);
    if (!ctx.ok) return ctx.response;

    const { searchParams } = new URL(request.url);
    const page = searchParams.get('page') ? parseInt(searchParams.get('page')!, 10) : 1;
    const limit = searchParams.get('limit') ? parseInt(searchParams.get('limit')!, 10) : 20;
    const search = searchParams.get('search') || undefined;
    const type = (searchParams.get('type') as CustomerType) || undefined;
    const tier = (searchParams.get('tier') as CustomerTier) || undefined;
    const profileStatus = (searchParams.get('profileStatus') as CustomerProfileStatus) || undefined;
    const hasDebt = searchParams.has('hasDebt') ? searchParams.get('hasDebt') === 'true' : undefined;
    const sortOrder = (searchParams.get('sortOrder') as 'asc' | 'desc') || undefined;

    const customerRepo = new SupabaseCustomerRepository(ctx.supabase);
    const interiorRepo = new SupabaseInteriorRepository(ctx.supabase);
    const aggregator = new Customer360AggregatorService(customerRepo, interiorRepo);

    const result = await aggregator.listCustomersOverview(ctx.tenantId, {
      page,
      limit,
      search,
      type,
      tier,
      profileStatus,
      hasDebt,
      sortOrder,
    });
    const stageOverride = await new SupabaseInteriorRoleAuthorization(ctx.supabase).authorize({
      permissionId: INTERIOR_PERMISSIONS.customerStageOverride,
      tenantId: ctx.tenantId,
    });

    return NextResponse.json(
      { success: true, data: result, permissions: { canOverrideLeadStage: stageOverride.status === 'ALLOW' } },
      {
        status: 200,
        headers: { 'Cache-Control': 'no-store, max-age=0' },
      }
    );
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'INTERIOR_CRM_CUSTOMER_LIST_FAILED';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const ctx = await resolveInteriorContext(request);
    if (!ctx.ok) return ctx.response;

    const body = await request.json();
    if (!body || typeof body !== 'object' || !body.name || typeof body.name !== 'string' || !body.name.trim()) {
      return NextResponse.json(
        { success: false, error: 'INVALID_CUSTOMER_INPUT: name is required and non-empty' },
        { status: 400 }
      );
    }
    const requestedStage: unknown = body.status;
    if (requestedStage !== undefined && !isCustomerLeadStage(requestedStage)) {
      return NextResponse.json(
        { success: false, error: 'INVALID_CUSTOMER_LEAD_STAGE' },
        { status: 400 }
      );
    }
    const leadStage: CustomerLeadStage = isCustomerLeadStage(requestedStage) ? requestedStage : 'lead';

    const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const rawStaff = typeof body.assignedStaffId === 'string' ? body.assignedStaffId.trim() : undefined;
    const assignedStaffId = rawStaff && UUID_PATTERN.test(rawStaff) ? rawStaff : undefined;
    let notes = body.notes?.trim() || undefined;
    if (rawStaff && !assignedStaffId) {
      notes = notes ? `${notes} | Phụ trách: ${rawStaff}` : `Phụ trách: ${rawStaff}`;
    }
    const stageTag = `[Lead stage: ${leadStage}]`;
    const notesWithoutStage = notes ? stripLeadStageTags(notes) : '';
    notes = notesWithoutStage ? `${notesWithoutStage} | ${stageTag}` : stageTag;

    const customerRepo = new SupabaseCustomerRepository(ctx.supabase);
    const primaryPhone = (body.primaryPhone || body.phone)?.trim() || '';
    const duplicatePool = await customerRepo.listForDuplicateCheck(ctx.tenantId);
    const duplicateTarget: CustomerProfile = {
      id: 'draft-customer-entry',
      tenantId: ctx.tenantId,
      code: 'DRAFT',
      name: body.name.trim(),
      type: body.type || 'individual',
      tier: body.tier || 'standard',
      profileStatus: 'active',
      primaryPhone: primaryPhone || undefined,
      createdAt: '',
      updatedAt: '',
    };
    const duplicateCandidates = CustomerDuplicateDetectionService.findPotentialMatches(duplicateTarget, duplicatePool)
      .slice(0, 5)
      .map((match) => {
        const candidate = duplicatePool.find((profile) => profile.id === match.candidateCustomerId);
        return {
          id: match.candidateCustomerId,
          name: candidate?.name ?? 'Khách hàng hiện có',
          code: candidate?.code ?? '',
          matchScore: match.matchScore,
          matchedCriteria: match.matchedCriteria,
        };
      });
    const acknowledgedValue: unknown = body.duplicateAcknowledgedIds;
    const acknowledgedIds = Array.isArray(acknowledgedValue)
      ? acknowledgedValue.filter((value: unknown): value is string => typeof value === 'string')
      : [];
    const expectedIds = duplicateCandidates.map((candidate) => candidate.id).sort();
    const actualIds = [...new Set(acknowledgedIds)].sort();
    if (duplicateCandidates.length > 0
      && (expectedIds.length !== actualIds.length || expectedIds.some((id, index) => id !== actualIds[index]))) {
      return NextResponse.json({
        success: false,
        error: 'CUSTOMER_DUPLICATE_WARNING',
        data: { candidates: duplicateCandidates },
      }, { status: 409, headers: { 'Cache-Control': 'no-store, max-age=0' } });
    }

    const customer = await customerRepo.create(ctx.tenantId, {
      code: body.code,
      name: body.name.trim(),
      legalName: body.legalName?.trim() || undefined,
      taxCode: body.taxCode?.trim() || undefined,
      type: body.type || 'individual',
      tier: body.tier || 'standard',
      primaryPhone: primaryPhone || undefined,
      primaryEmail: (body.primaryEmail || body.email)?.trim() || undefined,
      notes,
      leadStage,
      assignedStaffId,
    });

    // Persist default site address if provided
    const rawAddress = body.address || body.fullAddress;
    const fullAddr = typeof rawAddress === 'string' ? rawAddress.trim() : rawAddress?.fullAddress?.trim();
    if (fullAddr) {
      try {
        await customerRepo.addAddress(ctx.tenantId, customer.id, {
          addressType: 'site_location',
          fullAddress: fullAddr,
          ward: (typeof rawAddress === 'object' ? rawAddress.ward : body.ward)?.trim() || undefined,
          district: (typeof rawAddress === 'object' ? rawAddress.district : body.district)?.trim() || undefined,
          city: (typeof rawAddress === 'object' ? rawAddress.city : body.city)?.trim() || 'TP. Hồ Chí Minh',
          isDefault: true,
        });
      } catch (addrErr) {
        console.warn('[CRM] Failed to add address during customer creation:', addrErr);
      }
    }

    // Persist primary contact entry
    const contactPhone = (body.primaryPhone || body.phone)?.trim();
    if (contactPhone || body.contactName) {
      try {
        await customerRepo.addContact(ctx.tenantId, customer.id, {
          name: body.contactName?.trim() || body.name.trim(),
          role: 'primary_contact',
          phone: contactPhone || '',
          email: (body.primaryEmail || body.email)?.trim() || undefined,
          position: body.contactPosition?.trim() || (body.type === 'enterprise' ? 'Đại diện dự án' : 'Chủ nhà'),
          isPrimary: true,
        });
      } catch (contactErr) {
        console.warn('[CRM] Failed to add contact during customer creation:', contactErr);
      }
    }

    return NextResponse.json(
      { success: true, data: customer },
      {
        status: 201,
        headers: { 'Cache-Control': 'no-store, max-age=0' },
      }
    );
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'INTERIOR_CRM_CUSTOMER_CREATE_FAILED';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
