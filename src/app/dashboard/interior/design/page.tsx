'use client';
/* eslint-disable @next/next/no-img-element */

/** Design Studio reads authorized revision snapshots; mutations persist through Product RPCs. */

import React, { useState, useEffect, useLayoutEffect, useRef, Suspense } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { emptyDesignOverview } from '@/products/bella-interior/lib/empty-design-overview';
import { useDesignCatalogue } from '@/products/bella-interior/lib/use-design-catalogue';
import { designRevisionLabel, filterDesignCatalogue, formatDesignBudget } from '@/products/bella-interior/lib/design-catalogue';
import InteriorUserBar from '@/components/interior/InteriorUserBar';
import { ResilientImage } from '@/components/interior/ResilientImage';
import {
  Layers,
  CheckCircle2,
  Lock,
  Calendar,
  User,
  FileText,
  Search,
  Bell,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ArrowRight,
  Maximize2,
  Box,
  SlidersHorizontal,
  History,
  FileSpreadsheet,
  Ruler,
  FolderOpen,
  X,
  Eye,
  Check,
  Upload,
  Plus,
  Loader2,
  Trash2,
  ImageIcon,
  HardDrive,
  Building,
  LayoutGrid,
  List as ListIcon,
  ArrowLeft,
  Sparkles,
  MapPin,
  ExternalLink,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Download,
  ShieldCheck,
  FileCode,
} from 'lucide-react';

import type {
  DesignStudioOverviewResponse,
  DesignVersionLockInfo,
  DesignVisualItem,
  DesignTechnicalDrawingItem,
  DesignDocumentItem,
} from '@/products/bella-interior/domain/design-overview.types';

const NO_DESIGN_VERSION_LOCK: DesignVersionLockInfo = {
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
  description: 'Chưa có revision thiết kế được tải.',
  lockBannerTitle: 'Trạng thái revision',
  lockBannerSubtitle: 'Chưa có revision đã lưu cho dự án này.',
  canUnlock: false,
};

// Baseline initial state for instant zero-flicker render
const INITIAL_DESIGN_OVERVIEW = emptyDesignOverview('');

function formatProjectStatusBadge(status: string): string {
  switch (status) {
    case 'approved':
    case 'completed':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800';
    case 'production':
    case 'installation':
      return 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-800';
    case 'draft':
    case 'review':
    case 'in_review':
    case 'client_review':
    case 'inquiry':
    case 'design':
      return 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800';
    case 'rejected':
    case 'cancelled':
      return 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/60 dark:text-red-300 dark:border-red-800';
    default:
      return 'bg-slate-50 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
  }
}

function InteriorDesignStudioContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const selectedProjectId = searchParams.get('projectId') || null;
  const selectedRevisionId = searchParams.get('revisionId') || null;
  const selectedProjectIdRef = useRef<string | null>(selectedProjectId);
  useLayoutEffect(() => { selectedProjectIdRef.current = selectedProjectId; }, [selectedProjectId]);
  const catalogue = useDesignCatalogue();
  const projectOptions = catalogue.projects;
  const projectsLoading = !catalogue.loaded;
  const [detailScope, setDetailScope] = useState('');
  const currentDetailScope = `${catalogue.actorScope}:${selectedProjectId ?? ''}:${selectedRevisionId ?? 'operational'}`;
  const currentScopeRef = useRef(currentDetailScope);
  useLayoutEffect(() => { currentScopeRef.current = currentDetailScope; }, [currentDetailScope]);
  const requestedDetailScope = useRef('');
  const [viewMode, setViewMode] = useState<'gallery' | 'list'>('gallery');
  const [hubSearchQuery, setHubSearchQuery] = useState<string>('');
  const [hubStatusFilter, setHubStatusFilter] = useState<string>('all');
  const [hubPage, setHubPage] = useState<number>(1);
  const [hubPageSize, setHubPageSize] = useState<number>(9);
  const [showProjectDropdown, setShowProjectDropdown] = useState<boolean>(false);
  const [switcherSearch, setSwitcherSearch] = useState<string>('');
  const dropdownRef = useRef<HTMLDivElement>(null);

  const [storedData, setData] = useState<DesignStudioOverviewResponse>(INITIAL_DESIGN_OVERVIEW);
  const data = !catalogue.error && catalogue.tenantId && detailScope === currentDetailScope ? storedData : INITIAL_DESIGN_OVERVIEW;
  const hasCurrentDetail = Boolean(selectedProjectId && data.project.id === selectedProjectId && data.tenantId === catalogue.tenantId);
  const [drawingLoadStatus, setDrawingLoadStatus] = useState<'loading' | 'loaded' | 'unavailable'>('loading');
  const displayedRevisionIdRef = useRef(data.versionLock.versionId);
  const [selectedVisualId, setSelectedVisualId] = useState<string>('vis-1');
  const [activeViewerTab, setActiveViewerTab] = useState<'3d' | 'technical' | 'documents'>('3d');

  // Modals state
  const [showFullscreenModal, setShowFullscreenModal] = useState<boolean>(false);
  const [showCompareModal, setShowCompareModal] = useState<boolean>(false);
  const [showHistoryModal, setShowHistoryModal] = useState<boolean>(false);
  const [showBoqModal, setShowBoqModal] = useState<boolean>(false);
  const [showAllMaterialsModal, setShowAllMaterialsModal] = useState<boolean>(false);

  // 2D CAD Blueprint & Document Interactive Viewers
  const [selectedDrawingForView, setSelectedDrawingForView] = useState<DesignTechnicalDrawingItem | null>(null);
  const [selectedDocForView, setSelectedDocForView] = useState<DesignDocumentItem | null>(null);
  const [cadTheme, setCadTheme] = useState<'dark' | 'light'>('dark');
  const [cadZoom, setCadZoom] = useState<number>(1);

  // Ingestion / Upload Modals
  const [showUpload3DModal, setShowUpload3DModal] = useState<boolean>(false);
  const [showUpload2DModal, setShowUpload2DModal] = useState<boolean>(false);
  const [showUploadDocModal, setShowUploadDocModal] = useState<boolean>(false);
  const [isUploading, setIsUploading] = useState<boolean>(false);
  const canEditAssets = hasCurrentDetail && drawingLoadStatus === 'loaded' && data.assetRevisionId === data.versionLock.versionId && data.assetRevisionStatus === 'draft';

  // Form states
  const [visualForm, setVisualForm] = useState({
    title: '',
    roomZone: 'Phòng khách',
    viewAngleName: '',
    resolution: '',
    fileFormat: '',
    authorName: '',
    isPrimary: false,
    file: null as File | null,
    previewUrl: '',
  });

  const [drawingForm, setDrawingForm] = useState({
    title: '',
    drawingCode: '',
    fileType: 'DWG',
    author: '',
    statusLabel: 'Bản nháp',
    file: null as File | null,
  });

  const [docForm, setDocForm] = useState({
    title: '',
    documentCategory: 'Chỉ dẫn kỹ thuật',
    fileType: 'PDF',
    author: '',
    file: null as File | null,
  });

  const fileInput3DRef = useRef<HTMLInputElement>(null);
  const fileInput2DRef = useRef<HTMLInputElement>(null);
  const fileInputDocRef = useRef<HTMLInputElement>(null);

  // Lock toggling state
  const [isTogglingLock, setIsTogglingLock] = useState<boolean>(false);
  const revisionReadGeneration = useRef(0);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [toastType, setToastType] = useState<'success' | 'info' | 'warning'>('success');

  /**
   * Smart file opener — nếu URL là đường dẫn thực (R2 / https) thì mở tab mới,
   * nếu là đường dẫn giả (local path chưa upload) thì hiển thị toast hướng dẫn.
   */
  const handleOpenFile = (fileUrl: string, label: string) => {
    const isRealUrl =
      fileUrl.startsWith('http://') ||
      fileUrl.startsWith('https://') ||
      fileUrl.startsWith('/drawings/') ||
      fileUrl.startsWith('/docs/') ||
      fileUrl.startsWith('/api/interior/design/files/');
    if (isRealUrl) {
      window.open(fileUrl, '_blank', 'noopener,noreferrer');
    } else {
      setToastType('info');
      setToastMessage(
        `"${label}" chưa có tệp trên hệ thống. Dùng nút "+ Tải lên" để upload tệp lên hệ thống lưu trữ.`,
      );
      setTimeout(() => { setToastMessage(null); setToastType('success'); }, 5000);
    }
  };

  useEffect(() => {
    displayedRevisionIdRef.current = data.versionLock.versionId;
  }, [data.versionLock.versionId]);

  // Click outside to close Project Switcher dropdown
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setShowProjectDropdown(false);
      }
    }
    if (showProjectDropdown) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [showProjectDropdown]);

  // Load design data whenever selectedProjectId changes
  useEffect(() => {
    if (!selectedProjectId || catalogue.error || !catalogue.tenantId) return;
    const requestScope = currentDetailScope;
    const requestGeneration = ++revisionReadGeneration.current;
    if (requestedDetailScope.current !== requestScope) {
      setData(INITIAL_DESIGN_OVERVIEW);
      setDetailScope(requestScope);
      requestedDetailScope.current = requestScope;
      setSelectedVisualId('');
      setSelectedDrawingForView(null);
      setSelectedDocForView(null);
      setShowFullscreenModal(false);
      setShowUpload3DModal(false); setShowUpload2DModal(false); setShowUploadDocModal(false);
    }
    setDrawingLoadStatus('loading');
    let isMounted = true;

    async function fetchDesignData() {
      try {
        const res = await fetch(`/api/interior/design?projectId=${encodeURIComponent(selectedProjectId || '')}${selectedRevisionId ? `&revisionId=${encodeURIComponent(selectedRevisionId)}` : ''}`, {
          cache: 'no-store',
        });
        if (res.ok) {
          const json = await res.json();
          const incoming = json.data?.overview || json.data || json;
          if (isMounted && selectedProjectIdRef.current === selectedProjectId
            && requestGeneration === revisionReadGeneration.current
            && json.success === true
            && incoming?.tenantId === catalogue.tenantId
            && incoming && typeof incoming === 'object' && incoming.project?.id === selectedProjectId
            && Array.isArray(incoming.visuals)) {
            setData((previous) => selectedProjectIdRef.current === selectedProjectId
              && requestGeneration === revisionReadGeneration.current
              ? incoming
              : previous);
            setDrawingLoadStatus('loaded');
            if (incoming.visuals.length > 0) {
              const primary = incoming.visuals.find((v: { isPrimary?: boolean }) => v.isPrimary) || incoming.visuals[0];
              setSelectedVisualId(previous => incoming.visuals.some((visual: { id: string }) => visual.id === previous) ? previous : primary.id);
            } else {
              setSelectedVisualId('');
            }
            setSelectedDrawingForView(previous => previous ? incoming.technicalDrawings.find((drawing: DesignTechnicalDrawingItem) => drawing.id === previous.id) ?? null : null);
            setSelectedDocForView(previous => previous ? incoming.relatedDocuments.find((document: DesignDocumentItem) => document.id === previous.id) ?? null : null);
          } else if (isMounted && selectedProjectIdRef.current === selectedProjectId
            && requestGeneration === revisionReadGeneration.current) {
            setData(INITIAL_DESIGN_OVERVIEW);
            setDrawingLoadStatus('unavailable');
          }
        } else if (isMounted && selectedProjectIdRef.current === selectedProjectId
          && requestGeneration === revisionReadGeneration.current) {
          setData(INITIAL_DESIGN_OVERVIEW);
          setDrawingLoadStatus('unavailable');
        }
      } catch {
        if (isMounted && selectedProjectIdRef.current === selectedProjectId
          && requestGeneration === revisionReadGeneration.current) {
          setData(INITIAL_DESIGN_OVERVIEW);
          setDrawingLoadStatus('unavailable');
        }
      }
    }

    fetchDesignData();

    return () => {
      isMounted = false;
    };
  }, [selectedProjectId, selectedRevisionId, currentDetailScope, catalogue.generation, catalogue.error, catalogue.tenantId]);

  // Project navigation handlers
  const handleSelectProject = (projectId: string) => {
    selectedProjectIdRef.current = projectId;
    setShowProjectDropdown(false);
    router.push(`/dashboard/interior/design?projectId=${encodeURIComponent(projectId)}`, { scroll: false });
  };

  const handleReturnToHub = () => {
    selectedProjectIdRef.current = null;
    setShowProjectDropdown(false);
    router.push('/dashboard/interior/design', { scroll: false });
  };

  const filteredProjects = filterDesignCatalogue(projectOptions, hubSearchQuery, hubStatusFilter);
  const totalHubProjects = filteredProjects.length;
  const totalHubPages = Math.max(1, Math.ceil(totalHubProjects / hubPageSize));
  const safeHubPage = Math.min(hubPage, totalHubPages);
  const hubStartIndex = (safeHubPage - 1) * hubPageSize;
  const hubEndIndex = Math.min(hubStartIndex + hubPageSize, totalHubProjects);
  const paginatedHubProjects = filteredProjects.slice(hubStartIndex, hubEndIndex);

  // Filtered projects for the Quick Switcher dropdown inside Studio
  const filteredSwitcherProjects = projectOptions.filter((p) => {
    if (!switcherSearch.trim()) return true;
    const q = switcherSearch.toLowerCase();
    return (
      p.name?.toLowerCase().includes(q) ||
      p.code?.toLowerCase().includes(q) ||
      (p.customer_name && p.customer_name.toLowerCase().includes(q))
    );
  });

  // Active Visual item selected
  const activeVisual: DesignVisualItem | null =
    data.visuals.find((v) => v.id === selectedVisualId) || data.visuals[0] || null;

  // Handle Toggle Lock
  const handleToggleLock = async () => {
    const requestedProjectId = data.project.id;
    const requestedVersionId = data.versionLock.versionId;
    const requestedScope = currentDetailScope;
    if (!hasCurrentDetail || data.assetRevisionId !== requestedVersionId || drawingLoadStatus !== 'loaded') return;
    try {
      setIsTogglingLock(true);
      const res = await fetch('/api/interior/design', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'toggle_lock',
          versionId: requestedVersionId,
          revisionId: requestedVersionId,
          projectId: requestedProjectId,
          targetState: true,
        }),
      });

      if (res.ok) {
        const json = await res.json();
        if (json.success && json.data) {
          const isStillDisplayed = currentScopeRef.current === requestedScope && selectedProjectIdRef.current === requestedProjectId
            && displayedRevisionIdRef.current === requestedVersionId;
          if (!isStillDisplayed) {
            setToastMessage('Revision đã được xử lý; màn hình đang xem không bị thay đổi.');
            setTimeout(() => setToastMessage(null), 4000);
            return;
          }

          const requestGeneration = ++revisionReadGeneration.current;
          const updatedLock = json.data.versionLock || json.data;
          setDrawingLoadStatus('loading');
          setData((prev) => {
            if (prev.project.id !== requestedProjectId || prev.versionLock.versionId !== requestedVersionId) return prev;
            return {
              ...prev,
              visuals: [],
              technicalDrawings: [],
              relatedDocuments: [],
              versionLock: {
                ...(prev.versionLock || INITIAL_DESIGN_OVERVIEW.versionLock),
                ...updatedLock,
              },
            };
          });
          setToastMessage('Revision đã được duyệt và kích hoạt.');
          setTimeout(() => setToastMessage(null), 4000);

          try {
            const refreshedResponse = await fetch(
              `/api/interior/design?projectId=${encodeURIComponent(requestedProjectId)}&revisionId=${encodeURIComponent(requestedVersionId)}`,
              { cache: 'no-store' },
            );
            if (!refreshedResponse.ok) {
              if (selectedProjectIdRef.current === requestedProjectId
                && revisionReadGeneration.current === requestGeneration) setDrawingLoadStatus('unavailable');
              return;
            }
            const refreshedJson = await refreshedResponse.json();
            const refreshedOverview = refreshedJson.data?.overview;
            if (currentScopeRef.current === requestedScope && refreshedJson.success && refreshedOverview?.tenantId === catalogue.tenantId && refreshedOverview?.project?.id === requestedProjectId
              && selectedProjectIdRef.current === requestedProjectId
              && displayedRevisionIdRef.current === requestedVersionId
              && revisionReadGeneration.current === requestGeneration) {
              setData((prev) => prev.project.id === requestedProjectId
                && displayedRevisionIdRef.current === requestedVersionId
                && revisionReadGeneration.current === requestGeneration
                ? refreshedOverview
                : prev);
              setDrawingLoadStatus('loaded');
            } else if (selectedProjectIdRef.current === requestedProjectId
              && revisionReadGeneration.current === requestGeneration) {
              setDrawingLoadStatus('unavailable');
            }
          } catch {
            if (selectedProjectIdRef.current === requestedProjectId
              && revisionReadGeneration.current === requestGeneration) setDrawingLoadStatus('unavailable');
          }
        } else {
          setToastMessage('Không thể duyệt revision này. Vui lòng kiểm tra quyền và trạng thái revision.');
          setTimeout(() => setToastMessage(null), 4000);
        }
      } else {
        const failure = await res.json().catch(() => null) as { message?: unknown } | null;
        setToastMessage(typeof failure?.message === 'string'
          ? failure.message
          : 'Không thể duyệt revision này. Vui lòng kiểm tra quyền và trạng thái revision.');
        setTimeout(() => setToastMessage(null), 4000);
      }
    } catch {
      setToastMessage('Lỗi khi thao tác khóa thiết kế. Vui lòng thử lại.');
      setTimeout(() => setToastMessage(null), 4000);
    } finally {
      setIsTogglingLock(false);
    }
  };

  // ─── 3D Visual Upload Handler ───
  const validUploadFile = (file: File, extensions: string[]) => {
    if (file.size < 1 || file.size > 4 * 1024 * 1024) { setToastMessage('Mỗi tệp phải có dung lượng từ 1 byte đến 4 MiB.'); return false; }
    if (!extensions.includes(file.name.split('.').pop()?.toLowerCase() ?? '')) { setToastMessage('Định dạng tệp không được hỗ trợ.'); return false; }
    return true;
  };
  const handleFile3DChange = (file: File | null) => {
    if (!file) return;
    if (!validUploadFile(file, ['jpg','jpeg','png','webp'])) { setVisualForm(prev => ({ ...prev, file: null, previewUrl: '' })); return; }
    const previewUrl = URL.createObjectURL(file);
    const inferredTitle = file.name.replace(/\.[^/.]+$/, '').replace(/[-_]/g, ' ');
    setVisualForm((prev) => ({
      ...prev,
      file,
      previewUrl,
      title: prev.title || inferredTitle,
    }));
  };

  const persistAssetUpload = async (file: File, action: 'add_visual' | 'add_drawing' | 'add_document', input: Record<string, unknown>) => {
    const projectId = data.project.id;
    const revisionId = data.assetRevisionId;
    const scope = currentDetailScope;
    const stillCurrent = () => currentScopeRef.current === scope && selectedProjectIdRef.current === projectId
      && displayedRevisionIdRef.current === revisionId;
    if (!validUploadFile(file, ['jpg','jpeg','png','webp','dwg','dxf','pdf','doc','docx','zip'])) return false;
    if (!canEditAssets || !revisionId) throw new Error('Hãy mở revision nháp cần chỉnh sửa trước khi tải tệp.');
    const form = new FormData();
    form.append('file', file);
    form.append('projectId', projectId);
    form.append('revisionId', revisionId);
    const uploadResponse = await fetch(`/api/interior/upload?projectId=${encodeURIComponent(projectId)}&revisionId=${encodeURIComponent(revisionId)}`, { method: 'POST', body: form });
    const upload = await uploadResponse.json();
    if (!stillCurrent()) return false;
    if (!uploadResponse.ok || upload.success === false || typeof upload.url !== 'string') throw new Error(upload.error === 'INTERIOR_PRIVATE_STORAGE_NOT_CONFIGURED' ? 'Kho lưu trữ riêng tư chưa được cấu hình. Chưa thể tải tệp thiết kế.' : 'Không tải được tệp thiết kế. Vui lòng thử lại.');
    const fileSize = typeof upload.fileSize === 'string' ? upload.fileSize : `${(file.size / 1024).toFixed(1)} KB`;
    const nested = action === 'add_visual' ? 'visual' : action === 'add_drawing' ? 'drawing' : 'document';
    const savedResponse = await fetch('/api/interior/design', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, projectId, revisionId, [nested]: { ...input, fileSize, ...(action === 'add_visual' ? { imageUrl: upload.url } : { fileUrl: upload.url }) } }) });
    const saved = await savedResponse.json();
    if (!stillCurrent()) return false;
    if (!savedResponse.ok || saved.success !== true || typeof saved.data?.id !== 'string' || saved.data.projectId !== projectId || saved.data.revisionId !== revisionId) throw new Error('Không lưu được tài sản vào hồ sơ thiết kế. Tệp tải lên chưa được xác nhận trong revision.');
    const generation = ++revisionReadGeneration.current;
    setDrawingLoadStatus('loading');
    try {
      const refreshedResponse = await fetch(`/api/interior/design?projectId=${encodeURIComponent(projectId)}${selectedRevisionId ? `&revisionId=${encodeURIComponent(revisionId)}` : ''}`, { cache: 'no-store' });
      const refreshed = await refreshedResponse.json();
      if (!stillCurrent() || generation !== revisionReadGeneration.current) return false;
      const overview = refreshed.data?.overview;
      if (!refreshedResponse.ok || refreshed.success !== true || overview?.tenantId !== catalogue.tenantId || overview?.project?.id !== projectId || overview?.assetRevisionId !== revisionId) throw new Error('READ_BACK_UNAVAILABLE');
      const assets = [...overview.visuals, ...overview.technicalDrawings, ...overview.relatedDocuments];
      if (!assets.some(asset => asset.id === saved.data.id)) throw new Error('ASSET_NOT_IN_SNAPSHOT');
      setData(overview);
      setDrawingLoadStatus('loaded');
      return true;
    } catch {
      if (!stillCurrent() || generation !== revisionReadGeneration.current) return false;
      setData(INITIAL_DESIGN_OVERVIEW);
      setDrawingLoadStatus('unavailable');
      // Persistence succeeded: clear the form to prevent creating the same asset again on retry.
      setShowUpload3DModal(false); setShowUpload2DModal(false); setShowUploadDocModal(false);
      if (action === 'add_visual') {
        if (visualForm.previewUrl) URL.revokeObjectURL(visualForm.previewUrl);
        setVisualForm(previous => ({ ...previous, title: '', file: null, previewUrl: '' }));
      } else if (action === 'add_drawing') {
        setDrawingForm(previous => ({ ...previous, title: '', drawingCode: '', file: null }));
      } else {
        setDocForm(previous => ({ ...previous, title: '', file: null }));
      }
      throw new Error('Đã lưu nhưng chưa đọc lại được revision. Vui lòng tải lại hồ sơ, không tải tệp lần nữa.');
    }
  };

  const handleUpload3D = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!visualForm.file || !visualForm.title.trim() || !canEditAssets) return;
    const scope = currentDetailScope;
    setIsUploading(true);
    try {
      if (!await persistAssetUpload(visualForm.file, 'add_visual', { title: visualForm.title, roomZone: visualForm.roomZone, viewAngleName: visualForm.viewAngleName, resolution: visualForm.resolution, fileFormat: visualForm.fileFormat, authorName: visualForm.authorName })) return;
      setShowUpload3DModal(false);
      if (visualForm.previewUrl) URL.revokeObjectURL(visualForm.previewUrl);
      setVisualForm(prev => ({ ...prev, title: '', file: null, previewUrl: '' }));
      setToastMessage('Đã lưu phối cảnh vào revision và đọc lại hồ sơ.');
    } catch (error) { if (currentScopeRef.current === scope) setToastMessage(error instanceof Error ? error.message : 'Không lưu được phối cảnh.'); }
    finally { setIsUploading(false); }
  };

  // ─── 2D CAD Technical Drawing Upload Handler ───
  const handleFile2DChange = (file: File | null) => {
    if (!file) return;
    if (!validUploadFile(file, ['dwg','dxf','pdf'])) { setDrawingForm(prev => ({ ...prev, file: null })); return; }
    const ext = file.name.split('.').pop()?.toUpperCase() || 'DWG';
    const inferredTitle = file.name.replace(/\.[^/.]+$/, '').replace(/[-_]/g, ' ');
    setDrawingForm((prev) => ({
      ...prev,
      file,
      fileType: ext === 'DXF' || ext === 'PDF' ? ext : 'DWG',
      title: prev.title || inferredTitle,
      drawingCode: prev.drawingCode || `REV 1 - DWG-${String(Date.now()).slice(-4)}`,
    }));
  };

  const handleUpload2D = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!drawingForm.file || !drawingForm.title.trim() || !canEditAssets) return;
    const scope = currentDetailScope;
    setIsUploading(true);
    try {
      if (!await persistAssetUpload(drawingForm.file, 'add_drawing', { title: drawingForm.title, drawingCode: drawingForm.drawingCode, fileType: drawingForm.fileType, author: drawingForm.author })) return;
      setShowUpload2DModal(false);
      setDrawingForm(prev => ({ ...prev, title: '', drawingCode: '', file: null }));
      setActiveViewerTab('technical');
      setToastMessage('Đã lưu bản vẽ vào revision và đọc lại hồ sơ.');
    } catch (error) { if (currentScopeRef.current === scope) setToastMessage(error instanceof Error ? error.message : 'Không lưu được bản vẽ.'); }
    finally { setIsUploading(false); }
  };

  // ─── Technical Document Upload Handler ───
  const handleUploadDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!docForm.file || !docForm.title.trim() || !canEditAssets) return;
    const scope = currentDetailScope;
    setIsUploading(true);
    try {
      if (!await persistAssetUpload(docForm.file, 'add_document', { title: docForm.title, documentCategory: docForm.documentCategory, fileType: docForm.fileType, author: docForm.author })) return;
      setShowUploadDocModal(false);
      setDocForm(prev => ({ ...prev, title: '', file: null }));
      setActiveViewerTab('documents');
      setToastMessage('Đã lưu tài liệu vào revision và đọc lại hồ sơ.');
    } catch (error) { if (currentScopeRef.current === scope) setToastMessage(error instanceof Error ? error.message : 'Không lưu được tài liệu.'); }
    finally { setIsUploading(false); }
  };

  const handleNewDraft = async () => {
    if (!hasCurrentDetail || isUploading || isTogglingLock) return;
    const projectId = data.project.id;
    const scope = currentDetailScope;
    const next = Math.max(0, ...data.availableVersions.map(version => Number(version.versionNumber.replace(/^R/, '')) || 0)) + 1;
    setIsTogglingLock(true);
    try {
      const response = await fetch('/api/interior/design/revisions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ projectId, revisionName: `Hồ sơ thiết kế R${next}.0`, revisionNumber: `R${next}.0` }) });
      const saved = await response.json();
      if (currentScopeRef.current !== scope) return;
      if (!response.ok || saved.success !== true || typeof saved.data?.revision?.id !== 'string') throw new Error('Không tạo được revision nháp mới. Vui lòng thử lại.');
      router.push(`/dashboard/interior/design?projectId=${encodeURIComponent(projectId)}&revisionId=${encodeURIComponent(saved.data.revision.id)}`, { scroll: false });
    } catch (error) { if (currentScopeRef.current === scope) setToastMessage(error instanceof Error ? error.message : 'Không tạo được revision nháp.'); }
    finally { setIsTogglingLock(false); }
  };

  const handleDeleteDraft = async (revisionId: string, label: string) => {
    if (isUploading || isTogglingLock || !window.confirm(`Xóa ${label}? Chỉ bản nháp trống và chưa liên kết mới có thể xóa.`)) return;
    const projectId = data.project.id;
    const scope = currentDetailScope;
    setIsTogglingLock(true);
    try {
      const response = await fetch('/api/interior/design', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete_empty_revision', projectId, revisionId }),
      });
      const result: unknown = await response.json();
      if (currentScopeRef.current !== scope) return;
      if (!response.ok || !result || typeof result !== 'object' || !('success' in result) || result.success !== true) {
        const code = result && typeof result === 'object' && 'error' in result ? result.error : '';
        throw new Error(code === 'REVISION_HAS_CONTENT_OR_LINKS'
          ? 'Revision có tệp, vật liệu hoặc dữ liệu liên kết; không thể xóa.'
          : code === 'REVISION_NOT_DRAFT' ? 'Chỉ có thể xóa revision nháp.'
            : 'Không thể xóa revision. Kiểm tra quyền và thử lại.');
      }
      setShowHistoryModal(false);
      setShowCompareModal(false);
      setToastMessage('Đã xóa revision nháp.');
      router.push(`/dashboard/interior/design?projectId=${encodeURIComponent(projectId)}`, { scroll: false });
      router.refresh();
      void catalogue.refresh();
    } catch (error) {
      if (currentScopeRef.current === scope) setToastMessage(error instanceof Error ? error.message : 'Không thể xóa revision.');
    } finally { setIsTogglingLock(false); }
  };

  const revisionChoices = <div className="space-y-2">
    {data.availableVersions.length === 0 && <p>Chưa có revision đã lưu.</p>}
    {data.availableVersions.map(version => <div key={version.id ?? version.versionNumber} className="flex items-center gap-2"><button type="button" disabled={!version.id || isUploading || isTogglingLock} onClick={() => {
      setShowHistoryModal(false); setShowCompareModal(false);
      router.push(`/dashboard/interior/design?projectId=${encodeURIComponent(data.project.id)}&revisionId=${encodeURIComponent(version.id ?? '')}`, { scroll: false });
    }} className="w-full rounded-xl border border-slate-200 p-3 text-left text-xs">
      {version.versionNumber} · {designRevisionLabel(version.status)}{version.isLatest ? ' · Mới nhất' : ''}{version.isCurrent ? ' · Hồ sơ đang xem' : ''}
    </button>{version.status === 'draft' && version.id && <button type="button" disabled={isUploading || isTogglingLock} onClick={() => void handleDeleteDraft(version.id!, version.versionNumber)} className="shrink-0 rounded-lg border border-rose-200 px-3 py-2 text-xs font-semibold text-rose-700 disabled:opacity-50">Xóa nháp</button>}</div>)}
    <button type="button" onClick={() => { setShowHistoryModal(false); setShowCompareModal(false); router.push(`/dashboard/interior/design?projectId=${encodeURIComponent(data.project.id)}`, { scroll: false }); }} className="text-xs underline">Xem hồ sơ vận hành</button>
  </div>;

  return (
    <div className="min-h-screen bg-[#f8fafc] text-slate-800 dark:bg-slate-950 dark:text-slate-100 p-4 sm:p-6 lg:p-8 space-y-5">
      {/* ─── Toast Feedback ─── */}
      {toastMessage && (
        <div className={`fixed top-6 right-6 z-50 flex items-center gap-2.5 px-4 py-3 rounded-xl shadow-xl border text-xs font-semibold animate-in fade-in slide-in-from-top-2 max-w-sm ${
          toastType === 'info'
            ? 'bg-blue-900 text-white border-blue-700'
            : 'bg-slate-900 text-white border-slate-700'
        }`}>
          {toastType === 'info' ? (
            <Eye className="w-4 h-4 text-blue-300 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          )}
          <span>{toastMessage}</span>
          <button
            type="button"
            onClick={() => { setToastMessage(null); setToastType('success'); }}
            className="ml-2 text-slate-400 hover:text-white shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-end gap-3 text-xs text-slate-500" role="status">
        <span>{catalogue.connection === 'connected' ? 'Đã kết nối cập nhật' : 'Cập nhật định kỳ mỗi 60 giây'}</span>
        <button type="button" onClick={() => void catalogue.refresh()} className="rounded-lg border border-slate-200 px-3 py-1.5 text-slate-700 dark:text-slate-200">Làm mới dữ liệu</button>
      </div>
      {catalogue.error && <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">Không thể tải dữ liệu dự án. Vui lòng làm mới để thử lại.</div>}
      {!selectedProjectId ? (
        /* ─── 00. DESIGN STUDIO PROJECT HUB (GALLERY / LIST VIEW) ─── */
        <div className="space-y-6 animate-in fade-in duration-200">
          {/* Hub Top Bar: Breadcrumb & User Bar */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-3 border-b border-slate-200/80 dark:border-slate-800">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-500 dark:text-slate-400">
              <FolderOpen className="w-4 h-4 text-amber-500" />
              <span>Dự án</span>
              <span className="text-slate-300 dark:text-slate-700">›</span>
              <span className="text-slate-900 dark:text-white font-bold">
                Design Studio (Hồ sơ thiết kế)
              </span>
            </div>
            <InteriorUserBar />
          </div>

          {/* Hub Hero Header */}
          <div className="interior-brand-banner bg-gradient-to-br from-amber-500/10 via-amber-500/5 to-transparent dark:from-amber-950/30 dark:via-slate-900 dark:to-slate-950 p-6 sm:p-8 rounded-3xl border border-amber-200/60 dark:border-amber-900/40 relative overflow-hidden shadow-xs">
            <div className="max-w-2xl relative z-10 space-y-2">
              <div className="interior-design-brand-kicker inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-900 dark:text-amber-200 text-xs font-bold">
                <Sparkles className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                <span>Không gian Thiết kế &amp; Hồ sơ Kỹ thuật</span>
              </div>
              <h1 className="text-2xl sm:text-4xl font-black text-slate-900 dark:text-white tracking-tight">
                Design Studio — Danh mục Công trình
              </h1>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                Chọn công trình để mở hồ sơ chi tiết gồm phối cảnh 3D Render, bản vẽ kỹ thuật 2D CAD (DWG/PDF), danh mục vật liệu và quản lý khóa phiên bản (Approved Design Lock).
              </p>
            </div>
          </div>

          {/* Controls: Search, Filter Tabs & View Toggle (Gallery / List) */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 sm:gap-4 bg-white dark:bg-slate-900 p-3 sm:p-4 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-2xs min-w-0">
            {/* Search Input */}
            <div className="relative flex-1 w-full lg:max-w-md min-w-0">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Tìm theo tên dự án, mã INT/PRJ, khách hàng..."
                value={hubSearchQuery}
                onChange={(e) => {
                  setHubSearchQuery(e.target.value);
                  setHubPage(1);
                }}
                className="w-full pl-10 pr-9 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs sm:text-sm text-slate-800 dark:text-slate-200 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
              />
              {hubSearchQuery && (
                <button
                  type="button"
                  onClick={() => setHubSearchQuery('')}
                  aria-label="Xóa tìm kiếm"
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Filter Pills & View Switcher */}
            <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2 sm:gap-3 min-w-0">
              {/* Status Filters */}
              <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl overflow-x-auto [scrollbar-width:none] max-w-full">
                {[
                  { key: 'all', label: `Tất cả (${projectOptions.length})` },
                  { key: 'in_progress', label: 'Đang thiết kế' },
                  { key: 'approved', label: 'Đã duyệt' },
                  { key: 'production', label: 'Sản xuất / Thi công' },
                ].map((f) => (
                  <button
                    key={f.key}
                    type="button"
                    onClick={() => {
                      setHubStatusFilter(f.key);
                      setHubPage(1);
                    }}
                    aria-pressed={hubStatusFilter === f.key}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-all cursor-pointer ${
                      hubStatusFilter === f.key
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              {/* View Switcher: Gallery vs List */}
              <div className="self-start sm:self-auto flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 shrink-0">
                <button
                  type="button"
                  onClick={() => setViewMode('gallery')}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    viewMode === 'gallery'
                      ? 'bg-amber-600 text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                  aria-pressed={viewMode === 'gallery'}
                  title="Chế độ xem Gallery (Thẻ ảnh 3D)"
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Gallery</span>
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('list')}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    viewMode === 'list'
                      ? 'bg-amber-600 text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                  aria-pressed={viewMode === 'list'}
                  title="Chế độ xem Danh sách bảng"
                >
                  <ListIcon className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Danh sách</span>
                </button>
              </div>
            </div>
          </div>

          {/* Content: Gallery Mode or List Mode */}
          {catalogue.error ? null : projectsLoading ? (
            <div className="py-20 flex flex-col items-center justify-center text-slate-400 gap-3">
              <Loader2 className="w-8 h-8 animate-spin text-amber-500" />
              <p className="text-xs font-medium">Đang tải danh mục dự án...</p>
            </div>
          ) : filteredProjects.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 rounded-2xl p-12 text-center border border-slate-200 dark:border-slate-800 space-y-3">
              <FolderOpen className="w-10 h-10 text-slate-300 dark:text-slate-600 mx-auto" />
              <p className="text-sm font-bold text-slate-700 dark:text-slate-200">
                Không tìm thấy dự án nào phù hợp với bộ lọc
              </p>
              <button
                type="button"
                onClick={() => {
                  setHubSearchQuery('');
                  setHubStatusFilter('all');
                }}
                className="px-4 py-2 rounded-xl bg-amber-600 text-white text-xs font-bold hover:bg-amber-700 transition-colors"
              >
                Đặt lại bộ lọc
              </button>
            </div>
          ) : viewMode === 'gallery' ? (
            /* ─── GALLERY VIEW (CARDS WITH 3D RENDERS) ─── */
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6">
              {paginatedHubProjects.map((p) => {
                const cover = p.design.coverUrl;
                const statusLabel = designRevisionLabel(p.design.status, p.design.access);
                const statusBadge = formatProjectStatusBadge(p.design.status ?? 'unknown');
                const budgetStr = formatDesignBudget(p.estimated_budget);

                return (
                  <div
                    key={p.id}
                    onClick={() => handleSelectProject(p.id)}
                    className="group bg-white dark:bg-slate-900 rounded-2xl sm:rounded-3xl border border-slate-200/90 dark:border-slate-800 overflow-hidden shadow-xs hover:shadow-xl hover:border-amber-400/60 dark:hover:border-amber-500/40 transition-all duration-300 flex flex-col cursor-pointer transform hover:-translate-y-1"
                  >
                    {/* Card Cover Image (compact header when no cover image) */}
                    {cover ? (
                      <div className="relative h-40 sm:h-auto sm:aspect-video w-full overflow-hidden bg-slate-100 dark:bg-slate-800">
                        <ResilientImage
                          src={cover}
                          alt={p.name}
                          loading="lazy"
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                          fallback={
                            <div className="w-full h-full flex flex-col items-center justify-center gap-1.5 text-slate-400 bg-slate-800">
                              <ImageIcon className="w-7 h-7 opacity-70" />
                              <span className="text-[11px]">{p.design.access === 'restricted' ? 'Không có quyền xem ảnh' : 'Chưa có ảnh phối cảnh'}</span>
                            </div>
                          }
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-slate-950/80 via-transparent to-black/30" />

                        {/* Top Badges */}
                        <div className="absolute top-3 left-3 right-3 flex items-center justify-between gap-2">
                          <span className="px-2.5 py-1 rounded-lg bg-black/60 backdrop-blur-md text-white font-mono text-[11px] font-bold border border-white/20">
                            {p.code}
                          </span>
                          <span className={`px-2.5 py-1 rounded-lg text-[10px] font-bold backdrop-blur-md border ${statusBadge}`}>
                            {statusLabel}
                          </span>
                        </div>

                        {/* Bottom Info Overlay */}
                        <div className="absolute bottom-3 left-3 right-3 text-white">
                          <p className="text-[11px] font-medium text-amber-300 flex items-center gap-1">
                            <MapPin className="w-3 h-3 shrink-0" />
                            <span className="truncate">{p.site_address || 'Chưa có địa chỉ'}</span>
                          </p>
                        </div>
                      </div>
                    ) : (
                      <div className="bg-gradient-to-r from-slate-800 via-slate-900 to-slate-800 px-4 py-3 space-y-2 border-b border-slate-700/60">
                        <div className="flex items-center justify-between gap-2">
                          <span className="px-2.5 py-0.5 rounded-lg bg-white/10 text-white font-mono text-[11px] font-bold border border-white/15">
                            {p.code}
                          </span>
                          <span className={`px-2.5 py-0.5 rounded-lg text-[10px] font-bold border ${statusBadge}`}>
                            {statusLabel}
                          </span>
                        </div>
                        <p className="text-[11px] font-medium text-amber-300 flex items-center gap-1 min-w-0">
                          <MapPin className="w-3 h-3 shrink-0" />
                          <span className="truncate">{p.site_address || 'Chưa có địa chỉ'}</span>
                        </p>
                      </div>
                    )}

                    {/* Card Content */}
                    <div className="p-4 sm:p-5 flex-1 flex flex-col justify-between space-y-3 sm:space-y-4">
                      <div className="space-y-1">
                        <h3 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white group-hover:text-amber-600 dark:group-hover:text-amber-400 transition-colors line-clamp-1">
                          {p.name}
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                          Khách hàng: <strong className="text-slate-700 dark:text-slate-300">{p.customer_name || 'Chưa có thông tin'}</strong>
                        </p>
                      </div>

                      {/* Quick Metrics */}
                      <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-100 dark:border-slate-800/80 text-center">
                        <div className="bg-slate-50 dark:bg-slate-800/60 p-2 rounded-xl">
                          <span className="block text-[10px] uppercase font-bold text-slate-400">Phối cảnh</span>
                          <span className="text-xs font-black text-slate-800 dark:text-slate-200">{p.design.visualCount === null ? 'Giới hạn' : `${p.design.visualCount} ảnh`}</span>
                        </div>
                        <div className="bg-slate-50 dark:bg-slate-800/60 p-2 rounded-xl">
                          <span className="block text-[10px] uppercase font-bold text-slate-400">Bản vẽ CAD</span>
                          <span className="text-xs font-black text-slate-800 dark:text-slate-200">{p.design.drawingCount === null ? 'Giới hạn' : `${p.design.drawingCount} tệp`}</span>
                        </div>
                        <div className="bg-slate-50 dark:bg-slate-800/60 p-2 rounded-xl" title="Ngân sách dự kiến của khách hàng">
                          <span className="block text-[10px] uppercase font-bold text-slate-400">Ngân sách KH</span>
                          <span className="text-xs font-black text-amber-600 dark:text-amber-400">{budgetStr}</span>
                        </div>
                      </div>

                      {/* Action Button */}
                      <div className="pt-0.5">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleSelectProject(p.id);
                          }}
                          className="w-full py-2 px-4 rounded-xl bg-slate-900 hover:bg-amber-600 dark:bg-slate-800 dark:hover:bg-amber-600 text-white font-bold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                        >
                          <span>Mở Design Studio</span>
                          <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-1 transition-transform" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            /* ─── LIST VIEW (TABLE) ─── */
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 overflow-hidden shadow-xs">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-[11px] font-bold uppercase text-slate-500 dark:text-slate-400">
                    <tr>
                      <th className="py-3 px-4">Dự án &amp; Mã</th>
                      <th className="py-3 px-4">Khách hàng &amp; Địa điểm</th>
                      <th className="py-3 px-4">Revision thiết kế</th>
                      <th className="py-3 px-4">KTS Chủ trì</th>
                      <th className="py-3 px-4">Ngân sách dự kiến</th>
                      <th className="py-3 px-4 text-right">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {paginatedHubProjects.map((p) => {
                      const cover = p.design.coverUrl;
                      const statusLabel = designRevisionLabel(p.design.status, p.design.access);
                      const statusBadge = formatProjectStatusBadge(p.design.status ?? 'unknown');
                      const budgetStr = formatDesignBudget(p.estimated_budget);

                      return (
                        <tr
                          key={p.id}
                          onClick={() => handleSelectProject(p.id)}
                          className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors cursor-pointer group"
                        >
                          <td className="py-3 px-4">
                            <div className="flex items-center gap-3">
                              <ResilientImage
                                src={cover}
                                alt={p.name}
                                className="w-12 h-10 object-cover rounded-lg shrink-0 border border-slate-200 dark:border-slate-700"
                                fallback={<ImageIcon aria-label="Chưa có ảnh phối cảnh" className="w-12 h-10 text-slate-400 shrink-0" />}
                              />
                              <div className="min-w-0">
                                <p className="font-bold text-slate-900 dark:text-white truncate group-hover:text-amber-600 dark:group-hover:text-amber-400 transition-colors">
                                  {p.name}
                                </p>
                                <span className="font-mono text-[10px] text-slate-400">
                                  {p.code}
                                </span>
                              </div>
                            </div>
                          </td>
                          <td className="py-3 px-4 text-slate-600 dark:text-slate-300">
                            <p className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                              {p.customer_name || 'Chưa có thông tin'}
                            </p>
                            <p className="text-[10px] text-slate-400 truncate">
                              {p.site_address || 'Chưa có địa chỉ'}
                            </p>
                          </td>
                          <td className="py-3 px-4">
                            <span className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${statusBadge}`}>
                              {statusLabel}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-slate-600 dark:text-slate-300">
                            {p.lead_architect_name || 'Chưa phân công'}
                          </td>
                          <td className="py-3 px-4 font-bold text-amber-600 dark:text-amber-400">
                            {budgetStr}
                          </td>
                          <td className="py-3 px-4 text-right">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleSelectProject(p.id);
                              }}
                              className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-amber-600 dark:bg-slate-800 dark:hover:bg-amber-600 text-slate-700 hover:text-white dark:text-slate-300 dark:hover:text-white font-bold text-xs inline-flex items-center gap-1 transition-colors cursor-pointer"
                            >
                              <span>Vào Studio</span>
                              <ArrowRight className="w-3 h-3" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Hub Pagination Bar */}
          {!catalogue.error && !projectsLoading && totalHubProjects > 0 && (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 px-4 py-3 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs shadow-2xs">
              <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2.5 text-slate-500 dark:text-slate-400">
                <span>
                  Hiển thị{' '}
                  <strong className="font-semibold text-slate-800 dark:text-slate-200">
                    {hubStartIndex + 1}–{hubEndIndex}
                  </strong>{' '}
                  / <strong className="font-semibold text-slate-800 dark:text-slate-200">{totalHubProjects}</strong> dự án
                </span>
                <label className="inline-flex items-center gap-1.5">
                  <span>Mỗi trang:</span>
                  <select
                    aria-label="Số dự án mỗi trang"
                    value={hubPageSize}
                    onChange={(e) => {
                      setHubPageSize(Number(e.target.value));
                      setHubPage(1);
                    }}
                    className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 focus:outline-hidden cursor-pointer"
                  >
                    <option value={6}>6</option>
                    <option value={9}>9</option>
                    <option value={18}>18</option>
                    <option value={30}>30</option>
                  </select>
                </label>
              </div>

              {totalHubPages > 1 && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={safeHubPage <= 1}
                    onClick={() => {
                      setHubPage((prev) => Math.max(1, prev - 1));
                      if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>Trước</span>
                  </button>
                  <span className="px-2.5 py-1 font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap">
                    Trang {safeHubPage} / {totalHubPages}
                  </span>
                  <button
                    type="button"
                    disabled={safeHubPage >= totalHubPages}
                    onClick={() => {
                      setHubPage((prev) => Math.min(totalHubPages, prev + 1));
                      if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                  >
                    <span>Sau</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        /* ─── 01. DESIGN STUDIO WORKSPACE (PROJECT SPECIFIC VIEW) ─── */
        <>
          {/* ─── Top Header: Breadcrumbs & Search / User Bar ─── */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200/60 dark:border-slate-800/60">
            {/* Breadcrumb with Back to Hub button */}
            <div className="flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
              <button
                type="button"
                onClick={handleReturnToHub}
                className="hover:text-amber-600 dark:hover:text-amber-400 transition-colors flex items-center gap-1 font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
                title="Quay lại danh sách dự án (Gallery / List)"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Danh sách dự án</span>
              </button>
              <span className="text-slate-400">›</span>
              <span className="font-semibold text-slate-800 dark:text-slate-200">
                {data.project.name} ({data.project.code})
              </span>
            </div>

            {/* Search, Notifications & User */}
            <div className="flex items-center justify-end gap-3 w-full sm:w-auto">
              {/* Search Box */}
              <div className="relative hidden md:block">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Tìm kiếm... (Ctrl + K)"
                  readOnly
                  className="w-56 pl-8 pr-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300 placeholder:text-slate-400 focus:outline-none cursor-pointer shadow-2xs"
                />
              </div>

              {/* Top user profile & notifications */}
              <InteriorUserBar />
            </div>
          </div>

          {/* ─── Project Title & Action Buttons Row (Interactive Project Switcher!) ─── */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            {/* Title, Switcher Dropdown & Status Badge */}
            <div className="flex flex-wrap items-center gap-3 min-w-0">
              <div className="relative inline-block max-w-full" ref={dropdownRef}>
                <button
                  type="button"
                  onClick={() => setShowProjectDropdown((prev) => !prev)}
                  className="flex items-center gap-2.5 px-3.5 py-2 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/80 rounded-2xl text-slate-900 dark:text-white border border-slate-200/90 dark:border-slate-800 shadow-xs transition-all cursor-pointer group max-w-full"
                  title="Bấm để chọn chuyển đổi sang dự án khác"
                >
                  <Building className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0" />
                  <div className="text-left min-w-0">
                    <span className="block text-[10px] uppercase font-bold tracking-wider text-slate-400">
                      Dự án thiết kế
                    </span>
                    <span className="text-lg sm:text-xl font-extrabold tracking-tight truncate max-w-[200px] sm:max-w-[420px] block leading-tight">
                      {data.project.name}
                    </span>
                  </div>
                  <ChevronDown className={`w-4 h-4 text-slate-400 group-hover:text-slate-600 dark:group-hover:text-slate-200 transition-transform duration-200 shrink-0 ${showProjectDropdown ? 'rotate-180' : ''}`} />
                </button>

                {showProjectDropdown && (
                  <div className="interior-project-selector-menu absolute top-full left-0 mt-2 w-[min(20rem,calc(100vw-2rem))] sm:w-96 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl z-50 overflow-hidden animate-in fade-in slide-in-from-top-1">
                    <div className="p-3 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800">
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          placeholder="Tìm kiếm dự án..."
                          value={switcherSearch}
                          onChange={(e) => setSwitcherSearch(e.target.value)}
                          className="interior-project-selector-search w-full pl-8 pr-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-800 dark:text-slate-200 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-amber-500"
                          autoFocus
                        />
                      </div>
                    </div>

                    <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/60 p-1">
                      {filteredSwitcherProjects.map((p) => {
                        const isCurrent = p.id === selectedProjectId;
                        return (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => handleSelectProject(p.id)}
                            className={`w-full text-left px-3 py-2.5 rounded-xl transition-colors flex items-center justify-between gap-2 cursor-pointer ${
                              isCurrent
                                ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 font-bold'
                                : 'hover:bg-slate-50 dark:hover:bg-slate-800/60 text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            <div className="min-w-0 flex-1">
                              <p className="text-xs truncate font-semibold text-slate-900 dark:text-white">
                                {p.name}
                              </p>
                              <p className="text-[10px] text-slate-400 mt-0.5 truncate">
                                {p.code} • {p.customer_name || 'Chưa có thông tin'} • {formatDesignBudget(p.estimated_budget)}
                              </p>
                            </div>
                            {isCurrent && (
                              <Check className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                            )}
                          </button>
                        );
                      })}
                    </div>

                    <div className="p-2.5 bg-slate-50 dark:bg-slate-800/60 border-t border-slate-200 dark:border-slate-800">
                      <button
                        type="button"
                        onClick={handleReturnToHub}
                        className="w-full py-2 px-3 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 text-xs font-bold transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <LayoutGrid className="w-3.5 h-3.5 text-amber-500" />
                        <span>Xem tất cả dự án (Gallery / List)</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <span className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-semibold border ${data.project.statusBadgeClass}`}>
                {data.project.statusLabel}
              </span>
            </div>

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Primary Upload 2D / 3D Gateway */}
          <button
            type="button"
            disabled={!canEditAssets || isUploading || isTogglingLock}
            onClick={() => {
              if (activeViewerTab === 'technical') {
                setShowUpload2DModal(true);
              } else if (activeViewerTab === 'documents') {
                setShowUploadDocModal(true);
              } else {
                setShowUpload3DModal(true);
              }
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold shadow-sm hover:shadow transition-all"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>+ Tải lên thiết kế (2D / 3D)</span>
          </button>

          <button type="button" disabled={!hasCurrentDetail || isUploading || isTogglingLock} onClick={handleNewDraft} className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold">Tạo revision nháp mới</button>
          {/* So sánh phiên bản */}
          <button
            type="button"
            onClick={() => setShowCompareModal(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 shadow-2xs transition-all"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-slate-500" />
            <span>So sánh phiên bản</span>
          </button>

          {/* Lịch sử */}
          <button
            type="button"
            onClick={() => setShowHistoryModal(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 shadow-2xs transition-all"
          >
            <History className="w-3.5 h-3.5 text-slate-500" />
            <span>Lịch sử</span>
          </button>

          {/* Lập BOQ / Dự toán */}
          <button
            type="button"
            onClick={() => setShowBoqModal(true)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#0f4c3a] hover:bg-[#0c3c2e] text-white text-xs font-semibold shadow-sm hover:shadow transition-all"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>Lập BOQ / Dự toán</span>
            <ChevronDown className="w-3.5 h-3.5 ml-0.5 opacity-80" />
          </button>
        </div>
      </div>

      {/* ─── Lifecycle Sub-navigation Tabs ─── */}
      <div className="border-b border-slate-200/80 dark:border-slate-800 flex items-center gap-6 overflow-x-auto text-xs font-semibold">
        {data.subTabs.map((tab) => (
          <Link
            key={tab.key}
            href={selectedProjectId ? `${tab.href}?projectId=${encodeURIComponent(selectedProjectId)}` : tab.href}
            className={`pb-3 border-b-2 whitespace-nowrap transition-colors ${
              tab.isActive
                ? 'border-[#0f4c3a] text-[#0f4c3a] dark:border-emerald-400 dark:text-emerald-400 font-bold'
                : 'border-transparent text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
            }`}
          >
            {tab.label}
          </Link>
        ))}
      </div>

      <div role="status" className="rounded-xl border border-slate-200 p-3 text-xs">
        {data.revisionView === 'revision' ? `Đang xem revision R${data.assetRevisionNumber ?? '—'}.0 — ${designRevisionLabel(data.assetRevisionStatus ?? null)}` : `Hồ sơ vận hành: ${data.assetRevisionNumber ? `R${data.assetRevisionNumber}.0` : 'Chưa có revision'}. Trạng thái phía trên theo revision mới nhất.`}
        {!canEditAssets && <span> Chọn revision nháp trong Lịch sử để chỉnh sửa.</span>}
      </div>
      {/* ─── Approved Design Lock &amp; Version Info Strip ─── */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left Card: Version Information */}
        <div className="lg:col-span-8 bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-5 border border-slate-200/80 dark:border-slate-800/80 shadow-2xs flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 flex items-center justify-center text-emerald-600 dark:text-emerald-400 shrink-0">
              <Layers className="w-5 h-5" />
            </div>
            <div>
              <div className="text-[11px] font-medium text-slate-400 dark:text-slate-400">
                Phiên bản thiết kế
              </div>
              <div className="flex items-center gap-2 mt-0.5">
                <span className="text-xl font-extrabold text-slate-900 dark:text-white">
                  {data.versionLock?.versionNumber || 'R1.0'}
                </span>
                <span className="inline-flex px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300">
                  {data.versionLock?.statusLabel || 'Đã duyệt'}
                </span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200 dark:bg-amber-950/40 dark:text-amber-300">
                  <Lock className="w-2.5 h-2.5" />
                  {data.versionLock?.lockLabel || (data.versionLock?.isLocked ? 'Đã khóa' : 'Chưa khóa')}
                </span>
              </div>
            </div>
          </div>

          <div className="hidden sm:block h-10 w-px bg-slate-200/80 dark:bg-slate-800" />

          {/* Ngày duyệt */}
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-slate-50 dark:bg-slate-800 flex items-center justify-center text-slate-500">
              <Calendar className="w-4 h-4" />
            </div>
            <div>
              <div className="text-[10px] font-medium text-slate-400">Ngày duyệt</div>
              <div className="text-xs font-bold text-slate-800 dark:text-slate-200">
                {data.versionLock?.approvalDateFormatted || '—'}
              </div>
            </div>
          </div>

          <div className="hidden sm:block h-10 w-px bg-slate-200/80 dark:bg-slate-800" />

          {/* Người duyệt */}
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-slate-50 dark:bg-slate-800 flex items-center justify-center text-slate-500">
              <User className="w-4 h-4" />
            </div>
            <div>
              <div className="text-[10px] font-medium text-slate-400">Người duyệt</div>
              <div className="text-xs font-bold text-slate-800 dark:text-slate-200">
                {/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(data.versionLock?.approvedBy || '')
                  ? (data.project?.clientName || 'KTS. Trưởng (Thiết kế)')
                  : (data.versionLock?.approvedBy || 'Chưa ghi nhận')}
              </div>
            </div>
          </div>

          <div className="hidden md:block h-10 w-px bg-slate-200/80 dark:bg-slate-800" />

          {/* Mô tả */}
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-slate-50 dark:bg-slate-800 flex items-center justify-center text-slate-500">
              <FileText className="w-4 h-4" />
            </div>
            <div>
              <div className="text-[10px] font-medium text-slate-400">Mô tả</div>
              <div className="text-xs font-bold text-slate-800 dark:text-slate-200">
                {data.versionLock?.description || 'Phiên bản thiết kế chính thức'}
              </div>
            </div>
          </div>
        </div>

        {/* Right Card: Approved Design Lock Status &amp; Revision Approval */}
        <div className="lg:col-span-4 bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-5 border border-slate-200/80 dark:border-slate-800/80 shadow-2xs flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-emerald-500 text-white flex items-center justify-center shrink-0 shadow-sm">
              <Check className="w-5 h-5 stroke-[3]" />
            </div>
            <div>
              <div className="text-xs font-bold text-slate-900 dark:text-white">
                {data.versionLock?.lockBannerTitle || 'Approved Design Lock'}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                {data.versionLock?.lockBannerSubtitle || 'Đã khóa thiết kế, chỉ cho phép tạo phiên bản mới'}
              </div>
            </div>
          </div>

          {/* Action button */}
          <button
            type="button"
            onClick={handleToggleLock}
            disabled={isUploading || drawingLoadStatus !== 'loaded' || data.assetRevisionId !== data.versionLock.versionId || isTogglingLock || !data.versionLock?.versionId || !['draft', 'review'].includes(data.versionLock.status)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 transition-colors shrink-0 shadow-2xs"
          >
            {data.versionLock?.isLocked ? (
              <>
                <Lock className="w-3.5 h-3.5 text-emerald-600" />
                <span>Đã duyệt &amp; khóa</span>
              </>
            ) : !data.versionLock?.versionId ? (
              <span>Chưa có revision</span>
            ) : !['draft', 'review'].includes(data.versionLock.status) ? (
              <span>Không thể duyệt</span>
            ) : (
              <>
                <Lock className="w-3.5 h-3.5 text-amber-600" />
                <span>Duyệt &amp; kích hoạt</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* ─── Main Content Grid: Left 3D Showcase &amp; Right Materials ─── */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left Column: 3D Perspective Viewer &amp; Blueprint Canvas (Col 8/9) */}
        <div className="lg:col-span-8 bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-5 border border-slate-200/80 dark:border-slate-800/80 shadow-2xs flex flex-col justify-between space-y-4">
          {/* Viewer Tabs Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
            {/* View Switchers */}
            <div className="flex items-center gap-1 sm:gap-2">
              <button
                type="button"
                onClick={() => setActiveViewerTab('3d')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
                  activeViewerTab === '3d'
                    ? 'bg-emerald-50 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 font-bold'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <Layers className="w-3.5 h-3.5 text-emerald-600" />
                <span>Phối cảnh 3D ({data.visuals.length})</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveViewerTab('technical')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
                  activeViewerTab === 'technical'
                    ? 'bg-emerald-50 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 font-bold'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <Ruler className="w-3.5 h-3.5" />
                <span>Bản vẽ kỹ thuật ({data.technicalDrawings.length})</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveViewerTab('documents')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
                  activeViewerTab === 'documents'
                    ? 'bg-emerald-50 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 font-bold'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>Tài liệu liên quan ({data.relatedDocuments.length})</span>
              </button>
            </div>

            {/* Contextual Upload &amp; Fullscreen action buttons */}
            <div className="flex items-center gap-2">
              {activeViewerTab === '3d' && (
                <button
                  type="button"
                  disabled={!canEditAssets || isUploading || isTogglingLock}
                  onClick={() => setShowUpload3DModal(true)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs font-bold text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 transition-colors shadow-2xs"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>+ Thêm phối cảnh 3D</span>
                </button>
              )}

              {activeViewerTab === 'technical' && (
                <button
                  type="button"
                  disabled={!canEditAssets || isUploading || isTogglingLock}
                onClick={() => setShowUpload2DModal(true)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs font-bold text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 transition-colors shadow-2xs"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>+ Tải lên bản vẽ CAD/DWG</span>
                </button>
              )}

              {activeViewerTab === 'documents' && (
                <button
                  type="button"
                  disabled={!canEditAssets || isUploading || isTogglingLock}
                onClick={() => setShowUploadDocModal(true)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs font-bold text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 transition-colors shadow-2xs"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>+ Tải lên tài liệu</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setShowFullscreenModal(true)}
                disabled={!activeVisual}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white transition-colors ml-1"
              >
                <Maximize2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Xem toàn màn hình</span>
              </button>
            </div>
          </div>

          {/* Active Canvas Body */}
          {activeViewerTab === '3d' && (
            <div className="space-y-4 flex-1 flex flex-col justify-between">
              {/* Main Large Visualizer */}
              {activeVisual ? (
                <div
                  className="relative w-full aspect-16/10 rounded-2xl overflow-hidden bg-slate-900 shadow-inner group cursor-pointer"
                  onClick={() => setShowFullscreenModal(true)}
                >
                  <img
                    src={activeVisual.imageUrl}
                    alt={activeVisual.title}
                    className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-[1.02]"
                  />

                  {/* Subtle gradient vignette */}
                  <div className="absolute inset-0 bg-gradient-to-t from-black/40 via-transparent to-transparent opacity-60" />

                  {/* Fullscreen hint — visible on hover */}
                  <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity duration-200 pointer-events-none">
                    <div className="flex items-center gap-2 bg-black/60 backdrop-blur-sm text-white text-xs font-semibold px-3 py-1.5 rounded-full shadow-lg">
                      <Maximize2 className="w-3.5 h-3.5" />
                      <span>Click để xem toàn màn hình</span>
                    </div>
                  </div>

                  {/* Bottom Overlay Label */}
                  <div className="absolute bottom-3 left-4 right-4 flex items-center justify-between text-white text-xs">
                    <div className="flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full bg-emerald-400 inline-block animate-pulse" />
                      <span className="font-bold drop-shadow">{activeVisual.title}</span>
                      <span className="text-[11px] text-slate-200 opacity-90 drop-shadow">
                        ({activeVisual.roomZone})
                      </span>
                    </div>
                    <span className="hidden sm:inline-block text-[10px] font-mono bg-black/50 backdrop-blur-md px-2 py-0.5 rounded text-slate-300">
                      {activeVisual.resolution}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="relative w-full aspect-16/10 rounded-2xl overflow-hidden bg-slate-100 dark:bg-slate-800 shadow-inner flex items-center justify-center px-6 text-center text-sm text-slate-500 dark:text-slate-400">
                  {drawingLoadStatus === 'loading'
                    ? 'Đang tải dữ liệu thiết kế…'
                    : drawingLoadStatus === 'unavailable'
                    ? 'Không tải được dữ liệu thiết kế. Vui lòng thử lại.'
                    : 'Chưa có phối cảnh thiết kế được lưu cho dự án này.'}
                </div>
              )}

              {/* Gallery Thumbnails Carousel Strip */}
              <div className="grid grid-cols-5 gap-3 pt-1">
                {data.visuals.slice(0, 4).map((visual) => (
                  <button
                    key={visual.id}
                    type="button"
                    onClick={() => setSelectedVisualId(visual.id)}
                    className={`relative aspect-16/10 rounded-xl overflow-hidden transition-all duration-200 ${
                      selectedVisualId === visual.id
                        ? 'ring-2 ring-[#0f4c3a] ring-offset-2 dark:ring-offset-slate-900 scale-[1.02] shadow-sm'
                        : 'opacity-75 hover:opacity-100 hover:scale-[1.01]'
                    }`}
                  >
                    <img
                      src={visual.thumbnailUrl}
                      alt={visual.title}
                      className="w-full h-full object-cover"
                    />
                  </button>
                ))}

                {/* 5th slot: Either +N more button, or direct + Thêm phối cảnh tile */}
                {data.visuals.length > 4 ? (
                  <button
                    type="button"
                    onClick={() => setShowFullscreenModal(true)}
                    className="relative aspect-16/10 rounded-xl overflow-hidden bg-slate-700 hover:bg-slate-600 transition-all duration-200 flex items-center justify-center text-white"
                  >
                    <img
                      src={data.visuals[4]?.thumbnailUrl || data.visuals[0].thumbnailUrl}
                      alt="Xem thêm góc nhìn"
                      className="w-full h-full object-cover opacity-40"
                    />
                    <div className="absolute inset-0 flex items-center justify-center font-extrabold text-base sm:text-lg">
                      +{data.visuals.length - 4}
                    </div>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!canEditAssets || isUploading || isTogglingLock}
                  onClick={() => setShowUpload3DModal(true)}
                    className="relative aspect-16/10 rounded-xl border-2 border-dashed border-slate-300 dark:border-slate-700 hover:border-emerald-500 hover:bg-emerald-50/50 dark:hover:bg-emerald-950/20 transition-all flex flex-col items-center justify-center text-slate-400 hover:text-emerald-700 gap-0.5"
                  >
                    <Plus className="w-4 h-4" />
                    <span className="text-[10px] font-bold">+ Thêm góc</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Technical Drawings Tab View */}
          {activeViewerTab === 'technical' && (
            <div className="space-y-3 flex-1">
              {/* Quick Action Dropzone Banner */}
              <div
                className="p-3.5 rounded-xl border-2 border-dashed border-emerald-300 dark:border-emerald-800 bg-emerald-50/40 dark:bg-emerald-950/20 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 cursor-pointer flex items-center justify-between gap-3 transition-colors group"
              >
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl bg-emerald-100 dark:bg-emerald-900 text-emerald-800 dark:text-emerald-300 flex items-center justify-center shrink-0">
                    <Upload className="w-4 h-4 group-hover:scale-110 transition-transform" />
                  </div>
                  <div>
                    <div className="text-xs font-bold text-slate-900 dark:text-white">
                      Đưa bản vẽ kỹ thuật 2D mới vào hệ thống (Cloudflare R2)
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      Hỗ trợ tệp định dạng .DWG, .DXF, .PDF (AutoCAD, Revit, bổ chi tiết gỗ)
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={!canEditAssets || isUploading || isTogglingLock}
                  onClick={() => setShowUpload2DModal(true)}
                  className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold shrink-0 transition-colors"
                >
                  + Tải lên ngay
                </button>
              </div>

              <div className="text-xs font-semibold text-slate-500 pt-1">
                Danh mục hồ sơ bản vẽ kỹ thuật kiến trúc, bổ đồ gỗ &amp; MEP:
              </div>

              {data.technicalDrawings.length === 0 && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 px-4 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                  {drawingLoadStatus === 'loading'
                    ? 'Đang tải trạng thái bản vẽ…'
                    : drawingLoadStatus === 'unavailable'
                    ? 'Không tải được dữ liệu bản vẽ. Vui lòng thử lại.'
                    : 'Chưa có tệp bản vẽ kỹ thuật được đính kèm cho revision này.'}
                </div>
              )}

              {data.technicalDrawings.map((dwg) => {
                const hasFile = dwg.hasFile !== false && Boolean(dwg.fileUrl);
                return (
                  <div
                    key={dwg.id}
                    className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-3 hover:border-slate-300 transition-colors"
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-xl bg-blue-50 dark:bg-blue-950/50 flex items-center justify-center text-blue-600 dark:text-blue-400 font-bold text-xs shrink-0">
                        {dwg.fileType}
                      </div>
                      <div>
                        <div className="text-xs font-bold text-slate-900 dark:text-white">
                          {dwg.title}
                        </div>
                        <div className="text-[11px] text-slate-400 font-mono mt-0.5">
                          {dwg.drawingCode} · {dwg.author} · {hasFile ? dwg.fileSize : 'Chưa có tệp'}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className={`inline-flex px-2 py-0.5 rounded-md text-[10px] font-bold border ${hasFile ? dwg.statusBadgeClass : 'bg-amber-50 text-amber-700 border-amber-200'}`}>
                        {hasFile ? dwg.statusLabel : 'Chờ nộp tệp'}
                      </span>
                      {hasFile ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setSelectedDrawingForView(dwg)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 text-xs font-semibold transition-colors"
                            title="Xem thông tin chi tiết tệp bản vẽ"
                          >
                            <FileCode className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                            <span>Chi tiết</span>
                          </button>
                          {dwg.downloadUrl && (
                            <a
                              href={dwg.downloadUrl}
                              download={dwg.drawingCode ? `${dwg.drawingCode}.dwg` : true}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold transition-colors shadow-2xs"
                              title={`Tải tệp ${dwg.fileType} (${dwg.fileSize}) về máy tính`}
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>Tải về</span>
                            </a>
                          )}
                        </div>
                      ) : (
                        <button
                          type="button"
                  disabled={!canEditAssets || isUploading || isTogglingLock}
                onClick={() => setShowUpload2DModal(true)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs font-bold text-amber-800 dark:text-amber-300 hover:bg-amber-100 transition-colors shadow-2xs"
                          title="Tải lên tệp bản vẽ"
                        >
                          <Upload className="w-3.5 h-3.5" />
                          <span>Nộp tệp</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Related Documents Tab View */}
          {activeViewerTab === 'documents' && (
            <div className="space-y-3 flex-1">
              {/* Quick Action Dropzone Banner */}
              <div
                className="p-3.5 rounded-xl border-2 border-dashed border-amber-300 dark:border-amber-800 bg-amber-50/40 dark:bg-amber-950/20 hover:bg-amber-50 dark:hover:bg-amber-950/40 cursor-pointer flex items-center justify-between gap-3 transition-colors group"
              >
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl bg-amber-100 dark:bg-amber-900 text-amber-800 dark:text-amber-300 flex items-center justify-center shrink-0">
                    <Upload className="w-4 h-4 group-hover:scale-110 transition-transform" />
                  </div>
                  <div>
                    <div className="text-xs font-bold text-slate-900 dark:text-white">
                      Tải lên tài liệu kỹ thuật &amp; biên bản nghiệm thu
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      Chỉ dẫn thi công gỗ óc chó, biên bản nghiệm thu ý tưởng, moodboard
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={!canEditAssets || isUploading || isTogglingLock}
                  onClick={() => setShowUploadDocModal(true)}
                  className="px-3 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-xs font-bold shrink-0 transition-colors"
                >
                  + Tải lên tài liệu
                </button>
              </div>

              <div className="text-xs font-semibold text-slate-500 pt-1">
                Hồ sơ chỉ dẫn thi công, biên bản nghiệm thu &amp; moodboard:
              </div>

              {data.relatedDocuments.map((doc) => {
                const hasFile = doc.hasFile !== false && Boolean(doc.fileUrl);
                return (
                  <div
                    key={doc.id}
                    className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-3 hover:border-slate-300 transition-colors"
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-xl bg-amber-50 dark:bg-amber-950/50 flex items-center justify-center text-amber-600 dark:text-amber-400 font-bold text-xs shrink-0">
                        {doc.fileType}
                      </div>
                      <div>
                        <div className="text-xs font-bold text-slate-900 dark:text-white">
                          {doc.title}
                        </div>
                        <div className="text-[11px] text-slate-400 font-mono mt-0.5">
                          {doc.documentCategory} · {doc.author} · {hasFile ? doc.fileSize : 'Chưa có tệp'}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className={`inline-flex px-2 py-0.5 rounded-md text-[10px] font-bold border ${hasFile ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-amber-50 text-amber-700 border-amber-200'}`}>
                        {hasFile ? (data.assetRevisionStatus === 'approved' ? 'Revision đã duyệt' : 'Đã có tệp') : 'Chưa có tệp'}
                      </span>
                      {hasFile ? (
                        <button
                          type="button"
                          onClick={() => setSelectedDocForView(doc)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs font-bold text-amber-800 dark:text-amber-300 hover:bg-amber-100 transition-colors shadow-2xs"
                          title="Xem tài liệu kỹ thuật"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>Xem</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                  disabled={!canEditAssets || isUploading || isTogglingLock}
                onClick={() => setShowUploadDocModal(true)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs font-bold text-amber-800 dark:text-amber-300 hover:bg-amber-100 transition-colors shadow-2xs"
                          title="Tải lên tài liệu"
                        >
                          <Upload className="w-3.5 h-3.5" />
                          <span>Nộp tệp</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right Column: Materials &amp; Specifications (Col 4/3) */}
        <div className="lg:col-span-4 bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-5 border border-slate-200/80 dark:border-slate-800/80 shadow-2xs flex flex-col justify-between space-y-4">
          <div>
            {/* Header */}
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <Box className="w-4 h-4 text-slate-700 dark:text-slate-300" />
                <h2 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
                  Danh sách vật liệu
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowAllMaterialsModal(true)}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 hover:text-emerald-800 dark:text-emerald-400 transition-colors"
              >
                <span>Xem tất cả</span>
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>

            <p className="text-xs text-slate-500">{data.assetRevisionNumber ? `${data.revisionView === 'revision' ? 'Hồ sơ revision' : 'Hồ sơ vận hành'} R${data.assetRevisionNumber}.0` : 'Chưa có revision'}</p>
            {data.materials.length === 0 && <p className="text-xs text-slate-500 py-3">Chưa có vật liệu trong revision này.</p>}
            {/* Materials of the operating revision */}
            <div className="space-y-3 pt-3">
              {data.materials.map((material) => (
                <div
                  key={material.id}
                  className="p-3 rounded-xl bg-slate-50/70 dark:bg-slate-800/40 border border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 transition-colors"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <ResilientImage
                        src={material.thumbnailImage}
                        alt={material.name}
                        className="w-10 h-10 rounded-lg object-cover border border-slate-200/80 dark:border-slate-700 shrink-0"
                        fallback={<ImageIcon aria-label={material.imageAvailability === 'unavailable' ? 'Ảnh vật liệu chưa khả dụng' : 'Chưa có ảnh vật liệu'} className="w-10 h-10 text-slate-400 shrink-0" />}
                      />
                      <div>
                        <div className="text-xs font-bold text-slate-900 dark:text-white">
                          {material.name}
                        </div>
                        <div className="text-[10px] text-slate-400 font-mono">
                          {material.code}
                        </div>
                      </div>
                    </div>

                    <span
                      className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold border shrink-0 ${material.statusBadgeClass}`}
                    >
                      {material.statusLabel}
                    </span>
                  </div>

                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-2 line-clamp-1">
                    {material.specification}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Bottom Green Material Audit Banner */}
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center gap-3">
            <div className="w-8 h-8 rounded-full bg-slate-200 text-slate-600 flex items-center justify-center shrink-0">
              <FileText className="w-4 h-4" />
            </div>
            <div>
              <div className="text-xs font-bold text-slate-800 dark:text-slate-200">
                {data.materialAudit.auditTitle}
              </div>
              <div className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                {data.materialAudit.auditSubtitle}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* ─── Modal 1: Fullscreen 3D Perspectives Lightbox ─── */}
      {showFullscreenModal && activeVisual && (
        <div className="fixed inset-0 z-50 bg-black/90 backdrop-blur-md flex flex-col justify-between p-4 sm:p-6 animate-in fade-in">
          {/* Header */}
          <div className="flex items-center justify-between text-white pb-3 border-b border-white/10">
            <div>
              <h3 className="text-sm sm:text-base font-bold">{activeVisual.title}</h3>
              <p className="text-xs text-slate-400">{activeVisual.roomZone} · {activeVisual.resolution}</p>
            </div>
            <button
              type="button"
              onClick={() => setShowFullscreenModal(false)}
              className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Main Large View */}
          <div className="flex-1 flex items-center justify-center p-2 sm:p-4">
            <img
              src={activeVisual.imageUrl}
              alt={activeVisual.title}
              className="max-h-[75vh] w-auto max-w-full rounded-xl object-contain shadow-2xl"
            />
          </div>

          {/* Thumbnail Picker in Fullscreen */}
          <div className="flex items-center justify-center gap-3 overflow-x-auto py-2">
            {data.visuals.map((visual) => (
              <button
                key={visual.id}
                type="button"
                onClick={() => setSelectedVisualId(visual.id)}
                className={`w-20 h-14 rounded-lg overflow-hidden shrink-0 transition-all ${
                  selectedVisualId === visual.id
                    ? 'ring-2 ring-emerald-400 scale-105'
                    : 'opacity-50 hover:opacity-100'
                }`}
              >
                <img
                  src={visual.thumbnailUrl}
                  alt={visual.title}
                  className="w-full h-full object-cover"
                />
              </button>
            ))}
          </div>
        </div>
      )}

      {/* ─── Modal 2: So sánh phiên bản thiết kế ─── */}
      {showCompareModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-2xl w-full p-6 border border-slate-200 dark:border-slate-800 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="w-4 h-4 text-emerald-600" />
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  So sánh phiên bản thiết kế (Design Revisions)
                </h3>
              </div>
              <button onClick={() => setShowCompareModal(false)} className="text-slate-400 hover:text-slate-600">
                <X className="w-4 h-4" />
              </button>
            </div>

            {revisionChoices}

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setShowCompareModal(false)}
                className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-200"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── Modal 3: Lập BOQ / Dự toán ─── */}
      {showBoqModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-lg w-full p-6 border border-slate-200 dark:border-slate-800 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Lập BOQ / Dự toán theo hồ sơ thiết kế
                </h3>
              </div>
              <button onClick={() => setShowBoqModal(false)} className="text-slate-400 hover:text-slate-600">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 text-xs text-emerald-900 dark:text-emerald-200">
              <div className="font-bold flex items-center gap-1.5 mb-1">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                Kiểm tra điều kiện lập BOQ tại phân hệ dự toán
              </div>
              <div>
                Dữ liệu và trạng thái revision được kiểm tra qua quy trình lập BOQ hiện có. Chưa có kết quả bóc tách hoặc phê duyệt mới từ thao tác này.
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setShowBoqModal(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 hover:bg-slate-50"
              >
                Hủy
              </button>
              <Link
                href={`/dashboard/interior/boq?projectId=${encodeURIComponent(data.project.id)}`}
                className="px-4 py-2 rounded-xl bg-[#0f4c3a] hover:bg-[#0c3c2e] text-white text-xs font-semibold"
              >
                Chuyển sang phân hệ BOQ →
              </Link>
            </div>
          </div>
        </div>
      )}

      {/* ─── Modal 4: Lịch sử phê duyệt ─── */}
      {showHistoryModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-lg w-full p-6 border border-slate-200 dark:border-slate-800 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <History className="w-4 h-4 text-slate-700 dark:text-slate-300" />
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Lịch sử phê duyệt thiết kế
                </h3>
              </div>
              <button onClick={() => setShowHistoryModal(false)} className="text-slate-400 hover:text-slate-600">
                <X className="w-4 h-4" />
              </button>
            </div>

            {revisionChoices}

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setShowHistoryModal(false)}
                className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-semibold text-slate-700 hover:bg-slate-200"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── Modal 5: Xem tất cả vật liệu ─── */}
      {showAllMaterialsModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-xl w-full p-6 border border-slate-200 dark:border-slate-800 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <Box className="w-4 h-4 text-emerald-600" />
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Toàn bộ vật liệu &amp; phụ kiện {data.assetRevisionNumber ? `(R${data.assetRevisionNumber}.0)` : ''}
                </h3>
              </div>
              <button onClick={() => setShowAllMaterialsModal(false)} className="text-slate-400 hover:text-slate-600">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 max-h-[60vh] overflow-y-auto">
              {data.materials.map((mat) => (
                <div
                  key={mat.id}
                  className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3">
                    <ResilientImage
                      src={mat.thumbnailImage}
                      alt={mat.name}
                      className="w-12 h-12 rounded-lg object-cover border shrink-0"
                      fallback={<ImageIcon aria-label={mat.imageAvailability === 'unavailable' ? 'Ảnh vật liệu chưa khả dụng' : 'Chưa có ảnh vật liệu'} className="w-12 h-12 text-slate-400 shrink-0" />}
                    />
                    <div>
                      <div className="text-xs font-bold text-slate-900 dark:text-white">{mat.name}</div>
                      <div className="text-[11px] font-mono text-slate-400">{mat.code} · Thương hiệu: {mat.brand}</div>
                      <div className="text-[11px] text-slate-500 mt-0.5">{mat.specification}</div>
                      <div className="text-[10px] text-slate-400 italic mt-0.5">Vị trí: {mat.usageArea}</div>
                    </div>
                  </div>
                  <span className={`px-2 py-0.5 rounded text-[10px] font-bold border shrink-0 ${mat.statusBadgeClass}`}>
                    {mat.statusLabel}
                  </span>
                </div>
              ))}
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setShowAllMaterialsModal(false)}
                className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-semibold text-slate-700 hover:bg-slate-200"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── Modal 6: Tải lên Phối cảnh 3D mới (Cloudflare R2 Direct) ─── */}
      {showUpload3DModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-xl w-full p-6 border border-slate-200 dark:border-slate-800 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <ImageIcon className="w-5 h-5 text-emerald-600" />
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    Tải lên Phối cảnh 3D mới
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Tệp lưu trong kho riêng tư; mỗi lần xem đều kiểm tra quyền dự án và revision.
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowUpload3DModal(false)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleUpload3D} className="space-y-4 text-xs">
              {/* File Dropzone */}
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  Tệp hình ảnh phối cảnh (JPG, PNG, WebP) *
                </label>
                <input
                  type="file"
                  aria-label="Tệp phối cảnh"
                  ref={fileInput3DRef}
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={(e) => handleFile3DChange(e.target.files?.[0] || null)}
                />
                <div
                  onClick={() => fileInput3DRef.current?.click()}
                  className={`border-2 border-dashed rounded-xl p-4 text-center cursor-pointer transition-colors ${
                    visualForm.file
                      ? 'border-emerald-500 bg-emerald-50/30'
                      : 'border-slate-300 hover:border-emerald-500 bg-slate-50 dark:bg-slate-800/40'
                  }`}
                >
                  {visualForm.previewUrl ? (
                    <div className="flex items-center gap-3">
                      <img
                        src={visualForm.previewUrl}
                        alt="Preview"
                        className="w-20 h-14 object-cover rounded-lg border shadow-xs shrink-0"
                      />
                      <div className="text-left flex-1 min-w-0">
                        <div className="font-bold text-slate-800 dark:text-slate-200 truncate">
                          {visualForm.file?.name}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {visualForm.file && (visualForm.file.size / (1024 * 1024)).toFixed(2)} MB · Bấm để đổi ảnh khác
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="py-3 flex flex-col items-center gap-1.5 text-slate-500">
                      <Upload className="w-6 h-6 text-emerald-600" />
                      <div className="font-semibold text-slate-700 dark:text-slate-300">
                        Kéo thả ảnh vào đây hoặc bấm để chọn tệp
                      </div>
                      <div className="text-[10px] text-slate-400">
                        JPG, PNG, WebP; tối đa 4 MiB mỗi tệp. Ảnh được chuẩn hóa để lưu riêng tư.
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Title &amp; Room Zone */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Tiêu đề phối cảnh *
                  </label>
                  <input
                    type="text"
                    required
                    value={visualForm.title}
                    onChange={(e) => setVisualForm({ ...visualForm, title: e.target.value })}
                    placeholder="VD: Phối cảnh Sofa &amp; Cửa sổ ban công"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Khu vực / Phòng *
                  </label>
                  <select
                    value={visualForm.roomZone}
                    onChange={(e) => setVisualForm({ ...visualForm, roomZone: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 focus:outline-none"
                  >
                    <option value="Phòng khách">Phòng khách</option>
                    <option value="Phòng ăn">Phòng ăn</option>
                    <option value="Phòng ngủ Master">Phòng ngủ Master</option>
                    <option value="Bếp & Đảo bếp">Bếp &amp; Đảo bếp</option>
                    <option value="Phòng làm việc">Phòng làm việc</option>
                    <option value="Phòng tắm">Phòng tắm</option>
                    <option value="Ban công sân vườn">Ban công sân vườn</option>
                  </select>
                </div>
              </div>

              {/* View Angle &amp; Resolution */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Tên góc nhìn chi tiết
                  </label>
                  <input
                    type="text"
                    value={visualForm.viewAngleName}
                    onChange={(e) => setVisualForm({ ...visualForm, viewAngleName: e.target.value })}
                    placeholder="VD: Góc nhìn chính diện bàn trà tròn"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Độ phân giải &amp; Công cụ render
                  </label>
                  <select
                    value={visualForm.resolution}
                    onChange={(e) => setVisualForm({ ...visualForm, resolution: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 focus:outline-none"
                  >
                    <option value="">Chưa ghi nhận</option>
                    <option value="4K Ultra-HD (3840x2160)">4K Ultra-HD (3840x2160)</option>
                    <option value="2K HD (2560x1440)">2K HD (2560x1440)</option>
                    <option value="Full HD (1920x1080)">Full HD (1920x1080)</option>
                  </select>
                </div>
              </div>

              {/* Author &amp; Primary Toggle */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Kiến trúc sư phụ trách
                  </label>
                  <input
                    type="text"
                    value={visualForm.authorName}
                    onChange={(e) => setVisualForm({ ...visualForm, authorName: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                  />
                </div>

                <div className="flex items-center gap-2 pt-4">
                  <input
                    type="checkbox"
                    id="isPrimaryCheckbox"
                    checked={visualForm.isPrimary}
                    onChange={(e) => setVisualForm({ ...visualForm, isPrimary: e.target.checked })}
                    className="w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500"
                  />
                  <label htmlFor="isPrimaryCheckbox" className="font-semibold text-slate-700 dark:text-slate-300 cursor-pointer">
                    Đặt làm góc nhìn chính (Primary View)
                  </label>
                </div>
              </div>

              {/* Submit Buttons */}
              <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowUpload3DModal(false)}
                  disabled={isUploading}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 hover:bg-slate-50 font-semibold"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={!canEditAssets || isUploading || isTogglingLock}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold transition-all shadow-sm disabled:opacity-50"
                >
                  {isUploading ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Đang lưu lên Cloudflare R2...</span>
                    </>
                  ) : (
                    <>
                      <Upload className="w-3.5 h-3.5" />
                      <span>Xác nhận tải lên &amp; Lưu</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ─── Modal 7: Tải lên Bản vẽ kỹ thuật 2D CAD (DWG / DXF / PDF) ─── */}
      {showUpload2DModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-xl w-full p-6 border border-slate-200 dark:border-slate-800 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <Ruler className="w-5 h-5 text-emerald-600" />
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    Tải lên Bản vẽ kỹ thuật 2D (CAD / DWG / PDF)
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Bản vẽ lưu riêng tư theo dự án và revision.
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowUpload2DModal(false)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleUpload2D} className="space-y-4 text-xs">
              {/* File Dropzone */}
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  Tệp bản vẽ kỹ thuật (.DWG, .DXF, .PDF) *
                </label>
                <input
                  type="file"
                  aria-label="Tệp bản vẽ"
                  ref={fileInput2DRef}
                  accept=".dwg,.dxf,.pdf"
                  className="hidden"
                  onChange={(e) => handleFile2DChange(e.target.files?.[0] || null)}
                />
                <div
                  onClick={() => fileInput2DRef.current?.click()}
                  className={`border-2 border-dashed rounded-xl p-4 text-center cursor-pointer transition-colors ${
                    drawingForm.file
                      ? 'border-emerald-500 bg-emerald-50/30'
                      : 'border-slate-300 hover:border-emerald-500 bg-slate-50 dark:bg-slate-800/40'
                  }`}
                >
                  {drawingForm.file ? (
                    <div className="flex items-center gap-3">
                      <div className="w-12 h-12 rounded-lg bg-blue-100 dark:bg-blue-900 text-blue-700 dark:text-blue-300 font-bold flex items-center justify-center shrink-0">
                        {drawingForm.fileType}
                      </div>
                      <div className="text-left flex-1 min-w-0">
                        <div className="font-bold text-slate-800 dark:text-slate-200 truncate">
                          {drawingForm.file.name}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {(drawingForm.file.size / (1024 * 1024)).toFixed(2)} MB · Bấm để đổi tệp khác
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="py-3 flex flex-col items-center gap-1.5 text-slate-500">
                      <HardDrive className="w-6 h-6 text-emerald-600" />
                      <div className="font-semibold text-slate-700 dark:text-slate-300">
                        Kéo thả tệp bản vẽ vào đây hoặc bấm để chọn tệp
                      </div>
                      <div className="text-[10px] text-slate-400">
                        DWG, DXF hoặc PDF; tối đa 4 MiB mỗi tệp.
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Title &amp; Drawing Code */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Tên bản vẽ kỹ thuật *
                  </label>
                  <input
                    type="text"
                    required
                    value={drawingForm.title}
                    onChange={(e) => setDrawingForm({ ...drawingForm, title: e.target.value })}
                    placeholder="VD: Mặt bằng chi tiết bổ đồ gỗ tủ áo Master"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Mã bản vẽ
                  </label>
                  <input
                    type="text"
                    value={drawingForm.drawingCode}
                    onChange={(e) => setDrawingForm({ ...drawingForm, drawingCode: e.target.value })}
                    placeholder="VD: REV 2 - DET-03"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                  />
                </div>
              </div>

              {/* File Type &amp; Author */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Định dạng file
                  </label>
                  <select
                    value={drawingForm.fileType}
                    onChange={(e) => setDrawingForm({ ...drawingForm, fileType: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 focus:outline-none"
                  >
                    <option value="DWG">DWG (AutoCAD Drawing)</option>
                    <option value="DXF">DXF (Drawing Exchange Format)</option>
                    <option value="PDF">PDF (Vector Blueprint)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Kỹ sư / KTS phụ trách
                  </label>
                  <input
                    type="text"
                    value={drawingForm.author}
                    onChange={(e) => setDrawingForm({ ...drawingForm, author: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 focus:outline-none"
                  />
                </div>
              </div>

              {/* Submit Buttons */}
              <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowUpload2DModal(false)}
                  disabled={isUploading}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 hover:bg-slate-50 font-semibold"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={!canEditAssets || isUploading || isTogglingLock}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold transition-all shadow-sm disabled:opacity-50"
                >
                  {isUploading ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Đang lưu bản vẽ lên Cloudflare R2...</span>
                    </>
                  ) : (
                    <>
                      <Upload className="w-3.5 h-3.5" />
                      <span>Lưu hồ sơ bản vẽ 2D</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ─── Modal 8: Tải lên Tài liệu kỹ thuật &amp; Biên bản ─── */}
      {showUploadDocModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-lg w-full p-6 border border-slate-200 dark:border-slate-800 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <FolderOpen className="w-5 h-5 text-amber-600" />
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    Tải lên Tài liệu kỹ thuật &amp; Biên bản
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Lưu trữ hồ sơ tài liệu trên Cloudflare R2: <code className="text-amber-700 font-bold">interior/docs/</code>
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowUploadDocModal(false)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleUploadDoc} className="space-y-4 text-xs">
              <p>PDF, DOC, DOCX hoặc ZIP; tối đa 4 MiB. Tài liệu được tải xuống dưới dạng tệp đính kèm.</p>
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  Tệp tài liệu (PDF, DOCX, ZIP) *
                </label>
                <input
                  type="file"
                  aria-label="Tệp tài liệu"
                  ref={fileInputDocRef}
                  accept=".pdf,.doc,.docx,.zip"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0] || null;
                    if (file && !validUploadFile(file, ['pdf','doc','docx','zip'])) { setDocForm(prev => ({ ...prev, file: null })); return; }
                    if (file) {
                      setDocForm((prev) => ({
                        ...prev,
                        file,
                        title: prev.title || file.name.replace(/\.[^/.]+$/, ''),
                      }));
                    }
                  }}
                />
                <div
                  onClick={() => fileInputDocRef.current?.click()}
                  className={`border-2 border-dashed rounded-xl p-4 text-center cursor-pointer transition-colors ${
                    docForm.file
                      ? 'border-amber-500 bg-amber-50/30'
                      : 'border-slate-300 hover:border-amber-500 bg-slate-50 dark:bg-slate-800/40'
                  }`}
                >
                  {docForm.file ? (
                    <div className="text-left">
                      <div className="font-bold text-slate-800 dark:text-slate-200">
                        {docForm.file.name}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {(docForm.file.size / (1024 * 1024)).toFixed(2)} MB · Bấm để đổi tệp
                      </div>
                    </div>
                  ) : (
                    <div className="py-2 flex flex-col items-center gap-1 text-slate-500">
                      <FileText className="w-5 h-5 text-amber-600" />
                      <span>Bấm để chọn tệp tài liệu</span>
                    </div>
                  )}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Tên tài liệu *
                </label>
                <input
                  type="text"
                  required
                  value={docForm.title}
                  onChange={(e) => setDocForm({ ...docForm, title: e.target.value })}
                  placeholder="VD: Biên bản nghiệm thu chỉ dẫn kỹ thuật"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Phân loại
                  </label>
                  <select
                    value={docForm.documentCategory}
                    onChange={(e) => setDocForm({ ...docForm, documentCategory: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 focus:outline-none"
                  >
                    <option value="Chỉ dẫn kỹ thuật">Chỉ dẫn kỹ thuật</option>
                    <option value="Biên bản phê duyệt">Biên bản phê duyệt</option>
                    <option value="Moodboard">Moodboard</option>
                    <option value="Hồ sơ nghiệm thu">Hồ sơ nghiệm thu</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Người lập
                  </label>
                  <input
                    type="text"
                    value={docForm.author}
                    onChange={(e) => setDocForm({ ...docForm, author: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowUploadDocModal(false)}
                  disabled={isUploading}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 hover:bg-slate-50 font-semibold"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={!canEditAssets || isUploading || isTogglingLock}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-700 hover:bg-amber-800 text-white font-bold transition-all shadow-sm disabled:opacity-50"
                >
                  {isUploading ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Đang lưu...</span>
                    </>
                  ) : (
                    <>
                      <Upload className="w-3.5 h-3.5" />
                      <span>Lưu tài liệu</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ─── Modal 8: Thông tin tệp CAD kỹ thuật & Tải về máy tính ─── */}
      {selectedDrawingForView && hasCurrentDetail && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6 animate-in fade-in">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-2xl w-full flex flex-col shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
            {/* Header */}
            <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-blue-600/10 text-blue-600 dark:text-blue-400 flex items-center justify-center font-bold text-sm shrink-0 border border-blue-500/20">
                  {selectedDrawingForView.fileType}
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-bold text-slate-900 dark:text-white">
                      {selectedDrawingForView.title}
                    </h3>
                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${selectedDrawingForView.statusBadgeClass}`}>
                      {selectedDrawingForView.statusLabel}
                    </span>
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 font-mono mt-0.5">
                    {selectedDrawingForView.drawingCode} · KTS: {selectedDrawingForView.author}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedDrawingForView(null)}
                className="p-2 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Body */}
            <div className="p-6 space-y-5">
              {/* File Specs Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-800">
                  <div className="text-[11px] text-slate-400">Định dạng tệp</div>
                  <div className="text-sm font-bold text-slate-900 dark:text-white mt-0.5">
                    {['DWG', 'DXF'].includes(selectedDrawingForView.fileType.toUpperCase())
                      ? `CAD (${selectedDrawingForView.fileType})`
                      : selectedDrawingForView.fileType}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-800">
                  <div className="text-[11px] text-slate-400">Dung lượng</div>
                  <div className="text-sm font-bold text-slate-900 dark:text-white mt-0.5">
                    {selectedDrawingForView.fileSize || 'Chưa ghi nhận'}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-800">
                  <div className="text-[11px] text-slate-400">Tỷ lệ bản vẽ</div>
                  <div className="text-sm font-bold text-slate-900 dark:text-white mt-0.5">
                    {selectedDrawingForView.scale || 'Chưa ghi nhận'}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-800">
                  <div className="text-[11px] text-slate-400">Số hiệu tờ</div>
                  <div className="text-sm font-bold text-slate-900 dark:text-white mt-0.5">
                    {selectedDrawingForView.sheetNumber || 'Chưa ghi nhận'}
                  </div>
                </div>
              </div>

              {/* Technical Notice */}
              <div className="p-4 rounded-xl bg-blue-50/60 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900 text-xs text-blue-900 dark:text-blue-300 space-y-2">
                <div className="flex items-center gap-2 font-bold">
                  <ShieldCheck className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                  <span>Tệp bản vẽ được lưu theo revision</span>
                </div>
                <p className="leading-relaxed text-slate-600 dark:text-slate-300 text-[11px]">
                  Định dạng tệp: <strong>{selectedDrawingForView.fileType}</strong>. Hãy mở hoặc tải tệp bằng ứng dụng tương thích với định dạng đã lưu.
                </p>
              </div>

              {/* Project & Approval Info */}
              <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2 text-xs">
                <div className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                  <span className="text-slate-400">Dự án công trình:</span>
                  <span className="font-semibold text-slate-900 dark:text-white">{data.project.name} ({data.project.code})</span>
                </div>
                <div className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                  <span className="text-slate-400">Chủ trì thiết kế:</span>
                  <span className="font-semibold text-slate-900 dark:text-white">{selectedDrawingForView.author}</span>
                </div>
                <div className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                  <span className="text-slate-400">Người phê duyệt:</span>
                  <span className={`font-semibold ${selectedDrawingForView.statusLabel === 'Đã duyệt' ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-600 dark:text-slate-300'}`}>
                    {selectedDrawingForView.statusLabel === 'Đã duyệt'
                      ? selectedDrawingForView.approvedBy || 'Chưa ghi nhận'
                      : selectedDrawingForView.statusLabel === 'Chưa xác định' ? 'Chưa xác định' : 'Chưa duyệt'}
                  </span>
                </div>
                <div className="flex justify-between py-1">
                  <span className="text-slate-400">Ngày ghi nhận tệp:</span>
                  <span className="font-semibold text-slate-900 dark:text-white">{selectedDrawingForView.updatedDateFormatted}</span>
                </div>
              </div>
            </div>

            {/* Footer Actions */}
            <div className="px-6 py-4 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between bg-slate-50 dark:bg-slate-900/60">
              <a
                href="https://viewer.autodesk.com/"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-xs text-blue-600 dark:text-blue-400 hover:underline font-semibold"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Xem bằng Autodesk Viewer</span>
              </a>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedDrawingForView(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                >
                  Đóng
                </button>
                {selectedDrawingForView.downloadUrl && (
                  <a
                    href={selectedDrawingForView.downloadUrl}
                    download={selectedDrawingForView.drawingCode && selectedDrawingForView.fileType !== 'Tệp'
                      ? `${selectedDrawingForView.drawingCode}.${selectedDrawingForView.fileType.toLowerCase()}`
                      : true}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold transition-colors shadow-sm"
                  >
                    <Download className="w-4 h-4" />
                    <span>Tải tệp {selectedDrawingForView.fileType}{selectedDrawingForView.fileSize ? ` (${selectedDrawingForView.fileSize})` : ''}</span>
                  </a>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ─── Modal 9: Xem tài liệu kỹ thuật & biên bản nghiệm thu (Document Viewer) ─── */}
      {selectedDocForView && hasCurrentDetail && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6 animate-in fade-in">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-3xl w-full max-h-[90vh] flex flex-col shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
            {/* Header */}
            <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-amber-50 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                  <FileText className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                    {selectedDocForView.title}
                  </h3>
                  <div className="text-xs text-slate-400 font-mono mt-0.5">
                    {selectedDocForView.documentCategory} · {selectedDocForView.author} · {selectedDocForView.fileSize}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedDocForView(null)}
                className="p-2 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Metadata only: document contents and signatures are not inferred. */}
            <div className="flex-1 overflow-auto p-6 space-y-4 text-sm text-slate-700 dark:text-slate-300">
              <p><strong>Dự án:</strong> {data.project.name} ({data.project.code})</p>
              <p><strong>Khách hàng:</strong> {data.project.clientName}</p>
              <p><strong>Người tải / tác giả:</strong> {selectedDocForView.author}</p>
              <p><strong>Ngày cập nhật:</strong> {selectedDocForView.updatedDateFormatted}</p>
              <p><strong>Revision:</strong> {designRevisionLabel(data.assetRevisionStatus ?? null)}</p>
              <p className="rounded-xl bg-slate-50 dark:bg-slate-800 p-4">
                Mở hoặc tải tệp gốc để xem nội dung. Trạng thái revision không xác nhận chữ ký, nghiệm thu hay tiêu chuẩn chất lượng của tài liệu.
              </p>
            </div>

            {/* Footer */}
            <div className="px-5 py-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between bg-slate-50 dark:bg-slate-900">
              <span className="text-xs text-slate-400">
                Tệp tài liệu được lưu trong revision thiết kế
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedDocForView(null)}
                  className="px-3.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Đóng
                </button>
                {selectedDocForView.downloadUrl && (
                  <a
                    href={selectedDocForView.downloadUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-xs font-bold transition-colors"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Tải PDF gốc</span>
                  </a>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
        </>
      )}
    </div>
  );
}

export default function InteriorDesignStudioPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#f8fafc] dark:bg-slate-950 flex items-center justify-center text-slate-400">
          <Loader2 className="w-8 h-8 animate-spin text-amber-500" />
        </div>
      }
    >
      <InteriorDesignStudioContent />
    </Suspense>
  );
}
