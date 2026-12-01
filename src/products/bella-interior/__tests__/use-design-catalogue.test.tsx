/** @jest-environment jsdom */
import { act, renderHook } from '@testing-library/react';
import { createClient } from '@/lib/supabase-client';
import { useOptionalUser } from '@/lib/user-context';
import { useDesignCatalogue } from '../lib/use-design-catalogue';

jest.mock('@/lib/supabase-client', () => ({ createClient: jest.fn() }));
jest.mock('@/lib/user-context', () => ({ useOptionalUser: jest.fn(() => null) }));
const envelope = (tenantId = 'tenant-a', name = 'A') => ({ success: true, data: { tenantId, projects: [{ id: name, name }] } });
const response = (body = envelope(), ok = true) => ({ ok, json: async () => body } as Response);
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(r => { resolve = r; }); return { promise, resolve }; }

describe('Design catalogue refresh and scope safety', () => {
  const oldFetch = global.fetch;
  const fetchMock = jest.fn();
  const removeChannel = jest.fn();
  let events: Array<() => void>;
  let reportStatus: (status: string) => void;
  let channel: { on: jest.Mock; subscribe: jest.Mock };
  beforeEach(() => {
    jest.useFakeTimers(); jest.clearAllMocks();
    jest.mocked(useOptionalUser).mockReturnValue(null);
    events = [];
    channel = { on: jest.fn(), subscribe: jest.fn() };
    channel.on.mockImplementation((_event: string, _filter: unknown, callback: () => void) => { events.push(callback); return channel; });
    channel.subscribe.mockImplementation((callback: typeof reportStatus) => { reportStatus = callback; return channel; });
    jest.mocked(createClient).mockReturnValue({ channel: () => channel, removeChannel } as unknown as ReturnType<typeof createClient>);
    fetchMock.mockReset().mockResolvedValue(response()); global.fetch = fetchMock;
  });
  afterEach(() => { global.fetch = oldFetch; jest.useRealTimers(); });
  it('subscribes to tenant-filtered tables, coalesces invalidations and cleans up', async () => {
    const { result, unmount } = renderHook(useDesignCatalogue);
    await act(async () => {});
    expect(channel.on).toHaveBeenCalledTimes(4);
    expect(channel.on.mock.calls.every(call => call[1].filter === 'tenant_id=eq.tenant-a')).toBe(true);
    act(() => { reportStatus('SUBSCRIBED'); events[0](); events[1](); });
    await act(async () => { jest.advanceTimersByTime(250); });
    expect(result.current.connection).toBe('connected');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    unmount(); expect(removeChannel).toHaveBeenCalledWith(channel);
  });
  it('clears cached permission-sensitive rows on failure and can retry', async () => {
    const { result } = renderHook(useDesignCatalogue); await act(async () => {});
    expect(result.current.projects).toHaveLength(1);
    fetchMock.mockResolvedValueOnce(response(envelope(), false));
    await act(async () => { await result.current.refresh(); });
    expect(result.current.projects).toEqual([]); expect(result.current.error).toBe(true);
    await act(async () => { await result.current.refresh(); });
    expect(result.current.error).toBe(false); expect(result.current.projects).toHaveLength(1);
  });
  it('rejects delayed JSON from before a newer refresh', async () => {
    const pending = deferred<ReturnType<typeof envelope>>();
    fetchMock.mockResolvedValueOnce({ ok: true, json: () => pending.promise });
    const { result } = renderHook(useDesignCatalogue); await act(async () => {});
    fetchMock.mockResolvedValueOnce(response(envelope('tenant-a', 'new')));
    await act(async () => { await result.current.refresh(); });
    await act(async () => { pending.resolve(envelope('tenant-a', 'old')); });
    expect(result.current.projects[0].name).toBe('new');
  });
  it('rejects tenant mismatch and hides rows immediately when actor changes', async () => {
    const actor = (id: string, tenant_id: string) => ({ isLoading: false, user: { id, tenant_id } }) as unknown as ReturnType<typeof useOptionalUser>;
    jest.mocked(useOptionalUser).mockReturnValue(actor('actor-a', 'tenant-a'));
    const { result, rerender } = renderHook(useDesignCatalogue); await act(async () => {});
    expect(result.current.projects).toHaveLength(1);
    jest.mocked(useOptionalUser).mockReturnValue(actor('actor-b', 'tenant-b'));
    rerender(); expect(result.current.projects).toEqual([]);
    await act(async () => {});
    expect(result.current.projects).toEqual([]); expect(result.current.error).toBe(true);
  });
  it('refreshes on focus and fallback even after a disconnected subscription', async () => {
    const { result } = renderHook(useDesignCatalogue); await act(async () => {});
    act(() => reportStatus('CHANNEL_ERROR'));
    expect(result.current.connection).toBe('disconnected');
    act(() => window.dispatchEvent(new Event('focus')));
    await act(async () => { jest.advanceTimersByTime(250); });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await act(async () => { jest.advanceTimersByTime(60_000); });
    expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(3);
  });
});
