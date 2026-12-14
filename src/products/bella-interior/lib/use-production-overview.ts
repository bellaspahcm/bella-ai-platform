'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createClient } from '@/lib/supabase-client';
import { useOptionalUser } from '@/lib/user-context';
import type { ProductionOverviewResponse } from '../domain/production-overview.types';

export function useProductionOverview() {
  const userContext = useOptionalUser();
  const actorId = userContext?.user?.id;
  const actorTenantId = userContext?.user?.tenant_id;
  const waitingForActor = userContext?.isLoading ?? false;
  const requiresActor = userContext !== null;
  const [data, setData] = useState<ProductionOverviewResponse | null>(null);
  const [dataActorId, setDataActorId] = useState<string | undefined>(undefined);
  const [dataTenantId, setDataTenantId] = useState<string | undefined>(undefined);
  const [availableProjects, setAvailableProjects] = useState<ProductionOverviewResponse['availableProjects']>([]);
  const [selectedProjectId, setSelectedProjectId] = useState('');
  const [selectionInitialized, setSelectionInitialized] = useState(false);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [error, setError] = useState(false);
  const [connection, setConnection] = useState<'connecting' | 'live' | 'disconnected'>('connecting');
  const [connectionAttempt, setConnectionAttempt] = useState(0);
  const sequence = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const running = useRef(false);
  const queued = useRef(false);
  const previousActor = useRef({ id: actorId, tenantId: actorTenantId });
  const cancelRequests = useCallback(() => {
    ++sequence.current;
    controller.current?.abort();
    running.current = false;
    queued.current = false;
  }, []);

  useEffect(() => {
    const requestedProjectId = new URLSearchParams(window.location.search).get('projectId') ?? '';
    setSelectedProjectId(requestedProjectId);
    setSelectionInitialized(true);
  }, []);

  useEffect(() => {
    const previous = previousActor.current;
    if (previous.id && (previous.id !== actorId || previous.tenantId !== actorTenantId)) {
      setSelectedProjectId('');
      const url = new URL(window.location.href);
      url.searchParams.delete('projectId');
      window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
    }
    previousActor.current = { id: actorId, tenantId: actorTenantId };
    cancelRequests();
    setData(null);
    setAvailableProjects([]);
    setHasLoaded(false);
    setError(false);
  }, [actorId, actorTenantId, waitingForActor, cancelRequests]);

  const refresh = useCallback(async function refreshOverview() {
    if (!selectionInitialized) return;
    if (waitingForActor || (requiresActor && !actorId)) {
      setData(null);
      setHasLoaded(!waitingForActor);
      return;
    }
    if (running.current) { queued.current = true; return; }
    running.current = true;
    const requestSequence = ++sequence.current;
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    try {
      const query = selectedProjectId ? `?projectId=${encodeURIComponent(selectedProjectId)}` : '';
      const response = await fetch(`/api/interior/production/analytics${query}`, { cache: 'no-store', signal: abort.signal });
      if (requestSequence !== sequence.current) return;
      const responseBody = await response.json().catch(() => null) as {
        success?: boolean;
        error?: string;
        availableProjects?: ProductionOverviewResponse['availableProjects'];
        data?: { overview?: ProductionOverviewResponse };
      } | null;
      if (!response.ok) {
        if (responseBody?.error === 'PROJECT_SELECTION_REQUIRED' && Array.isArray(responseBody.availableProjects)) {
          setDataActorId(actorId);
          setDataTenantId(actorTenantId ?? undefined);
          setData(null);
          setAvailableProjects(responseBody.availableProjects);
          setError(false);
          return;
        }
        if ([401, 403, 404].includes(response.status)) setData(null);
        if ([401, 403].includes(response.status)) setAvailableProjects([]);
        throw new Error('PRODUCTION_READ_FAILED');
      }
      const json = responseBody;
      if (requestSequence !== sequence.current) return;
      if (!json?.success || !json.data?.overview) throw new Error('PRODUCTION_READ_FAILED');
      if (actorTenantId && json.data.overview.realtimeScope.tenantId !== actorTenantId) {
        setData(null);
        setAvailableProjects([]);
        throw new Error('PRODUCTION_SCOPE_MISMATCH');
      }
      setDataActorId(actorId);
      setDataTenantId(json.data.overview.realtimeScope.tenantId);
      setData(json.data.overview);
      setAvailableProjects(json.data.overview.availableProjects ?? []);
      setError(false);
    } catch {
      if (!abort.signal.aborted && requestSequence === sequence.current) setError(true);
    } finally {
      if (requestSequence === sequence.current) {
        running.current = false;
        setHasLoaded(true);
        if (queued.current) { queued.current = false; void refreshOverview(); }
      }
    }
  }, [selectedProjectId, selectionInitialized, actorId, actorTenantId, waitingForActor, requiresActor]);

  const selectProject = useCallback((id: string) => {
    if (id === selectedProjectId) return;
    cancelRequests();
    setData(null);
    setHasLoaded(false);
    setError(false);
    setSelectedProjectId(id);
    const url = new URL(window.location.href);
    if (id) url.searchParams.set('projectId', id);
    else url.searchParams.delete('projectId');
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  }, [selectedProjectId, cancelRequests]);

  useEffect(() => {
    void refresh();
    return cancelRequests;
  }, [refresh, cancelRequests]);

  // Safety refresh covers missed DELETE notifications, date changes and reconnect gaps.
  useEffect(() => {
    const timer = setInterval(() => { if (document.visibilityState === 'visible') void refresh(); }, 60_000);
    return () => clearInterval(timer);
  }, [refresh]);

  const tenantId = data?.realtimeScope.tenantId;
  const projectId = data?.realtimeScope.projectId;
  useEffect(() => {
    if (!tenantId) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const invalidate = () => {
      if (timer !== undefined) return;
      timer = setTimeout(() => { timer = undefined; if (active) void refresh(); }, 250);
    };
    const onFocus = () => { if (document.visibilityState === 'visible') invalidate(); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    setConnection('connecting');
    let unsubscribe: (() => void) | undefined;
    try {
      const client = createClient();
      const channel = client.channel(`interior-production:${tenantId}:${projectId ?? 'empty'}:${connectionAttempt}`)
        // Events only invalidate. Rendered facts always come through the authorized API.
        .on('postgres_changes', { event: '*', schema: 'public', table: 'interior_production_orders', filter: `tenant_id=eq.${tenantId}` }, invalidate)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'interior_production_order_items', filter: `tenant_id=eq.${tenantId}` }, invalidate)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'interior_production_invalidations', filter: `tenant_id=eq.${tenantId}` }, invalidate)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'interior_projects', filter: `tenant_id=eq.${tenantId}` }, invalidate)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'manufacturing_production_orders', filter: `tenant_id=eq.${tenantId}` }, invalidate)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'manufacturing_production_order_lines', filter: `tenant_id=eq.${tenantId}` }, invalidate)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'manufacturing_material_requirements', filter: `tenant_id=eq.${tenantId}` }, invalidate)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'manufacturing_interior_releases', filter: `tenant_id=eq.${tenantId}` }, invalidate)
        .subscribe(status => {
          if (!active) return;
          if (status === 'SUBSCRIBED') { setConnection('live'); invalidate(); }
          else if (['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'].includes(status)) setConnection('disconnected');
        });
      unsubscribe = () => { void client.removeChannel(channel); };
    } catch { setConnection('disconnected'); }
    return () => {
      active = false;
      clearTimeout(timer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
      unsubscribe?.();
    };
  }, [tenantId, projectId, refresh, connectionAttempt]);

  const reconnect = useCallback(() => {
    setConnectionAttempt(value => value + 1);
    void refresh();
  }, [refresh]);
  const scopeIsCurrent = (!requiresActor || (Boolean(actorId) && !waitingForActor && dataActorId === actorId))
    && (!actorTenantId || dataTenantId === actorTenantId);
  return { data: scopeIsCurrent ? data : null, availableProjects: scopeIsCurrent ? availableProjects : [],
    hasLoaded, error, selectedProjectId, selectProject, refresh, connection, reconnect };
}
