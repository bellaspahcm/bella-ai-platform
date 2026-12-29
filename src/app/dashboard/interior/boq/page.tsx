'use client';

/**
 * Bella Interior OS — BOQ & BOM Commercial & Manufacturing Costing Page
 *
 * Implements the executive BOQ & BOM dashboard matching reference design:
 * - Top breadcrumb with project context (Villa Sunrise Renovation INT-2024-001)
 * - 4 Financial KPI cards (COGS 1.25B, Client Price 1.68B, Profit 430M, Gross Margin 25.6%)
 * - Tripartite Costing Itemized BOQ table with grouped two-tier headers
 * - Area subtotals for Living room, Master bedroom, Kitchen & Dining
 * - Switcher between BOQ (Commercial) and BOM (Production Bill of Materials)
 * - Bottom version audit link (R1.0 - Approved, Trần Thị Mai, 06/11/2026)
 * - Zero UI calculation: All data, formatting, formulas, and percentages are precomputed server-side.
 *
 * @module src/app/dashboard/interior/boq/page
 */

import React, { useState, useEffect, useRef, useMemo } from 'react';
import Link from 'next/link';
import InteriorUserBar from '@/components/interior/InteriorUserBar';
import InteriorBOMWorkspace from '@/components/interior/InteriorBOMWorkspace';
import {
  Home,
  Search,
  Bell,
  Building,
  ChevronDown,
  SlidersHorizontal,
  History,
  FileSpreadsheet,
  Settings,
  Download,
  Printer,
  Filter,
  Layers,
  Tag,
  TrendingUp,
  Percent,
  Folder,
  Calendar,
  User,
  Eye,
  CheckCircle2,
  X,
  FileText,
  MapPin,
  Maximize2,
  Plus,
  Pencil,
  Copy,
  Trash2,
  Lock,
  Unlock,
  Send,
  Check,
  RotateCcw,
  FilePlus,
  AlertCircle,
  RefreshCw,
} from 'lucide-react';

import type {
  BOQOverviewResponse,
  BOQLineItem,
  BOQZoneGroup,
  CreateBOQItemInput,
  UpdateBOQItemInput,
} from '@/products/bella-interior/domain/boq-overview.types';
import type { BOQStatus } from '@/products/bella-interior/domain/commercial-costing/types';
import { supabase } from '@/lib/supabase-client';

async function getAuthToken(): Promise<string | undefined> {
  const { data: authData } = await supabase.auth.getSession();
  let token = authData?.session?.access_token;
  if (!token && process.env.NODE_ENV === 'development') {
    try {
      const { data: signInData } = await supabase.auth.signInWithPassword({
        email: 'demo.interior@bellaspa.vn',
        password: 'password123',
      });
      token = signInData?.session?.access_token;
    } catch {
      // Non-critical fallback
    }
  }
  return token;
}

// Baseline initial state for instant zero-flicker render
const INITIAL_BOQ_OVERVIEW: BOQOverviewResponse = {
  tenantId: '',
  project: { id: '', code: '', name: '', breadcrumbLabel: '', clientName: '', areaSquareMeters: 0, areaFormatted: '—', location: '—', status: 'unknown', statusLabel: 'Chưa tải dữ liệu', statusBadgeClass: 'bg-slate-50 text-slate-700 border-slate-200' },
  kpis: {
    totalCogs: { rawValue: 0, formattedValue: '—', label: 'Tổng giá vốn nội bộ (COGS)', tooltip: 'Chưa có dữ liệu BOQ', trendLabel: 'Chưa có dữ liệu', trendClass: 'text-slate-500', iconName: 'Layers', iconBgClass: 'bg-slate-50 text-slate-600' },
    totalClientPrice: { rawValue: 0, formattedValue: '—', label: 'Tổng giá bán khách hàng', tooltip: 'Chưa có dữ liệu BOQ', trendLabel: 'Chưa có dữ liệu', trendClass: 'text-slate-500', iconName: 'Tag', iconBgClass: 'bg-slate-50 text-slate-600' },
    grossProfit: { rawValue: 0, formattedValue: '—', label: 'Lợi nhuận gộp dự kiến', tooltip: 'Chưa có dữ liệu BOQ', trendLabel: 'Chưa có dữ liệu', trendClass: 'text-slate-500', iconName: 'TrendingUp', iconBgClass: 'bg-slate-50 text-slate-600' },
    grossMargin: { rawPercentage: 0, formattedPercentage: '—', label: 'Gross Margin', sparklineTrend: [] },
  },
  activeView: 'boq', zoneGroups: [], bomMaterials: [],
  audit: { versionLabel: 'Chưa có revision', approvalDateFormatted: '—', approvedBy: '—' },
};

export interface InteriorProjectItem {
  id: string;
  code: string;
  name: string;
  status?: string;
  customer_name?: string | null;
  client_name?: string | null;
  site_address?: string | null;
  estimated_budget?: number | string | null;
}


export default function InteriorBOQPage() {
  const [data, setData] = useState<BOQOverviewResponse>(INITIAL_BOQ_OVERVIEW);
  const [currentTab, setCurrentTab] = useState<'boq' | 'bom'>('boq');
  const [selectedItems, setSelectedItems] = useState<Record<string, boolean>>({});
  const [selectedDrawerItem, setSelectedDrawerItem] = useState<BOQLineItem | null>(null);

  // Project selection & switcher dropdown state
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');
  const [projectOptions, setProjectOptions] = useState<InteriorProjectItem[]>([]);
  const [showProjectDropdown, setShowProjectDropdown] = useState<boolean>(false);
  const [projectSearchQuery, setProjectSearchQuery] = useState<string>('');
  const dropdownRef = useRef<HTMLDivElement>(null);

  // Modals
  const [showCompareModal, setShowCompareModal] = useState<boolean>(false);
  const [showHistoryModal, setShowHistoryModal] = useState<boolean>(false);
  const [showQuoteModal, setShowQuoteModal] = useState<boolean>(false);
  const [showFilterBar, setShowFilterBar] = useState<boolean>(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [toastType, setToastType] = useState<'success' | 'error'>('success');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [boqLoadError, setBoqLoadError] = useState<string | null>(null);
  const [isLoadingBoq, setIsLoadingBoq] = useState<boolean>(false);
  const [boqRefreshKey, setBoqRefreshKey] = useState<number>(0);

  // Manual Workspace Modals &amp; Form State
  const [showAddItemModal, setShowAddItemModal] = useState<boolean>(false);
  const [showEditItemModal, setShowEditItemModal] = useState<boolean>(false);
  const [showAddZoneModal, setShowAddZoneModal] = useState<boolean>(false);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);

  // Form Fields
  const [formZoneId, setFormZoneId] = useState<string>('');
  const [formCategory, setFormCategory] = useState<string>('');
  const [formItemName, setFormItemName] = useState<string>('');
  const [formSpecs, setFormSpecs] = useState<string>('');
  const [formUnit, setFormUnit] = useState<string>('Bộ');
  const [formQuantity, setFormQuantity] = useState<number>(0);
  const [formInternalCost, setFormInternalCost] = useState<number>(0);
  const [formClientPrice, setFormClientPrice] = useState<number>(0);

  // Zone State
  const [newZoneName, setNewZoneName] = useState<string>('');

  const hasBoq = data.versionNumber !== undefined;
  const boqStatus = data.status;
  const isEditable = hasBoq && boqStatus === 'draft';

  const showNotification = (msg: string, type: 'success' | 'error' = 'success') => {
    setToastType(type);
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3800);
  };

  // Read projectId from URL query param if present
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const pId = params.get('projectId');
      if (pId) setSelectedProjectId(pId);
    }
  }, []);

  // Load real projects from API
  useEffect(() => {
    let isMounted = true;
    async function loadProjects() {
      try {
        const res = await fetch('/api/interior/projects', { cache: 'no-store' });
        if (res.ok) {
          const json = await res.json();
          const rawItems = Array.isArray(json.data?.projects) ? json.data.projects as Record<string, unknown>[] : [];
          const items: InteriorProjectItem[] = rawItems.flatMap((item) => {
            if (typeof item.id !== 'string' || typeof item.name !== 'string' || typeof item.code !== 'string') return [];
            return [{
              id: item.id,
              code: item.code,
              name: item.name,
              status: typeof item.status === 'string' ? item.status : undefined,
              customer_name: typeof item.customerName === 'string' ? item.customerName : null,
              site_address: typeof item.siteAddress === 'string' ? item.siteAddress : null,
              estimated_budget: typeof item.estimatedBudget === 'number' || typeof item.estimatedBudget === 'string' ? item.estimatedBudget : null,
            }];
          });
          if (isMounted) {
            setProjectOptions(items);
            const params = new URLSearchParams(window.location.search);
            const requested = params.get('projectId');
            if (requested && items.some((item) => item.id === requested)) setSelectedProjectId(requested);
            else if (items.length === 1) setSelectedProjectId(items[0].id);
          }
        }
      } catch {
        if (isMounted) setBoqLoadError('Không thể tải danh sách dự án.');
      }
    }
    loadProjects();
    return () => {
      isMounted = false;
    };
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

  const currentProject = useMemo(() => {
    const found = projectOptions.find((p) => p.id === selectedProjectId);
    if (found) return found;
    return { id: '', code: '', name: '', customer_name: null, site_address: null };
  }, [projectOptions, selectedProjectId]);

  const handleSelectProject = (projectId: string) => {
    setSelectedProjectId(projectId);
    setShowProjectDropdown(false);
    const proj = projectOptions.find((p) => p.id === projectId);
    setData(INITIAL_BOQ_OVERVIEW);
    if (proj) setData((prev) => ({ ...prev, project: { ...prev.project, id: proj.id, code: proj.code, name: proj.name, clientName: proj.customer_name || proj.client_name || 'Chưa có dữ liệu', location: proj.site_address || 'Chưa có dữ liệu' } }));
    const url = new URL(window.location.href);
    url.searchParams.set('projectId', projectId);
    window.history.pushState(null, '', url.toString());
  };

  const executeBOQAction = async (payload: unknown, successMsg?: string) => {
    setIsSubmitting(true);
    try {
      const token = await getAuthToken();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) {
        headers['Authorization'] = `Bearer ${token}`;
      }

      const requestBody = {
        ...((payload && typeof payload === 'object') ? payload : {}),
        projectId: selectedProjectId,
        boqId: data.boqId,
        expectedUpdatedAt: data.updatedAt,
        idempotencyKey: window.crypto.randomUUID(),
      };

      const res = await fetch('/api/interior/boq', {
        method: 'POST',
        headers,
        body: JSON.stringify(requestBody),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        const errorCode = typeof json.error === 'string' ? json.error : '';
        const errorMessage = errorCode === 'BOQ_COMMERCIAL_FIELDS_ACCESS_REQUIRED'
          ? 'Cần quyền đọc giá vốn và giá bán của dự án để sửa BOQ.'
          : errorCode === 'BOQ_CONCURRENT_EDIT'
            ? 'BOQ vừa được người khác cập nhật. Tải lại dữ liệu rồi áp dụng thay đổi của bạn.'
          : errorCode === 'BOQ_APPROVED_DESIGN_REVISION_REQUIRED'
            ? 'Cần có revision thiết kế đang được duyệt trước khi tạo BOQ.'
          : errorCode === 'BOQ_CREATE_DENIED'
            ? 'Tài khoản không có quyền tạo BOQ cho dự án này.'
          : errorCode === 'BOQ_PROJECT_ROOM_ZONE_REQUIRED'
            ? 'Hạng mục phải gắn với khu vực đã khai báo trong hồ sơ dự án.'
            : errorCode === 'ROOM_ZONE_NAME_ALREADY_EXISTS'
              ? 'Dự án đã có khu vực cùng tên.'
            : errorCode === 'ROOM_ZONE_IN_USE'
              ? 'Không thể xóa khu vực đang được bản vẽ, BOQ, takeoff hoặc thi công tham chiếu.'
            : errorCode === 'ROOM_ZONE_CREATE_DENIED' || errorCode === 'ROOM_ZONE_DELETE_DENIED'
              ? 'Tài khoản không có quyền thay đổi khu vực thiết kế của dự án.'
              : errorCode === 'BOQ_APPROVAL_DENIED'
                ? 'Không thể duyệt BOQ. Kiểm tra quyền duyệt, người lập và revision thiết kế đã duyệt.'
                : errorCode === 'BOQ_TECHNICAL_DRAWING_REQUIRED'
                  ? 'Chưa thể tiếp tục BOQ: revision thiết kế đã duyệt cần có ít nhất một file bản vẽ kỹ thuật đã lưu.'
                : errorCode === 'BOQ_PERSISTENCE_REJECTED'
                  ? 'Cơ sở dữ liệu từ chối lưu BOQ. Không có xác nhận thay đổi.'
                  : errorCode === 'BOQ_SAMPLE_RESET_DISABLED'
                    ? 'Chức năng đặt lại dữ liệu mẫu đã bị tắt.'
                    : errorCode || 'Thao tác không thành công';
        throw new Error(errorMessage);
      }

      // Re-read the authorized project RPC after commit; never treat request data as persisted state.
      setBoqRefreshKey((value) => value + 1);

      if (successMsg) {
        showNotification(successMsg, 'success');
      }
      return json.data;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Có lỗi xảy ra khi cập nhật BOQ';
      showNotification(msg, 'error');
      throw err;
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleOpenAddItem = (zoneId?: string) => {
    const targetZone = zoneId || '';
    setFormZoneId(targetZone);
    setFormCategory('');
    setFormItemName('');
    setFormSpecs('');
    setFormUnit('Bộ');
    setFormQuantity(0);
    setFormInternalCost(0);
    setFormClientPrice(0);
    setShowAddItemModal(true);
  };

  const handleCreateBOQDraft = async () => {
    try {
      const result = await executeBOQAction({ action: 'create_draft' });
      showNotification(result?.alreadyExists
        ? 'Dự án đã có BOQ. Đã tải lại phiên bản hiện hành.'
        : 'Đã tạo bản nháp BOQ từ revision thiết kế đã duyệt.');
    } catch {
      // executeBOQAction already shows the scoped server error.
    }
  };

  const handleSaveAddItem = async () => {
    if (!formItemName.trim() || !formCategory || formInternalCost <= 0 || formClientPrice <= 0 || formQuantity <= 0) {
      showNotification('Nhập tên, nhóm cấu kiện, số lượng và đơn giá thực tế trước khi lưu.', 'error');
      return;
    }
    if (!formZoneId) {
      showNotification('Vui lòng chọn khu vực', 'error');
      return;
    }
    await executeBOQAction(
      {
        action: 'add_item',
        item: {
          zoneId: formZoneId,
          itemName: formItemName.trim(),
          specifications: formSpecs.trim(),
          category: formCategory,
          unit: formUnit,
          quantity: Math.max(0.01, formQuantity),
          internalUnitCost: Math.max(0, formInternalCost),
          clientUnitPrice: Math.max(0, formClientPrice),
        },
      },
      `Đã thêm cấu kiện "${formItemName.trim()}" thành công`
    );
    setShowAddItemModal(false);
  };

  const handleOpenEditItem = (item: BOQLineItem, zoneId: string) => {
    setEditingItemId(item.id);
    setFormZoneId(zoneId);
    setFormItemName(item.itemName);
    setFormSpecs(item.specifications);
    setFormUnit(item.unit);
    setFormQuantity(item.quantity);
    setFormInternalCost(item.internalUnitCost);
    setFormClientPrice(item.clientUnitPrice);
    setShowEditItemModal(true);
  };

  const handleSaveEditItem = async () => {
    if (!editingItemId) return;
    if (!formItemName.trim()) {
      showNotification('Vui lòng nhập tên cấu kiện', 'error');
      return;
    }
    await executeBOQAction(
      {
        action: 'update_item',
        item: {
          itemId: editingItemId,
          itemName: formItemName.trim(),
          specifications: formSpecs.trim(),
          unit: formUnit,
          quantity: Math.max(0.01, formQuantity),
          internalUnitCost: Math.max(0, formInternalCost),
          clientUnitPrice: Math.max(0, formClientPrice),
        },
      },
      `Đã cập nhật cấu kiện "${formItemName.trim()}" thành công`
    );
    setShowEditItemModal(false);
    setEditingItemId(null);
  };

  const handleDuplicateItem = async (itemId: string, itemName: string) => {
    await executeBOQAction(
      {
        action: 'duplicate_item',
        duplicate: { itemId },
      },
      `Đã nhân bản cấu kiện "${itemName}"`
    );
  };

  const handleDeleteItem = async (itemId: string, itemName: string) => {
    if (!window.confirm(`Bạn có chắc chắn muốn xóa cấu kiện "${itemName}" khỏi dự toán?`)) {
      return;
    }
    await executeBOQAction(
      {
        action: 'delete_item',
        itemId,
      },
      `Đã xóa cấu kiện "${itemName}"`
    );
  };

  const handleSaveAddZone = async () => {
    if (!newZoneName.trim()) {
      showNotification('Vui lòng nhập tên khu vực', 'error');
      return;
    }
    const result = await executeBOQAction(
      {
        action: 'add_zone',
        zoneName: newZoneName.trim(),
      },
      `Đã thêm khu vực "${newZoneName.trim()}"`
    );
    if (typeof result?.zoneId === 'string') setFormZoneId(result.zoneId);
    setNewZoneName('');
    setShowAddZoneModal(false);
  };

  const handleDeleteZone = async (zoneId: string, zoneName: string) => {
    if (!window.confirm(`Xóa khu vực trống "${zoneName}"? Khu vực đang được bản vẽ, BOQ, takeoff hoặc thi công tham chiếu sẽ không thể xóa.`)) {
      return;
    }
    await executeBOQAction(
      {
        action: 'delete_zone',
        zoneId,
      },
      `Đã xóa khu vực "${zoneName}"`
    );
  };

  const handleStatusTransition = async (targetStatus: BOQStatus) => {
    const statusLabels: Record<BOQStatus, string> = {
      draft: 'Bản nháp (Draft)',
      under_review: 'Gửi duyệt (Under Review)',
      approved: 'Phê duyệt chính thức (Approved)',
      locked_for_contract: 'Khóa theo Hợp đồng (Locked)',
    };
    if (
      targetStatus === 'approved' &&
      !window.confirm('Xác nhận phê duyệt BOQ? Sau khi duyệt, dự toán sẽ trở thành BẤT BIẾN, mọi sửa đổi phải tạo Revision mới.')
    ) {
      return;
    }
    await executeBOQAction(
      {
        action: 'update_status',
        transition: { targetStatus },
      },
      `Trạng thái dự toán đã chuyển sang: ${statusLabels[targetStatus]}`
    );
  };

  const handleCreateRevision = async () => {
    if (!window.confirm('Tạo Revision dự thảo mới? Hệ thống sẽ giữ nguyên phiên bản đã duyệt và mở phiên bản mới ở trạng thái Nháp để bạn hiệu chỉnh.')) {
      return;
    }
    await executeBOQAction(
      {
        action: 'create_revision',
        revision: {},
      },
      'Đã khởi tạo Revision mới thành công! Hiện bạn có thể chỉnh sửa dự toán.'
    );
  };

  useEffect(() => {
    let isMounted = true;
    if (!selectedProjectId) {
      setData(INITIAL_BOQ_OVERVIEW);
      setIsLoadingBoq(false);
      return () => { isMounted = false; };
    }

    const project = projectOptions.find((item) => item.id === selectedProjectId);
    setIsLoadingBoq(true);
    setBoqLoadError(null);
    setData({ ...INITIAL_BOQ_OVERVIEW, project: { ...INITIAL_BOQ_OVERVIEW.project, id: selectedProjectId, code: project?.code || '', name: project?.name || '', clientName: project?.customer_name || project?.client_name || 'Chưa có dữ liệu', location: project?.site_address || 'Chưa có dữ liệu', status: project?.status || 'unknown', statusLabel: project?.status || 'Chưa có trạng thái' } });

    async function fetchBOQData() {
      try {
        const token = await getAuthToken();
        const headers: Record<string, string> = {};
        if (token) headers.Authorization = `Bearer ${token}`;
        const res = await fetch(`/api/interior/boq?projectId=${encodeURIComponent(selectedProjectId)}`, { headers, cache: 'no-store' });
        const json = await res.json();
        if (!res.ok || !json.success || !json.data || !Array.isArray(json.data.boqs)) {
          throw new Error(typeof json.error === 'string' ? json.error : 'Không thể tải dự toán từ dữ liệu dự án.');
        }
        if (!isMounted) return;
        const raw = json.data.boqs[0] as Record<string, unknown> | undefined;
        if (!raw) return;
        const rawItems = Array.isArray(raw.items) ? raw.items as Record<string, unknown>[] : [];
        const hasBoqItems = rawItems.length > 0;
        const rawZones = Array.isArray(json.data.roomZones)
          ? (json.data.roomZones as unknown[]).flatMap((zone): Record<string, unknown>[] => {
            if (typeof zone !== 'object' || zone === null || Array.isArray(zone)) return [];
            const row = zone as Record<string, unknown>;
            return typeof row.id === 'string' && typeof row.name === 'string' ? [row] : [];
          })
          : [];
        const currency = (value: unknown) => typeof value === 'number' ? `${new Intl.NumberFormat('vi-VN').format(value)} đ` : 'Không có quyền truy cập';
        const amount = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : 0;
        const grouped = new Map<string, { zoneName: string; items: Record<string, unknown>[] }>();
        for (const zone of rawZones) {
          grouped.set(zone.id as string, { zoneName: zone.name as string, items: [] });
        }
        for (const item of rawItems) {
          const zoneId = typeof item.roomZoneId === 'string' ? item.roomZoneId : 'unassigned';
          const zone = grouped.get(zoneId) || {
            zoneName: typeof item.roomZoneName === 'string' ? item.roomZoneName : 'Chưa gán khu vực',
            items: [],
          };
          zone.items.push(item);
          grouped.set(zoneId, zone);
        }
        const zoneGroups: BOQZoneGroup[] = Array.from(grouped.entries()).map(([zoneId, zone]) => {
          const items = zone.items;
          const mappedItems: BOQLineItem[] = items.map((item, index) => {
            const internalUnitCost = item.internalUnitCost;
            const internalTotalCost = item.internalTotalCost;
            const clientUnitPrice = item.clientUnitPrice;
            const clientTotalPrice = item.clientTotalPrice;
            const grossMarginAmount = item.grossMarginAmount;
            const grossMarginPercent = item.grossMarginPercent;
            const itemName = typeof item.itemName === 'string' ? item.itemName : 'Chưa đặt tên';
            const specifications = typeof item.specifications === 'string' ? item.specifications : item.specifications ? JSON.stringify(item.specifications) : '';
            const quantity = amount(item.quantity);
            return {
              id: typeof item.id === 'string' ? item.id : `${zoneId}-${index}`,
              itemNumber: index + 1,
              itemName,
              specifications,
              unit: typeof item.unit === 'string' ? item.unit : '',
              quantity,
              quantityFormatted: new Intl.NumberFormat('vi-VN').format(quantity),
              internalUnitCost: amount(internalUnitCost), internalUnitCostFormatted: currency(internalUnitCost),
              internalTotalCost: amount(internalTotalCost), internalTotalCostFormatted: currency(internalTotalCost),
              clientUnitPrice: amount(clientUnitPrice), clientUnitPriceFormatted: currency(clientUnitPrice),
              clientTotalPrice: amount(clientTotalPrice), clientTotalPriceFormatted: currency(clientTotalPrice),
              grossMarginAmount: amount(grossMarginAmount), grossMarginFormatted: currency(grossMarginAmount),
              grossMarginPercent: amount(grossMarginPercent), grossMarginPercentFormatted: typeof grossMarginPercent === 'number' ? `${grossMarginPercent.toFixed(1)}%` : 'Không có quyền truy cập',
            };
          });
          const subtotalCogs = mappedItems.reduce((sum, item) => sum + item.internalTotalCost, 0);
          const subtotalPrice = mappedItems.reduce((sum, item) => sum + item.clientTotalPrice, 0);
          const subtotalProfit = mappedItems.reduce((sum, item) => sum + item.grossMarginAmount, 0);
          const margin = subtotalPrice > 0 ? subtotalProfit / subtotalPrice * 100 : 0;
          const hasItems = mappedItems.length > 0;
          return {
            zoneId,
            zoneName: zone.zoneName,
            subtotalCogs, subtotalCogsFormatted: hasItems ? currency(items.every((item) => typeof item.internalTotalCost === 'number') ? subtotalCogs : null) : '—',
            subtotalPrice, subtotalPriceFormatted: hasItems ? currency(items.every((item) => typeof item.clientTotalPrice === 'number') ? subtotalPrice : null) : '—',
            subtotalProfit, subtotalProfitFormatted: hasItems ? currency(items.every((item) => typeof item.grossMarginAmount === 'number') ? subtotalProfit : null) : '—',
            subtotalMarginPercent: margin, subtotalMarginPercentFormatted: hasItems ? (items.every((item) => typeof item.grossMarginPercent === 'number') ? `${margin.toFixed(1)}%` : 'Không có quyền truy cập') : '—',
            items: mappedItems,
          };
        });
        const normalizedStatus = raw.status === 'review' ? 'under_review' : raw.status;
        const status = ['draft', 'under_review', 'approved', 'locked_for_contract'].includes(String(normalizedStatus)) ? normalizedStatus as BOQStatus : undefined;
        const totalInternal = raw.totalInternalCost;
        const totalClient = raw.totalClientPrice;
        const totalProfit = raw.totalGrossMargin;
        const grossMargin = typeof totalClient === 'number' && totalClient > 0 && typeof totalProfit === 'number' ? totalProfit / totalClient * 100 : null;
        const version = typeof raw.versionNumber === 'number' ? raw.versionNumber : undefined;
        setData({
          tenantId: '',
          project: { id: selectedProjectId, code: project?.code || '', name: project?.name || '', breadcrumbLabel: `${project?.name || ''} (${project?.code || ''})`, clientName: project?.customer_name || project?.client_name || 'Chưa có dữ liệu', areaSquareMeters: 0, areaFormatted: 'Chưa có dữ liệu', location: project?.site_address || 'Chưa có dữ liệu', status: project?.status || 'unknown', statusLabel: project?.status || 'Chưa có trạng thái', statusBadgeClass: 'bg-slate-50 text-slate-700 border-slate-200' },
          kpis: {
            totalCogs: { rawValue: amount(totalInternal), formattedValue: hasBoqItems ? currency(totalInternal) : '—', label: 'Tổng giá vốn nội bộ (COGS)', tooltip: hasBoqItems ? 'Tổng từ bản BOQ đang hiển thị' : 'Chưa có hạng mục BOQ để tính', trendLabel: 'Không có dữ liệu xu hướng', trendClass: 'text-slate-500', iconName: 'Layers', iconBgClass: 'bg-blue-50 text-blue-600' },
            totalClientPrice: { rawValue: amount(totalClient), formattedValue: hasBoqItems ? currency(totalClient) : '—', label: 'Tổng giá bán khách hàng', tooltip: hasBoqItems ? 'Tổng từ bản BOQ đang hiển thị' : 'Chưa có hạng mục BOQ để tính', trendLabel: 'Không có dữ liệu xu hướng', trendClass: 'text-slate-500', iconName: 'Tag', iconBgClass: 'bg-emerald-50 text-emerald-600' },
            grossProfit: { rawValue: amount(totalProfit), formattedValue: hasBoqItems ? currency(totalProfit) : '—', label: 'Lợi nhuận gộp dự kiến', tooltip: hasBoqItems ? 'Tổng từ bản BOQ đang hiển thị' : 'Chưa có hạng mục BOQ để tính', trendLabel: 'Không có dữ liệu xu hướng', trendClass: 'text-slate-500', iconName: 'TrendingUp', iconBgClass: 'bg-emerald-50 text-emerald-600' },
            grossMargin: { rawPercentage: grossMargin || 0, formattedPercentage: !hasBoqItems ? '—' : grossMargin === null ? 'Không có quyền truy cập' : `${grossMargin.toFixed(1)}%`, label: 'Biên lợi nhuận BOQ', sparklineTrend: [] },
          },
          activeView: 'boq', zoneGroups, bomMaterials: [],
          boqId: typeof raw.id === 'string' ? raw.id : undefined,
          updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : undefined,
          audit: { versionLabel: version === undefined ? 'Chưa có revision' : `R${version}`, approvalDateFormatted: '—', approvedBy: '—' },
          ...(status ? { status } : {}), ...(version === undefined ? {} : { versionNumber: version }),
        });
      } catch (error) {
        if (isMounted) {
          const errorMessage = error instanceof Error ? error.message : '';
          setBoqLoadError(errorMessage === 'BOQ_ROOM_ZONE_LOOKUP_FAILED'
            ? 'Không thể tải danh sách khu vực của dự án. Hãy tải lại trước khi tiếp tục.'
            : errorMessage === 'INTERIOR_BOQ_LOOKUP_FAILED'
              ? 'Không thể tải dữ liệu dự toán của dự án. Hãy tải lại trước khi tiếp tục.'
              : errorMessage || 'Không thể tải dữ liệu BOQ.');
          setData(INITIAL_BOQ_OVERVIEW);
        }
      } finally {
        if (isMounted) setIsLoadingBoq(false);
      }
    }
    void fetchBOQData();
    return () => { isMounted = false; };
  }, [selectedProjectId, projectOptions, boqRefreshKey]);

  const handleToggleCheck = (id: string) => {
    setSelectedItems((prev) => ({
      ...prev,
      [id]: !prev[id],
    }));
  };

  const handleExportReport = () => {
    setToastMessage('Đang kết xuất báo cáo dự toán thương mại BOQ (PDF/Excel)...');
    setTimeout(() => setToastMessage(null), 3500);
  };

  return (
    <div className="min-h-screen bg-[#f8fafc] text-slate-800 dark:bg-slate-950 dark:text-slate-100 p-4 sm:p-6 lg:p-8 space-y-5">
      {/* ─── Toast Feedback ─── */}
      {toastMessage && (
        <div className="fixed top-6 right-6 z-50 flex items-center gap-2.5 px-4 py-3 rounded-xl bg-slate-900 text-white shadow-xl border border-slate-700 text-xs font-semibold animate-in fade-in slide-in-from-top-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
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

      {/* ─── Top Header: Breadcrumbs &amp; Search / User Bar ─── */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        {/* Breadcrumb + Interactive Project Switcher Dropdown */}
        <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-500 dark:text-slate-400 min-w-0">
          <Link
            href="/dashboard/interior"
            className="hover:text-slate-900 dark:hover:text-white transition-colors flex items-center gap-1"
          >
            <Home className="w-3.5 h-3.5 text-slate-400" />
          </Link>
          <span className="text-slate-300 dark:text-slate-700">&rsaquo;</span>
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
              onClick={() => setShowProjectDropdown((prev) => !prev)}
              className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/80 text-slate-900 dark:text-white border border-slate-200/90 dark:border-slate-800 shadow-2xs transition-all cursor-pointer group max-w-full"
              title="Nhấn để đổi sang dự án khác"
            >
              <Building className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span className="font-bold text-slate-900 dark:text-white truncate max-w-[150px] sm:max-w-[320px]">
                {currentProject.name || 'Chọn dự án'}
              </span>
              <span className="text-[11px] font-mono text-slate-400 font-normal hidden sm:inline">
                ({currentProject.code || '—'})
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

        {/* Search, Notifications &amp; User */}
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

      {/* ─── Project Title &amp; Metadata &amp; Action Buttons Row ─── */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          {/* Title &amp; Status Badges */}
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white tracking-tight">
              {data.project.name || 'Chưa chọn dự án'}
            </h1>
            <span
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold border ${
                !hasBoq
                  ? 'bg-slate-50 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700'
                  : boqStatus === 'draft'
                  ? 'bg-amber-50 text-amber-800 border-amber-300 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-700'
                  : boqStatus === 'under_review'
                  ? 'bg-blue-50 text-blue-800 border-blue-300 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-700'
                  : boqStatus === 'approved'
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-300 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-700'
                  : 'bg-purple-50 text-purple-800 border-purple-300 dark:bg-purple-950/40 dark:text-purple-300 dark:border-purple-700'
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  !hasBoq
                    ? 'bg-slate-400'
                    : boqStatus === 'draft'
                    ? 'bg-amber-500'
                    : boqStatus === 'under_review'
                    ? 'bg-blue-500'
                    : boqStatus === 'approved'
                    ? 'bg-emerald-500'
                    : 'bg-purple-500'
                }`}
              />
              <span>
                {!hasBoq
                  ? 'Chưa có dự toán BOQ'
                  : boqStatus === 'draft'
                  ? 'Bản nháp (Draft)'
                  : boqStatus === 'under_review'
                  ? 'Đang duyệt (Under Review)'
                  : boqStatus === 'approved'
                  ? 'Đã duyệt (Approved)'
                  : 'Khóa hợp đồng (Locked)'}
              </span>
            </span>

            {/* Revision Tag */}
            <span className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
              {data.audit.versionLabel}
            </span>
          </div>

          {/* Metadata line */}
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mt-1.5">
            <div className="flex items-center gap-1 font-medium">
              <User className="w-3.5 h-3.5 text-slate-400" />
              <span>Khách hàng:</span>
              <span className="font-bold text-slate-800 dark:text-slate-200">
                {data.project.clientName}
              </span>
            </div>
            <span className="text-slate-300 dark:text-slate-700">|</span>
            <div className="font-medium">
              <span>Diện tích:</span>{' '}
              <span className="font-bold text-slate-800 dark:text-slate-200">
                {data.project.areaFormatted}
              </span>
            </div>
            <span className="text-slate-300 dark:text-slate-700">|</span>
            <div className="flex items-center gap-1 font-medium">
              <MapPin className="w-3.5 h-3.5 text-slate-400" />
              <span>Địa điểm:</span>{' '}
              <span className="font-bold text-slate-800 dark:text-slate-200">
                {data.project.location}
              </span>
            </div>
            <span className="text-slate-300 dark:text-slate-700">|</span>
            <div className="flex items-center gap-1 font-medium">
              {!hasBoq ? (
                <span className="text-slate-500 font-semibold">Chưa có dữ liệu dự toán</span>
              ) : isEditable ? (
                <span className="text-amber-600 font-bold flex items-center gap-1">
                  <Unlock className="w-3 h-3" />
                  Chế độ: Đang soạn thảo
                </span>
              ) : (
                <span className="text-emerald-700 dark:text-emerald-400 font-semibold flex items-center gap-1">
                  <Lock className="w-3 h-3" />
                  Chế độ: Bất biến (Đã khóa)
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Action Buttons: Lifecycle &amp; Workspace Controls */}
        <div className="flex flex-wrap items-center gap-2">
          {!hasBoq && selectedProjectId && (
            <button
              type="button"
              onClick={() => void handleCreateBOQDraft()}
              disabled={isSubmitting || isLoadingBoq || Boolean(boqLoadError)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-bold shadow-sm transition-all cursor-pointer"
            >
              <FilePlus className="w-3.5 h-3.5" />
              <span>Tạo BOQ nháp từ thiết kế đã duyệt</span>
            </button>
          )}
          {/* Draft Mode Actions */}
              {hasBoq && boqStatus === 'draft' && (
            <>
              <button
                type="button"
                onClick={() => setShowAddZoneModal(true)}
                disabled={isSubmitting}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 shadow-2xs transition-all cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 text-slate-500" />
                <span>+ Thêm khu vực</span>
              </button>

              <button
                type="button"
                onClick={() => handleOpenAddItem()}
                disabled={isSubmitting}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold shadow-sm transition-all cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>+ Thêm cấu kiện</span>
              </button>

              <button
                type="button"
                onClick={() => handleStatusTransition('under_review')}
                disabled={isSubmitting}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-sm transition-all cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Gửi duyệt (Submit)</span>
              </button>
            </>
          )}

          {/* Under Review Actions */}
          {hasBoq && boqStatus === 'under_review' && (
            <>
              <button
                type="button"
                onClick={() => handleStatusTransition('approved')}
                disabled={isSubmitting}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm transition-all cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Phê duyệt BOQ (Approve)</span>
              </button>

              <button
                type="button"
                onClick={() => handleStatusTransition('draft')}
                disabled={isSubmitting}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-800 text-xs font-semibold text-amber-700 dark:text-amber-400 hover:bg-amber-50 shadow-2xs transition-all cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Trả về Draft</span>
              </button>
            </>
          )}

          {/* Approved &amp; Locked Actions */}
          {hasBoq && (boqStatus === 'approved' || boqStatus === 'locked_for_contract') && (
            <>
              <button
                type="button"
                onClick={handleCreateRevision}
                disabled={isSubmitting}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-extrabold shadow-sm transition-all cursor-pointer"
                title="Tạo phiên bản dự thảo mới (R2.0) từ dữ liệu đã duyệt để tiếp tục chỉnh sửa"
              >
                <FilePlus className="w-3.5 h-3.5" />
                <span>Tạo Revision mới (Chỉnh sửa)</span>
              </button>

              {boqStatus === 'approved' && (
                <button
                  type="button"
                  onClick={() => handleStatusTransition('locked_for_contract')}
                  disabled={isSubmitting}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-purple-700 hover:bg-purple-800 text-white text-xs font-bold shadow-sm transition-all cursor-pointer"
                  title="Khóa dự toán gắn kết với hợp đồng chính thức"
                >
                  <Lock className="w-3.5 h-3.5" />
                  <span>Khóa Hợp đồng</span>
                </button>
              )}
            </>
          )}

          {/* Standard Navigation &amp; History Modals */}
          <button
            type="button"
            onClick={() => setShowCompareModal(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 shadow-2xs transition-all cursor-pointer"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-slate-500" />
            <span className="hidden sm:inline">So sánh</span>
          </button>

          <button
            type="button"
            onClick={() => setShowHistoryModal(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 shadow-2xs transition-all cursor-pointer"
          >
            <History className="w-3.5 h-3.5 text-slate-500" />
            <span className="hidden sm:inline">Lịch sử</span>
          </button>

          {/* Lập Báo giá / Hợp đồng */}
          <button
            type="button"
            onClick={() => setShowQuoteModal(true)}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#0f4c3a] hover:bg-[#0c3c2e] text-white text-xs font-bold shadow-sm hover:shadow transition-all cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>Lập Báo giá</span>
            <ChevronDown className="w-3.5 h-3.5 ml-0.5 opacity-80" />
          </button>
        </div>
      </div>

      {/* ─── Lifecycle Sub-navigation Tabs ─── */}
      <div className="border-b border-slate-200/80 dark:border-slate-800 flex items-center gap-6 overflow-x-auto text-xs font-semibold">
        <Link
          href="/dashboard/interior/projects"
          className="pb-3 border-b-2 border-transparent text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white whitespace-nowrap transition-colors"
        >
          Tổng quan
        </Link>
        <Link
          href={`/dashboard/interior/design?projectId=${encodeURIComponent(selectedProjectId)}`}
          className="pb-3 border-b-2 border-transparent text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white whitespace-nowrap transition-colors"
        >
          Thiết kế
        </Link>
        <Link
          href={`/dashboard/interior/materials?projectId=${encodeURIComponent(selectedProjectId)}`}
          className="pb-3 border-b-2 border-transparent text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white whitespace-nowrap transition-colors"
        >
          Vật liệu
        </Link>
        <button
          type="button"
          className="pb-3 border-b-2 border-[#0f4c3a] text-[#0f4c3a] dark:border-emerald-400 dark:text-emerald-400 font-bold whitespace-nowrap transition-colors"
        >
          BOQ &amp; BOM
        </button>
        <Link
          href={`/dashboard/interior/production?projectId=${encodeURIComponent(selectedProjectId)}`}
          className="pb-3 border-b-2 border-transparent text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white whitespace-nowrap transition-colors"
        >
          Sản xuất
        </Link>
        <Link
          href={`/dashboard/interior/installation?projectId=${encodeURIComponent(selectedProjectId)}`}
          className="pb-3 border-b-2 border-transparent text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white whitespace-nowrap transition-colors"
        >
          Thi công
        </Link>
        <Link
          href={`/dashboard/interior/reports?projectId=${encodeURIComponent(selectedProjectId)}`}
          className="pb-3 border-b-2 border-transparent text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white whitespace-nowrap transition-colors"
        >
          Báo cáo
        </Link>
      </div>

      {(boqLoadError || !selectedProjectId || isLoadingBoq || (hasBoq && !data.zoneGroups.length)) && (
        <div className={`rounded-xl border p-4 text-sm ${boqLoadError ? 'border-rose-200 bg-rose-50 text-rose-800' : 'border-slate-200 bg-white text-slate-700'}`}>
          {boqLoadError || (!selectedProjectId ? 'Chọn dự án để xem BOQ và BOM.' : isLoadingBoq ? 'Đang tải BOQ của dự án…' : 'Đã có phiên bản BOQ nhưng chưa có hạng mục được lưu.')}
        </div>
      )}

      {/* ─── 4 Financial KPI Cards ─── */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* KPI 1: Tổng giá vốn nội bộ (COGS) */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-5 border border-slate-200/80 dark:border-slate-800/80 shadow-2xs relative">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-400">
              <span>{data.kpis.totalCogs.label}</span>
              <span title={data.kpis.totalCogs.tooltip} className="cursor-help text-slate-400">ⓘ</span>
            </div>
            <div className="w-9 h-9 rounded-xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 flex items-center justify-center shrink-0">
              <Layers className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2 text-2xl font-extrabold text-slate-900 dark:text-white tracking-tight">
            {data.kpis.totalCogs.formattedValue}
          </div>
          <div className="mt-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
            {data.kpis.totalCogs.trendLabel}
          </div>
        </div>

        {/* KPI 2: Tổng giá bán khách hàng */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-5 border border-slate-200/80 dark:border-slate-800/80 shadow-2xs relative">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-400">
              <span>{data.kpis.totalClientPrice.label}</span>
              <span title={data.kpis.totalClientPrice.tooltip} className="cursor-help text-slate-400">ⓘ</span>
            </div>
            <div className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 flex items-center justify-center shrink-0">
              <Tag className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2 text-2xl font-extrabold text-slate-900 dark:text-white tracking-tight">
            {data.kpis.totalClientPrice.formattedValue}
          </div>
          <div className="mt-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
            {data.kpis.totalClientPrice.trendLabel}
          </div>
        </div>

        {/* KPI 3: Lợi nhuận gộp dự kiến */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-5 border border-slate-200/80 dark:border-slate-800/80 shadow-2xs relative">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-400">
              <span>{data.kpis.grossProfit.label}</span>
              <span title={data.kpis.grossProfit.tooltip} className="cursor-help text-slate-400">ⓘ</span>
            </div>
            <div className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 flex items-center justify-center shrink-0">
              <TrendingUp className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2 text-2xl font-extrabold text-slate-900 dark:text-white tracking-tight">
            {data.kpis.grossProfit.formattedValue}
          </div>
          <div className="mt-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
            {data.kpis.grossProfit.trendLabel}
          </div>
        </div>

        {/* KPI 4: Gross Margin */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-5 border border-slate-200/80 dark:border-slate-800/80 shadow-2xs relative overflow-hidden">
          <div className="flex items-center justify-between">
            <div className="text-xs font-semibold text-slate-600 dark:text-slate-400">
              {data.kpis.grossMargin.label}
            </div>
            <div className="w-9 h-9 rounded-xl bg-cyan-50 dark:bg-cyan-950/50 text-cyan-700 flex items-center justify-center shrink-0">
              <Percent className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2 text-2xl font-extrabold text-slate-900 dark:text-white tracking-tight">
            {data.kpis.grossMargin.formattedPercentage}
          </div>
          {/* Smooth Rising Sparkline */}
          {data.kpis.grossMargin.sparklineTrend.length > 1 && <div className="mt-1 h-5 w-full">
            <svg viewBox="0 0 100 20" className="w-full h-full" preserveAspectRatio="none">
              <path
                d="M0 16 Q 25 14, 50 10 T 100 4"
                fill="none"
                stroke="#10b981"
                strokeWidth="2.5"
                strokeLinecap="round"
              />
            </svg>
          </div>}
        </div>
      </div>

      {/* ─── Mode Switcher (BOQ vs BOM) &amp; Filter / Export Actions ─── */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        {/* Switchers */}
        <div className="grid grid-cols-1 sm:flex items-center gap-2 w-full sm:w-auto">
          <button
            type="button"
            onClick={() => setCurrentTab('boq')}
            className={`inline-flex items-center justify-center gap-2 px-4 py-2.5 sm:py-2 rounded-xl text-xs font-bold transition-all w-full sm:w-auto ${
              currentTab === 'boq'
                ? 'bg-[#0f4c3a] text-white shadow-sm'
                : 'bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50'
            }`}
          >
            <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" />
            <span>BOQ – Dự toán thương mại</span>
          </button>

          <button
            type="button"
            onClick={() => setCurrentTab('bom')}
            className={`inline-flex items-center justify-center gap-2 px-4 py-2.5 sm:py-2 rounded-xl text-xs font-bold transition-all w-full sm:w-auto ${
              currentTab === 'bom'
                ? 'bg-[#0f4c3a] text-white shadow-sm'
                : 'bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50'
            }`}
          >
            <Settings className="w-3.5 h-3.5 shrink-0" />
            <span>BOM – Định mức sản xuất</span>
          </button>
        </div>

        {/* Action Tools */}
        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <button
            type="button"
            onClick={handleExportReport}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 shadow-2xs"
          >
            <Download className="w-3.5 h-3.5 text-emerald-600" />
            <span>Xuất Excel</span>
            <ChevronDown className="w-3 h-3 text-slate-400" />
          </button>

          <button
            type="button"
            onClick={handleExportReport}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 shadow-2xs"
          >
            <Printer className="w-3.5 h-3.5 text-slate-500" />
            <span>In báo cáo</span>
          </button>

          <button
            type="button"
            onClick={() => setShowFilterBar((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold shadow-2xs transition-all cursor-pointer ${
              showFilterBar
                ? 'bg-amber-100 border-amber-300 text-amber-900 dark:bg-amber-950/40 dark:border-amber-700 dark:text-amber-300'
                : 'bg-white dark:bg-slate-900 border-slate-200/80 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50'
            }`}
          >
            <Filter className="w-3.5 h-3.5 text-slate-500" />
            <span>Bộ lọc</span>
            <ChevronDown className="w-3 h-3 text-slate-400" />
          </button>
        </div>
      </div>

      {/* Filter Bar Panel when toggled */}
      {showFilterBar && (
        <div className="p-3.5 rounded-2xl bg-amber-50/60 dark:bg-slate-850/60 border border-amber-200/60 dark:border-slate-800 flex items-center justify-between gap-3 text-xs animate-in fade-in duration-150">
          <div className="flex items-center gap-2">
            <span className="font-bold text-slate-700 dark:text-slate-300">Lọc chuyên mục:</span>
            <span className="px-2.5 py-1 rounded-lg bg-amber-600 text-white font-semibold">Tất cả ({data.zoneGroups.length} khu vực)</span>
            <span className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 cursor-pointer hover:bg-slate-50">Mộc &amp; Ván gỗ</span>
            <span className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 cursor-pointer hover:bg-slate-50">Kim loại &amp; Cơ khí</span>
            <span className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 cursor-pointer hover:bg-slate-50">Đá &amp; Kính</span>
          </div>
          <button
            type="button"
            onClick={() => setShowFilterBar(false)}
            className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
          >
            Đóng
          </button>
        </div>
      )}

      {/* ─── Main Content Table Card ─── */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800/80 shadow-2xs overflow-hidden min-w-0">
        <div className="flex items-center justify-between px-3.5 py-2 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 text-[11px] font-medium text-slate-500 md:hidden">
          <span>Bảng chi tiết {currentTab === 'boq' ? 'BOQ' : 'BOM'}</span>
          <span>Vuốt ngang để xem đủ cột →</span>
        </div>
        {currentTab === 'boq' ? (
          /* Tripartite Costing Itemized BOQ Table */
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs min-w-[1200px]">
              {/* Grouped Two-Tier Header */}
              <thead className="whitespace-nowrap">
                {/* Row 1: Group Categories */}
                <tr className="border-b border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 text-[11px] font-bold text-slate-600 dark:text-slate-400 whitespace-nowrap">
                  <th className="py-2.5 px-3 w-10 text-center border-r border-slate-100 dark:border-slate-800 whitespace-nowrap">
                    #
                  </th>
                  <th colSpan={2} className="py-2.5 px-3 border-r border-slate-100 dark:border-slate-800 text-center whitespace-nowrap">
                    Cấu kiện
                  </th>
                  <th colSpan={2} className="py-2.5 px-3 border-r border-slate-100 dark:border-slate-800 text-center whitespace-nowrap">
                    Khối lượng
                  </th>
                  <th colSpan={2} className="py-2.5 px-3 border-r border-slate-100 dark:border-slate-800 text-center whitespace-nowrap">
                    Giá vốn
                  </th>
                  <th colSpan={4} className="py-2.5 px-3 border-r border-slate-100 dark:border-slate-800 text-center whitespace-nowrap">
                    Thương mại
                  </th>
                  <th className="py-2.5 px-2 text-center w-24 whitespace-nowrap">
                    Thao tác
                  </th>
                </tr>

                {/* Row 2: Detailed Column Titles */}
                <tr className="border-b border-slate-200/70 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-800/60 text-[11px] font-bold text-slate-700 dark:text-slate-300 whitespace-nowrap">
                  <th className="py-2 px-3 text-center w-10 whitespace-nowrap">
                    <input
                      type="checkbox"
                      aria-label="Chọn tất cả"
                      className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                    />
                  </th>
                  <th className="py-2 px-3 whitespace-nowrap">Khu vực / Hạng mục</th>
                  <th className="py-2 px-3 whitespace-nowrap">Quy cách</th>
                  <th className="py-2 px-2 text-center w-14 whitespace-nowrap">ĐVT</th>
                  <th className="py-2 px-3 text-center w-16 whitespace-nowrap">Số lượng</th>
                  <th className="py-2 px-3 text-right whitespace-nowrap">Đơn giá vốn</th>
                  <th className="py-2 px-3 text-right whitespace-nowrap">Thành tiền vốn</th>
                  <th className="py-2 px-3 text-right whitespace-nowrap">Đơn giá bán</th>
                  <th className="py-2 px-3 text-right whitespace-nowrap">Thành tiền bán</th>
                  <th className="py-2 px-3 text-right whitespace-nowrap">Lợi nhuận</th>
                  <th className="py-2 px-3 text-center w-18 whitespace-nowrap">Biên LN</th>
                  <th className="py-2 px-2 text-center w-24 whitespace-nowrap">{isEditable ? 'Thao tác' : 'Trạng thái'}</th>
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 whitespace-nowrap">
                {data.zoneGroups.length === 0 && <tr><td colSpan={12} className="py-10 text-center text-slate-500">{hasBoq ? 'Chưa có hạng mục BOQ.' : 'Dự án này chưa có bản BOQ.'}</td></tr>}
                {data.zoneGroups.map((group) => (
                  <React.Fragment key={group.zoneId}>
                    {/* Zone Group Header Row with Subtotals */}
                    <tr className="bg-emerald-50/40 dark:bg-emerald-950/20 font-bold text-xs text-slate-900 dark:text-white border-y border-emerald-100/60 dark:border-emerald-900/30">
                      <td className="py-2.5 px-3 text-center">
                        <input
                          type="checkbox"
                          aria-label={`Chọn khu vực ${group.zoneName}`}
                          className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                        />
                      </td>
                      <td colSpan={5} className="py-2.5 px-3">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2 text-emerald-900 dark:text-emerald-300">
                            <Folder className="w-4 h-4 text-emerald-600" />
                            <span>{group.zoneName}</span>
                            <span className="text-[10px] font-normal text-slate-400">({group.items.length} cấu kiện)</span>
                          </div>
                          {isEditable && (
                            <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                              <button
                                type="button"
                                onClick={() => handleOpenAddItem(group.zoneId)}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white dark:bg-slate-800 border border-emerald-300 dark:border-emerald-800 text-[10px] font-bold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 shadow-2xs cursor-pointer"
                              >
                                <Plus className="w-3 h-3" />
                                <span>Thêm cấu kiện</span>
                              </button>
                              {group.items.length === 0 && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteZone(group.zoneId, group.zoneName)}
                                  className="p-1 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer"
                                  title="Xóa khu vực trống"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-extrabold text-slate-800 dark:text-slate-200">
                        {group.subtotalCogsFormatted}
                      </td>
                      <td className="py-2.5 px-3 text-right text-slate-400">—</td>
                      <td className="py-2.5 px-3 text-right font-extrabold text-slate-900 dark:text-white">
                        {group.subtotalPriceFormatted}
                      </td>
                      <td className="py-2.5 px-3 text-right font-extrabold text-emerald-600 dark:text-emerald-400">
                        {group.subtotalProfitFormatted}
                      </td>
                      <td className="py-2.5 px-3 text-center font-extrabold text-emerald-600 dark:text-emerald-400">
                        {group.subtotalMarginPercentFormatted}
                      </td>
                      <td className="py-2.5 px-2 text-center text-slate-400 text-[10px] font-semibold">—</td>
                    </tr>

                    {/* Zone Line Items */}
                    {group.items.map((item) => (
                      <tr
                        key={item.id}
                        onClick={() => setSelectedDrawerItem(item)}
                        className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors cursor-pointer text-slate-700 dark:text-slate-300"
                      >
                        <td className="py-2.5 px-3 text-center" onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            checked={Boolean(selectedItems[item.id])}
                            onChange={() => handleToggleCheck(item.id)}
                            aria-label={`Chọn ${item.itemName}`}
                            className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                          />
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="flex items-center gap-2">
                            <span className="text-slate-400 font-mono text-[11px] w-4 text-center">
                              {item.itemNumber}
                            </span>
                            <span className="font-bold text-slate-900 dark:text-white">
                              {item.itemName}
                            </span>
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-slate-500 dark:text-slate-400 text-[11px]">
                          {item.specifications}
                        </td>
                        <td className="py-2.5 px-2 text-center text-[11px] text-slate-500">
                          {item.unit}
                        </td>
                        <td className="py-2.5 px-3 text-center font-mono font-medium">
                          {item.quantityFormatted}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-slate-600 dark:text-slate-400">
                          {item.internalUnitCostFormatted}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold text-slate-800 dark:text-slate-200">
                          {item.internalTotalCostFormatted}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-slate-600 dark:text-slate-400">
                          {item.clientUnitPriceFormatted}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold text-slate-900 dark:text-white">
                          {item.clientTotalPriceFormatted}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold text-emerald-600 dark:text-emerald-400">
                          {item.grossMarginFormatted}
                        </td>
                        <td className="py-2.5 px-3 text-center font-mono text-emerald-600 dark:text-emerald-400 font-semibold">
                          {item.grossMarginPercentFormatted}
                        </td>
                        {/* 12th Column: Row Actions */}
                        <td className="py-2 px-2 text-center" onClick={(e) => e.stopPropagation()}>
                          {isEditable ? (
                            <div className="flex items-center justify-center gap-1">
                              <button
                                type="button"
                                onClick={() => handleOpenEditItem(item, group.zoneId)}
                                className="p-1 rounded-md text-slate-500 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/40 transition-colors cursor-pointer"
                                title="Chỉnh sửa cấu kiện"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDuplicateItem(item.id, item.itemName)}
                                className="p-1 rounded-md text-slate-500 hover:text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 transition-colors cursor-pointer"
                                title="Nhân bản cấu kiện"
                              >
                                <Copy className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteItem(item.id, item.itemName)}
                                className="p-1 rounded-md text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer"
                                title="Xóa cấu kiện"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-center justify-center text-slate-400" title="Dự toán đã khóa bất biến">
                              <Lock className="w-3.5 h-3.5" />
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
            {/* Quick Add Row in Draft Mode */}
            {isEditable && (
              <div className="p-3 bg-slate-50/70 dark:bg-slate-800/40 border-t border-slate-200/70 dark:border-slate-800 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleOpenAddItem()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-2xs cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>+ Thêm cấu kiện mới</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowAddZoneModal(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 text-xs font-bold shadow-2xs hover:bg-slate-50 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>+ Thêm khu vực mới</span>
                  </button>
                </div>
                <div className="text-[11px] text-slate-400 italic">
                  * Mọi thay đổi về đơn giá hoặc số lượng sẽ được máy chủ tự động tính toán lại tức thời.
                </div>
              </div>
            )}
          </div>
        ) : (
          <InteriorBOMWorkspace key={selectedProjectId} projectId={selectedProjectId} />
        )}
      </div>

      {/* ─── Bottom Audit &amp; Version Lock Bar ─── */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-5 border border-slate-200/80 dark:border-slate-800/80 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        {/* Left Info */}
        <div className="flex flex-wrap items-center gap-4 sm:gap-6">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 flex items-center justify-center text-emerald-600 shrink-0">
              <FileText className="w-5 h-5" />
            </div>
            <div>
              <div className="text-[10px] font-medium text-slate-400">Phiên bản BOQ</div>
              <div className="text-xs font-bold text-slate-900 dark:text-white mt-0.5">
                <span className="inline-flex px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-extrabold">
                  {data.audit.versionLabel}
                </span>
              </div>
            </div>
          </div>

          <div className="hidden sm:block h-8 w-px bg-slate-200/80 dark:bg-slate-800" />

          {/* Ngày duyệt */}
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-slate-50 dark:bg-slate-800 flex items-center justify-center text-slate-500">
              <Calendar className="w-4 h-4" />
            </div>
            <div>
              <div className="text-[10px] font-medium text-slate-400">Ngày duyệt</div>
              <div className="text-xs font-bold text-slate-800 dark:text-slate-200">
                {data.audit.approvalDateFormatted}
              </div>
            </div>
          </div>

          <div className="hidden sm:block h-8 w-px bg-slate-200/80 dark:bg-slate-800" />

          {/* Người duyệt */}
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-slate-50 dark:bg-slate-800 flex items-center justify-center text-slate-500">
              <User className="w-4 h-4" />
            </div>
            <div>
              <div className="text-[10px] font-medium text-slate-400">Người duyệt</div>
              <div className="text-xs font-bold text-slate-800 dark:text-slate-200">
                {data.audit.approvedBy}
              </div>
            </div>
          </div>
        </div>

        {/* Right Actions */}
        <div className="grid grid-cols-2 sm:flex items-center gap-2.5 sm:gap-3 w-full sm:w-auto shrink-0">
          <button
            type="button"
            onClick={() => setSelectedDrawerItem(data.zoneGroups[0]?.items[0] || null)}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 sm:py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 shadow-2xs transition-all cursor-pointer"
          >
            <Eye className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            <span>Xem chi tiết</span>
          </button>

          <button
            type="button"
            onClick={handleExportReport}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 sm:py-2 rounded-xl bg-[#0f4c3a] hover:bg-[#0c3c2e] text-white text-xs font-semibold shadow-sm hover:shadow transition-all"
          >
            <Download className="w-3.5 h-3.5 shrink-0" />
            <span>Xuất báo cáo</span>
          </button>
        </div>
      </div>

      {/* ─── Drawer: Item Tripartite Costing Drilldown ─── */}
      {selectedDrawerItem && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex justify-end animate-in fade-in">
          <div className="bg-white dark:bg-slate-900 w-full max-w-md h-full p-6 shadow-2xl flex flex-col justify-between space-y-4 overflow-y-auto">
            <div>
              <div className="flex items-center justify-between pb-4 border-b border-slate-100 dark:border-slate-800">
                <div>
                  <span className="text-[10px] font-bold text-emerald-600 uppercase tracking-wider">
                    Tripartite Costing Details
                  </span>
                  <h3 className="text-base font-extrabold text-slate-900 dark:text-white mt-0.5">
                    {selectedDrawerItem.itemName}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedDrawerItem(null)}
                  className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-600"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="mt-4 space-y-3 text-xs">
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80">
                  <div className="font-bold text-slate-900 dark:text-white mb-1">Quy cách kỹ thuật</div>
                  <div className="text-slate-600 dark:text-slate-300">{selectedDrawerItem.specifications}</div>
                  <div className="text-[11px] text-slate-400 mt-1">Đơn vị: {selectedDrawerItem.unit} · Khối lượng: {selectedDrawerItem.quantityFormatted}</div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="p-3 rounded-xl bg-blue-50/60 dark:bg-blue-950/20 border border-blue-200/80">
                    <div className="text-[10px] font-bold text-blue-700">Đơn giá vốn nội bộ</div>
                    <div className="text-sm font-extrabold text-blue-900 dark:text-blue-200 mt-1">
                      {selectedDrawerItem.internalUnitCostFormatted} đ
                    </div>
                    <div className="text-[10px] text-slate-500 mt-1">Thành tiền vốn: {selectedDrawerItem.internalTotalCostFormatted} đ</div>
                  </div>

                  <div className="p-3 rounded-xl bg-emerald-50/60 dark:bg-emerald-950/20 border border-emerald-200/80">
                    <div className="text-[10px] font-bold text-emerald-700">Đơn giá bán khách hàng</div>
                    <div className="text-sm font-extrabold text-emerald-900 dark:text-emerald-200 mt-1">
                      {selectedDrawerItem.clientUnitPriceFormatted} đ
                    </div>
                    <div className="text-[10px] text-slate-500 mt-1">Thành tiền bán: {selectedDrawerItem.clientTotalPriceFormatted} đ</div>
                  </div>
                </div>

                <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 text-xs">
                  <div className="flex items-center justify-between font-bold text-emerald-950 dark:text-emerald-200">
                    <span>Lợi nhuận gộp cấu kiện:</span>
                    <span className="text-sm font-extrabold text-emerald-600">{selectedDrawerItem.grossMarginFormatted} đ</span>
                  </div>
                  <div className="flex items-center justify-between text-emerald-700 dark:text-emerald-400 mt-1 font-semibold">
                    <span>Tỷ suất lợi nhuận (Gross Margin):</span>
                    <span>{selectedDrawerItem.grossMarginPercentFormatted}</span>
                  </div>
                </div>
              </div>
            </div>

            <div className="pt-4 border-t border-slate-100 dark:border-slate-800 flex justify-end">
              <button
                type="button"
                onClick={() => setSelectedDrawerItem(null)}
                className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-semibold text-slate-700 hover:bg-slate-200"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── Modal 1: So sánh phiên bản BOQ ─── */}
      {showCompareModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-xl w-full p-6 border border-slate-200 dark:border-slate-800 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="w-4 h-4 text-emerald-600" />
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  So sánh phiên bản dự toán BOQ
                </h3>
              </div>
              <button onClick={() => setShowCompareModal(false)} className="text-slate-400 hover:text-slate-600">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-4 text-xs">
              <div className="p-3.5 rounded-xl bg-emerald-50/50 border border-emerald-200">
                <div className="font-extrabold text-slate-900 mb-1">R1.0 (Approved)</div>
                <div>• Giá vốn COGS: 1,250,000,000 đ</div>
                <div>• Giá bán: 1,680,000,000 đ</div>
                <div>• Lợi nhuận: 430,000,000 đ (25.6%)</div>
                <div>• Ngày duyệt: 06/11/2026</div>
              </div>

              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                <div className="font-extrabold text-slate-900 mb-1">R0.9 (Dự thảo sơ bộ)</div>
                <div>• Giá vốn COGS: 1,180,000,000 đ</div>
                <div>• Giá bán: 1,550,000,000 đ</div>
                <div>• Lợi nhuận: 370,000,000 đ (23.8%)</div>
                <div>• Chưa bao gồm đá Vicostone đảo bếp</div>
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setShowCompareModal(false)}
                className="px-4 py-2 rounded-xl bg-slate-100 text-xs font-semibold text-slate-700 hover:bg-slate-200"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── Modal 2: Lập Báo giá / Hợp đồng ─── */}
      {showQuoteModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-lg w-full p-6 border border-slate-200 dark:border-slate-800 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Lập Báo giá &amp; Hợp đồng thương mại
                </h3>
              </div>
              <button onClick={() => setShowQuoteModal(false)} className="text-slate-400 hover:text-slate-600">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 rounded-xl bg-emerald-50 text-xs text-emerald-900 space-y-2 border border-emerald-200">
              <div className="font-bold flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                {data.boqId ? `BOQ ${data.audit.versionLabel} đang được chọn` : 'Chưa có mã revision BOQ để liên kết'}
              </div>
              <div>
                Dự án <strong>{currentProject.name || data.project.name}</strong> · giá trị BOQ <strong>{data.kpis.totalClientPrice.formattedValue}</strong>.
                {data.boqId
                  ? <> Hệ thống sẽ giữ đúng dự án và revision này khi mở quy trình Báo giá &amp; Hợp đồng.</>
                  : <> Trang sau vẫn giữ đúng dự án; bạn sẽ chọn revision đủ điều kiện tại đó.</>}
                {' '}Chỉ BOQ đủ điều kiện mới được tạo báo giá; giá và điều khoản do dịch vụ thương mại áp dụng.
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setShowQuoteModal(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50"
              >
                Hủy
              </button>
              {selectedProjectId ? (
                <Link
                  href={'/dashboard/interior/contracts?projectId=' + encodeURIComponent(selectedProjectId)
                    + (data.boqId ? '&boqId=' + encodeURIComponent(data.boqId) : '')}
                  className="px-4 py-2 rounded-xl bg-[#0f4c3a] hover:bg-[#0c3c2e] text-white text-xs font-semibold"
                >
                  Chuyển sang Báo giá &amp; Hợp đồng →
                </Link>
              ) : (
                <button type="button" disabled className="px-4 py-2 rounded-xl bg-[#0f4c3a] text-white text-xs font-semibold opacity-50">
                  Chuyển sang Báo giá &amp; Hợp đồng →
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ─── Modal 3: Lịch sử BOQ ─── */}
      {showHistoryModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-lg w-full p-6 border border-slate-200 dark:border-slate-800 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <History className="w-4 h-4 text-slate-700" />
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Lịch sử phê duyệt BOQ &amp; BOM
                </h3>
              </div>
              <button onClick={() => setShowHistoryModal(false)} className="text-slate-400 hover:text-slate-600">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="flex items-center justify-between font-bold text-slate-900">
                  <span>06/11/2026 15:45</span>
                  <span className="text-emerald-600">BOQ Locked &amp; Approved</span>
                </div>
                <div className="text-slate-600 mt-1">
                  Trần Thị Mai phê duyệt dự toán R1.0 tổng giá bán 1.68 tỷ, lợi nhuận gộp 25.6%.
                </div>
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setShowHistoryModal(false)}
                className="px-4 py-2 rounded-xl bg-slate-100 text-xs font-semibold text-slate-700 hover:bg-slate-200 cursor-pointer"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── Modal 4: Thêm Cấu Kiện Mới ─── */}
      {showAddItemModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-lg w-full p-6 border border-slate-200 dark:border-slate-800 shadow-2xl space-y-4 animate-in fade-in zoom-in-95">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <Plus className="w-4 h-4 text-emerald-600" />
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Thêm Cấu Kiện Dự Toán Mới
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowAddItemModal(false)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3.5 text-xs">
              {/* Chọn khu vực */}
              <div>
                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Khu vực / Phòng <span className="text-rose-500">*</span>
                </label>
                <select
                  value={formZoneId}
                  onChange={(e) => setFormZoneId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-500"
                >
                  <option value="">Chọn khu vực trong dự án</option>
                  {data.zoneGroups.map((z) => (
                    <option key={z.zoneId} value={z.zoneId}>
                      {z.zoneName}
                    </option>
                  ))}
                </select>
                {!isLoadingBoq && !boqLoadError && data.zoneGroups.length === 0 && (
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
                    <span>Dự án chưa có khu vực. Tạo phòng/khu vực trước khi thêm cấu kiện.</span>
                    <button
                      type="button"
                      onClick={() => setShowAddZoneModal(true)}
                      disabled={isSubmitting}
                      className="inline-flex items-center gap-1 rounded-lg px-2 py-1 font-bold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50 dark:text-emerald-300 dark:hover:bg-emerald-950/60"
                    >
                      <Plus className="h-3 w-3" />
                      Tạo khu vực
                    </button>
                  </div>
                )}
              </div>

              {/* Tên cấu kiện */}
              <div>
                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Tên cấu kiện / Hạng mục <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  value={formItemName}
                  onChange={(e) => setFormItemName(e.target.value)}
                  placeholder="Ví dụ: Tủ giày cánh kính, Sofa băng, Kệ tivi..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Nhóm cấu kiện <span className="text-rose-500">*</span>
                </label>
                <select
                  value={formCategory}
                  onChange={(e) => setFormCategory(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-500"
                >
                  <option value="">Chọn nhóm theo cấu kiện thực tế</option>
                  <option value="cabinetry">Tủ, hệ tủ</option>
                  <option value="loose_furniture">Nội thất rời</option>
                  <option value="wall_paneling">Ốp tường</option>
                  <option value="stone_work">Đá</option>
                  <option value="metal_glass">Kim loại, kính</option>
                  <option value="lighting_fitout">Chiếu sáng</option>
                  <option value="curtain_soft">Rèm, nội thất mềm</option>
                </select>
              </div>

              {/* Quy cách kỹ thuật */}
              <div>
                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Quy cách kỹ thuật &amp; Vật liệu
                </label>
                <input
                  type="text"
                  value={formSpecs}
                  onChange={(e) => setFormSpecs(e.target.value)}
                  placeholder="Ví dụ: Thùng MDF lõi xanh chống ẩm, cánh Acrylic bóng gương..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              {/* Grid: ĐVT &amp; Số lượng */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Đơn vị tính (ĐVT)
                  </label>
                  <select
                    value={formUnit}
                    onChange={(e) => setFormUnit(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  >
                    <option value="Bộ">Bộ</option>
                    <option value="Cái">Cái</option>
                    <option value="Mét dài">Mét dài</option>
                    <option value="m²">m²</option>
                    <option value="m3">m3</option>
                    <option value="Gói">Gói</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Số lượng
                  </label>
                  <input
                    type="number"
                    min="0.01"
                    step="0.5"
                    value={formQuantity || ''}
                    onChange={(e) => setFormQuantity(parseFloat(e.target.value) || 0)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-mono font-bold focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
              </div>

              {/* Grid: Đơn giá vốn &amp; Đơn giá bán */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Đơn giá vốn nội bộ (COGS)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="500000"
                    value={formInternalCost || ''}
                    onChange={(e) => setFormInternalCost(parseFloat(e.target.value) || 0)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-mono font-bold focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Đơn giá bán khách hàng
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="500000"
                    value={formClientPrice || ''}
                    onChange={(e) => setFormClientPrice(parseFloat(e.target.value) || 0)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-mono font-bold focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
              </div>

              {/* Live Financial Calculation Preview */}
              {(() => {
                if (!(formQuantity > 0 && formInternalCost > 0 && formClientPrice > 0)) {
                  return <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 px-3 py-2 text-[11px] text-slate-500">Nhập số lượng và đơn giá thực tế để xem thành tiền.</div>;
                }
                const cogs = formQuantity * formInternalCost;
                const price = Math.max(0, formQuantity * formClientPrice);
                const profit = price - cogs;
                const margin = price > 0 ? (profit / price) * 100 : 0;
                const markup = cogs > 0 ? (profit / cogs) * 100 : 0;
                return (
                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 space-y-1.5 text-[11px]">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">Thành tiền vốn (COGS):</span>
                      <span className="font-mono font-bold text-slate-800 dark:text-slate-200">
                        {cogs.toLocaleString('vi-VN')} đ
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">Thành tiền bán:</span>
                      <span className="font-mono font-extrabold text-slate-900 dark:text-white">
                        {price.toLocaleString('vi-VN')} đ
                      </span>
                    </div>
                    <div className="pt-1 border-t border-slate-200 dark:border-slate-700 flex items-center justify-between">
                      <span className="font-bold text-emerald-700 dark:text-emerald-400">Lợi nhuận gộp cấu kiện:</span>
                      <span className="font-mono font-extrabold text-emerald-600 dark:text-emerald-400">
                        {profit.toLocaleString('vi-VN')} đ
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-slate-500">
                      <span>Gross Margin: <strong className="text-emerald-600">{margin.toFixed(1)}%</strong></span>
                      <span>Markup: <strong className="text-blue-600">{markup.toFixed(1)}%</strong></span>
                    </div>
                  </div>
                );
              })()}
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setShowAddItemModal(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={handleSaveAddItem}
                disabled={isSubmitting}
                className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold shadow-sm transition-all cursor-pointer disabled:opacity-50"
              >
                {isSubmitting ? 'Đang lưu...' : 'Lưu cấu kiện'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── Modal 5: Chỉnh Sửa Cấu Kiện ─── */}
      {showEditItemModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-lg w-full p-6 border border-slate-200 dark:border-slate-800 shadow-2xl space-y-4 animate-in fade-in zoom-in-95">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <Pencil className="w-4 h-4 text-blue-600" />
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Chỉnh Sửa Cấu Kiện Dự Toán
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowEditItemModal(false)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3.5 text-xs">
              {/* Tên cấu kiện */}
              <div>
                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Tên cấu kiện / Hạng mục <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  value={formItemName}
                  onChange={(e) => setFormItemName(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-semibold focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              {/* Quy cách kỹ thuật */}
              <div>
                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Quy cách kỹ thuật &amp; Vật liệu
                </label>
                <input
                  type="text"
                  value={formSpecs}
                  onChange={(e) => setFormSpecs(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              {/* Grid: ĐVT &amp; Số lượng */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Đơn vị tính (ĐVT)
                  </label>
                  <select
                    value={formUnit}
                    onChange={(e) => setFormUnit(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-semibold focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="Bộ">Bộ</option>
                    <option value="Cái">Cái</option>
                    <option value="Mét dài">Mét dài</option>
                    <option value="m²">m²</option>
                    <option value="m3">m3</option>
                    <option value="Gói">Gói</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Số lượng
                  </label>
                  <input
                    type="number"
                    min="0.01"
                    step="0.5"
                    value={formQuantity || ''}
                    onChange={(e) => setFormQuantity(parseFloat(e.target.value) || 0)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-mono font-bold focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              {/* Grid: Đơn giá vốn &amp; Đơn giá bán */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Đơn giá vốn nội bộ (COGS)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="500000"
                    value={formInternalCost || ''}
                    onChange={(e) => setFormInternalCost(parseFloat(e.target.value) || 0)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-mono font-bold focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Đơn giá bán khách hàng
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="500000"
                    value={formClientPrice || ''}
                    onChange={(e) => setFormClientPrice(parseFloat(e.target.value) || 0)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-mono font-bold focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              {/* Live Financial Calculation Preview */}
              {(() => {
                if (!(formQuantity > 0 && formInternalCost > 0 && formClientPrice > 0)) {
                  return <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 px-3 py-2 text-[11px] text-slate-500">Nhập số lượng và đơn giá thực tế để xem thành tiền.</div>;
                }
                const cogs = formQuantity * formInternalCost;
                const price = Math.max(0, formQuantity * formClientPrice);
                const profit = price - cogs;
                const margin = price > 0 ? (profit / price) * 100 : 0;
                const markup = cogs > 0 ? (profit / cogs) * 100 : 0;
                return (
                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 space-y-1.5 text-[11px]">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">Thành tiền vốn (COGS):</span>
                      <span className="font-mono font-bold text-slate-800 dark:text-slate-200">
                        {cogs.toLocaleString('vi-VN')} đ
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">Thành tiền bán:</span>
                      <span className="font-mono font-extrabold text-slate-900 dark:text-white">
                        {price.toLocaleString('vi-VN')} đ
                      </span>
                    </div>
                    <div className="pt-1 border-t border-slate-200 dark:border-slate-700 flex items-center justify-between">
                      <span className="font-bold text-emerald-700 dark:text-emerald-400">Lợi nhuận gộp cấu kiện:</span>
                      <span className="font-mono font-extrabold text-emerald-600 dark:text-emerald-400">
                        {profit.toLocaleString('vi-VN')} đ
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-slate-500">
                      <span>Gross Margin: <strong className="text-emerald-600">{margin.toFixed(1)}%</strong></span>
                      <span>Markup: <strong className="text-blue-600">{markup.toFixed(1)}%</strong></span>
                    </div>
                  </div>
                );
              })()}
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setShowEditItemModal(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={handleSaveEditItem}
                disabled={isSubmitting}
                className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-sm transition-all cursor-pointer disabled:opacity-50"
              >
                {isSubmitting ? 'Đang lưu...' : 'Cập nhật cấu kiện'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── Modal 6: Thêm Khu Vực Mới ─── */}
      {showAddZoneModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-md w-full p-6 border border-slate-200 dark:border-slate-800 shadow-2xl space-y-4 animate-in fade-in zoom-in-95">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <Folder className="w-4 h-4 text-emerald-600" />
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Thêm Khu Vực Dự Toán Mới
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowAddZoneModal(false)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Tên khu vực / Không gian <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  value={newZoneName}
                  onChange={(e) => setNewZoneName(e.target.value)}
                  placeholder="Ví dụ: Phòng làm việc, Ban công, Phòng ngủ trẻ em..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setShowAddZoneModal(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={handleSaveAddZone}
                disabled={isSubmitting}
                className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold shadow-sm transition-all cursor-pointer disabled:opacity-50"
              >
                {isSubmitting ? 'Đang tạo...' : 'Tạo khu vực'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
