'use client';

/**
 * Bella Interior OS — Hiện Trường Lắp Đặt & Nhật Ký Thi Công (Site Operations)
 *
 * Executive Site Operations & Installation Dashboard.
 * Connects directly to real database:
 * - Real project selection backed by /api/interior/projects
 * - Real site diaries backed by /api/interior/delivery/site-diary (CRUD & persistence)
 * - Safe photo presentation: Supabase Storage links, Cloudflare R2 DNS-pending badges,
 *   and local browser preview for UI development without fake upload simulation.
 * - Real room installation progress backed by /api/interior/schedule
 *
 * HARD CONSTRAINTS:
 * - DO NOT touch src/components/layout/sidebar.tsx
 * - No calculation logic in UI layer
 * - Light theme: bg-[#F8FAFC], green primary #10b981 / #064e3b
 * - Zero `any` types
 */

import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { ResilientImage } from '@/components/interior/ResilientImage';
import { useEvidenceDeletions } from '@/products/bella-interior/lib/use-evidence-deletions';
import OperationalAuditTrailCard from '@/components/interior/OperationalAuditTrailCard';
import { computeOperationalLeadTime } from '@/products/bella-interior/lib/operational-audit-trail';
import type {
  InstallationOverviewResponse,
  RoomInstallationCard,
  InstallationAlertActivityItem,
  InstallationQuickActionCard,
  TimelineRangeKey,
} from '@/products/bella-interior/domain/installation-overview.types';

// ─── Interfaces ───────────────────────────────────────────────────────────────

export interface ProjectOption {
  id: string;
  code: string;
  name: string;
  status: string;
}

export interface SiteDiaryPhotoItem {
  index: number;
  url?: string;
  storageType: 'supabase_storage' | 'r2_legacy' | 'local_preview';
  status: 'available' | 'r2_dns_pending' | 'storage_not_configured';
  label: string;
}

export interface InstallationSiteDiary {
  id: string;
  projectId?: string;
  date: string;
  supervisorName: string;
  workersPresent: number;
  weatherCondition: 'sunny' | 'cloudy' | 'rainy' | 'stormy';
  activitiesCompleted: string[];
  issuesEncountered: string[];
  notes: string;
  photoUrls?: string[];
  legacyPhotoCount?: number;
  photos?: SiteDiaryPhotoItem[];
}

export interface RealRoomItem {
  id: string;
  roomZoneId: string | null;
  roomZoneName: string | null;
  status: string;
  installerTeamLeader: string | null;
  progressPercent: number;
  targetInstallDate: string | null;
  completedDate: string | null;
}

export interface RealPlanItem {
  id: string;
  planNumber: string;
  siteSupervisorName: string;
  scheduledStartDate: string;
  scheduledEndDate: string;
  overallProgressPercent: number;
  rooms: RealRoomItem[];
}

// ─── Inline Clean Icons (Zero External Bundle Overhead) ──────────────────────

function IconArrowLeft({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M10.5 19.5L3 12m0 0l7.5-7.5M3 12h18" />
    </svg>
  );
}

function IconRefresh({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0l3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182m0-4.991v4.99" />
    </svg>
  );
}

function IconPlus({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
    </svg>
  );
}

function IconHistory({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z" />
    </svg>
  );
}

function IconPencil({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M16.862 4.487l1.687-1.688a1.875 1.875 0 112.652 2.652L6.832 19.82a4.5 4.5 0 01-1.897 1.13l-2.685.8.8-2.685a4.5 4.5 0 011.13-1.897L16.863 4.487zm0 0L19.5 7.125" />
    </svg>
  );
}

function IconArrowRight({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M13.5 4.5L21 12m0 0l-7.5 7.5M21 12H3" />
    </svg>
  );
}

function IconHome({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 12l8.954-8.955c.44-.439 1.152-.439 1.591 0L21.75 12M4.5 9.75v10.125c0 .621.504 1.125 1.125 1.125H9.75v-4.875c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125V21h4.125c.621 0 1.125-.504 1.125-1.125V9.75M8.25 21h8.25" />
    </svg>
  );
}

function IconTool({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M21.75 6.75a4.5 4.5 0 01-4.884 4.484c-1.076-.091-2.264.303-3.084 1.123l-7.5 7.5a2.25 2.25 0 01-3.182-3.182l7.5-7.5c.82-.82 1.214-2.008 1.123-3.084A4.5 4.5 0 0117.25 2.25c.348 0 .684.04 1.008.115l-2.632 2.632a1.5 1.5 0 002.122 2.122l2.632-2.632c.075.324.115.66.115 1.008z" />
    </svg>
  );
}

function IconCheckCircle({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
    </svg>
  );
}

function IconAlertTriangle({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" />
    </svg>
  );
}

function IconPackage({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M20.25 7.5l-.625 10.632a2.25 2.25 0 01-2.247 2.118H6.622a2.25 2.25 0 01-2.247-2.118L3.75 7.5M10 11.25h4M3.375 7.5h17.25c.621 0 1.125-.504 1.125-1.125v-1.5c0-.621-.504-1.125-1.125-1.125H3.375c-.621 0-1.125.504-1.125 1.125v1.5c0 .621.504 1.125 1.125 1.125z" />
    </svg>
  );
}

function IconCalendar({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M6.75 3v2.25M17.25 3v2.25M3 18.75V7.5a2.25 2.25 0 012.25-2.25h13.5A2.25 2.25 0 0121 7.5v11.25m-18 0A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75m-18 0v-7.5A2.25 2.25 0 015.25 9h13.5A2.25 2.25 0 0121 9v7.5" />
    </svg>
  );
}

function IconFileText({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m0 12.75h7.5m-7.5 3H12M10.5 2.25H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z" />
    </svg>
  );
}

function IconImage({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 15.75l5.159-5.159a2.25 2.25 0 013.182 0l5.159 5.159m-1.5-1.5l1.409-1.409a2.25 2.25 0 013.182 0l2.909 2.909m-18 3.75h16.5a1.5 1.5 0 001.5-1.5V6a1.5 1.5 0 00-1.5-1.5H3.75A1.5 1.5 0 002.25 6v12a1.5 1.5 0 001.5 1.5zm10.5-11.25h.008v.008h-.008V8.25zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0z" />
    </svg>
  );
}

function IconBarChart({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 013 19.875v-6.75zM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V8.625zM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V4.125z" />
    </svg>
  );
}

function IconX({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
    </svg>
  );
}

// ─── Main Page Component ──────────────────────────────────────────────────────

export default function InteriorInstallationPage() {
  const [data, setData] = useState<InstallationOverviewResponse | null>(null);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [activeTab, setActiveTab] = useState<'rooms' | 'diaries' | 'audit'>('rooms');

  // Real Project State
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');
  const [timelineRange, setTimelineRange] = useState<TimelineRangeKey>('7d');

  // Real Site Diaries State
  const [siteDiaries, setSiteDiaries] = useState<InstallationSiteDiary[]>([]);
  const [diariesLoading, setDiariesLoading] = useState(false);
  const [diariesUnavailable, setDiariesUnavailable] = useState(false);

  // Feedback Notification
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Modal States
  const [showNewDiaryModal, setShowNewDiaryModal] = useState<boolean>(false);
  const [editingDiary, setEditingDiary] = useState<InstallationSiteDiary | null>(null);
  const [showCreatePlanModal, setShowCreatePlanModal] = useState<boolean>(false);
  const [planSubmitting, setPlanSubmitting] = useState<boolean>(false);
  const [planNumber, setPlanNumber] = useState<string>('');
  const [planSupervisor, setPlanSupervisor] = useState<string>('');
  const [planStartDate, setPlanStartDate] = useState<string>(new Date().toISOString().slice(0, 10));
  const [planEndDate, setPlanEndDate] = useState<string>(new Date().toISOString().slice(0, 10));
  const [planRoomName, setPlanRoomName] = useState<string>('');
  const [planTeamLeader, setPlanTeamLeader] = useState<string>('');
  const [planTargetDate, setPlanTargetDate] = useState<string>(new Date().toISOString().slice(0, 10));

  const [editingRoom, setEditingRoom] = useState<RoomInstallationCard | null>(null);
  const [roomUpdating, setRoomUpdating] = useState<boolean>(false);
  const [roomStatus, setRoomStatus] = useState<'not_delivered' | 'pending' | 'installing' | 'in_progress' | 'punch_listed' | 'completed'>('installing');
  const [roomProgress, setRoomProgress] = useState<string>('50');
  const [roomLeader, setRoomLeader] = useState<string>('');
  const [roomTargetDate, setRoomTargetDate] = useState<string>('');

  // Diary Create Form State
  const [diaryDate, setDiaryDate] = useState(new Date().toISOString().slice(0, 10));
  const [diaryWorkers, setDiaryWorkers] = useState('');
  const [diaryWeather, setDiaryWeather] = useState('');
  const [diaryActivities, setDiaryActivities] = useState('');
  const [diaryIssues, setDiaryIssues] = useState('');
  const [diaryNotes, setDiaryNotes] = useState('');
  const [selectedFileNames, setSelectedFileNames] = useState<string[]>([]);

  // Diary Edit Form State
  const [editWorkers, setEditWorkers] = useState('');
  const [editWeather, setEditWeather] = useState('');
  const [editActivities, setEditActivities] = useState('');
  const [editIssues, setEditIssues] = useState('');
  const [editNotes, setEditNotes] = useState('');

  // ─── 1. Fetch Real Projects ────────────────────────────────────────────────
  const fetchProjects = useCallback(async () => {
    try {
      const res = await fetch('/api/interior/projects', { cache: 'no-store' });
      if (res.ok) {
        const json = (await res.json()) as {
          success: boolean;
          data?: { projects?: Array<Record<string, unknown>> };
        };
        if (json.success && Array.isArray(json.data?.projects)) {
          const mapped: ProjectOption[] = json.data.projects.map((p) => ({
            id: String(p.id || ''),
            code: String(p.code || ''),
            name: String(p.name || ''),
            status: String(p.status || ''),
          })).filter((p) => p.id !== '');

          setProjects(mapped);
          if (mapped.length > 0) {
            const requestedId = new URLSearchParams(window.location.search).get('projectId');
            if (requestedId && !mapped.some((project) => project.id === requestedId)) {
              setSelectedProjectId('');
              setFeedback({ type: 'error', message: 'Dự án được chuyển vào trang này không còn trong phạm vi truy cập. Hãy chọn lại dự án.' });
              return;
            }
            const routeProjectId = requestedId || '';
            setSelectedProjectId((prev) => prev && mapped.some((project) => project.id === prev)
              ? prev
              : routeProjectId);
          }
        }
      }
    } catch {
      // Fallback handled gracefully
    }
  }, []);

  // ─── 2. Fetch Real Project Analytics Overview ──────────────────────────────
  const fetchAnalyticsOverview = useCallback(async (projectId?: string, range: TimelineRangeKey = '7d') => {
    try {
      const params = new URLSearchParams({ range });
      if (projectId) params.set('projectId', projectId);
      const res = await fetch(`/api/interior/installation/analytics?${params.toString()}`, { cache: 'no-store' });
      if (res.ok) {
        const json = (await res.json()) as { success: boolean; data: { overview: InstallationOverviewResponse } };
        if (json.success && json.data?.overview) {
          setData(json.data.overview);
          return;
        }
      }
      setData(null);
    } catch {
      setData(null);
    } finally {
      setHasLoaded(true);
    }
  }, []);

  // ─── 3. Fetch Site Diaries ─────────────────────────────────────────────────
  const fetchSiteDiaries = useCallback(async (projectId: string) => {
    if (!projectId) return;
    setDiariesLoading(true);
    setDiariesUnavailable(false);
    try {
      const response = await fetch(
        `/api/interior/delivery/site-diary?projectId=${encodeURIComponent(projectId)}`,
        { cache: 'no-store' },
      );
      const result = (await response.json()) as {
        success?: boolean;
        data?: InstallationSiteDiary[];
      };
      if (!response.ok || !result.success || !Array.isArray(result.data)) {
        setSiteDiaries([]);
        setDiariesUnavailable(true);
        return;
      }
      setSiteDiaries(result.data);
    } catch {
      setSiteDiaries([]);
      setDiariesUnavailable(true);
    } finally {
      setDiariesLoading(false);
    }
  }, []);

  // Hook for P4 draft evidence deletions
  const deletions = useEvidenceDeletions(selectedProjectId, () => {
    if (selectedProjectId) {
      void fetchSiteDiaries(selectedProjectId);
      void fetchAnalyticsOverview(selectedProjectId, timelineRange);
    }
  });

  // Initial load
  useEffect(() => {
    void fetchProjects();
  }, [fetchProjects]);

  // Load project-scoped data when selected project or timeline range changes
  useEffect(() => {
    if (selectedProjectId) {
      void fetchAnalyticsOverview(selectedProjectId, timelineRange);
      void fetchSiteDiaries(selectedProjectId);
    } else {
      setData(null);
      setSiteDiaries([]);
      setHasLoaded(true);
    }
  }, [selectedProjectId, timelineRange, fetchAnalyticsOverview, fetchSiteDiaries]);

  // ─── Local Photo Selection Handling (No Fake Upload) ──────────────────────────
  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files) return;
    const names = Array.from(e.target.files).map((f) => f.name);
    setSelectedFileNames((prev) => [...prev, ...names]);
  };

  const removeSelectedFile = (index: number) => {
    setSelectedFileNames((prev) => prev.filter((_, i) => i !== index));
  };

  // ─── Create Diary Submission ────────────────────────────────────────────────
  const handleCreateDiary = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProjectId) {
      setFeedback({ type: 'error', message: 'Vui lòng chọn dự án trước khi ghi nhật ký.' });
      return;
    }
    try {
      const res = await fetch('/api/interior/delivery/site-diary', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId: selectedProjectId,
          date: diaryDate,
          workersPresent: Number(diaryWorkers),
          weatherCondition: diaryWeather,
          activitiesCompleted: diaryActivities.split('\n').filter((a) => a.trim().length > 0),
          issuesEncountered: diaryIssues.split('\n').filter((i) => i.trim().length > 0),
          notes: diaryNotes,
        }),
      });
      const json = (await res.json()) as { success?: boolean; error?: string };
      if (res.ok && json.success) {
        setShowNewDiaryModal(false);
        setSelectedFileNames([]);
        setDiaryWorkers('');
        setDiaryWeather('');
        setDiaryActivities('');
        setDiaryIssues('');
        setDiaryNotes('');
        setFeedback({ type: 'success', message: 'Đã lưu nhật ký thi công công trình hôm nay vào hệ thống!' });
        await fetchSiteDiaries(selectedProjectId);
        await fetchAnalyticsOverview(selectedProjectId, timelineRange);
      } else {
        setFeedback({ type: 'error', message: json.error || 'Không thể lưu nhật ký thi công.' });
      }
    } catch {
      setFeedback({ type: 'error', message: 'Không thể kết nối để lưu nhật ký thi công.' });
    }
  };

  // ─── Edit Diary Trigger & Submission ─────────────────────────────────────────
  const startEditDiary = (diary: InstallationSiteDiary) => {
    setEditingDiary(diary);
    setEditWorkers(String(diary.workersPresent));
    setEditWeather(diary.weatherCondition);
    setEditActivities(diary.activitiesCompleted.join('\n'));
    setEditIssues(diary.issuesEncountered.join('\n'));
    setEditNotes(diary.notes || '');
  };

  const handleEditDiary = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProjectId || !editingDiary) return;
    try {
      const res = await fetch('/api/interior/delivery/site-diary', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          diaryId: editingDiary.id,
          projectId: selectedProjectId,
          workersPresent: Number(editWorkers),
          weatherCondition: editWeather,
          activitiesCompleted: editActivities.split('\n').filter((a) => a.trim().length > 0),
          issuesEncountered: editIssues.split('\n').filter((i) => i.trim().length > 0),
          notes: editNotes,
        }),
      });
      const json = (await res.json()) as { success?: boolean; error?: string };
      if (res.ok && json.success) {
        setEditingDiary(null);
        setFeedback({ type: 'success', message: `Đã cập nhật nhật ký ngày ${editingDiary.date} thành công!` });
        await fetchSiteDiaries(selectedProjectId);
        await fetchAnalyticsOverview(selectedProjectId, timelineRange);
      } else {
        setFeedback({ type: 'error', message: json.error || 'Không thể cập nhật nhật ký thi công.' });
      }
    } catch {
      setFeedback({ type: 'error', message: 'Không thể kết nối để cập nhật nhật ký thi công.' });
    }
  };

  if (!hasLoaded) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-[#F8FAFC]">
        <div className="animate-spin rounded-full h-10 w-10 border-4 border-[#10b981] border-t-transparent" />
      </div>
    );
  }

  const handleCreateInstallationPlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProjectId || !planNumber.trim() || !planSupervisor.trim() || !planRoomName.trim() || !planTeamLeader.trim()) {
      setFeedback({ type: 'error', message: 'Vui lòng nhập đầy đủ thông tin kế hoạch lắp đặt và khu vực đầu tiên.' });
      return;
    }
    setPlanSubmitting(true);
    try {
      const res = await fetch('/api/interior/installation/plans', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId: selectedProjectId,
          planNumber: planNumber.trim(),
          siteSupervisorName: planSupervisor.trim(),
          scheduledStartDate: planStartDate,
          scheduledEndDate: planEndDate,
          rooms: [
            {
              roomZoneName: planRoomName.trim(),
              installerTeamLeader: planTeamLeader.trim(),
              targetInstallDate: planTargetDate,
            },
          ],
        }),
      });
      const json = (await res.json()) as { success?: boolean; error?: string; reason?: string };
      if (!res.ok || !json.success) {
        setFeedback({
          type: 'error',
          message: res.status === 403
            ? 'Tài khoản chưa có quyền tạo kế hoạch lắp đặt (interior:installation:create).'
            : `Không thể tạo kế hoạch lắp đặt (${json.error || json.reason || res.status}).`,
        });
        return;
      }
      setShowCreatePlanModal(false);
      setPlanNumber('');
      setPlanSupervisor('');
      setPlanRoomName('');
      setPlanTeamLeader('');
      setFeedback({ type: 'success', message: 'Đã tạo kế hoạch lắp đặt thành công.' });
      await fetchAnalyticsOverview(selectedProjectId, timelineRange);
    } catch {
      setFeedback({ type: 'error', message: 'Lỗi kết nối khi tạo kế hoạch lắp đặt.' });
    } finally {
      setPlanSubmitting(false);
    }
  };

  const handleUpdateRoomInstallation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProjectId || !editingRoom) return;
    const parsedProgress = Number(roomProgress);
    if (!Number.isInteger(parsedProgress) || parsedProgress < 0 || parsedProgress > 100) {
      setFeedback({ type: 'error', message: 'Tiến độ hoàn thiện phải là số nguyên từ 0 đến 100.' });
      return;
    }
    setRoomUpdating(true);
    try {
      const res = await fetch('/api/interior/installation/plans', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId: selectedProjectId,
          roomId: editingRoom.id,
          status: roomStatus,
          progressPercent: parsedProgress,
          ...(roomLeader.trim() ? { installerTeamLeader: roomLeader.trim() } : {}),
          ...(roomTargetDate ? { targetInstallDate: roomTargetDate } : {}),
        }),
      });
      const json = (await res.json()) as { success?: boolean; error?: string; reason?: string };
      if (!res.ok || !json.success) {
        setFeedback({
          type: 'error',
          message: res.status === 403
            ? 'Tài khoản chưa có quyền cập nhật tiến độ lắp đặt (interior:installation:update).'
            : `Không thể cập nhật tiến độ phòng (${json.error || json.reason || res.status}).`,
        });
        return;
      }
      setEditingRoom(null);
      setFeedback({ type: 'success', message: 'Đã cập nhật tiến độ lắp đặt phòng.' });
      await fetchAnalyticsOverview(selectedProjectId, timelineRange);
    } catch {
      setFeedback({ type: 'error', message: 'Lỗi kết nối khi cập nhật tiến độ phòng.' });
    } finally {
      setRoomUpdating(false);
    }
  };

  if (!data) {
    return (
      <div className="flex min-h-[calc(100vh-8rem)] flex-col items-center justify-center bg-[#F8FAFC] p-4 sm:p-8">
        <div className="w-full max-w-md rounded-2xl border border-slate-200/90 bg-white p-5 sm:p-6 shadow-sm space-y-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200/70 flex items-center justify-center shrink-0">
              <IconTool className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-base font-bold text-slate-900 leading-tight">
                Hiện Trường Lắp Đặt &amp; Nhật Ký
              </h1>
              <p role="status" className="text-xs text-slate-500 mt-0.5">
                {selectedProjectId ? 'Dữ liệu lắp đặt chưa khả dụng hoặc bạn chưa được cấp quyền đọc.' : 'Chọn dự án để xem tiến độ lắp đặt.'}
              </p>
            </div>
          </div>

          {!selectedProjectId && (
            <div className="space-y-1.5">
              <label
                htmlFor="installation-project-select"
                className="block text-xs font-semibold text-slate-700"
              >
                Dự án thi công
              </label>
              <select
                id="installation-project-select"
                aria-label="Chọn dự án thi công"
                value=""
                onChange={(event) => setSelectedProjectId(event.target.value)}
                className="w-full max-w-full truncate rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-medium text-slate-800 shadow-2xs focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
              >
                <option value="">-- Chọn dự án để xem tiến độ --</option>
                {projects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.code} — {project.name}
                  </option>
                ))}
              </select>
              {projects.length === 0 && (
                <p className="text-xs text-slate-500 pt-1">
                  Chưa có dự án nào trong phạm vi tài khoản.{' '}
                  <Link href="/dashboard/interior/projects" className="font-semibold text-emerald-700 hover:underline">
                    Mở danh sách dự án
                  </Link>
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  const { projectHeader, kpis, overallProgress, rooms, timelineChart, alerts, quickActions, auditTrail } = data;
  const currentProject = projects.find((p) => p.id === selectedProjectId);

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-800 p-4 md:p-6 space-y-5 font-sans">
      {/* Toast Feedback */}
      {feedback && (
        <div
          className={`flex items-center justify-between p-3.5 rounded-xl text-xs font-medium border shadow-sm ${
            feedback.type === 'success'
              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
              : 'bg-rose-50 text-rose-800 border-rose-200'
          }`}
        >
          <div className="flex items-center gap-2">
            {feedback.type === 'success' ? (
              <IconCheckCircle className="h-4 w-4 text-emerald-600 shrink-0" />
            ) : (
              <IconAlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
            )}
            <span>{feedback.message}</span>
          </div>
          <button onClick={() => setFeedback(null)} className="hover:text-slate-600 p-1">
            <IconX className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* ═══ 1. HEADER ROW ═══════════════════════════════════════════════════ */}
      <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs space-y-3.5">
        {/* Top Row: Back + Title + Status + Refresh */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <Link
              href="/dashboard/interior"
              aria-label="Quay lại Tổng quan"
              className="flex items-center justify-center w-8 h-8 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 transition-colors shrink-0 mt-0.5"
            >
              <IconArrowLeft className="w-4 h-4 text-slate-600" />
            </Link>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-base md:text-lg font-bold text-slate-900 tracking-tight leading-snug">
                  Hiện Trường Lắp Đặt &amp; Nhật Ký Thi Công
                </h1>
                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-200/80 whitespace-nowrap">
                  {currentProject?.status ? currentProject.status.toUpperCase() : projectHeader.badgeLabel}
                </span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              void fetchAnalyticsOverview(selectedProjectId || undefined, timelineRange);
              if (selectedProjectId) {
                void fetchSiteDiaries(selectedProjectId);
              }
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <IconRefresh className="w-3.5 h-3.5 text-slate-500" />
            <span className="hidden sm:inline">Làm mới</span>
          </button>
        </div>

        {/* Bottom Row: Project Selector + Clean 2x2 Action Hierarchy */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pt-3 border-t border-slate-100">
          {/* Interactive Project Selector */}
          <div className="flex items-center gap-2 bg-slate-50 border border-slate-200/90 rounded-xl px-3 py-1.5 text-xs text-slate-700 w-full lg:w-auto lg:min-w-[260px] min-w-0">
            <span className="text-slate-500 font-semibold shrink-0">Dự án:</span>
            <select
              value={selectedProjectId}
              onChange={(e) => setSelectedProjectId(e.target.value)}
              className="w-full min-w-0 bg-transparent font-semibold text-slate-900 focus:outline-none cursor-pointer truncate"
              aria-label="Chọn dự án thi công"
            >
              {projects.length > 0 ? (
                projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.code})
                  </option>
                ))
              ) : (
                <option value={projectHeader.id}>{projectHeader.selectorLabel}</option>
              )}
            </select>
          </div>

          {/* Primary & Secondary Actions */}
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 w-full lg:w-auto">
            <button
              type="button"
              onClick={() => setShowCreatePlanModal(true)}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-semibold shadow-2xs transition-colors whitespace-nowrap cursor-pointer"
            >
              <IconPlus className="w-3.5 h-3.5 shrink-0" />
              <span>Lập kế hoạch</span>
            </button>
            <button
              type="button"
              onClick={() => setShowNewDiaryModal(true)}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-semibold shadow-2xs transition-colors whitespace-nowrap cursor-pointer"
            >
              <IconPlus className="w-3.5 h-3.5 shrink-0" />
              <span>Ghi nhật ký</span>
            </button>
            <Link
              href="/dashboard/interior/site-diary"
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap"
            >
              <span>PWA Giám sát</span>
              <IconArrowRight className="w-3.5 h-3.5 shrink-0 text-slate-400" />
            </Link>
            <Link
              href={selectedProjectId ? `/dashboard/interior/qc-handover?projectId=${encodeURIComponent(selectedProjectId)}` : '/dashboard/interior/qc-handover'}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap"
            >
              <span>QC &amp; Punch List</span>
              <IconArrowRight className="w-3.5 h-3.5 shrink-0 text-emerald-600" />
            </Link>
          </div>
        </div>
      </div>

      {/* ═══ 2. SUB-HEADER TABS ══════════════════════════════════════════════ */}
      <div className="flex items-center gap-2 overflow-x-auto [scrollbar-width:none] pb-1 max-w-full">
        <button
          onClick={() => setActiveTab('rooms')}
          className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold transition-all whitespace-nowrap shrink-0 ${
            activeTab === 'rooms'
              ? 'bg-[#064e3b] text-white shadow-xs'
              : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
          }`}
        >
          <IconTool className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>Kế Hoạch &amp; Tiến Độ Từng Phòng</span>
          <span
            className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold ${
              activeTab === 'rooms' ? 'bg-[#10b981] text-white' : 'bg-slate-100 text-slate-600'
            }`}
          >
            {rooms.length}
          </span>
        </button>

        <button
          onClick={() => setActiveTab('diaries')}
          className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold transition-all whitespace-nowrap shrink-0 ${
            activeTab === 'diaries'
              ? 'bg-[#064e3b] text-white shadow-xs'
              : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
          }`}
        >
          <IconCalendar className="w-4 h-4 text-slate-400 shrink-0" />
          <span>Nhật Ký Thi Công Hiện Trường (Site Diary)</span>
          <span className="px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600">
            {siteDiaries.length}
          </span>
        </button>

        <button
          onClick={() => setActiveTab('audit')}
          className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold transition-all ${
            activeTab === 'audit'
              ? 'bg-[#064e3b] text-white shadow-xs'
              : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
          }`}
        >
          <IconHistory className="w-4 h-4 text-emerald-400" />
          <span>Dấu Vết Lịch Sử &amp; Hiệu Suất</span>
        </button>
      </div>

      {/* ═══ 3. MAIN CONTENT: TABS ═══════════════════════════════════════════ */}
      {activeTab === 'rooms' ? (
        <>
          {/* ═══ 4 KPI CARDS ROW ═════════════════════════════════════════════ */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {/* Card 1: Tổng số phòng */}
            <div className="relative bg-white rounded-2xl border border-slate-100 p-4 shadow-sm overflow-hidden flex items-center justify-between">
              <div className="flex items-center gap-3.5 z-10">
                <div className="w-12 h-12 rounded-xl bg-blue-500 text-white flex items-center justify-center shadow-xs">
                  <IconHome className="w-6 h-6" />
                </div>
                <div>
                  <div className="text-2xl md:text-3xl font-extrabold text-blue-600 leading-tight">
                    {kpis.totalRooms.formattedValue}
                  </div>
                  <div className="text-xs text-slate-500 font-medium">{kpis.totalRooms.label}</div>
                </div>
              </div>
              <div className="absolute right-2 -bottom-2 opacity-5 pointer-events-none">
                <IconHome className="w-24 h-24 text-blue-900" />
              </div>
            </div>

            {/* Card 2: Đang thi công */}
            <div className="relative bg-white rounded-2xl border border-slate-100 p-4 shadow-sm overflow-hidden flex items-center justify-between">
              <div className="flex items-center gap-3.5 z-10">
                <div className="w-12 h-12 rounded-xl bg-emerald-500 text-white flex items-center justify-center shadow-xs">
                  <IconTool className="w-6 h-6" />
                </div>
                <div>
                  <div className="text-2xl md:text-3xl font-extrabold text-slate-900 leading-tight">
                    {kpis.installingRooms.formattedValue}
                  </div>
                  <div className="text-xs text-slate-500 font-medium">{kpis.installingRooms.label}</div>
                </div>
              </div>
              <div className="absolute right-2 -bottom-2 opacity-5 pointer-events-none">
                <div className="w-24 h-24 rounded-full border-8 border-emerald-900" />
              </div>
            </div>

            {/* Card 3: Hoàn thành */}
            <div className="relative bg-white rounded-2xl border border-slate-100 p-4 shadow-sm overflow-hidden flex items-center justify-between">
              <div className="flex items-center gap-3.5 z-10">
                <div className="w-12 h-12 rounded-xl bg-emerald-500 text-white flex items-center justify-center shadow-xs">
                  <IconCheckCircle className="w-6 h-6" />
                </div>
                <div>
                  <div className="text-2xl md:text-3xl font-extrabold text-slate-900 leading-tight">
                    {kpis.completedRooms.formattedValue}
                  </div>
                  <div className="text-xs text-slate-500 font-medium">{kpis.completedRooms.label}</div>
                </div>
              </div>
              <div className="absolute right-2 -bottom-2 opacity-5 pointer-events-none">
                <IconCheckCircle className="w-24 h-24 text-emerald-900" />
              </div>
            </div>

            {/* Card 4: Cần chú ý */}
            <div className="relative bg-white rounded-2xl border border-slate-100 p-4 shadow-sm overflow-hidden flex items-center justify-between">
              <div className="flex items-center gap-3.5 z-10">
                <div className="w-12 h-12 rounded-xl bg-amber-500 text-white flex items-center justify-center shadow-xs">
                  <IconAlertTriangle className="w-6 h-6" />
                </div>
                <div>
                  <div className="text-2xl md:text-3xl font-extrabold text-amber-500 leading-tight">
                    {kpis.attentionRooms.formattedValue}
                  </div>
                  <div className="text-xs text-slate-500 font-medium">{kpis.attentionRooms.label}</div>
                </div>
              </div>
              <div className="absolute right-2 -bottom-2 opacity-5 pointer-events-none">
                <IconAlertTriangle className="w-24 h-24 text-amber-900" />
              </div>
            </div>
          </div>

          {/* ═══ 5. SECTION: TIẾN ĐỘ THI CÔNG THEO PHÒNG ═════════════════════ */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <div className="w-1.5 h-4 bg-emerald-600 rounded-full" />
                <h2 className="text-sm font-bold text-slate-900 tracking-tight">Tiến độ thi công theo phòng</h2>
              </div>

              {/* Overall Project Progress Bar */}
              <div className="flex items-center gap-3">
                <span className="text-xs text-slate-600 font-medium">
                  {overallProgress.title}{' '}
                  <span className="font-extrabold text-slate-900">{overallProgress.progressFormatted}</span>
                </span>
                <div className="w-32 h-2.5 bg-slate-100 rounded-full overflow-hidden p-0.5">
                  <div
                    className="h-full rounded-full transition-all"
                    style={{
                      width: overallProgress.progressFormatted,
                      backgroundColor: overallProgress.progressBarColor,
                    }}
                  />
                </div>
              </div>
            </div>

            {/* Room Cards Grid (Real Data, Honest Empty State when no plan) */}
            {rooms.length === 0 ? (
              <div className="bg-white rounded-2xl border border-slate-100 p-6 text-center shadow-sm space-y-2">
                <p className="text-sm font-medium text-slate-600">
                  Chưa có kế hoạch lắp đặt theo phòng cho dự án này.
                </p>
                <p className="text-xs text-slate-400">
                  Hãy thiết lập lịch thi công hoặc phân chia khu vực lắp đặt để theo dõi tiến độ từng phòng tại đây.
                </p>
                <div className="pt-1 flex items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowCreatePlanModal(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 transition-colors"
                  >
                    <IconPlus className="w-3.5 h-3.5" />
                    Tạo Kế Hoạch Lắp Đặt
                  </button>
                  <Link
                    href="/dashboard/interior/schedule"
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 text-xs font-semibold hover:bg-emerald-100 transition-colors"
                  >
                    Mở Lịch Thi Công
                    <IconArrowRight className="w-3.5 h-3.5" />
                  </Link>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                {rooms.map((room: RoomInstallationCard) => (
                  <div
                    key={room.id}
                    className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden hover:shadow-md transition-shadow group flex flex-col justify-between"
                  >
                    {room.imageUrl ? (
                      <div className="relative h-40 w-full overflow-hidden bg-slate-100">
                        <ResilientImage
                          src={room.imageUrl}
                          alt={room.roomName}
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                          fallback={
                            <div className="w-full h-full bg-gradient-to-br from-slate-100 via-emerald-50/40 to-slate-100 flex flex-col items-center justify-center gap-1.5 text-slate-500">
                              <IconTool className="w-6 h-6 text-emerald-600/70" />
                              <span className="font-mono text-[11px] font-bold text-slate-600">{room.code}</span>
                            </div>
                          }
                        />
                        <div className="absolute top-2.5 right-2.5 flex items-center gap-1.5">
                          <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-semibold ${room.statusBadgeClass}`}>
                            {room.statusLabel}
                          </span>
                        </div>
                      </div>
                    ) : (
                      <div className="px-4 pt-4 flex items-center justify-between">
                        <span className="font-mono text-xs font-bold text-slate-900">{room.code}</span>
                        <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-semibold ${room.statusBadgeClass}`}>
                          {room.statusLabel}
                        </span>
                      </div>
                    )}

                    <div className="p-4 space-y-3">
                      <div>
                        {room.imageUrl && (
                          <div className="font-mono text-xs font-bold text-slate-900">{room.code}</div>
                        )}
                        <h3 className="font-bold text-slate-800 text-sm">{room.roomName}</h3>
                        <p className="text-[11px] text-slate-400 mt-0.5">{room.assignee}</p>
                      </div>

                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-slate-500 font-medium">Tiến độ hoàn thiện</span>
                          <span className="font-bold text-slate-800">{room.progressFormatted}</span>
                        </div>
                        <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                          <div
                            className="h-full rounded-full transition-all"
                            style={{
                              width: room.progressFormatted,
                              backgroundColor: room.progressBarColor,
                            }}
                          />
                        </div>
                      </div>

                      <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
                        <div className="flex items-center gap-1">
                          <IconPackage className="w-3.5 h-3.5 text-slate-400" />
                          <span>{room.modulesFormatted}</span>
                        </div>
                        <div className="flex items-center gap-1">
                          <IconCalendar className="w-3.5 h-3.5 text-slate-400" />
                          <span>{room.deadlineFormatted}</span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingRoom(room);
                          setRoomStatus(room.status);
                          setRoomProgress(String(room.progressPercent));
                          setRoomLeader(room.assignee.replace(/^Đội trưởng:\s*/i, '').replace(/^Chưa phân công$/i, ''));
                          setRoomTargetDate('');
                        }}
                        className="w-full py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-xs font-semibold transition-colors"
                      >
                        Cập nhật tiến độ
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* ═══ 6. MIDDLE ROW: GANTT TIMELINE & ALERTS ══════════════════════ */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Left Column: Timeline Chart (7 cols) */}
            <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-100 p-5 shadow-sm space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="w-1.5 h-4 bg-emerald-600 rounded-full" />
                  <h2 className="text-sm font-bold text-slate-900">{timelineChart.title}</h2>
                </div>
                <select
                  value={timelineRange}
                  onChange={(e) => setTimelineRange(e.target.value as TimelineRangeKey)}
                  aria-label="Khoảng thời gian biểu đồ tiến độ"
                  className="px-2.5 py-1 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium text-slate-600 cursor-pointer focus:outline-none"
                >
                  <option value="7d">7 ngày gần nhất</option>
                  <option value="14d">14 ngày tới</option>
                  <option value="all">Toàn bộ tiến độ</option>
                </select>
              </div>

              {/* Gantt Timeline Container */}
              {timelineChart.rows.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-400">
                  Chưa có dữ liệu tiến độ theo thời gian cho dự án này.
                </div>
              ) : (
                <div className="space-y-3 pt-2">
                  <div className="grid grid-cols-12 text-center text-[11px] text-slate-400 border-b border-slate-100 pb-2">
                    <div className="col-span-3 text-left pl-2 font-medium">Hạng mục</div>
                    <div
                      className="col-span-9 grid gap-1 font-mono"
                      style={{ gridTemplateColumns: `repeat(${timelineChart.days.length}, minmax(0, 1fr))` }}
                    >
                      {timelineChart.days.map((d) => (
                        <div key={d.dateKey} className="flex flex-col items-center">
                          <span className="font-bold text-slate-700 text-xs">{d.label}</span>
                          <span className="text-[10px] text-slate-400">{d.dayOfWeek}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-3.5">
                    {timelineChart.rows.map((row) => (
                      <div key={row.roomCode} className="grid grid-cols-12 items-center">
                        <div className="col-span-3 text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                          <span className="w-1.5 h-1.5 rounded-full bg-slate-400" />
                          <span className="truncate">{row.roomCode}</span>
                        </div>
                        <div className="col-span-9 relative h-5 flex items-center">
                          <div className="absolute inset-x-0 h-1 bg-slate-100 rounded-full" />
                          <div
                            className={`absolute h-2.5 rounded-full ${row.barBgClass} flex items-center justify-between px-0.5`}
                            style={{
                              left: `${row.leftPercent}%`,
                              width: `${row.widthPercent}%`,
                              opacity: row.isFaintTrack ? 0.35 : 1,
                            }}
                          >
                            {row.hasStartMarker && <div className="w-2 h-2 rounded-full bg-white shadow-xs" />}
                            {row.hasEndMarker && <div className="w-2 h-2 rounded-full bg-white shadow-xs" />}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Right Column: Alerts & Recent Activity (5 cols) */}
            <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-100 p-5 shadow-sm space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="w-1.5 h-4 bg-emerald-600 rounded-full" />
                  <h2 className="text-sm font-bold text-slate-900">{alerts.title}</h2>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab('diaries')}
                  className="text-xs text-emerald-600 hover:underline font-semibold"
                >
                  {alerts.viewAllLabel}
                </button>
              </div>

              {alerts.items.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-400">
                  Chưa có cảnh báo hoặc nhật ký gần đây cho dự án này.
                </div>
              ) : (
                <div className="space-y-3">
                  {alerts.items.map((alert: InstallationAlertActivityItem) => (
                    <div
                      key={alert.id}
                      className="flex items-start justify-between gap-3 p-2.5 rounded-xl bg-slate-50/70 border border-slate-100/80 hover:bg-slate-50 transition-colors"
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <div className={`w-6 h-6 rounded-lg ${alert.iconBgClass} flex items-center justify-center shrink-0 mt-0.5`}>
                          {alert.iconType === 'alert-triangle' && <IconAlertTriangle className={`w-3.5 h-3.5 ${alert.iconClass}`} />}
                          {alert.iconType === 'check-circle' && <IconCheckCircle className={`w-3.5 h-3.5 ${alert.iconClass}`} />}
                          {alert.iconType === 'file-text' && <IconFileText className={`w-3.5 h-3.5 ${alert.iconClass}`} />}
                          {alert.iconType === 'image' && <IconImage className={`w-3.5 h-3.5 ${alert.iconClass}`} />}
                        </div>
                        <p className="text-xs text-slate-700 leading-tight font-medium line-clamp-2">
                          {alert.message}
                        </p>
                      </div>
                      <span className="text-[10px] text-slate-400 shrink-0 font-mono mt-0.5">
                        {alert.timeFormatted}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* ═══ 7. BOTTOM ROW: QUICK ACTION NAVIGATION CARDS ═════════════════ */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {quickActions.map((action: InstallationQuickActionCard) => (
              <Link
                key={action.id}
                href={action.href}
                className={`bg-gradient-to-br ${action.bgGradientClass} p-4 rounded-2xl border ${action.borderColorClass} shadow-xs hover:shadow-md transition-all group flex items-center justify-between`}
              >
                <div className="space-y-1">
                  <h4 className="text-xs font-bold text-slate-900 group-hover:text-emerald-700 transition-colors">
                    {action.title}
                  </h4>
                  <p className="text-[11px] text-slate-500 font-medium flex items-center gap-1">
                    {action.actionLabel}
                  </p>
                </div>
                <div className="w-9 h-9 rounded-xl bg-white shadow-2xs flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
                  {action.iconType === 'calendar' && <IconCalendar className={`w-5 h-5 ${action.iconColorClass}`} />}
                  {action.iconType === 'alert-triangle' && <IconAlertTriangle className={`w-5 h-5 ${action.iconColorClass}`} />}
                  {action.iconType === 'bar-chart' && <IconBarChart className={`w-5 h-5 ${action.iconColorClass}`} />}
                  {action.iconType === 'image' && <IconImage className={`w-5 h-5 ${action.iconColorClass}`} />}
                </div>
              </Link>
            ))}
          </div>
        </>
      ) : activeTab === 'diaries' ? (
        /* ═══ SITE DIARY VIEW TAB ══════════════════════════════════════════ */
        <div className="bg-white rounded-2xl border border-slate-100 p-6 shadow-sm space-y-5">
          <div className="flex items-center justify-between border-b border-slate-100 pb-4">
            <div>
              <h3 className="text-base font-bold text-slate-900">Lịch Sử Nhật Ký Công Trình</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Dự án: <span className="font-semibold text-slate-700">{currentProject ? `${currentProject.name} (${currentProject.code})` : projectHeader.selectorLabel}</span> • Lưu dữ liệu thực vào database
              </p>
            </div>
            <button
              onClick={() => setShowNewDiaryModal(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#f59e0b] hover:bg-[#d97706] text-white rounded-lg text-xs font-semibold shadow-xs transition-colors"
            >
              <IconPlus className="w-3.5 h-3.5" />
              Ghi Nhật Ký Hôm Nay
            </button>
          </div>

          {diariesLoading ? (
            <div role="status" className="rounded-xl border border-slate-100 bg-slate-50/60 p-4 text-sm text-slate-500">
              Đang tải nhật ký đã lưu từ database…
            </div>
          ) : diariesUnavailable ? (
            <div role="alert" className="rounded-xl border border-rose-100 bg-rose-50 p-4 text-sm text-rose-700">
              Không thể tải nhật ký. Hãy thử làm mới.
              <button
                type="button"
                onClick={() => void fetchSiteDiaries(selectedProjectId)}
                className="ml-2 font-semibold underline"
              >
                Thử lại
              </button>
            </div>
          ) : siteDiaries.length === 0 ? (
            <div role="status" className="rounded-xl border border-slate-100 bg-slate-50/60 p-6 text-center text-sm text-slate-500 space-y-2">
              <p>Chưa có nhật ký được lưu cho dự án này.</p>
              <button
                onClick={() => setShowNewDiaryModal(true)}
                className="inline-flex items-center gap-1 px-3 py-1 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-lg text-xs font-semibold hover:bg-emerald-100"
              >
                <IconPlus className="w-3.5 h-3.5" />
                Ghi nhật ký đầu tiên
              </button>
            </div>
          ) : (
            <ul className="space-y-4" aria-label="Nhật ký thi công đã lưu">
              {deletions.message && <li role="status" className="text-xs text-slate-600">{deletions.message}</li>}
              {siteDiaries.map((diary) => (
                <li key={diary.id} className="space-y-3 rounded-xl border border-slate-100 bg-slate-50/60 p-4 hover:border-slate-200 transition-colors">
                  {/* Diary Header Row */}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <time dateTime={diary.date} className="rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-mono font-bold text-emerald-700">
                        {diary.date}
                      </time>
                      <span className="font-medium text-slate-600">{diary.workersPresent} nhân công</span>
                      <span className="text-slate-400" aria-hidden="true">•</span>
                      <span className="text-slate-600">
                        Thời tiết: {diary.weatherCondition === 'sunny' ? 'Nắng' : diary.weatherCondition === 'cloudy' ? 'Nhiều mây' : diary.weatherCondition === 'rainy' ? 'Mưa' : 'Dông bão'}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] text-slate-500">Người ghi: {diary.supervisorName}</span>
                      <button
                        onClick={() => startEditDiary(diary)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 bg-white hover:bg-emerald-50 rounded border border-emerald-200 shadow-2xs transition-colors"
                      >
                        <IconPencil className="w-3 h-3" />
                        Chỉnh sửa
                      </button>
                    </div>
                  </div>

                  {/* Activities Completed */}
                  <div className="space-y-1 text-xs text-slate-700">
                    <p className="font-semibold text-slate-800">Công việc đã hoàn thành:</p>
                    <ul className="list-disc space-y-0.5 pl-5 text-slate-600">
                      {diary.activitiesCompleted.map((activity, index) => (
                        <li key={`${diary.id}-activity-${index}`}>{activity}</li>
                      ))}
                    </ul>
                  </div>

                  {/* Issues Encountered */}
                  {diary.issuesEncountered.length > 0 && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-800">
                      <span className="font-bold">Tồn đọng / vướng mắc: </span>
                      {diary.issuesEncountered.join('; ')}
                    </div>
                  )}

                  {/* Notes */}
                  {diary.notes && diary.issuesEncountered.length === 0 && (
                    <p className="text-xs text-slate-600"><span className="font-semibold">Ghi chú:</span> {diary.notes}</p>
                  )}

                  {/* ═══ IMAGES PRESENTATION (O3 SAFEGUARD & STATUS) ═══════════ */}
                  <div className="pt-2 border-t border-slate-200/60 space-y-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                      <IconImage className="w-3.5 h-3.5 text-slate-500" />
                      <span>Hình ảnh hiện trường công trình:</span>
                    </div>

                    {/* Available Scoped Photos (Supabase Storage) */}
                    {diary.photoUrls && diary.photoUrls.length > 0 && (
                      <div className="flex flex-wrap gap-2 text-xs">
                        {diary.photoUrls.map((url, index) => {
                          const photoIndex = Number(new URL(url, 'http://localhost').searchParams.get('photoIndex'));
                          return (
                            <div key={url} className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-slate-200 shadow-2xs">
                              <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-emerald-100 text-emerald-800">
                                Supabase Storage
                              </span>
                              <a href={url} target="_blank" rel="noreferrer" className="text-blue-700 font-medium underline">
                                Xem/Tải ảnh #{index + 1}
                              </a>
                              {deletions.allowed && Number.isSafeInteger(photoIndex) && photoIndex >= 0 && (
                                <button
                                  type="button"
                                  disabled={deletions.busy}
                                  className="text-rose-600 hover:text-rose-800 ml-1 font-medium"
                                  onClick={() => void deletions.requestDeletion('O3', diary.id, photoIndex)}
                                >
                                  (Yêu cầu xóa)
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Legacy Photos from O3 (Cloudflare R2 awaiting CNAME DNS) */}
                    {(diary.legacyPhotoCount ?? 0) > 0 && (
                      <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-2.5 text-xs text-amber-900 space-y-1">
                        <div className="flex items-center gap-1.5 font-bold text-amber-800">
                          <span className="px-1.5 py-0.2 rounded text-[10px] bg-amber-200 text-amber-900 font-semibold">
                            Cloudflare R2 (Đang chờ CNAME DNS)
                          </span>
                          <span>{diary.legacyPhotoCount} ảnh hồ sơ hiện trường (storage.bella.vn)</span>
                        </div>
                        <p className="text-[11px] text-amber-700">
                          Ảnh đã lưu trữ an toàn trong hồ sơ O3; hệ thống bảo lưu nguyên vẹn liên kết và sẽ hiển thị trực tiếp khi hạ tầng CNAME DNS hoàn tất kích hoạt.
                        </p>
                      </div>
                    )}

                    {(!diary.photoUrls || diary.photoUrls.length === 0) && (!diary.legacyPhotoCount || diary.legacyPhotoCount === 0) && (
                      <p className="text-[11px] text-slate-400 italic">Nhật ký này chưa có hình ảnh hiện trường đính kèm.</p>
                    )}

                    {/* Deletion actions (P4 draft support) */}
                    {deletions.allowed && deletions.pending.filter((item) => item.kind === 'O3' && item.recordId === diary.id).map((item) => (
                      <button
                        key={item.requestId}
                        type="button"
                        disabled={deletions.busy}
                        onClick={() => void deletions.execute(item.requestId)}
                        className="block text-xs text-rose-700 underline font-medium mt-1"
                      >
                        {item.status === 'DELETE_FAILED' ? 'Thử lại xóa ảnh' : 'Thực hiện xóa ảnh'}: {item.storagePath.split('/').pop()} ({item.requestId.slice(0, 8)})
                      </button>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        /* ═══ AUDIT TRAIL VIEW TAB ══════════════════════════════════════════ */
        <div className="bg-white rounded-2xl border border-slate-100 p-6 shadow-sm">
          <OperationalAuditTrailCard
            createdAt={auditTrail?.createdAt ?? null}
            createdByName={auditTrail?.createdByName ?? '—'}
            startedAt={auditTrail?.startedAt ?? null}
            startedByName={auditTrail?.startedByName ?? '—'}
            completedAt={auditTrail?.completedAt ?? null}
            completedByName={auditTrail?.completedByName ?? '—'}
            executionDuration={computeOperationalLeadTime(auditTrail?.startedAt ?? null, auditTrail?.completedAt ?? null)}
            statusHistory={auditTrail?.statusHistory ?? []}
            status={auditTrail?.status ?? 'pending'}
            title="Dấu vết thời gian & Lịch sử thi công hiện trường"
          />
        </div>
      )}

      {/* ═══ 8. MODAL: GHI NHẬT KÝ HÔM NAY ═══════════════════════════════════ */}
      {showNewDiaryModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-lg overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="p-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/60">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-lg bg-amber-500/10 text-amber-600 flex items-center justify-center">
                  <IconCalendar className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-bold text-slate-900 text-sm">Ghi Nhật Ký Thi Công Hiện Trường</h3>
                  <p className="text-[11px] text-slate-500">
                    Dự án: {currentProject ? `${currentProject.name} (${currentProject.code})` : projectHeader.name}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowNewDiaryModal(false)}
                className="p-1 rounded-lg hover:bg-slate-200 text-slate-400 hover:text-slate-600"
              >
                <IconX className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateDiary} className="p-5 space-y-3.5 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-600 font-semibold mb-1">Ngày ghi nhật ký</label>
                  <input
                    type="date"
                    value={diaryDate}
                    onChange={(e) => setDiaryDate(e.target.value)}
                    className="w-full px-3 py-1.5 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                    required
                  />
                </div>
                <div>
                  <label className="block text-slate-600 font-semibold mb-1">Số lượng nhân công</label>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={diaryWorkers}
                    onChange={(e) => setDiaryWorkers(e.target.value)}
                    placeholder="VD: 5"
                    className="w-full px-3 py-1.5 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                    required
                  />
                </div>
              </div>

              <div>
                <label className="block text-slate-600 font-semibold mb-1">Thời tiết</label>
                <select
                  value={diaryWeather}
                  onChange={(e) => setDiaryWeather(e.target.value)}
                  className="w-full px-3 py-1.5 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                  required
                >
                  <option value="" disabled>Chọn thời tiết hiện trường</option>
                  <option value="sunny">Nắng ráo (Sunny)</option>
                  <option value="cloudy">Nhiều mây (Cloudy)</option>
                  <option value="rainy">Mưa (Rainy)</option>
                  <option value="stormy">Dông bão (Stormy)</option>
                </select>
              </div>

              <div>
                <label className="block text-slate-600 font-semibold mb-1">Hạng mục đã hoàn thành (mỗi dòng 1 việc)</label>
                <textarea
                  rows={2}
                  value={diaryActivities}
                  onChange={(e) => setDiaryActivities(e.target.value)}
                  placeholder="VD: Lắp đặt tủ bếp trên&#10;Gia cố khung xương phòng khách"
                  className="w-full px-3 py-1.5 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                  required
                />
              </div>

              <div>
                <label className="block text-slate-600 font-semibold mb-1">Tồn đọng / vướng mắc (nếu có)</label>
                <textarea
                  rows={2}
                  value={diaryIssues}
                  onChange={(e) => setDiaryIssues(e.target.value)}
                  placeholder="VD: Chờ nghiệm thu mặt bằng điện"
                  className="w-full px-3 py-1.5 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                />
              </div>

              <div>
                <label className="block text-slate-600 font-semibold mb-1">Ghi chú phối hợp</label>
                <input
                  type="text"
                  value={diaryNotes}
                  onChange={(e) => setDiaryNotes(e.target.value)}
                  placeholder="Ghi chú thêm cho giám sát"
                  className="w-full px-3 py-1.5 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                />
              </div>

              {/* Local Photo Preview (Safe UI Dev without fake upload) */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <label className="block text-slate-700 font-semibold text-xs">
                    Ảnh hiện trường (Xem trước cục bộ):
                  </label>
                  <span className="text-[10px] text-amber-700 font-medium">
                    Storage Production đang chờ cấu hình
                  </span>
                </div>
                <input
                  type="file"
                  multiple
                  accept="image/*"
                  onChange={handleFileChange}
                  className="block w-full text-[11px] text-slate-500 file:mr-2 file:py-1 file:px-2.5 file:rounded-md file:border-0 file:text-[11px] file:font-semibold file:bg-emerald-50 file:text-emerald-700 hover:file:bg-emerald-100 cursor-pointer"
                />
                <p className="text-[10px] text-slate-500">
                  Lưu ý: Ảnh bạn chọn chỉ hiển thị xem trước cục bộ (Local Preview) trong phiên làm việc, không giả lập tải lên thành công khi Storage chưa sẵn sàng.
                </p>

                {selectedFileNames.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {selectedFileNames.map((name, idx) => (
                      <div
                        key={idx}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-50 border border-slate-200 text-xs text-slate-700"
                      >
                        <span className="truncate max-w-[150px]">{name}</span>
                        <button
                          type="button"
                          onClick={() => removeSelectedFile(idx)}
                          className="text-slate-400 hover:text-rose-600 font-bold ml-1 text-xs"
                          title="Xóa tệp"
                        >
                          ×
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowNewDiaryModal(false)}
                  className="px-3.5 py-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 font-medium"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold shadow-xs"
                >
                  Lưu Nhật Ký Vào DB
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ═══ 9. MODAL: CHỈNH SỬA NHẬT KÝ ĐÃ LƯU ═══════════════════════════════ */}
      {editingDiary && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-lg overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="p-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/60">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-lg bg-emerald-500/10 text-emerald-600 flex items-center justify-center">
                  <IconPencil className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-bold text-slate-900 text-sm">Chỉnh Sửa Nhật Ký Thi Công</h3>
                  <p className="text-[11px] text-slate-500">
                    Ngày: <span className="font-semibold text-slate-700">{editingDiary.date}</span> • ID: {editingDiary.id.slice(0, 8)}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setEditingDiary(null)}
                className="p-1 rounded-lg hover:bg-slate-200 text-slate-400 hover:text-slate-600"
              >
                <IconX className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleEditDiary} className="p-5 space-y-3.5 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-600 font-semibold mb-1">Số lượng nhân công</label>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={editWorkers}
                    onChange={(e) => setEditWorkers(e.target.value)}
                    className="w-full px-3 py-1.5 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                    required
                  />
                </div>
                <div>
                  <label className="block text-slate-600 font-semibold mb-1">Thời tiết</label>
                  <select
                    value={editWeather}
                    onChange={(e) => setEditWeather(e.target.value)}
                    className="w-full px-3 py-1.5 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                    required
                  >
                    <option value="sunny">Nắng ráo (Sunny)</option>
                    <option value="cloudy">Nhiều mây (Cloudy)</option>
                    <option value="rainy">Mưa (Rainy)</option>
                    <option value="stormy">Dông bão (Stormy)</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-slate-600 font-semibold mb-1">Hạng mục đã hoàn thành (mỗi dòng 1 việc)</label>
                <textarea
                  rows={3}
                  value={editActivities}
                  onChange={(e) => setEditActivities(e.target.value)}
                  className="w-full px-3 py-1.5 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                  required
                />
              </div>

              <div>
                <label className="block text-slate-600 font-semibold mb-1">Tồn đọng / vướng mắc</label>
                <textarea
                  rows={2}
                  value={editIssues}
                  onChange={(e) => setEditIssues(e.target.value)}
                  className="w-full px-3 py-1.5 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                />
              </div>

              <div>
                <label className="block text-slate-600 font-semibold mb-1">Ghi chú phối hợp</label>
                <input
                  type="text"
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  className="w-full px-3 py-1.5 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                />
              </div>

              <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingDiary(null)}
                  className="px-3.5 py-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 font-medium"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold shadow-xs"
                >
                  Cập Nhật Nhật Ký
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ═══ MODAL: CREATE INSTALLATION PLAN ═════════════════════════════════ */}
      {showCreatePlanModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/70">
              <h3 className="text-sm font-bold text-slate-900">Lập Kế Hoạch Lắp Đặt Hiện Trường</h3>
              <button
                type="button"
                onClick={() => setShowCreatePlanModal(false)}
                className="text-slate-400 hover:text-slate-600 p-1 rounded-lg"
              >
                <IconX className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={(e) => void handleCreateInstallationPlan(e)} className="p-5 space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-600 font-semibold mb-1">Mã kế hoạch *</label>
                  <input
                    type="text"
                    value={planNumber}
                    onChange={(e) => setPlanNumber(e.target.value)}
                    placeholder="VD: INST-2026-001"
                    className="w-full px-3 py-1.5 border border-slate-200 rounded-lg text-slate-800"
                    required
                  />
                </div>
                <div>
                  <label className="block text-slate-600 font-semibold mb-1">Giám sát hiện trường *</label>
                  <input
                    type="text"
                    value={planSupervisor}
                    onChange={(e) => setPlanSupervisor(e.target.value)}
                    placeholder="Họ tên giám sát"
                    className="w-full px-3 py-1.5 border border-slate-200 rounded-lg text-slate-800"
                    required
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-600 font-semibold mb-1">Ngày bắt đầu *</label>
                  <input
                    type="date"
                    value={planStartDate}
                    onChange={(e) => setPlanStartDate(e.target.value)}
                    className="w-full px-3 py-1.5 border border-slate-200 rounded-lg text-slate-800"
                    required
                  />
                </div>
                <div>
                  <label className="block text-slate-600 font-semibold mb-1">Ngày kết thúc *</label>
                  <input
                    type="date"
                    value={planEndDate}
                    onChange={(e) => setPlanEndDate(e.target.value)}
                    className="w-full px-3 py-1.5 border border-slate-200 rounded-lg text-slate-800"
                    required
                  />
                </div>
              </div>
              <div className="pt-2 border-t border-slate-100 space-y-2">
                <p className="font-semibold text-slate-700">Khu vực / Phòng lắp đặt đầu tiên</p>
                <div className="grid grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={planRoomName}
                    onChange={(e) => setPlanRoomName(e.target.value)}
                    placeholder="Tên phòng (VD: Phòng Khách)"
                    className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-slate-800"
                    required
                  />
                  <input
                    type="text"
                    value={planTeamLeader}
                    onChange={(e) => setPlanTeamLeader(e.target.value)}
                    placeholder="Đội trưởng lắp đặt"
                    className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-slate-800"
                    required
                  />
                  <input
                    type="date"
                    value={planTargetDate}
                    onChange={(e) => setPlanTargetDate(e.target.value)}
                    className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-slate-800"
                    required
                  />
                </div>
              </div>
              <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowCreatePlanModal(false)}
                  className="px-3.5 py-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 font-medium"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={planSubmitting}
                  className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white font-semibold"
                >
                  {planSubmitting ? 'Đang lưu…' : 'Tạo Kế Hoạch'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ═══ MODAL: UPDATE ROOM INSTALLATION PROGRESS ════════════════════════ */}
      {editingRoom && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/70">
              <h3 className="text-sm font-bold text-slate-900">Cập nhật: {editingRoom.roomName}</h3>
              <button
                type="button"
                onClick={() => setEditingRoom(null)}
                className="text-slate-400 hover:text-slate-600 p-1 rounded-lg"
              >
                <IconX className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={(e) => void handleUpdateRoomInstallation(e)} className="p-5 space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-600 font-semibold mb-1">Trạng thái</label>
                  <select
                    value={roomStatus}
                    onChange={(e) => {
                      const next = e.target.value as typeof roomStatus;
                      setRoomStatus(next);
                      if (next === 'completed') setRoomProgress('100');
                    }}
                    className="w-full px-3 py-1.5 border border-slate-200 rounded-lg text-slate-800"
                  >
                    <option value="not_delivered">Chưa giao hàng</option>
                    <option value="pending">Chờ lắp đặt</option>
                    <option value="installing">Đang lắp đặt</option>
                    <option value="punch_listed">Cần xử lý QC</option>
                    <option value="completed">Hoàn thành</option>
                  </select>
                </div>
                <div>
                  <label className="block text-slate-600 font-semibold mb-1">Tiến độ (%)</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step={1}
                    value={roomProgress}
                    onChange={(e) => setRoomProgress(e.target.value)}
                    className="w-full px-3 py-1.5 border border-slate-200 rounded-lg text-slate-800"
                    required
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-600 font-semibold mb-1">Đội trưởng lắp đặt</label>
                  <input
                    type="text"
                    value={roomLeader}
                    onChange={(e) => setRoomLeader(e.target.value)}
                    placeholder="Giữ nguyên nếu không đổi"
                    className="w-full px-3 py-1.5 border border-slate-200 rounded-lg text-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 font-semibold mb-1">Hạn hoàn thành</label>
                  <input
                    type="date"
                    value={roomTargetDate}
                    onChange={(e) => setRoomTargetDate(e.target.value)}
                    className="w-full px-3 py-1.5 border border-slate-200 rounded-lg text-slate-800"
                  />
                </div>
              </div>
              <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingRoom(null)}
                  className="px-3.5 py-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 font-medium"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={roomUpdating}
                  className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white font-semibold"
                >
                  {roomUpdating ? 'Đang lưu…' : 'Lưu tiến độ'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
