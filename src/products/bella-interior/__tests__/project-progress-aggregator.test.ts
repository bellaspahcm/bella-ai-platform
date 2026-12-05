import { NextRequest } from 'next/server';
import { GET } from '@/app/api/interior/analytics/snapshot/route';
import { InteriorProjectProgressAggregatorService } from '../services/interior-project-progress-aggregator.service';
import { resolveInteriorContext } from '../lib/server-context';
import { resolveTenantProject } from '../lib/project-resolver';
import { SupabaseInteriorRepository } from '../repositories/supabase.repository';
import type { InteriorProject } from '../domain/design-specification/types';

jest.mock('../lib/server-context', () => ({
  INTERIOR_PERMISSIONS: {
    projectRead: 'interior:project:read',
    financeRead: 'interior:finance:read',
  },
  resolveInteriorContext: jest.fn(),
}));

jest.mock('../lib/project-resolver', () => ({
  resolveTenantProject: jest.fn(),
}));

jest.mock('../repositories/supabase.repository', () => ({
  SupabaseInteriorRepository: jest.fn(),
}));

const BASE_PROJECT: InteriorProject = {
  id: '11111111-1111-4111-8111-111111111111',
  tenantId: 'tenant-a',
  code: 'INT-2026-001',
  name: 'Quang Villa',
  customerId: 'cust-1',
  customerName: 'Quang',
  siteAddress: 'Thảo Điền',
  projectType: 'residential_villa',
  status: 'concept_design',
  estimatedBudget: 850_000_000,
  targetCompletionDate: '2026-12-30',
  leadArchitectId: 'arch-1',
  leadArchitectName: 'KTS A',
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:00Z',
};

describe('InteriorProjectProgressAggregatorService & /api/interior/analytics/snapshot', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns null progressPercent when no persisted milestones exist (never fabricates fallback data)', () => {
    const snapshot = InteriorProjectProgressAggregatorService.computeProjectSnapshot({
      project: BASE_PROJECT,
      approvedDesignRevisions: 0,
      totalDesignRevisions: 1,
      quotations: [],
      contracts: [],
      payments: [],
      productionOrders: [],
      siteDiaries: [],
      punchList: [],
      handovers: [],
      warrantyCertificatesCount: 0,
      warrantyTickets: [],
    });

    expect(snapshot.stage).toBe('design');
    expect(snapshot.progressPercent).toBeNull();
    expect(snapshot.hasVerifiedProgress).toBe(false);
  });

  it('derives accurate stage and milestone progress from persisted DB records', () => {
    const snapshot = InteriorProjectProgressAggregatorService.computeProjectSnapshot({
      project: { ...BASE_PROJECT, status: 'in_progress' },
      approvedDesignRevisions: 1,
      totalDesignRevisions: 1,
      quotations: [],
      contracts: [
        {
          id: 'c-1',
          tenantId: 'tenant-a',
          projectId: BASE_PROJECT.id,
          quotationId: 'q-1',
          contractNumber: 'HD-001',
          title: 'HĐ',
          status: 'signed',
          baselineContractValue: 600_000_000,
          currentContractValue: 600_000_000,
          signedDate: '2026-12-02',
          clientRepresentative: 'Quang',
          contractorRepresentative: 'Bella',
          addenda: [],
          milestones: [],
          createdAt: '2026-12-02T00:00:00Z',
          updatedAt: '2026-12-02T00:00:00Z',
        },
      ],
      payments: [],
      productionOrders: [
        {
          id: 'po-1',
          tenantId: 'tenant-a',
          projectId: BASE_PROJECT.id,
          designRevisionId: 'rev-1',
          boqId: 'boq-1',
          orderNumber: 'PO-001',
          mode: 'in_house',
          status: 'in_production',
          scheduledStartDate: '2026-12-03',
          scheduledCompletionDate: '2026-12-20',
          workshopManagerName: 'Quản đốc',
          items: [],
        },
      ],
      siteDiaries: [],
      punchList: [],
      handovers: [],
      warrantyCertificatesCount: 0,
      warrantyTickets: [],
    });

    // Design 20% + Commercial 20% + Production (in_production) 10% = 50%
    expect(snapshot.stage).toBe('production');
    expect(snapshot.stageLabel).toBe('Sản xuất');
    expect(snapshot.progressPercent).toBe(50);
    expect(snapshot.financials.contractValue).toBe(600_000_000);
  });

  it('masks financials in /api/interior/analytics/snapshot when financeRead is denied', async () => {
    (resolveInteriorContext as jest.Mock).mockResolvedValue({
      ok: true,
      tenantId: 'tenant-a',
      supabase: {},
      authorization: {
        authorize: jest.fn().mockResolvedValue({ status: 'DENY', reason: 'NO_GRANT' }),
      },
    });
    (resolveTenantProject as jest.Mock).mockResolvedValue({
      ok: true,
      projectId: BASE_PROJECT.id,
    });
    (SupabaseInteriorRepository as jest.Mock).mockImplementation(() => ({
      listProjects: jest.fn().mockResolvedValue([BASE_PROJECT]),
      listDesignRevisionPortfolioSummaries: jest.fn().mockResolvedValue([]),
      listQuotationsByProject: jest.fn().mockResolvedValue([]),
      listContractsByProject: jest.fn().mockResolvedValue([
        {
          id: 'c-1',
          tenantId: 'tenant-a',
          projectId: BASE_PROJECT.id,
          quotationId: 'q-1',
          contractNumber: 'HD-001',
          title: 'HĐ',
          status: 'signed',
          baselineContractValue: 600_000_000,
          currentContractValue: 600_000_000,
          signedDate: '2026-12-02',
          clientRepresentative: 'Quang',
          contractorRepresentative: 'Bella',
          addenda: [],
          milestones: [],
          createdAt: '2026-12-02T00:00:00Z',
          updatedAt: '2026-12-02T00:00:00Z',
        },
      ]),
      listProductionOrders: jest.fn().mockResolvedValue([]),
      listSiteDiaries: jest.fn().mockResolvedValue([]),
      listPunchListItems: jest.fn().mockResolvedValue([]),
      listHandoverDossiers: jest.fn().mockResolvedValue([]),
      listWarrantyCertificates: jest.fn().mockResolvedValue([]),
      listWarrantyTickets: jest.fn().mockResolvedValue([]),
      listPaymentTransactions: jest.fn().mockResolvedValue([]),
    }));

    const res = await GET(new NextRequest(`http://localhost/api/interior/analytics/snapshot?projectId=${BASE_PROJECT.id}`));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.financeAccess).toBe(false);
    expect(body.data.snapshot.projects[0].progressPercent).toBe(20);
    expect(body.data.snapshot.projects[0].financials.contractValue).toBeNull();
  });
});
