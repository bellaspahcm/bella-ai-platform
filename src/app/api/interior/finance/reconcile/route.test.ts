import { NextRequest, NextResponse } from 'next/server';
import { POST } from './route';
import { resolveInteriorContext } from '@/products/bella-interior/lib/server-context';
import { runInteriorAccounting } from '@/products/bella-interior/services/accounting-posting.service';
jest.mock('@/products/bella-interior/lib/server-context', () => ({ resolveInteriorContext: jest.fn() }));
jest.mock('@/products/bella-interior/services/accounting-posting.service', () => ({ runInteriorAccounting: jest.fn() }));
const context = jest.mocked(resolveInteriorContext), run = jest.mocked(runInteriorAccounting);
const request = (body: unknown) => new NextRequest('https://bella.example/api/interior/finance/reconcile', { method: 'POST', body: JSON.stringify(body) });
beforeEach(() => { jest.resetAllMocks(); });
it('does not call the worker after context denial', async () => {
  context.mockResolvedValue({ ok: false, response: NextResponse.json({}, { status: 403 }) });
  expect((await POST(request({ dryRun: false }))).status).toBe(403);
  expect(run).not.toHaveBeenCalled();
});
it('rejects client monetary/tenant overrides before the source worker', async () => {
  context.mockResolvedValue({ ok: true, supabase: {} } as never);
  expect((await POST(request({ dryRun: false, tenantId: 'forged', amount: 100 }))).status).toBe(400);
  expect(run).not.toHaveBeenCalled();
});
it('preserves project scope and explicit preview, and hides unexpected server failures', async () => {
  context.mockResolvedValue({ ok: true, supabase: {} } as never);
  run.mockResolvedValue({ dryRun: true, items: [], issues: [] });
  const projectId = '11111111-2222-3333-4444-555555555555';
  expect((await POST(request({ dryRun: true, projectId }))).status).toBe(200);
  expect(run).toHaveBeenCalledWith(expect.objectContaining({}), projectId, true);
  run.mockRejectedValue(new Error('private-db-detail'));
  const response = await POST(request({ dryRun: false }));
  expect(response.status).toBe(503);
  expect(JSON.stringify(await response.json())).not.toContain('private-db-detail');
});
