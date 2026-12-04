import { NextRequest, NextResponse } from 'next/server';
import { resolveInteriorContext } from '@/products/bella-interior/lib/server-context';
import { interiorMutationRow, interiorRbacRpcClient, isInteriorRbacRecord, validInteriorUuid, type InteriorRbacRpcError } from '@/products/bella-interior/lib/rbac-api';
import { resolveTenantProject } from '@/products/bella-interior/lib/project-resolver';
import { emptyDesignOverview } from '@/products/bella-interior/lib/empty-design-overview';
import { formatDesignBudget, isTechnicalAsset, isUsableAssetUrl, TECHNICAL_ASSET_TYPES, VISUAL_ASSET_TYPES } from '@/products/bella-interior/lib/design-catalogue';
import { isMaterialImageKey } from '@/products/bella-interior/lib/material-image-storage';
import type { DesignStudioOverviewResponse } from '@/products/bella-interior/domain/design-overview.types';

export const dynamic = 'force-dynamic';

const commandFailure = (error: string, status: number) => NextResponse.json({ success: false, error }, { status, headers: { 'Cache-Control': 'private, no-store' } });
function commandDatabaseFailure(error: InteriorRbacRpcError) {
  if (error.code === '42501' || error.message?.includes('AuthorizationViolation')) return commandFailure('INTERIOR_PERMISSION_DENIED', 403);
  if (error.code === 'P0002') return commandFailure('INTERIOR_DESIGN_RESOURCE_NOT_FOUND', 404);
  if (['23514','23505','40001','40P01'].includes(error.code ?? '')) return commandFailure('INTERIOR_DESIGN_REVISION_CONFLICT', 409);
  if (error.code?.startsWith('22')) return commandFailure('INVALID_DESIGN_ASSET_INPUT', 422);
  return commandFailure('INTERIOR_DESIGN_PERSISTENCE_UNAVAILABLE', 503);
}

function formatStatusLabel(status: string): string {
  switch (status) {
    case 'inquiry': return 'Khảo sát / Tiếp nhận';
    case 'design': return 'Đang thiết kế';
    case 'approved': return 'Đã duyệt thiết kế';
    case 'production': return 'Sản xuất xưởng';
    case 'installation': return 'Thi công lắp đặt';
    case 'handover': return 'Nghiệm thu bàn giao';
    case 'completed': return 'Hoàn thành';
    case 'cancelled': return 'Đã hủy';
    case 'active':
    case 'in_progress':
    default: return 'Đang thực hiện';
  }
}

function formatStatusBadge(status: string): string {
  switch (status) {
    case 'approved':
    case 'completed':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800';
    case 'production':
    case 'installation':
      return 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-800';
    case 'inquiry':
    case 'design':
      return 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800';
    case 'cancelled':
      return 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/60 dark:text-red-300 dark:border-red-800';
    default:
      return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800';
  }
}

function getFileExtension(fileUrl: string): string {
  const path = fileUrl.split(/[?#]/, 1)[0] ?? '';
  const filename = path.split('/').pop() ?? '';
  return filename.match(/\.([a-z0-9]{1,10})$/i)?.[1]?.toLowerCase() ?? '';
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const ctx = await resolveInteriorContext(request);
  if (!ctx.ok) return ctx.response;
  const projectIdParam = request.nextUrl.searchParams.get('projectId') || request.nextUrl.searchParams.get('project_id');

  const projectResult = await resolveTenantProject(ctx.supabase, ctx.tenantId, projectIdParam);
  if (!projectResult.ok && projectResult.error === 'AMBIGUOUS_PROJECT_SELECTION') {
    return NextResponse.json({
      success: false,
      error: projectResult.error,
      message: projectResult.message,
      availableProjects: projectResult.availableProjects,
    }, { status: 400 });
  }
  if (!projectResult.ok) {
    return NextResponse.json({ success: false, error: 'INTERIOR_PROJECT_NOT_FOUND' }, { status: 404 });
  }

  const effectiveProjectId = projectResult.projectId;
  const selectedRevisionId = request.nextUrl.searchParams.get('revisionId');
  if (selectedRevisionId !== null && !validInteriorUuid(selectedRevisionId)) return commandFailure('INVALID_REVISION_ID', 422);

  try {
    const overview = emptyDesignOverview(ctx.tenantId);

    if (effectiveProjectId) {
      const rpc = interiorRbacRpcClient(ctx.supabase);
      const [revisionResult, roomZoneResult, projectsResult] = await Promise.all([
        rpc.rpc('interior_list_design_revisions', { p_project_id: effectiveProjectId }),
        rpc.rpc('interior_list_room_zones', { p_project_id: effectiveProjectId }),
        rpc.rpc('interior_list_projects'),
      ]);
      if (revisionResult.error || !Array.isArray(revisionResult.data) || roomZoneResult.error || projectsResult.error) {
        return NextResponse.json({ success: false, error: 'INTERIOR_DESIGN_REVISION_READ_FAILED' }, { status: 503 });
      }

      let finalOverview: DesignStudioOverviewResponse = {
        ...overview,
        visuals: [],
        technicalDrawings: [],
        relatedDocuments: [],
      };
      const allProjects = Array.isArray(projectsResult.data) ? projectsResult.data : [];
      const projectRow = allProjects.find(
        (p) => typeof p === 'object' && p !== null && (p as { id?: string }).id === effectiveProjectId
      ) as Record<string, unknown> | undefined;

      if (!projectRow) {
        return NextResponse.json({ success: false, error: 'INTERIOR_PROJECT_NOT_FOUND' }, { status: 404 });
      }

      if (projectRow) {
        const pCode = typeof projectRow.code === 'string' ? projectRow.code : 'INT-PROJECT';
        const pName = typeof projectRow.name === 'string' ? projectRow.name : 'Dự án nội thất';
        const pStatus = typeof projectRow.status === 'string' ? projectRow.status : 'in_progress';
        const rawCustomerName = projectRow.customerName ?? projectRow.customer_name;
        const rawBudget = projectRow.estimatedBudget ?? projectRow.estimated_budget;
        const pCustomer = typeof rawCustomerName === 'string' && rawCustomerName.trim() ? rawCustomerName : 'Chưa có thông tin';
        const budgetFormatted = formatDesignBudget(typeof rawBudget === 'number' || typeof rawBudget === 'string' ? rawBudget : null);

        finalOverview = {
          ...finalOverview,
          project: {
            id: effectiveProjectId,
            code: pCode,
            name: pName,
            breadcrumbLabel: `Dự án > ${pName} (${pCode})`,
            status: pStatus,
            statusLabel: formatStatusLabel(pStatus),
            statusBadgeClass: formatStatusBadge(pStatus),
            clientName: pCustomer,
            contractValueFormatted: budgetFormatted,
          },
        };
      }

      const revisions = Array.isArray(revisionResult.data)
        ? (revisionResult.data as Array<Record<string, unknown>>)
        : [];
      const sortedRevisions = [...revisions].sort((a, b) => {
        const versionA = Number(a.versionNumber ?? a.version_number ?? 0);
        const versionB = Number(b.versionNumber ?? b.version_number ?? 0);
        return versionB - versionA;
      });
      const roomZones = Array.isArray(roomZoneResult.data)
        ? roomZoneResult.data.filter(isInteriorRbacRecord)
        : [];
      const latestApprovedRevision = sortedRevisions.find((revision) => revision.status === 'approved') ?? null;
      const activeApprovedRevision = sortedRevisions.find(
        (revision) => revision.status === 'approved' && revision.isActiveRevision === true
      ) ?? null;
      const selectedRevision = selectedRevisionId ? sortedRevisions.find(revision => revision.id === selectedRevisionId) : null;
      if (selectedRevisionId && !selectedRevision) return commandFailure('INTERIOR_DESIGN_REVISION_NOT_FOUND', 404);
      const displayedRevision = selectedRevision ?? sortedRevisions[0] ?? null;

      // ─── Synchronize version lock from latest revision or robust default ───
      if (displayedRevision) {
        const latestRev = displayedRevision;
        const vNum = Number(latestRev.versionNumber ?? latestRev.version_number ?? 1);
        const revStatusRaw = String(latestRev.status ?? '').toLowerCase();
        const status: 'draft' | 'review' | 'approved' | 'rejected' | 'superseded' | 'unknown' =
          revStatusRaw === 'approved' ? 'approved' :
          revStatusRaw === 'rejected' ? 'rejected' :
          revStatusRaw === 'draft' ? 'draft' :
          revStatusRaw === 'superseded' ? 'superseded' :
          ['review', 'in_review', 'client_review'].includes(revStatusRaw) ? 'review' : 'unknown';
        const isApproved = status === 'approved';
        const rawDate = isApproved ? latestRev.approvedAt ?? latestRev.approved_at : null;
        let approvalDateFormatted = '—';
        if (typeof rawDate === 'string' && rawDate.length > 0) {
          try {
            const d = new Date(rawDate);
            if (!isNaN(d.getTime())) {
              approvalDateFormatted = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
            }
          } catch {
              // Keep the explicit empty date when stored metadata is invalid.
          }
        }
        const isUuid = (val: unknown): boolean =>
          typeof val === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);

        let approver = 'Chưa ghi nhận';
        const rawApprovedBy = latestRev.approvedBy ?? latestRev.approved_by;

        if (typeof rawApprovedBy === 'string' && rawApprovedBy.trim()) {
          if (!isUuid(rawApprovedBy)) {
            approver = rawApprovedBy;
          } else if (rawApprovedBy.toLowerCase() === ctx.actor.id.toLowerCase()) {
            approver = ctx.actor.full_name?.trim() || 'Đã ghi nhận';
          } else {
            approver = 'Đã ghi nhận (người dùng nội bộ)';
          }
        }
        const desc = String(
          latestRev.changeSummary ??
          latestRev.change_summary ??
          latestRev.title ??
          'Chưa có mô tả'
        );

        finalOverview = {
          ...finalOverview,
          versionLock: {
            versionId: String(latestRev.id ?? ''),
            versionNumber: `R${vNum}.0`,
            status,
            statusLabel: isApproved
              ? 'Đã duyệt'
              : status === 'rejected'
              ? 'Từ chối'
              : status === 'superseded'
              ? 'Đã thay thế'
              : status === 'unknown'
              ? 'Chưa xác định'
              : status === 'draft'
              ? 'Bản nháp'
              : 'Chờ duyệt',
            statusBadgeClass: isApproved
              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
              : status === 'rejected'
              ? 'bg-rose-50 text-rose-700 border-rose-200'
              : status === 'superseded'
              ? 'bg-slate-50 text-slate-600 border-slate-200'
              : status === 'unknown'
              ? 'bg-slate-50 text-slate-600 border-slate-200'
              : 'bg-amber-50 text-amber-700 border-amber-200',
            isLocked: isApproved,
            lockLabel: isApproved ? 'Đã khóa' : status === 'superseded' ? 'Đã thay thế' : status === 'unknown' ? 'Chưa xác định' : 'Chưa khóa',
            lockBadgeClass: isApproved
              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
              : status === 'superseded'
              ? 'bg-slate-50 text-slate-600 border-slate-200'
              : status === 'unknown'
              ? 'bg-slate-50 text-slate-600 border-slate-200'
              : 'bg-amber-50 text-amber-700 border-amber-200',
            approvalDateFormatted,
            approvedBy: approver,
            description: desc,
            lockBannerTitle: isApproved ? 'Approved Design Lock' : status === 'superseded' ? 'Revision đã thay thế' : status === 'unknown' ? 'Trạng thái revision' : 'Thiết kế đang cập nhật',
            lockBannerSubtitle: isApproved
              ? activeApprovedRevision?.id === latestRev.id
                ? 'Đã duyệt và đang là revision kích hoạt của dự án.'
                : 'Đã duyệt nhưng chưa được đặt làm revision kích hoạt của dự án.'
              : status === 'rejected'
              ? 'Revision này đã bị từ chối.'
              : status === 'superseded'
              ? 'Revision này đã được thay thế bởi revision khác.'
              : status === 'unknown'
              ? 'Trạng thái revision chưa được nhận diện; không thể phê duyệt từ màn hình này.'
              : 'Revision này chưa được phê duyệt.',
            canUnlock: false,
          },
        };
      } else {
        finalOverview = {
          ...finalOverview,
          versionLock: {
            ...finalOverview.versionLock,
            versionId: '',
            versionNumber: '—',
            status: 'draft',
            statusLabel: 'Chưa có revision',
            statusBadgeClass: 'bg-slate-50 text-slate-600 border-slate-200',
            isLocked: false,
            lockLabel: 'Chưa khóa',
            lockBadgeClass: 'bg-slate-50 text-slate-600 border-slate-200',
            approvalDateFormatted: '—',
            approvedBy: 'Chưa ghi nhận',
            description: 'Chưa có revision thiết kế được lưu.',
            lockBannerTitle: 'Trạng thái revision',
            lockBannerSubtitle: 'Chưa có revision đã lưu cho dự án này.',
            canUnlock: false,
          },
        };
      }

      // ─── Extract real assets & material specs from Supabase revisions ───
      const rawAssets: Array<Record<string, unknown>> = [];
      const rawMaterials: Array<Record<string, unknown>> = [];
      const drawingRevision = selectedRevision ?? activeApprovedRevision ?? latestApprovedRevision ?? sortedRevisions[0] ?? null;

      for (const rev of revisions) {
        if (rev === drawingRevision && Array.isArray(rev.assets)) {
          for (const a of rev.assets) {
            if (isInteriorRbacRecord(a) && typeof a.id === 'string') {
              rawAssets.push({
                ...a,
                revisionStatus: rev.status,
                revisionTitle: rev.title,
                submittedBy: rev.submittedBy,
                revisionApprovedBy: rev.approvedBy ?? rev.approved_by,
              });
            }
          }
        }
        if (rev === drawingRevision && Array.isArray(rev.materialSpecs)) {
          for (const m of rev.materialSpecs) {
            if (typeof m === 'object' && m !== null) {
              rawMaterials.push(m as Record<string, unknown>);
            }
          }
        }
      }

      // If database has technical drawings or assets, map them directly into finalOverview
      if (rawAssets.length > 0) {
        const technicalDrawingTypes = TECHNICAL_ASSET_TYPES;
        const visualAssetTypes = VISUAL_ASSET_TYPES;
        const dbVisuals = rawAssets
          .filter((asset) =>
            visualAssetTypes.has(String(asset.type ?? asset.assetType ?? asset.asset_type ?? '').toLowerCase()) &&
            isUsableAssetUrl(String(asset.fileUrl ?? asset.file_url ?? ''))
          )
          .map((asset) => {
            const assetType = String(asset.type ?? asset.assetType ?? asset.asset_type ?? '').toLowerCase();
            const fileUrl = String(asset.fileUrl ?? asset.file_url ?? '');
            const extension = getFileExtension(fileUrl);
            let metadata: Record<string, unknown> = {};
            try { const parsed: unknown = typeof asset.notes === 'string' ? JSON.parse(asset.notes) : null; if (isInteriorRbacRecord(parsed)) metadata = parsed; } catch { /* No optional metadata was stored. */ }
            const rawAuthor = metadata.author ?? asset.submittedBy ?? asset.submitted_by;
            const authorName = typeof rawAuthor === 'string' && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawAuthor)
              ? rawAuthor
              : 'Chưa ghi nhận';
            return {
              id: String(asset.id),
              title: String(asset.title ?? 'Phối cảnh thiết kế'),
              roomZone: typeof metadata.roomZone === 'string' ? metadata.roomZone : '',
              category: assetType === 'moodboard' ? 'document' as const : '3d' as const,
              categoryLabel: assetType === 'moodboard' ? 'Moodboard' : 'Phối cảnh 3D',
              imageUrl: fileUrl,
              thumbnailUrl: fileUrl,
              isPrimary: false,
              viewAngleName: typeof metadata.viewAngleName === 'string' ? metadata.viewAngleName : '',
              resolution: typeof metadata.resolution === 'string' ? metadata.resolution : undefined,
              fileFormat: extension ? extension.toUpperCase() : 'Tệp',
              updatedDateFormatted: '—',
              authorName,
            };
          });
        const dbTechnicalDrawings = rawAssets
          .filter((asset) => {
            const assetType = String(asset.type ?? asset.assetType ?? asset.asset_type ?? '').toLowerCase();
            const fileUrl = String(asset.fileUrl ?? asset.file_url ?? '');
            return isTechnicalAsset(assetType, fileUrl) && isUsableAssetUrl(fileUrl);
          })
          .map((a) => {
            let parsedNotes: Record<string, string> = {};
            try {
              if (typeof a.notes === 'string' && a.notes.startsWith('{')) {
                parsedNotes = JSON.parse(a.notes);
              }
            } catch {
              parsedNotes = {};
            }
            const isApproved = drawingRevision?.status === 'approved';
            const fileUrl = String(a.fileUrl ?? a.file_url ?? '');
            const extension = getFileExtension(fileUrl);
            const rawAuthor = parsedNotes.author ?? a.submittedBy ?? a.submitted_by;
            const author = typeof rawAuthor === 'string' && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawAuthor)
              ? rawAuthor
              : 'Chưa ghi nhận';
            const createdAt = a.createdAt ?? a.created_at;
            let updatedDateFormatted = '—';
            if (typeof createdAt === 'string') {
              const createdDate = new Date(createdAt);
              if (!Number.isNaN(createdDate.getTime())) {
                updatedDateFormatted = `${String(createdDate.getDate()).padStart(2, '0')}/${String(createdDate.getMonth() + 1).padStart(2, '0')}/${createdDate.getFullYear()}`;
              }
            }
            return {
              id: String(a.id),
              revisionId: typeof a.revisionId === 'string' ? a.revisionId : typeof a.revision_id === 'string' ? a.revision_id : undefined,
              approvedBy: isApproved
                ? typeof a.revisionApprovedBy === 'string' && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(a.revisionApprovedBy)
                  ? a.revisionApprovedBy
                  : 'Chưa ghi nhận'
                : undefined,
              title: String(a.title || 'Bản vẽ kỹ thuật'),
              drawingCode:
                (typeof parsedNotes.code === 'string' ? parsedNotes.code : '') ||
                (typeof a.notes === 'string' && !a.notes.startsWith('{')
                  ? a.notes
                  : ''),
              fileType: ['dwg', 'dxf', 'pdf'].includes(extension) ? extension.toUpperCase() : 'Tệp',
              author,
              updatedDateFormatted,
              statusLabel: isApproved ? 'Đã duyệt' : drawingRevision?.status === 'rejected' ? 'Từ chối' : drawingRevision?.status === 'superseded' ? 'Đã thay thế' : ['draft', 'in_review', 'client_review'].includes(String(drawingRevision?.status ?? '')) ? 'Chờ duyệt' : 'Chưa xác định',
              statusBadgeClass: isApproved
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : drawingRevision?.status === 'rejected'
                ? 'bg-rose-50 text-rose-700 border-rose-200'
                : drawingRevision?.status === 'superseded'
                ? 'bg-slate-50 text-slate-600 border-slate-200'
                : ['draft', 'in_review', 'client_review'].includes(String(drawingRevision?.status ?? ''))
                ? 'bg-amber-50 text-amber-700 border-amber-200'
                : 'bg-slate-50 text-slate-600 border-slate-200',
              fileUrl,
              downloadUrl: fileUrl,
              fileSize: typeof parsedNotes.fileSize === 'string' ? parsedNotes.fileSize : '',
              hasFile: fileUrl.trim().length > 0,
              scale: typeof parsedNotes.scale === 'string' ? parsedNotes.scale : '',
              sheetNumber: typeof parsedNotes.sheet === 'string' ? parsedNotes.sheet : '',
            };
          });

        const dbDocuments = rawAssets
          .filter((asset) => {
            const assetType = String(asset.type ?? asset.assetType ?? asset.asset_type ?? '').toLowerCase();
            const fileUrl = String(asset.fileUrl ?? asset.file_url ?? '');
            const extension = getFileExtension(fileUrl);
            return (assetType === 'document' || assetType === 'pdf' || (extension === 'pdf' && !technicalDrawingTypes.has(assetType))) && isUsableAssetUrl(fileUrl);
          })
          .map((a) => {
            let parsedNotes: Record<string, string> = {};
            try {
              if (typeof a.notes === 'string' && a.notes.startsWith('{')) {
                parsedNotes = JSON.parse(a.notes);
              }
            } catch {
              parsedNotes = {};
            }
            const fileUrl = String(a.fileUrl ?? a.file_url ?? '');
            const rawAuthor = parsedNotes.author ?? a.submittedBy ?? a.submitted_by;
            const author = typeof rawAuthor === 'string' && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawAuthor)
              ? rawAuthor
              : 'Chưa ghi nhận';
            const extension = getFileExtension(fileUrl);
            return {
              id: String(a.id),
              title: String(a.title || 'Hồ sơ tài liệu'),
              documentCategory: typeof parsedNotes.category === 'string' ? parsedNotes.category : typeof a.notes === 'string' && !a.notes.startsWith('{') ? a.notes : 'Tài liệu',
              fileType: extension ? extension.toUpperCase() : 'Tệp',
              author,
              updatedDateFormatted: '—',
              fileSize: typeof parsedNotes.fileSize === 'string' ? parsedNotes.fileSize : '',
              fileUrl,
              downloadUrl: fileUrl,
              hasFile: fileUrl.trim().length > 0,
            };
          });

        finalOverview = {
          ...finalOverview,
          visuals: dbVisuals,
          technicalDrawings: dbTechnicalDrawings,
          relatedDocuments: dbDocuments,
        };
      }

      // Materials share the operating revision with the rendered design assets.
      const materialImages = new Map<string, string>();
      // Use the authorized revision snapshot, never direct table access or a privileged fallback.
      for (const row of rawMaterials) {
        if (typeof row.id === 'string' && typeof row.imageObjectKey === 'string'
          && isMaterialImageKey(row.imageObjectKey, ctx.tenantId, effectiveProjectId, row.id)) {
          materialImages.set(row.id, `/api/interior/materials/${row.id}/image?projectId=${encodeURIComponent(effectiveProjectId)}`);
        }
      }
      const dbMaterials = rawMaterials.map((m) => {
        const isApproved = m.approvedForUse === true;
        return {
          id: String(m.id), name: String(m.name || 'Vật liệu chưa đặt tên'),
          code: String(m.code || 'Chưa có mã'), brand: String(m.brand || 'Chưa có thông tin'),
          specification: String(m.specDescription ?? m.spec_description ?? 'Chưa có quy cách'),
          usageArea: 'Chưa ghi nhận khu vực áp dụng',
          status: isApproved ? ('approved' as const) : ('pending' as const),
          statusLabel: isApproved ? 'Đã duyệt sử dụng' : 'Chưa duyệt sử dụng',
          statusBadgeClass: isApproved ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-50 text-slate-600 border-slate-200',
          thumbnailImage: materialImages.get(String(m.id)) ?? '',
          imageAvailability: materialImages.has(String(m.id)) ? 'available' as const
            : m.imageObjectKey === null ? 'missing' as const : 'unavailable' as const,
        };
      });
      const approvedCount = dbMaterials.filter(m => m.status === 'approved').length;
      finalOverview = {
        ...finalOverview,
        revisionView: selectedRevision ? 'revision' : 'operational',
        assetRevisionStatus: drawingRevision ? String(drawingRevision.status) : null,
        assetRevisionId: drawingRevision ? String(drawingRevision.id) : null,
        assetRevisionNumber: drawingRevision ? Number(drawingRevision.versionNumber ?? drawingRevision.version_number) : null,
        materials: dbMaterials,
        materialAudit: {
          allCompliant: false,
          auditTitle: dbMaterials.length ? `${approvedCount}/${dbMaterials.length} vật liệu đã duyệt sử dụng` : 'Chưa có dữ liệu vật liệu',
          auditSubtitle: 'Trạng thái duyệt sử dụng không thay thế kết quả kiểm định chất lượng.',
          approvedCount, referenceCount: dbMaterials.length - approvedCount, totalCount: dbMaterials.length,
        },
        availableVersions: sortedRevisions.map(revision => ({
          id: String(revision.id), isLatest: revision.id === sortedRevisions[0]?.id,
          versionNumber: `R${Number(revision.versionNumber ?? revision.version_number)}.0`,
          status: String(revision.status), isCurrent: revision.id === drawingRevision?.id,
        })),
      };

      return NextResponse.json({
        success: true,
        data: {
          projectId: effectiveProjectId,
          revisions,
          roomZones,
          overview: finalOverview,
        },
      }, { headers: { 'Cache-Control': 'no-store, max-age=0' } });
    }

    return NextResponse.json({
      success: true,
      data: {
        overview,
      },
    }, { headers: { 'Cache-Control': 'no-store, max-age=0' } });
  } catch {
    return NextResponse.json({ success: false, error: 'INTERIOR_DESIGN_LOOKUP_FAILED' }, { status: 503 });
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const ctx = await resolveInteriorContext(request);
  if (!ctx.ok) return ctx.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: 'Invalid JSON body' }, { status: 400 });
  }

  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return NextResponse.json({ success: false, error: 'Request body must be an object' }, { status: 400 });
  }

  const payload = body as Record<string, unknown>;
  const action = payload.action;
  if (!validInteriorUuid(payload.projectId)) return commandFailure('PROJECT_ID_REQUIRED', 422);
  if (!validInteriorUuid(payload.revisionId ?? payload.versionId)) return commandFailure('REVISION_ID_REQUIRED', 422);
  try {
    const project = await resolveTenantProject(ctx.supabase, ctx.tenantId, payload.projectId);
    if (!project.ok) return commandFailure('INTERIOR_PROJECT_NOT_FOUND', 404);
    const projectId = project.projectId;
    const revisionId = payload.revisionId ?? payload.versionId;
    const rpc = interiorRbacRpcClient(ctx.supabase);
    if (action === 'toggle_lock') {
      const versionId = typeof payload.versionId === 'string' ? payload.versionId : '';
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(versionId)) {
        return NextResponse.json({ success: false, error: 'INTERIOR_DESIGN_REVISION_NOT_FOUND' }, { status: 404 });
      }
      if (payload.targetState !== true) {
        return NextResponse.json({
          success: false,
          error: 'APPROVED_REVISION_IMMUTABLE',
          message: 'Revision đã duyệt không thể mở khóa; hãy tạo revision mới để tiếp tục chỉnh sửa.',
        }, { status: 409 });
      }

      if (payload.revisionId !== undefined && payload.revisionId !== versionId) return commandFailure('REVISION_SCOPE_MISMATCH', 422);
      const revisions = await rpc.rpc('interior_list_design_revisions', { p_project_id: projectId });
      if (revisions.error) return commandDatabaseFailure(revisions.error);
      if (!Array.isArray(revisions.data)) return commandFailure('INTERIOR_DESIGN_PERSISTENCE_UNAVAILABLE', 503);
      if (!revisions.data.some(row => isInteriorRbacRecord(row) && row.id === versionId && row.projectId === projectId)) return commandFailure('INTERIOR_DESIGN_REVISION_NOT_FOUND', 404);
      const { data, error } = await rpc.rpc('interior_approve_design_revision', {
        p_revision_id: versionId,
        p_approval_notes: null,
      });
      if (error) {
        const denied = error.message?.includes('AuthorizationViolation') === true;
        return NextResponse.json({ success: false, error: denied ? 'INTERIOR_PERMISSION_DENIED' : 'INTERIOR_DESIGN_REVISION_APPROVAL_FAILED' }, {
          status: denied ? 403 : 503,
        });
      }
      const outcome = interiorMutationRow(data);
      if (!outcome || outcome.status !== 'COMMITTED' || typeof outcome.approved_at !== 'string') {
        const reason = typeof outcome?.reason === 'string' ? outcome.reason : 'DESIGN_APPROVAL_DENIED';
        const status = reason === 'REVISION_ALREADY_APPROVED' || reason === 'REVISION_STATE_NOT_APPROVABLE' ? 409
          : reason === 'INVALID_APPROVAL_INPUT' || reason === 'TECHNICAL_DRAWING_REQUIRED' ? 422 : 403;
        const message = reason === 'TECHNICAL_DRAWING_REQUIRED'
          ? 'Cần tải lên ít nhất một bản vẽ kỹ thuật cho revision trước khi duyệt.'
          : reason === 'DESIGNER_CANNOT_APPROVE_OWN_REVISION'
            ? 'Tài khoản này không thể tự duyệt revision đã tạo. Hãy nhờ người khác có quyền duyệt thiết kế của dự án.'
          : undefined;
        return NextResponse.json({
          success: false,
          error: 'INTERIOR_DESIGN_APPROVAL_DENIED',
          reason,
          ...(message ? { message } : {}),
        }, { status });
      }

      return NextResponse.json({
        success: true,
        data: {
          versionLock: {
            versionId,
            status: 'approved',
            statusLabel: 'Đã duyệt',
            statusBadgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
            isLocked: true,
            lockLabel: 'Đã khóa',
            lockBadgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
            approvalDateFormatted: new Date(outcome.approved_at).toLocaleDateString('vi-VN'),
            lockBannerTitle: 'Revision đã duyệt',
            lockBannerSubtitle: 'Revision đã được duyệt và đặt làm revision đang kích hoạt của dự án.',
            canUnlock: false,
          },
        },
      }, { headers: { 'Cache-Control': 'no-store' } });
    }

    if (action !== 'add_visual' && action !== 'add_drawing' && action !== 'add_document') return commandFailure('UNRECOGNIZED_ACTION', 422);
    const nested = action === 'add_visual' ? payload.visual : action === 'add_drawing' ? payload.drawing : payload.document;
    if (nested !== undefined && !isInteriorRbacRecord(nested)) return commandFailure('INVALID_DESIGN_ASSET_INPUT', 422);
    const input = isInteriorRbacRecord(nested) ? nested : payload;
    const title = typeof input.title === 'string' ? input.title.trim() : '';
    const url = action === 'add_visual' ? input.imageUrl : input.fileUrl;
    if (!title || title.length > 300 || typeof url !== 'string' || url.length > 4000 || !isUsableAssetUrl(url) || (!url.startsWith('https://') && !/^\/[^/\s]/.test(url))) return commandFailure('INVALID_DESIGN_ASSET_INPUT', 422);
    const notes: Record<string, string | boolean> = {};
    const metadata = action === 'add_visual' ? { roomZone: 'roomZone', viewAngleName: 'viewAngleName', resolution: 'resolution', fileFormat: 'fileFormat', authorName: 'author' }
      : action === 'add_drawing' ? { drawingCode: 'code', author: 'author', fileSize: 'fileSize' }
        : { documentCategory: 'category', author: 'author', fileSize: 'fileSize' };
    for (const [key, target] of Object.entries(metadata)) {
      if (input[key] !== undefined && typeof input[key] !== 'string') return commandFailure('INVALID_DESIGN_ASSET_INPUT', 422);
      if (typeof input[key] === 'string' && input[key].trim()) notes[target] = input[key].trim();
    }
    const assetType = action === 'add_visual' ? 'concept_3d' : action === 'add_document' ? 'document' : getFileExtension(url) === 'pdf' ? 'pdf_drawing' : 'cad_dwg';
    const saved = await rpc.rpc('interior_create_design_asset', { p_project_id: projectId, p_revision_id: revisionId, p_asset_type: assetType, p_title: title, p_file_url: url, p_notes: JSON.stringify(notes) });
    if (saved.error) return commandDatabaseFailure(saved.error);
    if (!isInteriorRbacRecord(saved.data) || saved.data.status !== 'COMMITTED' || !validInteriorUuid(saved.data.id) || saved.data.revisionId !== revisionId || saved.data.projectId !== projectId) return commandFailure('INTERIOR_DESIGN_PERSISTENCE_UNAVAILABLE', 503);
    return NextResponse.json({ success: true, data: saved.data }, { status: 201, headers: { 'Cache-Control': 'private, no-store' } });
  } catch { return commandFailure('INTERIOR_DESIGN_PERSISTENCE_UNAVAILABLE', 503); }
}

export async function DELETE(request: NextRequest): Promise<NextResponse> {
  const ctx = await resolveInteriorContext(request);
  if (!ctx.ok) return ctx.response;
  let payload: unknown;
  try { payload = await request.json(); } catch { return commandFailure('INVALID_JSON', 400); }
  if (!isInteriorRbacRecord(payload) || !validInteriorUuid(payload.projectId) || !validInteriorUuid(payload.revisionId)) return commandFailure('INVALID_DESIGN_ASSET_SCOPE', 422);
  if (payload.action === 'delete_empty_revision') {
    try {
      const project = await resolveTenantProject(ctx.supabase, ctx.tenantId, payload.projectId);
      if (!project.ok) return commandFailure('INTERIOR_PROJECT_NOT_FOUND', 404);
      const saved = await interiorRbacRpcClient(ctx.supabase).rpc('interior_delete_empty_design_revision', {
        p_project_id: project.projectId, p_revision_id: payload.revisionId,
      });
      if (saved.error) return commandDatabaseFailure(saved.error);
      const outcome = interiorMutationRow(saved.data);
      if (outcome?.status === 'COMMITTED' && outcome.revision_id === payload.revisionId) {
        return NextResponse.json({ success: true, data: { deleted: true, id: payload.revisionId } }, { headers: { 'Cache-Control': 'private, no-store' } });
      }
      if (!outcome || outcome.status !== 'DENIED') return commandFailure('INTERIOR_DESIGN_PERSISTENCE_UNAVAILABLE', 503);
      const reason = typeof outcome?.reason === 'string' ? outcome.reason : 'REVISION_DELETE_FAILED';
      const status = reason === 'REVISION_NOT_FOUND' ? 404 : reason === 'REVISION_HAS_CONTENT_OR_LINKS' || reason === 'REVISION_NOT_DRAFT' ? 409 : 403;
      return NextResponse.json({ success: false, error: reason }, { status, headers: { 'Cache-Control': 'private, no-store' } });
    } catch { return commandFailure('INTERIOR_DESIGN_PERSISTENCE_UNAVAILABLE', 503); }
  }
  if (!validInteriorUuid(payload.id)) return commandFailure('INVALID_DESIGN_ASSET_SCOPE', 422);
  if (!['delete_visual', 'delete_drawing', 'delete_document'].includes(String(payload.action))) return commandFailure('UNRECOGNIZED_ACTION', 422);
  try {
    const project = await resolveTenantProject(ctx.supabase, ctx.tenantId, payload.projectId);
    if (!project.ok) return commandFailure('INTERIOR_PROJECT_NOT_FOUND', 404);
    const saved = await interiorRbacRpcClient(ctx.supabase).rpc('interior_delete_design_asset', { p_project_id: project.projectId, p_revision_id: payload.revisionId, p_asset_id: payload.id });
    if (saved.error) return commandDatabaseFailure(saved.error);
    if (!isInteriorRbacRecord(saved.data) || saved.data.status !== 'COMMITTED' || saved.data.id !== payload.id || saved.data.revisionId !== payload.revisionId || saved.data.projectId !== project.projectId) return commandFailure('INTERIOR_DESIGN_PERSISTENCE_UNAVAILABLE', 503);
    return NextResponse.json({ success: true, data: { deleted: true, id: saved.data.id } }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch { return commandFailure('INTERIOR_DESIGN_PERSISTENCE_UNAVAILABLE', 503); }
}
