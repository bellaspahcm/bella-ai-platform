import { NextResponse } from 'next/server';
import { GET } from '@/app/api/interior/production/analytics/route';
import { resolveInteriorContext } from '../lib/server-context';
import { InteriorProductionAnalyticsService, InteriorProductionProjectNotFoundError } from '../services/interior-production-analytics.service';

jest.mock('../lib/server-context', () => ({ resolveInteriorContext: jest.fn() }));

describe('production analytics API failure behavior', () => {
  afterEach(() => jest.restoreAllMocks());
  it('preserves authorization denial without reading production tables', async () => {
    (resolveInteriorContext as jest.Mock).mockResolvedValue({ ok: false, response: NextResponse.json({ success: false }, { status: 403 }) });
    const read = jest.spyOn(InteriorProductionAnalyticsService, 'getProductionOverview');
    expect((await GET(new Request('http://localhost/api/interior/production/analytics'))).status).toBe(403);
    expect(read).not.toHaveBeenCalled();
  });
  it.each([
    [new InteriorProductionProjectNotFoundError(), 404, 'INTERIOR_PRODUCTION_PROJECT_NOT_FOUND'],
    [new Error('private database details'), 500, 'INTERIOR_PRODUCTION_ANALYTICS_FAILED'],
  ])('returns a no-store failure for %s', async (failure, status, code) => {
    (resolveInteriorContext as jest.Mock).mockResolvedValue({ ok: true, tenantId: 'tenant-a', supabase: {} });
    jest.spyOn(InteriorProductionAnalyticsService, 'getProductionOverview').mockRejectedValue(failure);
    const response = await GET(new Request('http://localhost/api/interior/production/analytics?projectId=project-a'));
    expect(response.status).toBe(status);
    expect(response.headers.get('Cache-Control')).toContain('no-store');
    expect(await response.json()).toEqual({ success: false, error: code });
  });
});
