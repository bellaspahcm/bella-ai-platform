import type { DesignStudioOverviewResponse } from '../domain/design-overview.types';

export function emptyDesignOverview(tenantId: string): DesignStudioOverviewResponse {
  return {
    tenantId,
    project: { id: '', code: '', name: '', breadcrumbLabel: '', status: 'unknown', statusLabel: 'Chưa có dữ liệu', statusBadgeClass: '', clientName: 'Chưa có thông tin', contractValueFormatted: 'Chưa có dữ liệu' },
    versionLock: { versionId: '', versionNumber: '—', status: 'draft', statusLabel: 'Chưa có revision', statusBadgeClass: 'bg-slate-50 text-slate-600 border-slate-200', isLocked: false, lockLabel: 'Chưa khóa', lockBadgeClass: '', approvalDateFormatted: '—', approvedBy: 'Chưa ghi nhận', description: 'Chưa có revision thiết kế được lưu.', lockBannerTitle: 'Trạng thái revision', lockBannerSubtitle: 'Chưa có revision thiết kế được lưu.', canUnlock: false },
    activeTab: 'design', subTabs: [
      { key: 'overview', label: 'Tổng quan', href: '/dashboard/interior/projects', isActive: false },
      { key: 'design', label: 'Thiết kế', href: '/dashboard/interior/design', isActive: true },
      { key: 'materials', label: 'Vật liệu', href: '/dashboard/interior/materials', isActive: false },
      { key: 'boq', label: 'BOQ & Dự toán', href: '/dashboard/interior/boq', isActive: false },
      { key: 'production', label: 'Sản xuất', href: '/dashboard/interior/production', isActive: false },
      { key: 'installation', label: 'Thi công', href: '/dashboard/interior/installation', isActive: false },
      { key: 'reports', label: 'Báo cáo', href: '/dashboard/interior/reports', isActive: false },
    ],
    visuals: [], technicalDrawings: [], relatedDocuments: [], materials: [], availableVersions: [],
    materialAudit: { allCompliant: false, auditTitle: 'Chưa có dữ liệu vật liệu', auditSubtitle: 'Chưa có bằng chứng kiểm định.', approvedCount: 0, referenceCount: 0, totalCount: 0 },
  };
}
