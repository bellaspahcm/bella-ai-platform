import type { InteriorDesignPortfolioProjectSummary } from '../repositories/interior-repository.interface';

export interface DesignCatalogueProject {
  id: string;
  code: string;
  name: string;
  status: string;
  customer_name: string | null;
  site_address: string | null;
  estimated_budget: number | null;
  lead_architect_name: string | null;
  design: {
    access: 'available' | 'restricted';
    status: string | null;
    versionNumber: number | null;
    assetVersionNumber: number | null;
    visualCount: number | null;
    drawingCount: number | null;
    coverUrl: string | null;
  };
}

export const VISUAL_ASSET_TYPES = new Set(['concept_3d', 'moodboard', '3d_render', 'perspective', 'render']);
export const TECHNICAL_ASSET_TYPES = new Set(['technical_2d', 'cad_dwg', 'pdf_drawing', 'technical_drawing', '2d_cad', 'technical', 'cad', 'dwg', 'dxf']);
export function assetExtension(url: string): string {
  return url.split(/[?#]/, 1)[0]?.match(/\.([a-z0-9]{1,10})$/i)?.[1]?.toLowerCase() ?? '';
}
export function isUsableAssetUrl(url: string): boolean {
  return /^https?:\/\//i.test(url) || /^\/(?!\/)/.test(url);
}
export function isTechnicalAsset(type: string, url: string): boolean {
  return TECHNICAL_ASSET_TYPES.has(type.toLowerCase()) || ['dwg', 'dxf'].includes(assetExtension(url));
}
export function formatDesignBudget(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === '') return 'Chưa có dữ liệu';
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return 'Chưa có dữ liệu';
  if (num >= 1_000_000_000) return `${(num / 1_000_000_000).toFixed(2).replace(/\.?0+$/, '')} tỷ`;
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(0)} triệu`;
  return `${num.toLocaleString('vi-VN')} đ`;
}
export function designRevisionLabel(status: string | null, access = 'available'): string {
  if (access === 'restricted') return 'Không có quyền xem thiết kế';
  const labels: Record<string, string> = { draft: 'Bản nháp', review: 'Đang duyệt', in_review: 'Đang duyệt', client_review: 'Khách hàng duyệt', approved: 'Đã duyệt', rejected: 'Cần chỉnh sửa', superseded: 'Đã thay thế' };
  return status === null ? 'Chưa có revision' : labels[status] ?? 'Trạng thái chưa xác định';
}

export function buildDesignCatalogue(projects: Record<string, unknown>[], summaries: InteriorDesignPortfolioProjectSummary[]): DesignCatalogueProject[] {
  const byProject = new Map(summaries.map(summary => [summary.projectId, summary]));
  const text = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value : null;
  return projects.map(project => {
    const id = String(project.id);
    const summary = byProject.get(id);
    const allowed = summary?.canReadDesign === true;
    const revisions = allowed ? [...summary.revisions].sort((a, b) => b.versionNumber - a.versionNumber) : [];
    const latest = revisions[0];
    const operating = revisions.find(r => r.status === 'approved' && r.isActiveRevision)
      ?? revisions.find(r => r.status === 'approved') ?? latest;
    const assets = operating?.assets.filter(a => isUsableAssetUrl(a.fileUrl)) ?? [];
    const visuals = assets.filter(a => VISUAL_ASSET_TYPES.has(a.type.toLowerCase()));
    const budget = project.estimatedBudget;
    return {
      id, code: text(project.code) ?? '', name: text(project.name) ?? 'Dự án chưa đặt tên', status: text(project.status) ?? 'unknown',
      customer_name: text(project.customerName), site_address: text(project.siteAddress), lead_architect_name: text(project.leadArchitectName),
      estimated_budget: (typeof budget === 'number' || typeof budget === 'string') && budget !== '' && Number.isFinite(Number(budget)) && Number(budget) >= 0 ? Number(budget) : null,
      design: {
        access: allowed ? 'available' : 'restricted', status: latest?.status ?? null,
        versionNumber: latest?.versionNumber ?? null, assetVersionNumber: operating?.versionNumber ?? null,
        visualCount: allowed ? visuals.length : null,
        drawingCount: allowed ? assets.filter(a => isTechnicalAsset(a.type, a.fileUrl)).length : null,
        coverUrl: allowed ? visuals.find(a => ['jpg', 'jpeg', 'png', 'webp', 'avif', 'gif'].includes(assetExtension(a.fileUrl)))?.fileUrl ?? null : null,
      },
    };
  });
}

export function filterDesignCatalogue(projects: DesignCatalogueProject[], search: string, filter: string): DesignCatalogueProject[] {
  const query = search.trim().toLocaleLowerCase('vi');
  return projects.filter(p => {
    const matches = !query || [p.name, p.code, p.customer_name, p.site_address].some(value => value?.toLocaleLowerCase('vi').includes(query));
    const status = p.design.status;
    return matches && (filter === 'all'
      || (filter === 'approved' && status === 'approved')
      || (filter === 'in_progress' && status !== null && ['draft', 'review', 'in_review', 'client_review', 'rejected'].includes(status))
      || (filter === 'production' && ['production', 'installation', 'handover'].includes(p.status)));
  });
}
