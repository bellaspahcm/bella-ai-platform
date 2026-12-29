'use client';

/**
 * Bella Interior OS — Bảng Chỉ Định Vật Liệu & Mẫu Thực Tế (Material Specification & Spec Lock)
 *
 * Implements the executive Material Specification dashboard matching the reference lifecycle:
 * - Breadcrumb & Project Header (Villa Sunrise Renovation INT-2024-001)
 * - Lifecycle Sub-navigation Tabs (Tổng quan, Thiết kế, Vật liệu [Active], BOQ & Dự toán, Sản xuất, Thi công, Báo cáo)
 * - Spec Lock Invariant Banner (R1.0 - Approved Spec Lock, 100% mẫu đã ký duyệt)
 * - 4 Summary KPI Cards (Tổng danh mục, Đã duyệt mẫu, Sẵn có nội địa, Đặt hàng nhập khẩu)
 * - Category Filter & Quick Search (Gỗ, Đá, Kim khí, Thiết bị, Chiếu sáng)
 * - Dual View: Material Sample Card Grid (ảnh vân mẫu trực quan) + Bảng Quy Cách Kỹ Thuật (Spec Table)
 * - Detail Modal: Xem phóng to chi tiết quy cách, CO/CQ, thương hiệu chỉ định
 *
 * @module src/app/dashboard/interior/materials/page
 */

import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import Link from 'next/link';
import { MaterialImage, MaterialImageField } from '@/products/bella-interior/components/MaterialImageField';
import { saveMaterialImage } from '@/products/bella-interior/lib/material-image-upload';
import InteriorUserBar from '@/components/interior/InteriorUserBar';
import {
  computeMaterialsKpiStats,
  inferMaterialSupplyType,
  supplyTypeLabel,
  type MaterialSupplyType,
} from '@/products/bella-interior/lib/material-spec-metadata';
import {
  Layers,
  Lock,
  Unlock,
  Search,
  ChevronDown,
  CheckCircle2,
  FileSpreadsheet,
  Download,
  Eye,
  X,
  Sparkles,
  ShieldCheck,
  Check,
  SlidersHorizontal,
  Plus,
  AlertCircle,
  Building,
} from 'lucide-react';

// ——— Types & Data Contracts ———

export type MaterialCategory = 'all' | 'wood' | 'stone' | 'hardware' | 'appliances' | 'lighting' | 'finishes';

export interface MaterialItem {
  id: string;
  code: string;
  name: string;
  brand: string;
  category: MaterialCategory;
  categoryLabel: string;
  specDetails: string;
  roomArea: string;
  status: 'locked' | 'approved' | 'in_stock' | 'procuring';
  statusLabel: string;
  statusBadgeClass: string;
  imageUrl: string;
  unit: string;
  standard: string;
  origin: string;
  supplyType?: MaterialSupplyType;
  approvedDate: string;
  approvedBy: string;
  sampleStatus: string;
}

// ─── API response shape ─────────────────────────────────────────────────────

const UUID_VALUE_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function formatApproverDisplay(value: string | null | undefined, fallback = 'Chưa ghi nhận'): string {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (!trimmed || UUID_VALUE_PATTERN.test(trimmed)) return fallback;
  return trimmed;
}

interface MaterialsApiResponse {
  success: boolean;
  materials: MaterialItem[];
  totalCount: number;
  approvedCount: number;
  domesticCount: number;
  importCount: number;
  revisionId?: string | null;
  approvedBy?: string | null;
  approvedAt?: string | null;
  revisionVersion?: number | null;
  revisionStatus?: string | null;
}

interface InteriorProjectItem {
  id: string;
  code: string;
  name: string;
  status?: string;
  customer_name?: string | null;
  client_name?: string | null;
  site_address?: string | null;
  estimated_budget?: number | string | null;
}

export default function InteriorMaterialsPage() {
  const [selectedCategory, setSelectedCategory] = useState<MaterialCategory>('all');
  const [supplyFilter, setSupplyFilter] = useState<'all' | MaterialSupplyType>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeView, setActiveView] = useState<'cards' | 'table'>('cards');
  const [activeModalItem, setActiveModalItem] = useState<MaterialItem | null>(null);

  // Project selection & switcher dropdown state (real projects from API)
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');
  const [projectOptions, setProjectOptions] = useState<InteriorProjectItem[]>([]);
  const [showProjectDropdown, setShowProjectDropdown] = useState<boolean>(false);
  const [projectSearchQuery, setProjectSearchQuery] = useState<string>('');
  const dropdownRef = useRef<HTMLDivElement>(null);

  // Modals for adding & importing
  const [showAddModal, setShowAddModal] = useState<boolean>(false);
  const [showImportModal, setShowImportModal] = useState<boolean>(false);
  const [revisionStatus, setRevisionStatus] = useState<string | null>(null);
  const [revisionVersion, setRevisionVersion] = useState<number | null>(null);
  const [materialsError, setMaterialsError] = useState<string | null>(null);
  const isUnlocked = revisionStatus === 'draft';
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [toastType, setToastType] = useState<'success' | 'info' | 'error'>('success');

  // Form state for adding new material item
  const [formItem, setFormItem] = useState({
    code: '',
    name: '',
    brand: '',
    category: 'wood' as MaterialCategory,
    categoryLabel: 'Gỗ & Bề mặt',
    specDetails: '',
    roomArea: '',
    unit: 'Tấm',
    standard: 'Tiêu chuẩn E1 / TCVN',
    supplyType: 'domestic' as MaterialSupplyType,
    origin: 'Việt Nam',
    approvedForUse: false,
  });

  const [newImageFile, setNewImageFile] = useState<File | null>(null);
  const [detailImageFile, setDetailImageFile] = useState<File | null>(null);
  const [createdMaterialId, setCreatedMaterialId] = useState<string | null>(null);
  const [isImageUploading, setIsImageUploading] = useState(false);
  const materialsRequest = useRef(0);
  const selectedProjectRef = useRef(selectedProjectId);
  useEffect(() => { selectedProjectRef.current = selectedProjectId; }, [selectedProjectId]);

  // State for Excel / CSV import text
  const [importText, setImportText] = useState<string>('');

  // Live data — loaded strictly from DB (no hardcoded mock fallback)
  const [materials, setMaterials] = useState<MaterialItem[]>([]);
  const [specLockApprovedBy, setSpecLockApprovedBy] = useState<string>('Chưa có người duyệt');
  const [isLoadingMaterials, setIsLoadingMaterials] = useState<boolean>(true);
  const [revisionId, setRevisionId] = useState<string | null>(null);
  const canEdit = isUnlocked && !isLoadingMaterials && !materialsError;

  // Fully dynamic KPI metrics calculated via canonical helper (always sums to 100%)
  const kpiStats = useMemo(() => {
    const base = computeMaterialsKpiStats(materials);
    const approved = materials.filter(item => item.sampleStatus === 'Hàng mẫu đạt kiểm định xưởng').length;
    return { ...base, approved, approvalPercent: base.total ? Math.round(approved * 100 / base.total) : 0 };
  }, [materials]);

  const showToast = (msg: string, type: 'success' | 'info' | 'error' = 'success') => {
    setToastMessage(msg);
    setToastType(type);
    setTimeout(() => setToastMessage(null), 4000);
  };

  // Load real projects from API (respecting ?projectId= query param if provided)
  useEffect(() => {
    let isMounted = true;
    async function loadProjects() {
      try {
        const res = await fetch('/api/interior/projects', { cache: 'no-store' });
        if (res.ok) {
          const json = await res.json();
          const items = Array.isArray(json.data?.projects) ? (json.data.projects as InteriorProjectItem[]) : [];
          if (isMounted && items.length > 0) {
            setProjectOptions(items);
            const urlProjectId = typeof window !== 'undefined'
              ? new URLSearchParams(window.location.search).get('projectId')
              : null;
            setSelectedProjectId((prev) => {
              if (prev && items.some((p) => p.id === prev)) return prev;
              if (urlProjectId && items.some((p) => p.id === urlProjectId)) return urlProjectId;
              return items[0].id;
            });
          } else if (isMounted) {
            setIsLoadingMaterials(false);
          }
        }
      } catch {
        if (isMounted) setIsLoadingMaterials(false);
      }
    }
    loadProjects();
    return () => { isMounted = false; };
  }, []);

  // Click outside to close project dropdown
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

  // Filter projects by search
  const filteredProjects = useMemo(() => {
    if (!projectSearchQuery.trim()) return projectOptions;
    const q = projectSearchQuery.toLowerCase();
    return projectOptions.filter(
      (p) =>
        p.name?.toLowerCase().includes(q) ||
        p.code?.toLowerCase().includes(q) ||
        (p.customer_name && p.customer_name.toLowerCase().includes(q))
    );
  }, [projectOptions, projectSearchQuery]);

  // Current selected project object
  const currentProject = useMemo(() => {
    return projectOptions.find((p) => p.id === selectedProjectId) || projectOptions[0] || {
      id: '',
      code: '—',
      name: 'Chưa có dự án',
      customer_name: '',
    };
  }, [projectOptions, selectedProjectId]);

  const handleSelectProject = (projectId: string) => {
    selectedProjectRef.current = projectId;
    setMaterials([]);
    setRevisionId(null);
    setRevisionStatus(null);
    setRevisionVersion(null);
    setMaterialsError(null);
    setShowImportModal(false);
    setActiveModalItem(null);
    setDetailImageFile(null);
    setNewImageFile(null);
    setCreatedMaterialId(null);
    setShowAddModal(false);
    setSelectedProjectId(projectId);
    setShowProjectDropdown(false);
    const proj = projectOptions.find((p) => p.id === projectId);
    showToast(`Đã chuyển sang dự án: ${proj?.name || projectId}`, 'info');
  };

  // Fetch real material data strictly from DB whenever selectedProjectId changes
  const fetchMaterials = useCallback(async (projectId: string) => {
    if (!projectId) {
      setMaterials([]);
      setRevisionId(null);
      setRevisionStatus(null);
      setRevisionVersion(null);
      setMaterialsError(null);
      setIsLoadingMaterials(false);
      return;
    }
    const requestId = ++materialsRequest.current;
    setIsLoadingMaterials(true);
    setMaterialsError(null);
    try {
      const url = `/api/interior/materials?projectId=${encodeURIComponent(projectId)}`;
      const res = await fetch(url, { cache: 'no-store' });
      if (res.ok) {
        const json: MaterialsApiResponse = await res.json();
        if (requestId !== materialsRequest.current || selectedProjectRef.current !== projectId) return;
        if (json.success) {
          setRevisionId(json.revisionId ?? null);
          setSpecLockApprovedBy(formatApproverDisplay(json.approvedBy, 'Chưa có người duyệt'));
          setRevisionStatus(json.revisionStatus ?? null);
          setRevisionVersion(json.revisionVersion ?? null);
          setMaterials(Array.isArray(json.materials) ? json.materials : []);
          return;
        }
      }
      if (requestId === materialsRequest.current && selectedProjectRef.current === projectId) { setMaterials([]); setRevisionId(null); setRevisionStatus(null); setRevisionVersion(null); setMaterialsError('Không tải được vật liệu. Vui lòng thử lại.'); setSpecLockApprovedBy('Chưa có người duyệt'); }
    } catch {
      if (requestId === materialsRequest.current && selectedProjectRef.current === projectId) { setMaterials([]); setRevisionId(null); setRevisionStatus(null); setRevisionVersion(null); setMaterialsError('Không tải được vật liệu. Vui lòng thử lại.'); setSpecLockApprovedBy('Chưa có người duyệt'); }
    } finally {
      if (requestId === materialsRequest.current && selectedProjectRef.current === projectId) setIsLoadingMaterials(false);
    }
  }, []);

  useEffect(() => {
    if (selectedProjectId) {
      void fetchMaterials(selectedProjectId);
    }
  }, [selectedProjectId, fetchMaterials]);

  // Category labels helper
  const getCategoryLabel = (cat: MaterialCategory): string => {
    switch (cat) {
      case 'wood': return 'Gỗ & Bề mặt';
      case 'stone': return 'Đá & Bề mặt';
      case 'hardware': return 'Kim khí & Phụ kiện';
      case 'appliances': return 'Thiết bị bếp';
      case 'lighting': return 'Chiếu sáng';
      case 'finishes': return 'Sơn & Hoàn thiện';
      default: return 'Khác';
    }
  };

  // Handle Save New Material (persists supplyType, origin, unit, standard to DB)
  const handleSaveMaterial = async () => {
    if (!canEdit) return;
    if (!selectedProjectId) {
      showToast('Vui lòng chọn dự án trước khi thêm vật tư', 'error');
      return;
    }
    if (!formItem.name.trim()) {
      showToast('Vui lòng nhập tên vật tư chỉ định', 'error');
      return;
    }
    if (!formItem.code.trim()) {
      showToast('Vui lòng nhập mã chỉ định (VD: SPEC-WD-09)', 'error');
      return;
    }

    setIsSubmitting(true);
    const categoryLabel = getCategoryLabel(formItem.category);
    const resolvedBrand = formItem.brand.trim() || 'Chỉ định theo thiết kế';
    const resolvedOrigin = formItem.origin.trim() || (formItem.supplyType === 'domestic' ? 'Việt Nam' : 'Nhập khẩu');
    const resolvedUnit = formItem.unit.trim() || 'Tấm';
    const resolvedStandard = formItem.standard.trim() || 'TCVN';
    const resolvedDetails = formItem.specDetails.trim() || 'Theo tiêu chuẩn hồ sơ thiết kế thi công';

    const projectId = selectedProjectId;
    try {
      let materialId = createdMaterialId;
      if (!materialId) {
        const res = await fetch('/api/interior/materials', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            projectId, revisionId, itemCategory: categoryLabel, brand: resolvedBrand,
            code: formItem.code.trim(), name: formItem.name.trim(),
            colorTone: formItem.roomArea.trim() || null, specDescription: resolvedDetails,
            supplyType: formItem.supplyType, origin: resolvedOrigin, unit: resolvedUnit,
            standard: resolvedStandard, approvedForUse: formItem.approvedForUse,
          }),
        });
        const saved = await res.json();
        if (selectedProjectRef.current !== projectId) return;
        if (!res.ok || saved.success !== true || typeof saved.data?.[0]?.id !== 'string') throw new Error('Không thể lưu vật tư vào CSDL. Vui lòng thử lại.');
        materialId = saved.data[0].id as string;
        setCreatedMaterialId(materialId);
      }
      if (selectedProjectRef.current !== projectId) return;
      if (newImageFile) await saveMaterialImage(materialId, projectId, newImageFile);
      if (selectedProjectRef.current !== projectId) return;
      await fetchMaterials(projectId);
      if (selectedProjectRef.current !== projectId) return;
      showToast(`Đã lưu vật tư "${formItem.name.trim()}"${newImageFile ? ' và ảnh thực tế' : ''}.`, 'success');
      setShowAddModal(false);
      setCreatedMaterialId(null);
      setNewImageFile(null);
      setFormItem(prev => ({ ...prev, code: '', name: '', specDetails: '' }));
    } catch (error) {
      if (selectedProjectRef.current === projectId) showToast(error instanceof Error ? error.message : 'Lỗi kết nối khi lưu vật tư.', 'error');
    } finally { setIsSubmitting(false); }
  };

  const handleSaveDetailImage = async () => {
    if (!canEdit || !activeModalItem || !detailImageFile) return;
    const itemId = activeModalItem.id;
    const projectId = selectedProjectId;
    setIsImageUploading(true);
    try {
      const imageUrl = await saveMaterialImage(itemId, projectId, detailImageFile);
      if (selectedProjectRef.current !== projectId) return;
      setMaterials(prev => prev.map(item => item.id === itemId ? { ...item, imageUrl } : item));
      setActiveModalItem(prev => prev?.id === itemId ? { ...prev, imageUrl } : prev);
      setDetailImageFile(null);
      showToast('Đã lưu ảnh vật tư thực tế.', 'success');
    } catch (error) {
      if (selectedProjectRef.current === projectId) showToast(error instanceof Error ? error.message : 'Không tải được ảnh. Vui lòng thử lại.', 'error');
    } finally { setIsImageUploading(false); }
  };

  // Handle Excel / CSV Import
  const handleImportExcelData = async () => {
    if (!canEdit) return;
    if (!selectedProjectId) {
      showToast('Vui lòng chọn dự án trước khi nhập Excel', 'error');
      return;
    }
    if (!importText.trim()) {
      showToast('Vui lòng dán dữ liệu bảng tính Excel hoặc CSV', 'error');
      return;
    }

    setIsSubmitting(true);
    try {
      const lines = importText.trim().split('\n').filter((l) => l.trim().length > 0);
      const parsedItems: Array<{
        itemCategory: string;
        brand: string;
        code: string;
        name: string;
        colorTone: string;
        specDescription: string;
        origin: string;
        supplyType: MaterialSupplyType;
        approvedForUse: boolean;
      }> = [];

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const cols = line.includes('\t') ? line.split('\t') : line.split(/[,;]/);
        if (cols.length < 2) continue;

        if (i === 0 && (cols[0].toLowerCase().includes('mã') || cols[1].toLowerCase().includes('tên'))) {
          continue;
        }

        const code = cols[0]?.trim() || `SPEC-EX-${i + 1}`;
        const name = cols[1]?.trim() || `Vật liệu ${i + 1}`;
        const brand = cols[2]?.trim() || 'Chỉ định theo thiết kế';
        const rawCat = cols[3]?.trim().toLowerCase() || '';
        let category: MaterialCategory = 'wood';
        if (rawCat.includes('đá') || rawCat.includes('stone')) category = 'stone';
        else if (rawCat.includes('kim') || rawCat.includes('khóa') || rawCat.includes('bản lề')) category = 'hardware';
        else if (rawCat.includes('bếp') || rawCat.includes('thiết bị')) category = 'appliances';
        else if (rawCat.includes('đèn') || rawCat.includes('sáng')) category = 'lighting';
        else if (rawCat.includes('sơn') || rawCat.includes('hoàn thiện')) category = 'finishes';

        const origin = cols[4]?.trim() || 'Việt Nam';
        const specDetails = cols[5]?.trim() || 'Quy cách kỹ thuật theo hồ sơ thi công';
        const roomArea = cols[6]?.trim() || '';
        const supplyType = inferMaterialSupplyType(brand, origin);

        parsedItems.push({
          itemCategory: getCategoryLabel(category),
          brand,
          code,
          name,
          colorTone: roomArea,
          specDescription: specDetails,
          origin,
          supplyType,
          approvedForUse: false,
        });
      }

      if (parsedItems.length === 0) {
        showToast('Không đọc được dữ liệu hợp lệ. Vui lòng kiểm tra định dạng copy từ Excel.', 'error');
        setIsSubmitting(false);
        return;
      }

      const res = await fetch('/api/interior/materials', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId: selectedProjectId,
          revisionId,
          items: parsedItems,
        }),
      });
      const result = await res.json();
      if (res.ok && result.success === true) {
        await fetchMaterials(selectedProjectId);
        showToast(`Đã nhập thành công ${parsedItems.length} vật tư từ Excel vào CSDL!`, 'success');
        setShowImportModal(false);
        setImportText('');
      } else {
        showToast(result.message || 'Không thể nhập dữ liệu Excel vào CSDL.', 'error');
      }
    } catch {
      showToast('Có lỗi xảy ra khi đọc dữ liệu bảng tính', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Sample CSV template generator
  const handleDownloadCsvTemplate = () => {
    const csvHeader = 'Mã Spec\tTên vật tư\tThương hiệu\tChủng loại\tXuất xứ\tQuy cách kỹ thuật\tMàu / tông\n';
    const sampleRows = [
      'SPEC-WD-09\tVán Gỗ Plywood Óc Chó 18mm\tAn Cường\tGỗ & Bề mặt\tViệt Nam\tKhổ 1220x2440x18mm tiêu chuẩn CARB P2\tNâu óc chó\n',
      'SPEC-ST-05\tĐá Cẩm Thạch Trắng Ý Calacatta\tNhập khẩu Ý\tĐá & Bề mặt\tÝ\tĐộ dày 20mm chống thấm ố 5 lớp\tTrắng vân xám\n',
      'SPEC-HW-08\tTay nắm âm tủ nhôm mạ Anode\tHafele\tKim khí & Phụ kiện\tĐức\tMàu xám Titan mờ dài 200mm\tXám titan\n',
    ].join('');

    const blob = new Blob([csvHeader + sampleRows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', 'mau_bang_chi_dinh_vat_lieu_spec_lock.csv');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    showToast('Đã tải file mẫu bảng tính (Excel/CSV)', 'success');
  };

  const handleConfirmSample = async (item: MaterialItem) => {
    if (!canEdit) return;
    setIsSubmitting(true);
    try {
      const res = await fetch('/api/interior/materials', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'confirm_sample',
          code: item.code,
          id: item.id,
          projectId: selectedProjectId,
          sampleStatus: 'Hàng mẫu đạt kiểm định xưởng',
        }),
      });
      const result = await res.json();
      if (res.ok && result.success === true) {
        await fetchMaterials(selectedProjectId);
        showToast(`Đã xác nhận đạt mẫu kiểm định xưởng cho vật tư "${item.name}" (${item.code})!`, 'success');
        setActiveModalItem(null);
      } else {
        showToast(result.message || 'Không thể cập nhật trạng thái mẫu vật tư.', 'error');
      }
    } catch {
      showToast('Lỗi kết nối khi xác nhận mẫu vật tư.', 'error');
    } finally { setIsSubmitting(false); }
  };

  // Sub-tabs matching the official lifecycle sub-navigation
  const subTabs = [
    { key: 'overview', label: 'Tổng quan', href: '/dashboard/interior/projects', isActive: false },
    { key: 'design', label: 'Thiết kế', href: '/dashboard/interior/design', isActive: false },
    { key: 'materials', label: 'Vật liệu', href: '/dashboard/interior/materials', isActive: true },
    { key: 'boq', label: 'BOQ & Dự toán', href: '/dashboard/interior/boq', isActive: false },
    { key: 'production', label: 'Sản xuất', href: '/dashboard/interior/production', isActive: false },
    { key: 'installation', label: 'Thi công', href: '/dashboard/interior/installation', isActive: false },
    { key: 'reports', label: 'Báo cáo', href: '/dashboard/interior/reports', isActive: false },
  ];

  const filteredMaterials = useMemo(() => {
    return materials.filter((mat) => {
      const matchCategory = selectedCategory === 'all' || mat.category === selectedCategory;
      const matSupply = mat.supplyType ?? inferMaterialSupplyType(mat.brand, mat.origin);
      const matchSupply = supplyFilter === 'all' || matSupply === supplyFilter;
      const q = searchQuery.toLowerCase().trim();
      const matchSearch =
        !q ||
        mat.name.toLowerCase().includes(q) ||
        mat.code.toLowerCase().includes(q) ||
        mat.brand.toLowerCase().includes(q) ||
        mat.origin.toLowerCase().includes(q) ||
        mat.roomArea.toLowerCase().includes(q);
      return matchCategory && matchSupply && matchSearch;
    });
  }, [materials, selectedCategory, supplyFilter, searchQuery]);

  return (
    <div className="flex-1 space-y-6 p-4 sm:p-6 lg:p-8 max-w-[1600px] mx-auto min-h-screen bg-[#F8FAFC] dark:bg-slate-950 text-slate-900 dark:text-slate-100 transition-colors">
      {/* ─── Toast Feedback Container ─── */}
      {toastMessage && (
        <div className="fixed top-6 right-6 z-50 flex items-center gap-2.5 px-4 py-3 rounded-2xl bg-slate-900 text-white shadow-2xl border border-slate-700 text-xs font-semibold animate-in fade-in slide-in-from-top-2">
          {toastType === 'success' && <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />}
          {toastType === 'error' && <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />}
          {toastType === 'info' && <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />}
          <span>{toastMessage}</span>
          <button
            type="button"
            onClick={() => setToastMessage(null)}
            className="ml-2 text-slate-400 hover:text-white"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* ─── Top Level: Breadcrumbs & Project Switcher Dropdown & User Bar ─── */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200/80 dark:border-slate-800">
        {/* Left: Breadcrumbs + Interactive Project Switcher Dropdown */}
        <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-500 dark:text-slate-400 min-w-0">
          <Link
            href="/dashboard/interior/projects"
            className="hover:text-slate-900 dark:hover:text-slate-200 transition-colors"
          >
            Dự án
          </Link>
          <span className="text-slate-300 dark:text-slate-700">&rsaquo;</span>

          {/* Project Switcher Dropdown Component */}
          <div className="relative inline-block max-w-full" ref={dropdownRef}>
            <button
              type="button"
              disabled={isSubmitting || isImageUploading}
              onClick={() => setShowProjectDropdown((prev) => !prev)}
              className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/80 text-slate-900 dark:text-white border border-slate-200/90 dark:border-slate-800 shadow-2xs transition-all cursor-pointer group max-w-full"
              title="Nhấn để đổi sang dự án khác"
            >
              <Building className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span className="font-bold text-slate-900 dark:text-white truncate max-w-[150px] sm:max-w-[320px]">
                {currentProject.name}
              </span>
              <span className="text-[11px] font-mono text-slate-400 font-normal hidden sm:inline">
                ({currentProject.code})
              </span>
              <ChevronDown
                className={`w-3.5 h-3.5 text-slate-400 group-hover:text-slate-600 dark:group-hover:text-slate-200 transition-transform duration-200 shrink-0 ${
                  showProjectDropdown ? 'rotate-180' : ''
                }`}
              />
            </button>

            {/* Dropdown Menu */}
            {showProjectDropdown && (
              <div className="interior-project-selector-menu absolute top-full left-0 mt-2 w-[min(20rem,calc(100vw-2rem))] sm:w-96 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl z-50 overflow-hidden animate-in fade-in slide-in-from-top-1">
                <div className="p-2.5 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      placeholder="Tìm kiếm dự án..."
                      value={projectSearchQuery}
                      onChange={(e) => setProjectSearchQuery(e.target.value)}
                      className="interior-project-selector-search w-full pl-8 pr-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-800 dark:text-slate-200 placeholder:text-slate-400 focus:outline-hidden focus:ring-1 focus:ring-emerald-600"
                      autoFocus
                    />
                  </div>
                </div>

                <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/60 p-1">
                  {filteredProjects.map((p) => {
                    const isCurrent = p.id === selectedProjectId;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => handleSelectProject(p.id)}
                        className={`w-full text-left px-3 py-2.5 rounded-xl transition-colors flex items-center justify-between gap-2 cursor-pointer ${
                          isCurrent
                            ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200 font-bold'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/60 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <p className="text-xs truncate font-semibold text-slate-900 dark:text-white">
                            {p.name}
                          </p>
                          <p className="text-[10px] text-slate-400 mt-0.5 truncate">
                            {p.code} • {p.customer_name || 'Khách hàng'}
                          </p>
                        </div>
                        {isCurrent && (
                          <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right side: Top user profile & notifications */}
        <div className="flex items-center justify-end gap-3 w-full sm:w-auto">
          <InteriorUserBar />
        </div>
      </div>

      {/* ─── Second Level: Page Title + Executive Action Toolbar ─── */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-2">
        {/* Title & Status Badges */}
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-xl sm:text-2xl font-black tracking-tight text-slate-900 dark:text-white">
            Bảng Chỉ Định Vật Liệu &amp; Mẫu Thực Tế (Spec Lock)
          </h1>

          {/* Spec Lock Toggle Pill */}
          <button
            type="button"
            disabled={!selectedProjectId || isLoadingMaterials || Boolean(materialsError) || isSubmitting || isImageUploading || Boolean(revisionId && !['draft', 'approved'].includes(revisionStatus ?? ''))}
            onClick={async () => {
              const projectId = selectedProjectId;
              if (!projectId) return;
              setIsSubmitting(true);
              try {
                const response = isUnlocked
                  ? await fetch('/api/interior/materials', {
                    method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ action: 'toggle_spec_lock', projectId, revisionId, locked: true }),
                  })
                  : await fetch('/api/interior/design/revisions', {
                    method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ projectId, revisionName: `Hồ sơ vật tư R${(revisionVersion ?? 0) + 1}.0`, revisionNumber: `R${(revisionVersion ?? 0) + 1}.0` }),
                  });
                const result = await response.json();
                if (!response.ok || result.success !== true) throw new Error(result.message || (result.error === 'TECHNICAL_DRAWING_REQUIRED' ? 'Cần tải lên ít nhất một bản vẽ kỹ thuật cho revision trước khi duyệt.' : 'Không thể cập nhật revision. Vui lòng kiểm tra quyền và điều kiện duyệt.'));
                await fetchMaterials(projectId);
                if (selectedProjectRef.current === projectId) showToast(isUnlocked ? 'Đã duyệt revision.' : 'Đã tạo revision nháp trống. Lịch sử revision đã duyệt được giữ nguyên.', 'success');
              } catch (error) {
                if (selectedProjectRef.current === projectId) showToast(error instanceof Error ? error.message : 'Không thể cập nhật phiên bản.', 'error');
              } finally { setIsSubmitting(false); }
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold transition-all border cursor-pointer ${
              isUnlocked
                ? 'bg-amber-500/10 border-amber-500/30 text-amber-700 dark:text-amber-400 hover:bg-amber-500/20'
                : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/20'
            }`}
            title={isUnlocked ? "Duyệt revision; cần có bản vẽ kỹ thuật" : "Tạo revision nháp trống; giữ nguyên lịch sử đã duyệt"}
          >
            {isUnlocked ? <Unlock className="w-3.5 h-3.5 text-amber-600" /> : <Lock className="w-3.5 h-3.5 text-emerald-600" />}
            <span>{isUnlocked ? 'Đang Soạn Thảo (Draft)' : revisionStatus === 'approved' || !revisionId ? 'Tạo revision nháp mới' : 'Revision không thể chỉnh sửa'}</span>
          </button>

          <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
            Đang thực hiện
          </span>
        </div>

        {/* Action Controls: Harmonized, Non-wrapping, Professional Buttons */}
        <div className="flex items-center gap-2.5 flex-wrap sm:flex-nowrap shrink-0">
          {/* Segmented View Mode Switcher */}
          <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/80 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setActiveView('cards')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-all cursor-pointer ${
                activeView === 'cards'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-2xs font-bold'
                  : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Thẻ Mẫu</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveView('table')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-all cursor-pointer ${
                activeView === 'table'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-2xs font-bold'
                  : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Dạng Bảng</span>
            </button>
          </div>

          {/* Button: Nhập Excel */}
          <button
            type="button"
            disabled={!canEdit || isSubmitting}
            onClick={() => setShowImportModal(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/80 text-slate-700 dark:text-slate-200 text-xs font-semibold border border-slate-200/90 dark:border-slate-800 shadow-2xs transition-all cursor-pointer"
            title="Nhập danh mục hàng loạt từ bảng tính Excel"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
            <span>Nhập Excel</span>
          </button>

          {/* Button: Xuất PDF */}
          <button
            type="button"
            onClick={() => {
              if (typeof window !== 'undefined') window.print();
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/80 text-slate-700 dark:text-slate-200 text-xs font-semibold border border-slate-200/90 dark:border-slate-800 shadow-2xs transition-all cursor-pointer"
            title="Xuất hồ sơ Spec kỹ thuật PDF"
          >
            <Download className="w-3.5 h-3.5 text-slate-500" />
            <span>Xuất PDF</span>
          </button>

          {/* Primary CTA: + Thêm Vật Tư */}
          <button
            type="button"
            disabled={!canEdit || isSubmitting}
            onClick={() => { setCreatedMaterialId(null); setNewImageFile(null); setShowAddModal(true); }}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0f4c3a] hover:bg-[#0c3c2e] text-white text-xs font-bold shadow-xs hover:shadow transition-all cursor-pointer"
            title="Khai báo vật tư chỉ định mới"
          >
            <Plus className="w-4 h-4 shrink-0" />
            <span>Thêm Vật Tư</span>
          </button>
        </div>
      </div>

      {/* ─── Lifecycle Sub-navigation Tabs ─── */}
      <div className="border-b border-slate-200/80 dark:border-slate-800 flex items-center gap-6 overflow-x-auto text-xs font-semibold">
        {subTabs.map((tab) => (
          <Link
            key={tab.key}
            href={tab.href}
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

      {/* ─── Approved Spec Lock Banner ─── */}
      <div className="bg-gradient-to-r from-emerald-500/10 via-amber-500/10 to-transparent dark:from-emerald-950/40 dark:via-amber-950/20 border border-emerald-500/20 dark:border-emerald-800/40 rounded-2xl p-4 sm:p-5 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-md">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                {materialsError ? 'Chưa tải được hồ sơ vật liệu' : revisionStatus === 'approved'
                  ? 'Revision đã duyệt — giữ nguyên hồ sơ vật liệu'
                  : kpiStats.total === 0
                  ? 'Chưa Có Danh Mục Vật Liệu Chỉ Định Cho Dự Án Này'
                  : kpiStats.approved === kpiStats.total && !isUnlocked
                  ? 'Bảng Quy Cách & Chủng Loại Vật Liệu Đã Được Khóa (Spec Lock)'
                  : 'Bảng Quy Cách & Chủng Loại Vật Liệu Đang Theo Dõi Ký Duyệt'}
              </h3>
              <span
                className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                  kpiStats.total > 0 && kpiStats.approved === kpiStats.total
                    ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-300'
                    : 'bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-300'
                }`}
              >
                {materialsError ? 'Chưa xác định' : isLoadingMaterials
                  ? 'Đang tải...'
                  : kpiStats.total === 0
                  ? '0 hạng mục'
                  : `${kpiStats.approvalPercent}% xác nhận mẫu (${kpiStats.approved}/${kpiStats.total})`}
              </span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
              {revisionStatus === 'approved'
                ? 'Tạo revision nháp mới để khai báo danh mục mới. Revision nháp bắt đầu trống; lịch sử đã duyệt được giữ nguyên.'
                : isUnlocked
                ? 'Danh mục thuộc revision nháp mới nhất. Xác nhận mẫu thực tế và duyệt revision là hai thao tác riêng.'
                : 'Tạo revision nháp để khai báo vật liệu. Chưa có dữ liệu không đồng nghĩa đã duyệt mẫu.'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3 shrink-0 text-xs">
          <div className="text-right">
            <span className="text-slate-400 block text-[11px]">Người duyệt revision</span>
            <span className="font-bold text-slate-800 dark:text-slate-200">{specLockApprovedBy}</span>
          </div>
        </div>
      </div>

      {materialsError && <div role="alert" className="rounded-xl border border-rose-300 p-4 text-sm">
        {materialsError} <button type="button" onClick={() => void fetchMaterials(selectedProjectId)}>Thử lại</button>
      </div>}
      {/* ─── 4 Summary KPI Cards ─── */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200/80 dark:border-slate-800 shadow-2xs">
          <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 block mb-1">
            Tổng Danh Mục Vật Tư
          </span>
          <div className="flex items-baseline justify-between">
            <span className="text-2xl font-black text-slate-900 dark:text-white">{isLoadingMaterials || materialsError ? '—' : kpiStats.total}</span>
            <span className="text-xs font-bold text-emerald-600 bg-emerald-50 dark:bg-emerald-950/50 px-2 py-0.5 rounded-full">
              {isLoadingMaterials || materialsError ? '—' : kpiStats.total === 0 ? 'Chưa có dữ liệu' : `${kpiStats.approvalPercent}% xác nhận mẫu`}
            </span>
          </div>
          <span className="text-[11px] text-slate-400 block mt-1.5">Bao gồm gỗ, đá, kim khí, thiết bị</span>
        </div>

        <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200/80 dark:border-slate-800 shadow-2xs">
          <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 block mb-1">
            Đã Xác Nhận Mẫu Thực Tế
          </span>
          <div className="flex items-baseline justify-between">
            <span className="text-2xl font-black text-emerald-600 dark:text-emerald-400">{isLoadingMaterials || materialsError ? '—' : `${kpiStats.approved} / ${kpiStats.total}`}</span>
            <CheckCircle2 className="w-5 h-5 text-emerald-500" />
          </div>
          <span className="text-[11px] text-slate-400 block mt-1.5">Lưu trữ tại phòng Sample Board xưởng</span>
        </div>

        <button
          type="button"
          onClick={() => setSupplyFilter((prev) => (prev === 'domestic' ? 'all' : 'domestic'))}
          className={`text-left bg-white dark:bg-slate-900 rounded-2xl p-4 border shadow-2xs transition-all cursor-pointer ${
            supplyFilter === 'domestic'
              ? 'border-emerald-500 ring-2 ring-emerald-500/20'
              : 'border-slate-200/80 dark:border-slate-800 hover:border-emerald-300'
          }`}
          title="Nhấn để lọc vật tư Nguồn Cung Nội Địa"
        >
          <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 block mb-1">
            Nguồn Cung Nội Địa
          </span>
          <div className="flex items-baseline justify-between">
            <span className="text-2xl font-black text-slate-900 dark:text-white">
              {isLoadingMaterials || materialsError ? '—' : `${kpiStats.domesticPercent}%`}
            </span>
            <span className="text-xs font-semibold text-slate-500">{isLoadingMaterials || materialsError ? '' : `${kpiStats.domestic} danh mục`}</span>
          </div>
          <span className="text-[11px] text-slate-400 block mt-1.5 truncate">
            {materialsError ? 'Chưa xác định' : isLoadingMaterials ? 'Đang tải...' : kpiStats.domesticBrandsSummary}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setSupplyFilter((prev) => (prev === 'imported' ? 'all' : 'imported'))}
          className={`text-left bg-white dark:bg-slate-900 rounded-2xl p-4 border shadow-2xs transition-all cursor-pointer ${
            supplyFilter === 'imported'
              ? 'border-amber-500 ring-2 ring-amber-500/20'
              : 'border-slate-200/80 dark:border-slate-800 hover:border-amber-300'
          }`}
          title="Nhấn để lọc Hàng Nhập Khẩu Chỉ Định"
        >
          <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 block mb-1">
            Hàng Nhập Khẩu Chỉ Định
          </span>
          <div className="flex items-baseline justify-between">
            <span className="text-2xl font-black text-amber-600 dark:text-amber-400">
              {isLoadingMaterials || materialsError ? '—' : `${kpiStats.importedPercent}%`}
            </span>
            <span className="text-xs font-semibold text-slate-500">{isLoadingMaterials || materialsError ? '' : `${kpiStats.imported} danh mục`}</span>
          </div>
          <span className="text-[11px] text-slate-400 block mt-1.5 truncate">
            {materialsError ? 'Chưa xác định' : isLoadingMaterials ? 'Đang tải...' : kpiStats.importedBrandsSummary}
          </span>
        </button>
      </div>

      {/* ─── Search &amp; Category &amp; Supply Filters Bar ─── */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200/80 dark:border-slate-800 shadow-2xs space-y-3">
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
          {/* Search box */}
          <div className="flex items-center gap-2 w-full sm:w-auto flex-wrap">
            <div className="relative w-full sm:w-80">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                placeholder="Tìm theo tên vật liệu, thương hiệu, xuất xứ, mã spec..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-9 pr-4 py-2 rounded-xl text-xs bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 focus:outline-hidden focus:ring-2 focus:ring-[#0f4c3a]"
              />
            </div>

            {/* Supply Source Filter Pills */}
            <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/80 text-xs font-semibold">
              {[
                { key: 'all', label: 'Tất cả nguồn' },
                { key: 'domestic', label: 'Nội địa' },
                { key: 'imported', label: 'Nhập khẩu' },
              ].map((s) => (
                <button
                  key={s.key}
                  type="button"
                  onClick={() => setSupplyFilter(s.key as 'all' | MaterialSupplyType)}
                  className={`px-2.5 py-1 rounded-lg transition-all cursor-pointer ${
                    supplyFilter === s.key
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-2xs font-bold'
                      : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>

          <span className="text-xs text-slate-500 dark:text-slate-400 self-end sm:self-center font-medium">
            Hiển thị <strong>{filteredMaterials.length}</strong> / {materials.length} vật tư
          </span>
        </div>

        {/* Category Pills */}
        <div className="flex items-center gap-2 overflow-x-auto pb-1 text-xs font-semibold">
          {[
            { key: 'all', label: 'Tất cả chủng loại' },
            { key: 'wood', label: 'Gỗ & Bề mặt' },
            { key: 'stone', label: 'Đá & Bề mặt' },
            { key: 'hardware', label: 'Kim khí & Phụ kiện' },
            { key: 'appliances', label: 'Thiết bị bếp' },
            { key: 'lighting', label: 'Chiếu sáng' },
            { key: 'finishes', label: 'Sơn & Hoàn thiện' },
          ].map((cat) => (
            <button
              key={cat.key}
              type="button"
              onClick={() => setSelectedCategory(cat.key as MaterialCategory)}
              className={`px-3 py-1.5 rounded-xl whitespace-nowrap transition-all ${
                selectedCategory === cat.key
                  ? 'bg-[#0f4c3a] text-white shadow-xs'
                  : 'bg-slate-100 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {cat.label}
            </button>
          ))}
        </div>
      </div>

      {/* ─── Empty State when no real materials exist yet ─── */}
      {!isLoadingMaterials && filteredMaterials.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-10 text-center space-y-3 shadow-2xs">
          <p className="text-sm font-bold text-slate-800 dark:text-slate-200">
            {materialsError ? 'Chưa thể xác định danh mục vật liệu.' : materials.length === 0
              ? 'Dự án này chưa có danh mục vật liệu chỉ định nào.'
              : 'Không tìm thấy vật tư phù hợp với bộ lọc hiện tại.'}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            {materials.length === 0
              ? 'Bấm "+ Thêm Vật Tư" để khai báo vật liệu cùng nguồn cung Nội địa / Nhập khẩu, hoặc dùng "Nhập Excel" để nhập hàng loạt.'
              : 'Hãy thử xóa từ khóa tìm kiếm hoặc chọn lại Tất cả chủng loại / Tất cả nguồn.'}
          </p>
          <div className="flex items-center justify-center gap-2.5 pt-2">
            {materials.length > 0 ? (
              <button
                type="button"
                onClick={() => {
                  setSelectedCategory('all');
                  setSupplyFilter('all');
                  setSearchQuery('');
                }}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                Đặt lại bộ lọc
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={!canEdit || isSubmitting}
            onClick={() => setShowImportModal(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Nhập Excel</span>
                </button>
                <button
                  type="button"
                  disabled={!canEdit || isSubmitting}
            onClick={() => { setCreatedMaterialId(null); setNewImageFile(null); setShowAddModal(true); }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0f4c3a] hover:bg-[#0c3c2e] text-white text-xs font-bold cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Thêm Vật Tư</span>
                </button>
              </>
            )}
          </div>
        </div>
      ) : activeView === 'cards' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
          {filteredMaterials.map((mat) => (
            <div
              key={mat.id}
              className="group bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800/80 shadow-2xs hover:shadow-md transition-all duration-300 overflow-hidden flex flex-col"
            >
              {/* Image Preview with Spec Code overlay */}
              <div className="relative aspect-16/10 bg-slate-100 dark:bg-slate-800 overflow-hidden">
                <MaterialImage
                  src={mat.imageUrl}
                  alt={mat.name}
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-black/10 to-transparent" />

                <div className="absolute top-2.5 left-2.5">
                  <span className="px-2 py-0.5 rounded-md text-[11px] font-mono font-bold bg-black/70 text-white backdrop-blur-xs border border-white/20">
                    {mat.code}
                  </span>
                </div>

                <div className="absolute top-2.5 right-2.5">
                  <span className={`px-2 py-0.5 rounded-md text-[11px] font-bold border backdrop-blur-xs ${mat.statusBadgeClass}`}>
                    {mat.statusLabel}
                  </span>
                </div>

                <div className="interior-material-caption absolute bottom-2 left-2.5 right-2.5 flex items-center justify-between text-white text-[11px] rounded-md px-2 py-1">
                  <span className="font-semibold">{mat.categoryLabel}</span>
                  <span className="font-mono bg-white/20 px-1.5 py-0.5 rounded backdrop-blur-xs">
                    {mat.brand}
                  </span>
                </div>
              </div>

              {/* Card Body */}
              <div className="p-4 flex-1 flex flex-col justify-between space-y-3">
                <div>
                  <h4 className="text-sm font-bold text-slate-900 dark:text-white line-clamp-1 group-hover:text-emerald-600 dark:group-hover:text-emerald-400 transition-colors">
                    {mat.name}
                  </h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 line-clamp-2 leading-relaxed">
                    {mat.specDetails}
                  </p>
                </div>

                <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800 space-y-1.5 text-xs">
                  <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
                    <span>Màu / tông:</span>
                    <span className="font-medium text-slate-800 dark:text-slate-200 text-right truncate max-w-[160px]">
                      {mat.roomArea}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
                    <span>Mẫu thực tế:</span>
                    <span className="font-semibold text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
                      <Check className="w-3 h-3" />
                      {mat.sampleStatus}
                    </span>
                  </div>
                </div>

                {/* Card Button */}
                <button
                  type="button"
                  onClick={() => { setDetailImageFile(null); setActiveModalItem(mat); }}
                  className="w-full mt-2 py-2 rounded-xl border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>Xem Chi Tiết Quy Cách</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : (
        /* ─── View 2: Spec Sheet Table View ─── */
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-2xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse min-w-[1000px]">
              <thead className="whitespace-nowrap">
                <tr className="bg-slate-50/80 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 font-bold text-slate-600 dark:text-slate-300 whitespace-nowrap">
                  <th className="py-3 px-4 whitespace-nowrap">Mã Spec</th>
                  <th className="py-3 px-4 whitespace-nowrap">Tên Vật Liệu</th>
                  <th className="py-3 px-4 whitespace-nowrap">Thương Hiệu / Xuất Xứ</th>
                  <th className="py-3 px-4 whitespace-nowrap">Quy Cách Kỹ Thuật</th>
                  <th className="py-3 px-4 whitespace-nowrap">Màu / Tông</th>
                  <th className="py-3 px-4 whitespace-nowrap">Trạng Thái Spec</th>
                  <th className="py-3 px-4 text-center whitespace-nowrap">Thao Tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                {filteredMaterials.map((mat) => (
                  <tr key={mat.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40 transition-colors">
                    <td className="py-3.5 px-4 font-mono font-bold text-slate-900 dark:text-white whitespace-nowrap">
                      {mat.code}
                    </td>
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      <div className="font-bold text-slate-900 dark:text-white whitespace-nowrap">{mat.name}</div>
                      <div className="text-[11px] text-slate-400 whitespace-nowrap">{mat.categoryLabel}</div>
                    </td>
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <span className="font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap">{mat.brand}</span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                            (mat.supplyType ?? inferMaterialSupplyType(mat.brand, mat.origin)) === 'domestic'
                              ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                              : 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300'
                          }`}
                        >
                          {supplyTypeLabel(mat.supplyType ?? inferMaterialSupplyType(mat.brand, mat.origin))}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400 whitespace-nowrap">{mat.origin}</div>
                    </td>
                    <td className="py-3.5 px-4 text-[11px] text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      {mat.specDetails}
                    </td>
                    <td className="py-3.5 px-4 text-slate-600 dark:text-slate-300 font-medium whitespace-nowrap">
                      {mat.roomArea}
                    </td>
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      <span className={`px-2 py-0.5 rounded text-[11px] font-bold border whitespace-nowrap ${mat.statusBadgeClass}`}>
                        {mat.statusLabel}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-center">
                      <button
                        type="button"
                        onClick={() => { setDetailImageFile(null); setActiveModalItem(mat); }}
                        className="p-1.5 rounded-lg text-slate-500 hover:text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 transition-colors"
                        title="Xem chi tiết"
                      >
                        <Eye className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ─── Detail Modal (Xem Chi Tiết Mẫu Vật Liệu) ─── */}
      {activeModalItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="relative w-full max-w-2xl bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
            {/* Header */}
            <div className="flex items-center justify-between p-5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/40">
              <div className="flex items-center gap-2.5">
                <span className="px-2.5 py-1 rounded-md text-xs font-mono font-bold bg-[#0f4c3a] text-white">
                  {activeModalItem.code}
                </span>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Chi Tiết Mẫu Chỉ Định Vật Tư
                </h3>
              </div>
              <button
                type="button"
                disabled={isImageUploading}
                onClick={() => { setDetailImageFile(null); setActiveModalItem(null); }}
                className="p-2 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Content */}
            <div className="p-6 overflow-y-auto space-y-5 text-xs text-slate-700 dark:text-slate-300">
              <div className="aspect-16/9 rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-800">
                <MaterialImage
                  src={activeModalItem.imageUrl}
                  alt={activeModalItem.name}
                  className="w-full h-full object-cover"
                />
              </div>

              <div className="space-y-3 rounded-xl border border-slate-200 dark:border-slate-700 p-4">
                {canEdit ? <>
                  <MaterialImageField file={detailImageFile} onChange={setDetailImageFile} disabled={isImageUploading || isSubmitting} />
                  <button type="button" disabled={!canEdit || !detailImageFile || isImageUploading || isSubmitting} onClick={handleSaveDetailImage} className="rounded-xl bg-[#0f4c3a] px-4 py-2 text-white font-semibold disabled:opacity-50">
                    {isImageUploading ? 'Đang tải ảnh...' : activeModalItem.imageUrl ? 'Lưu ảnh thay thế' : 'Tải ảnh vật tư'}
                  </button>
                </> : <p>Phiên bản thiết kế đã khóa. Ảnh chỉ được bổ sung hoặc thay thế trên phiên bản nháp.</p>}
              </div>

              <div>
                <h4 className="text-lg font-bold text-slate-900 dark:text-white">
                  {activeModalItem.name}
                </h4>
                <p className="text-xs text-slate-500 mt-1">{activeModalItem.specDetails}</p>
              </div>

              <div className="grid grid-cols-2 gap-4 p-4 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200/60 dark:border-slate-800 text-xs">
                <div>
                  <span className="text-slate-400 block text-[11px]">Thương hiệu / Xuất xứ</span>
                  <span className="font-bold text-slate-900 dark:text-white">
                    {activeModalItem.brand} ({activeModalItem.origin}) •{' '}
                    {supplyTypeLabel(
                      activeModalItem.supplyType ??
                        inferMaterialSupplyType(activeModalItem.brand, activeModalItem.origin),
                    )}
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 block text-[11px]">Màu / tông</span>
                  <span className="font-bold text-slate-900 dark:text-white">{activeModalItem.roomArea}</span>
                </div>
                <div>
                  <span className="text-slate-400 block text-[11px]">Tiêu chuẩn kiểm định</span>
                  <span className="font-bold text-slate-900 dark:text-white">{activeModalItem.standard}</span>
                </div>
                <div>
                  <span className="text-slate-400 block text-[11px]">Trạng thái duyệt mẫu</span>
                  <span className="font-bold text-emerald-600 dark:text-emerald-400">{activeModalItem.sampleStatus}</span>
                </div>
              </div>

              <div className="flex items-center justify-between text-xs text-slate-500 border-t border-slate-100 dark:border-slate-800 pt-4">
                <span>Duyệt bởi: <strong>{formatApproverDisplay(activeModalItem.approvedBy)}</strong></span>
                <span>Ngày ký: <strong>{activeModalItem.approvedDate || '—'}</strong></span>
              </div>
            </div>

            {/* Footer */}
            <div className="p-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/40 flex justify-end gap-2.5">
              <button
                type="button"
                disabled={isImageUploading}
                onClick={() => { setDetailImageFile(null); setActiveModalItem(null); }}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Đóng
              </button>
              <button
                type="button"
                disabled={!canEdit || isSubmitting || isImageUploading}
                onClick={() => handleConfirmSample(activeModalItem)}
                className="px-4 py-2 rounded-xl bg-[#0f4c3a] text-white text-xs font-semibold hover:bg-[#0c3c2e] transition-colors cursor-pointer"
              >
                Xác Nhận Đạt Mẫu
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── Modal 1: Thêm Vật Tư Chỉ Định Mới ─── */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in">
          <div className="relative w-full max-w-2xl bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
            {/* Header */}
            <div className="flex items-center justify-between p-5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/40">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-[#0f4c3a] text-white flex items-center justify-center">
                  <Plus className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Khai Báo Vật Tư Chỉ Định Mới (Spec Item)
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Bổ sung vật tư vào danh mục thiết kế và hồ sơ Spec Lock
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => { setShowAddModal(false); setCreatedMaterialId(null); setNewImageFile(null); void fetchMaterials(selectedProjectId); }}
                className="p-2 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Form Body */}
            <div className="p-6 overflow-y-auto space-y-4 text-xs">
              <MaterialImageField file={newImageFile} onChange={setNewImageFile} disabled={!canEdit || isSubmitting} />
              {!canEdit && <p className="text-xs text-slate-500">Phiên bản thiết kế đã khóa. Chỉ có thể tải ảnh trên phiên bản nháp.</p>}
              {createdMaterialId && <p role="status" className="text-xs text-amber-700">Thông tin vật tư đã lưu. Nếu tải ảnh lỗi, bấm Lưu để thử lại ảnh; không tạo thêm vật tư.</p>}
              <fieldset disabled={!canEdit || isSubmitting || Boolean(createdMaterialId)} className="grid grid-cols-1 sm:grid-cols-2 gap-4">

                {/* Tên vật tư */}
                <div className="sm:col-span-2">
                  <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1">
                    Tên vật tư chỉ định <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    placeholder="VD: Gỗ Sồi Trắng Tự Nhiên Bắc Mỹ (White Oak FAS)"
                    value={formItem.name}
                    onChange={(e) => setFormItem({ ...formItem, name: e.target.value })}
                    className="w-full px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs focus:ring-2 focus:ring-[#0f4c3a] focus:outline-hidden"
                  />
                </div>

                {/* Mã Spec */}
                <div>
                  <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1">
                    Mã Spec / Chỉ định <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    placeholder="VD: SPEC-WD-03"
                    value={formItem.code}
                    onChange={(e) => setFormItem({ ...formItem, code: e.target.value })}
                    className="w-full px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs font-mono font-bold focus:ring-2 focus:ring-[#0f4c3a] focus:outline-hidden"
                  />
                </div>

                {/* Phân loại chủng loại */}
                <div>
                  <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1">
                    Chủng loại vật tư
                  </label>
                  <select
                    value={formItem.category}
                    onChange={(e) => {
                      const cat = e.target.value as MaterialCategory;
                      setFormItem({ ...formItem, category: cat, categoryLabel: getCategoryLabel(cat) });
                    }}
                    className="w-full px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs focus:ring-2 focus:ring-[#0f4c3a] focus:outline-hidden"
                  >
                    <option value="wood">Gỗ &amp; Bề mặt</option>
                    <option value="stone">Đá &amp; Bề mặt</option>
                    <option value="hardware">Kim khí &amp; Phụ kiện</option>
                    <option value="appliances">Thiết bị bếp</option>
                    <option value="lighting">Chiếu sáng</option>
                    <option value="finishes">Sơn &amp; Hoàn thiện</option>
                  </select>
                </div>

                {/* Thương hiệu */}
                <div>
                  <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1">
                    Thương hiệu / Nhà sản xuất
                  </label>
                  <input
                    type="text"
                    placeholder="VD: An Cường, Vicostone, Hafele, Blum..."
                    value={formItem.brand}
                    onChange={(e) => setFormItem({ ...formItem, brand: e.target.value })}
                    className="w-full px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs focus:ring-2 focus:ring-[#0f4c3a] focus:outline-hidden"
                  />
                </div>

                {/* Xuất xứ & Nguồn cung */}
                <div>
                  <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1">
                    Nguồn cung (Nội địa / Nhập khẩu)
                  </label>
                  <select
                    value={formItem.supplyType}
                    onChange={(e) => {
                      const nextSupply = e.target.value as MaterialSupplyType;
                      setFormItem((prev) => ({
                        ...prev,
                        supplyType: nextSupply,
                        origin:
                          prev.origin === 'Việt Nam' || prev.origin === 'Nhập khẩu' || !prev.origin.trim()
                            ? nextSupply === 'domestic'
                              ? 'Việt Nam'
                              : 'Nhập khẩu'
                            : prev.origin,
                      }));
                    }}
                    className="w-full px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs focus:ring-2 focus:ring-[#0f4c3a] focus:outline-hidden"
                  >
                    <option value="domestic">Nguồn cung Nội địa (Việt Nam)</option>
                    <option value="imported">Hàng Nhập khẩu chỉ định</option>
                  </select>
                </div>

                <div>
                  <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1">
                    Nguồn gốc / Xuất xứ chi tiết
                  </label>
                  <input
                    type="text"
                    placeholder="VD: Việt Nam, Hoa Kỳ, CHLB Đức, Ý..."
                    value={formItem.origin}
                    onChange={(e) => setFormItem({ ...formItem, origin: e.target.value })}
                    className="w-full px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs focus:ring-2 focus:ring-[#0f4c3a] focus:outline-hidden"
                  />
                </div>

                {/* Màu / tông */}
                <div>
                  <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1">
                    Màu / tông
                  </label>
                  <input
                    type="text"
                    placeholder="VD: Nâu tự nhiên, trắng ngà..."
                    value={formItem.roomArea}
                    onChange={(e) => setFormItem({ ...formItem, roomArea: e.target.value })}
                    className="w-full px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs focus:ring-2 focus:ring-[#0f4c3a] focus:outline-hidden"
                  />
                </div>

                {/* Đơn vị tính */}
                <div>
                  <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1">
                    Đơn vị tính (ĐVT)
                  </label>
                  <input
                    type="text"
                    placeholder="VD: Tấm, m2, m3, Bộ, Cái, Thùng..."
                    value={formItem.unit}
                    onChange={(e) => setFormItem({ ...formItem, unit: e.target.value })}
                    className="w-full px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs focus:ring-2 focus:ring-[#0f4c3a] focus:outline-hidden"
                  />
                </div>

                {/* Tiêu chuẩn kiểm định */}
                <div className="sm:col-span-2">
                  <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1">
                    Tiêu chuẩn kỹ thuật / Chứng nhận
                  </label>
                  <input
                    type="text"
                    placeholder="VD: Chuẩn E1 Green Label Singapore, NSF 51 Food Safe, DIN EN 15570..."
                    value={formItem.standard}
                    onChange={(e) => setFormItem({ ...formItem, standard: e.target.value })}
                    className="w-full px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs focus:ring-2 focus:ring-[#0f4c3a] focus:outline-hidden"
                  />
                </div>

                {/* Quy cách kỹ thuật chi tiết */}
                <div className="sm:col-span-2">
                  <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1">
                    Quy cách chi tiết &amp; Hướng dẫn gia công
                  </label>
                  <textarea
                    rows={3}
                    placeholder="VD: Gỗ thịt sấy đạt độ ẩm 8-12%, phủ sơn PU mờ Inchem cao cấp 70%, vát cạnh bo góc R5..."
                    value={formItem.specDetails}
                    onChange={(e) => setFormItem({ ...formItem, specDetails: e.target.value })}
                    className="w-full px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs focus:ring-2 focus:ring-[#0f4c3a] focus:outline-hidden"
                  />
                </div>

                {/* Checkbox duyệt mẫu */}
                <div className="sm:col-span-2 flex items-center gap-2 pt-1">
                  <input
                    type="checkbox"
                    id="chkSampleApproved"
                    checked={formItem.approvedForUse}
                    onChange={(e) => setFormItem({ ...formItem, approvedForUse: e.target.checked })}
                    className="w-4 h-4 rounded text-[#0f4c3a] focus:ring-[#0f4c3a] border-slate-300 dark:border-slate-700"
                  />
                  <label htmlFor="chkSampleApproved" className="text-slate-700 dark:text-slate-300 font-medium cursor-pointer">
                    Được chỉ định sử dụng (không thay thế xác nhận mẫu hoặc duyệt revision)
                  </label>
                </div>
              </fieldset>
            </div>

            {/* Footer */}
            <div className="p-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/40 flex justify-end gap-2.5">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => { setShowAddModal(false); setCreatedMaterialId(null); setNewImageFile(null); void fetchMaterials(selectedProjectId); }}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={!canEdit || isSubmitting}
                onClick={handleSaveMaterial}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-[#0f4c3a] hover:bg-[#0c3c2e] text-white text-xs font-semibold disabled:opacity-50 transition-all cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                <span>{isSubmitting ? 'Đang Lưu...' : 'Lưu Vật Tư Vào Bảng Spec'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── Modal 2: Nhập Dữ Liệu Từ Excel (Spec Sheet Import) ─── */}
      {showImportModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in">
          <div className="relative w-full max-w-2xl bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
            {/* Header */}
            <div className="flex items-center justify-between p-5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/40">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-emerald-600 text-white flex items-center justify-center">
                  <FileSpreadsheet className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Nhập Danh Mục Vật Tư Từ Bảng Tính Excel (Spec Sheet)
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Hỗ trợ dán trực tiếp từ Microsoft Excel, Google Sheets hoặc file CSV
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowImportModal(false)}
                className="p-2 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Content */}
            <div className="p-6 overflow-y-auto space-y-4 text-xs">
              {/* Guidance card */}
              <div className="p-4 rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/60 dark:border-emerald-800/40 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-emerald-900 dark:text-emerald-300">
                    Cấu trúc các cột trong bảng tính (theo thứ tự):
                  </span>
                  <button
                    type="button"
                    onClick={handleDownloadCsvTemplate}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    <span>Tải file mẫu Excel (.csv)</span>
                  </button>
                </div>
                <div className="font-mono text-[11px] text-slate-600 dark:text-slate-400 bg-white dark:bg-slate-900 p-2.5 rounded-xl border border-emerald-100 dark:border-emerald-900/60 overflow-x-auto">
                  Mã Spec | Tên vật tư | Thương hiệu | Chủng loại | Xuất xứ | Quy cách kỹ thuật | Màu / tông
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  💡 Bạn có thể quét chọn các ô trong Excel, bấm <strong>Ctrl+C</strong> và dán thẳng (<strong>Ctrl+V</strong>) vào ô bên dưới.
                </p>
              </div>

              {/* Textarea */}
              <div>
                <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1">
                  Dán nội dung bảng tính sao chép từ Excel:
                </label>
                <textarea
                  rows={8}
                  placeholder={`SPEC-WD-09\tVán Gỗ Plywood Óc Chó 18mm\tAn Cường\tGỗ & Bề mặt\tViệt Nam\tKhổ 1220x2440x18mm CARB P2\tNâu óc chó\nSPEC-ST-05\tĐá Cẩm Thạch Trắng Calacatta\tNhập khẩu Ý\tĐá & Bề mặt\tÝ\tDày 20mm chống thấm\tMặt bàn đảo bếp`}
                  value={importText}
                  onChange={(e) => setImportText(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 font-mono text-[11px] focus:ring-2 focus:ring-[#0f4c3a] focus:outline-hidden"
                />
              </div>
            </div>

            {/* Footer */}
            <div className="p-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/40 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setShowImportModal(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={!canEdit || isSubmitting || !importText.trim()}
                onClick={handleImportExcelData}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-[#0f4c3a] hover:bg-[#0c3c2e] text-white text-xs font-semibold disabled:opacity-50 transition-all cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                <span>{isSubmitting ? 'Đang Nhập Dữ Liệu...' : 'Xác Nhận Nhập Vào Spec Lock'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

