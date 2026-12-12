import { NextRequest, NextResponse } from 'next/server';
import { GET } from './route';
import { resolveInteriorContext } from '@/products/bella-interior/lib/server-context';
import { readOperationalFinance } from '@/products/bella-interior/services/operational-finance.service';
jest.mock('@/products/bella-interior/lib/server-context', () => ({ resolveInteriorContext: jest.fn() }));
jest.mock('@/products/bella-interior/services/operational-finance.service', () => ({ readOperationalFinance: jest.fn() }));
jest.mock('@/products/bella-interior/adapters/accounting-readback.adapter', () => ({ readInteriorAccounting: jest.fn().mockResolvedValue({ status: 'available', rows: [] }) }));
const context = jest.mocked(resolveInteriorContext), read = jest.mocked(readOperationalFinance);
describe('Finance authenticated read route', () => {
  beforeEach(() => jest.resetAllMocks());
  it('stops before source reads when access is denied', async () => {
    context.mockResolvedValue({ ok: false, response: NextResponse.json({}, { status: 403 }) });
    expect((await GET(new NextRequest('https://bella.example/api/interior/finance'))).status).toBe(403);
    expect(read).not.toHaveBeenCalled();
  });
  it('passes the verified tenant and requested project to the read model', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: { contracts: [], invoices: [], measurements: [] }, error: null });
    const client = { rpc };
    context.mockResolvedValue({ ok: true, tenantId: 'verified-tenant', supabase: client } as never);
    read.mockResolvedValue({ kind: 'persisted_operational_finance', receipts: [], milestones: [] } as never);
    const response = await GET(new NextRequest('https://bella.example/api/interior/finance?projectId=p&quarter=Qu%C3%BD%204%2F2026&period=6_months'));
    expect(response.status).toBe(200);
    expect(read).toHaveBeenCalledWith(client, 'verified-tenant', 'Quý 4/2026', '6_months', 'p');
    expect(rpc).toHaveBeenCalledWith('interior_read_finance_receivables', { p_project_id: 'p' });
  });
  it('does not expose internal database error details', async () => {
    context.mockResolvedValue({ ok: true, tenantId: 'verified-tenant', supabase: {} } as never);
    read.mockRejectedValue(new Error('private-database-detail'));
    const response = await GET(new NextRequest('https://bella.example/api/interior/finance'));
    expect(response.status).toBe(503);
    expect(JSON.stringify(await response.json())).not.toContain('private-database-detail');
  });
});
