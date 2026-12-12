/**
 * Bella Interior OS — Repository Interface
 *
 * All operations require tenantId as the first parameter to enforce Tenant Isolation (Gate 0).
 * @module src/products/bella-interior/repositories
 */

import type {
  InteriorProject,
  ProjectRoomZone,
  DesignRevision,
} from '../domain/design-specification/types';
import type { DesignTakeoffRun } from '../domain/takeoff/types';
import type {
  InteriorBOQ,
  InteriorQuotation,
  InteriorContract,
  ContractAddendum,
  PaymentMilestone,
} from '../domain/commercial-costing/types';
import type { InteriorQuotationClientPreview } from '../domain/commercial-costing/quotation.types';
import type { PaymentTransaction } from '../domain/commercial-costing/contract.types';
import type { CustomerApproval } from '../domain/commercial-costing/approval.types';
import type {
  BOQVersionHistoryItem,
  ForkBOQRevisionInput,
} from '../domain/commercial-costing/boq-version-diff.types';
import type {
  ProductionOrder,
  SiteInstallationPlan,
} from '../domain/manufacturing-install/types';
import type { InteriorProductionOrderSummary } from '../domain/interior-query.types';
import type {
  SiteDiaryEntry,
  QCPunchListItem,
  HandoverDossier,
  WarrantyCertificate,
  WarrantyServiceTicket,
} from '../domain/delivery-aftercare/types';

export interface SaveBOQOptions {
  readonly expectedVersionNumber?: number;
  readonly idempotencyKey?: string;
  readonly requestHash?: string;
  readonly auditActorId?: string;
}

export interface InteriorCustomerApprovalContractSubject {
  readonly id: string;
  readonly tenantId: string;
  readonly projectId: string;
  readonly status: InteriorContract['status'];
  readonly quotationVersionNumber: number;
}

export interface InteriorCustomerApprovalAddendumSubject {
  readonly id: string;
  readonly tenantId: string;
  readonly projectId: string;
  readonly status: ContractAddendum['status'];
  readonly versionNumber: number;
  readonly customerApprovalId: string | null;
}

export interface InteriorPaymentContractContext {
  readonly id: string;
  readonly tenantId: string;
  readonly projectId: string;
  readonly status: InteriorContract['status'];
  readonly milestones: ReadonlyArray<Pick<PaymentMilestone, 'id' | 'milestoneOrder'>>;
}

export interface InteriorContractAmendmentContext extends InteriorPaymentContractContext {
  readonly currentContractValue: number;
  readonly milestones: ReadonlyArray<PaymentMilestone>;
}

export interface InteriorDesignRevisionPortfolioSummary {
  readonly id: string;
  readonly projectId: string;
  readonly versionNumber: number;
  readonly status: string;
  readonly isActiveRevision: boolean;
  readonly assets: ReadonlyArray<{ readonly type: string; readonly fileUrl: string }>;
}

export interface InteriorDesignPortfolioProjectSummary {
  readonly projectId: string;
  readonly canReadDesign: boolean;
  readonly revisions: ReadonlyArray<InteriorDesignRevisionPortfolioSummary>;
}

export interface IInteriorRepository {
  // Design & Specification
  saveProject(tenantId: string, project: InteriorProject): Promise<void>;
  getProject(tenantId: string, projectId: string): Promise<InteriorProject | null>;
  listProjects(tenantId: string): Promise<InteriorProject[]>;
  saveRoomZone(tenantId: string, roomZone: ProjectRoomZone): Promise<void>;
  listRoomZones(tenantId: string, projectId: string): Promise<ProjectRoomZone[]>;
  saveDesignRevision(tenantId: string, revision: DesignRevision): Promise<void>;
  getDesignRevision(tenantId: string, revisionId: string): Promise<DesignRevision | null>;
  listDesignRevisions(tenantId: string, projectId: string): Promise<DesignRevision[]>;
  listDesignRevisionPortfolioSummaries?(tenantId: string, projectIds: ReadonlyArray<string>): Promise<InteriorDesignPortfolioProjectSummary[]>;

  // Design Takeoff Staging & Review (Phase 2A)
  saveTakeoffRun(tenantId: string, run: DesignTakeoffRun): Promise<void>;
  getTakeoffRun(tenantId: string, runId: string): Promise<DesignTakeoffRun | null>;
  listTakeoffRuns(tenantId: string, projectId: string): Promise<DesignTakeoffRun[]>;

  // Commercial & Costing
  saveBOQ(tenantId: string, boq: InteriorBOQ, options?: SaveBOQOptions): Promise<void>;
  getBOQ(tenantId: string, boqId: string): Promise<InteriorBOQ | null>;
  getBOQByProject(tenantId: string, projectId: string): Promise<InteriorBOQ | null>;
  listBOQRevisions(tenantId: string, projectId: string): Promise<InteriorBOQ[]>;
  /** Fork an approved/locked BOQ into a new draft revision (Phase 1 — Versioning) */
  forkBOQRevision(tenantId: string, input: ForkBOQRevisionInput): Promise<InteriorBOQ>;
  /** List all BOQ revisions for a project with fork lineage metadata (Phase 1 — Versioning) */
  listBOQVersionHistory(tenantId: string, projectId: string): Promise<BOQVersionHistoryItem[]>;
  /** Atomically persist a quotation header and its immutable line snapshots. */
  createQuotationSnapshot(tenantId: string, quotation: InteriorQuotation): Promise<void>;
  saveQuotation(tenantId: string, quotation: InteriorQuotation): Promise<void>;
  getQuotation(tenantId: string, quotationId: string): Promise<InteriorQuotation | null>;
  getQuotationClientPreview(tenantId: string, quotationId: string): Promise<InteriorQuotationClientPreview | null>;
  listQuotationsByProject(tenantId: string, projectId: string): Promise<InteriorQuotation[]>;
  listQuotationRevisions(tenantId: string, projectId: string): Promise<InteriorQuotation[]>;
  createContractWithMilestones(tenantId: string, contract: InteriorContract): Promise<void>;
  saveContract(tenantId: string, contract: InteriorContract): Promise<void>;
  getContract(tenantId: string, contractId: string): Promise<InteriorContract | null>;
  getPaymentContractContext(tenantId: string, contractId: string): Promise<InteriorPaymentContractContext | null>;
  getContractAmendmentContext(tenantId: string, contractId: string): Promise<InteriorContractAmendmentContext | null>;
  getContractForCustomerApproval(tenantId: string, contractId: string): Promise<InteriorCustomerApprovalContractSubject | null>;
  getContractAddendumForCustomerApproval(tenantId: string, addendumId: string): Promise<InteriorCustomerApprovalAddendumSubject | null>;
  getContractByProject(tenantId: string, projectId: string): Promise<InteriorContract | null>;
  listContractsByProject(tenantId: string, projectId: string): Promise<InteriorContract[]>;
  saveContractAddendum(tenantId: string, addendum: ContractAddendum): Promise<void>;
  listContractAddenda(tenantId: string, contractId: string): Promise<ContractAddendum[]>;
  savePaymentTransaction(tenantId: string, transaction: PaymentTransaction): Promise<void>;
  listPaymentTransactions(tenantId: string, contractId: string, milestoneId?: string): Promise<PaymentTransaction[]>;

  // Phase 4: Customer Approval & Digital Signature
  saveCustomerApproval(tenantId: string, approval: CustomerApproval): Promise<void>;
  getCustomerApproval(tenantId: string, approvalId: string): Promise<CustomerApproval | null>;
  getCustomerApprovalByToken(tenantId: string, approvalToken: string): Promise<CustomerApproval | null>;
  listCustomerApprovals(tenantId: string, subjectId: string): Promise<CustomerApproval[]>;
  supersedePendingApprovals(tenantId: string, subjectId: string, reason: string): Promise<void>;
  /** Atomic conditional state transition: WHERE status = 'pending' AND expires_at > now() */
  transitionCustomerApproval(tenantId: string, approvalId: string, targetApproval: CustomerApproval): Promise<boolean>;

  // Manufacturing & Installation
  saveProductionOrder(tenantId: string, order: ProductionOrder): Promise<void>;
  getProductionOrder(tenantId: string, orderId: string): Promise<ProductionOrder | null>;
  listProductionOrders(tenantId: string, projectId?: string): Promise<ProductionOrder[]>;
  /** Unified readback from legacy Interior tracking and canonical Manufacturing, scoped to one project. */
  listProductionOrderSummaries?(tenantId: string, projectId: string): Promise<InteriorProductionOrderSummary[]>;
  saveInstallationPlan(tenantId: string, plan: SiteInstallationPlan): Promise<void>;
  getInstallationPlan(tenantId: string, planId: string): Promise<SiteInstallationPlan | null>;
  getInstallationPlanByProject(tenantId: string, projectId: string): Promise<SiteInstallationPlan | null>;

  // Delivery & Aftercare
  saveSiteDiary(tenantId: string, entry: SiteDiaryEntry): Promise<void>;
  listSiteDiaries(tenantId: string, projectId: string): Promise<SiteDiaryEntry[]>;
  savePunchListItem(tenantId: string, item: QCPunchListItem): Promise<void>;
  listPunchListItems(tenantId: string, projectId: string): Promise<QCPunchListItem[]>;
  saveHandoverDossier(tenantId: string, dossier: HandoverDossier): Promise<void>;
  getHandoverDossier(tenantId: string, dossierId: string): Promise<HandoverDossier | null>;
  listHandoverDossiers?(tenantId: string, projectId?: string): Promise<HandoverDossier[]>;
  saveWarrantyCertificate(tenantId: string, certificate: WarrantyCertificate): Promise<void>;
  getWarrantyCertificate(tenantId: string, certificateId: string): Promise<WarrantyCertificate | null>;
  listWarrantyCertificates?(tenantId: string, projectId?: string): Promise<WarrantyCertificate[]>;
  saveWarrantyTicket(tenantId: string, ticket: WarrantyServiceTicket): Promise<void>;
  listWarrantyTickets(tenantId: string, projectId?: string): Promise<WarrantyServiceTicket[]>;
}
