'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createClient } from '@/lib/supabase-client';
import { useOptionalUser } from '@/lib/user-context';
import type { DesignCatalogueProject } from './design-catalogue';

export function useDesignCatalogue() {
  const context = useOptionalUser();
  const actorId = context?.user?.id;
  const actorTenant = context?.user?.tenant_id;
  const waiting = context?.isLoading ?? false;
  const requiresActor = context !== null;
  const scope = `${actorId ?? ''}:${actorTenant ?? ''}:${waiting}`;
  const scopeRef = useRef(scope);
  useLayoutEffect(() => { scopeRef.current = scope; }, [scope]);
  const [result, setResult] = useState<{ scope: string; tenantId: string; projects: DesignCatalogueProject[] } | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState(false);
  const [generation, setGeneration] = useState(0);
  const [connection, setConnection] = useState<'connecting' | 'connected' | 'disconnected'>('connecting');
  const sequence = useRef(0);
  const pending = useRef<AbortController | null>(null);
  const refresh = useCallback(async () => {
    const requestedScope = scope;
    const request = ++sequence.current;
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    if (waiting || (requiresActor && !actorId)) {
      setResult(null); setLoaded(!waiting); return;
    }
    try {
      const response = await fetch('/api/interior/projects?includeDesignSummary=true', { cache: 'no-store', signal: controller.signal });
      if (!response.ok) throw new Error('DESIGN_CATALOGUE_READ_FAILED');
      const json = await response.json();
      if (!json.success || !Array.isArray(json.data?.projects) || typeof json.data?.tenantId !== 'string'
        || (actorTenant && actorTenant !== json.data.tenantId)) throw new Error('DESIGN_SCOPE_MISMATCH');
      if (request !== sequence.current || scopeRef.current !== requestedScope || controller.signal.aborted) return;
      setResult({ scope: requestedScope, tenantId: json.data.tenantId, projects: json.data.projects });
      setError(false); setGeneration(value => value + 1);
    } catch {
      if (request === sequence.current && scopeRef.current === requestedScope && !controller.signal.aborted) {
        // A failed refresh must not leave old permission-sensitive rows actionable.
        setResult(null); setError(true);
      }
    } finally {
      if (request === sequence.current && scopeRef.current === requestedScope && !controller.signal.aborted) setLoaded(true);
    }
  }, [scope, waiting, actorId, actorTenant, requiresActor]);

  const cancelRequests = useCallback(() => { ++sequence.current; pending.current?.abort(); }, []);

  useEffect(() => {
    setResult(null); setLoaded(false); setError(false);
    void refresh();
    return cancelRequests;
  }, [refresh, cancelRequests]);

  const current = result?.scope === scope ? result : null;
  const tenantId = current?.tenantId;
  useEffect(() => {
    let active = true;
    let debounce: ReturnType<typeof setTimeout> | undefined;
    const invalidate = () => {
      if (debounce !== undefined) return;
      debounce = setTimeout(() => { debounce = undefined; if (active) void refresh(); }, 250);
    };
    const focus = () => { if (document.visibilityState === 'visible') invalidate(); };
    window.addEventListener('focus', focus);
    document.addEventListener('visibilitychange', focus);
    const fallback = setInterval(focus, 60_000);
    let remove: (() => void) | undefined;
    if (tenantId) {
      setConnection('connecting');
      try {
        const client = createClient();
        const channel = client.channel(`interior-design:${tenantId}:${actorId ?? 'session'}`);
        for (const table of ['interior_projects', 'interior_design_revisions', 'interior_design_assets', 'interior_design_material_specs']) {
          channel.on('postgres_changes', { event: '*', schema: 'public', table, filter: `tenant_id=eq.${tenantId}` }, invalidate);
        }
        channel.subscribe(status => {
          if (!active) return;
          if (status === 'SUBSCRIBED') { setConnection('connected'); invalidate(); }
          else if (['CLOSED', 'TIMED_OUT', 'CHANNEL_ERROR'].includes(status)) setConnection('disconnected');
        });
        remove = () => { void client.removeChannel(channel); };
      } catch { setConnection('disconnected'); }
    } else setConnection('disconnected');
    return () => {
      active = false; clearTimeout(debounce); clearInterval(fallback);
      window.removeEventListener('focus', focus); document.removeEventListener('visibilitychange', focus); remove?.();
    };
  }, [tenantId, actorId, refresh]);

  return { projects: current?.projects ?? [], tenantId, actorScope: scope, loaded, error, generation, connection, refresh };
}
