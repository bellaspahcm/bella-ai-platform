/** @jest-environment jsdom */
import { act, renderHook } from '@testing-library/react';
import { createClient } from '@/lib/supabase-client';
import { useOptionalUser } from '@/lib/user-context';
import { useProductionOverview } from '../lib/use-production-overview';

jest.mock('@/lib/supabase-client', () => ({ createClient: jest.fn() }));
jest.mock('@/lib/user-context', () => ({ useOptionalUser: jest.fn(() => null) }));

// The hook consumes only the API envelope and scope; panels are checked by the service tests.
function payload(projectId = 'project-a', tenantId = 'tenant-a') {
  return { success: true, data: { overview: { realtimeScope: { tenantId, projectId },
    availableProjects: [{ id: 'project-a', code: 'A', label: 'Dự án A' }, { id: 'project-b', code: 'B', label: 'Dự án B' }] } } };
}
function response(body = payload(), status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as Response;
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => { resolve = r; });
  return { promise, resolve };
}

describe('production refresh lifecycle', () => {
  const originalFetch = global.fetch;
  let invalidations: Array<() => void>;
  let reportStatus: (status: string) => void;
  let channel: { on: jest.Mock; subscribe: jest.Mock };
  let removeChannel: jest.Mock;
  let fetchMock: jest.Mock;
  beforeEach(() => {
    jest.useFakeTimers();
    window.history.replaceState(null, '', '/');
    invalidations = [];
    channel = { on: jest.fn(), subscribe: jest.fn() };
    channel.on.mockImplementation((_event: string, _filter: object, callback: () => void) => { invalidations.push(callback); return channel; });
    channel.subscribe.mockImplementation((callback: (status: string) => void) => { reportStatus = callback; return channel; });
    removeChannel = jest.fn();
    (createClient as jest.Mock).mockReturnValue({ channel: jest.fn(() => channel), removeChannel });
    (useOptionalUser as jest.Mock).mockReturnValue(null);
    fetchMock = jest.fn(async () => response());
    global.fetch = fetchMock as typeof fetch;
  });
  afterEach(() => { global.fetch = originalFetch; jest.useRealTimers(); jest.clearAllMocks(); });

  it('subscribes with tenant filters and refetches authorized API after committed change events', async () => {
    const { result, unmount } = renderHook(() => useProductionOverview());
    await act(async () => {});
    expect(result.current.data?.realtimeScope.projectId).toBe('project-a');
    expect(channel.on).toHaveBeenCalledTimes(8);
    for (const call of channel.on.mock.calls) expect(call[1]).toMatchObject({ schema: 'public', filter: 'tenant_id=eq.tenant-a' });
    act(() => { reportStatus('SUBSCRIBED'); invalidations[0](); invalidations[1](); });
    await act(async () => { jest.advanceTimersByTime(250); });
    expect(result.current.connection).toBe('live');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toBe('/api/interior/production/analytics');
    unmount();
    expect(removeChannel).toHaveBeenCalledWith(channel);
  });

  it('prevents old JSON results from replacing the selected project', async () => {
    const oldJson = deferred<ReturnType<typeof payload>>();
    fetchMock.mockResolvedValueOnce({ ok: true, status: 200, json: () => oldJson.promise });
    fetchMock.mockResolvedValueOnce(response(payload('project-b')));
    const { result } = renderHook(() => useProductionOverview());
    await act(async () => {});
    act(() => result.current.selectProject('project-b'));
    await act(async () => {});
    expect(result.current.data?.realtimeScope.projectId).toBe('project-b');
    await act(async () => { oldJson.resolve(payload('project-a')); });
    expect(result.current.data?.realtimeScope.projectId).toBe('project-b');
    expect(fetchMock.mock.calls[1][0]).toContain('projectId=project-b');
    expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true);
  });

  it('keeps last read on network failure with a visible error state, then recovers', async () => {
    const { result } = renderHook(() => useProductionOverview());
    await act(async () => {});
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    await act(async () => { await result.current.refresh(); });
    expect(result.current.error).toBe(true);
    expect(result.current.data).not.toBeNull();
    await act(async () => { await result.current.refresh(); });
    expect(result.current.error).toBe(false);
  });

  it.each([401, 403, 404])('clears cached facts on HTTP %s', async status => {
    const { result } = renderHook(() => useProductionOverview());
    await act(async () => {});
    fetchMock.mockResolvedValueOnce(response(payload(), status));
    await act(async () => { await result.current.refresh(); });
    expect(result.current.data).toBeNull();
    expect(result.current.error).toBe(true);
    expect(removeChannel).toHaveBeenCalled();
  });

  it('reports disconnection, supports reconnect and refreshes when focus returns', async () => {
    const { result } = renderHook(() => useProductionOverview());
    await act(async () => {});
    act(() => reportStatus('CHANNEL_ERROR'));
    expect(result.current.connection).toBe('disconnected');
    act(() => result.current.reconnect());
    await act(async () => {});
    expect(removeChannel).toHaveBeenCalled();
    const count = fetchMock.mock.calls.length;
    act(() => window.dispatchEvent(new Event('focus')));
    await act(async () => { jest.advanceTimersByTime(250); });
    expect(fetchMock).toHaveBeenCalledTimes(count + 1);
  });

  it('cancels queued invalidation and pending fetch on unmount', async () => {
    const { unmount } = renderHook(() => useProductionOverview());
    await act(async () => {});
    act(() => invalidations[0]());
    unmount();
    await act(async () => { jest.advanceTimersByTime(1000); });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true);
  });

  it('resets selection and rejects a response for the previous tenant when actor changes', async () => {
    (useOptionalUser as jest.Mock).mockReturnValue({ user: { id: 'actor-a', tenant_id: 'tenant-a' }, isLoading: false });
    const { result, rerender } = renderHook(() => useProductionOverview());
    await act(async () => {});
    expect(result.current.data).not.toBeNull();
    (useOptionalUser as jest.Mock).mockReturnValue({ user: { id: 'actor-b', tenant_id: 'tenant-b' }, isLoading: false });
    rerender();
    expect(result.current.data).toBeNull();
    await act(async () => {});
    expect(result.current.data).toBeNull();
    expect(result.current.error).toBe(true);
    expect(result.current.selectedProjectId).toBe('');
  });

  it('retains project choices for manual recovery after a selected project returns 404', async () => {
    const { result } = renderHook(() => useProductionOverview());
    await act(async () => {});
    fetchMock.mockResolvedValueOnce(response(payload(), 404));
    await act(async () => { await result.current.refresh(); });
    expect(result.current.data).toBeNull();
    expect(result.current.availableProjects).toHaveLength(2);
    act(() => result.current.selectProject('project-b'));
    await act(async () => {});
    expect(fetchMock.mock.calls[2][0]).toContain('projectId=project-b');
  });

  it('does not starve or abort an ongoing read during a sustained event stream', async () => {
    const { result } = renderHook(() => useProductionOverview());
    await act(async () => {});
    const pending = deferred<Response>();
    fetchMock.mockReturnValueOnce(pending.promise);
    act(() => invalidations[0]());
    await act(async () => { jest.advanceTimersByTime(250); });
    for (let i = 0; i < 8; i++) {
      act(() => invalidations[0]());
      await act(async () => { jest.advanceTimersByTime(100); });
    }
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][1].signal.aborted).toBe(false);
    await act(async () => { pending.resolve(response()); });
    expect(result.current.data).not.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('refreshes a visible idle tab at least once per minute for missed events and date changes', async () => {
    renderHook(() => useProductionOverview());
    await act(async () => {});
    await act(async () => { jest.advanceTimersByTime(60_000); });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('preserves availableProjects on PROJECT_SELECTION_REQUIRED for the active actor and tenant', async () => {
    (useOptionalUser as jest.Mock).mockReturnValue({
      user: { id: 'actor-1', tenant_id: 'tenant-a' },
      isLoading: false,
    });
    fetchMock.mockResolvedValueOnce(
      response(
        {
          success: false,
          error: 'PROJECT_SELECTION_REQUIRED',
          availableProjects: [{ id: 'project-a', code: 'A', label: 'Dự án A' }],
        } as unknown as ReturnType<typeof payload>,
        400,
      ),
    );
    const { result } = renderHook(() => useProductionOverview());
    await act(async () => {});
    expect(result.current.data).toBeNull();
    expect(result.current.error).toBe(false);
    expect(result.current.availableProjects).toEqual([{ id: 'project-a', code: 'A', label: 'Dự án A' }]);
  });
});
