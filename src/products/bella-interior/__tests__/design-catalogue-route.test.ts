import { GET } from '@/app/api/interior/projects/route';
import { resolveInteriorContext } from '../lib/server-context';
import { SupabaseInteriorRepository } from '../repositories/supabase.repository';

jest.mock('../lib/server-context', () => ({ resolveInteriorContext: jest.fn() }));
jest.mock('../repositories/supabase.repository', () => ({ SupabaseInteriorRepository: jest.fn() }));
const tenantId = '10000000-0000-4000-8000-000000000001';
const projectId = '20000000-0000-4000-8000-000000000001';
const projects = [{ id: projectId, code: 'A', name: 'Real project', customerName: null, estimatedBudget: null }];
const rpc = jest.fn();
const summaries = jest.fn();

describe('Design catalogue API authorization boundary', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(resolveInteriorContext).mockResolvedValue({ ok: true, tenantId, supabase: { rpc } } as unknown as Awaited<ReturnType<typeof resolveInteriorContext>>);
    rpc.mockResolvedValue({ data: projects, error: null });
    summaries.mockResolvedValue([{ projectId, canReadDesign: false, revisions: [] }]);
    jest.mocked(SupabaseInteriorRepository).mockImplementation(() => ({ listDesignRevisionPortfolioSummaries: summaries }) as unknown as SupabaseInteriorRepository);
  });
  it('preserves the default projects response and avoids an extra design read', async () => {
    const response = await GET(new Request('https://bella.example/api/interior/projects'));
    expect((await response.json()).data.projects).toEqual(projects);
    expect(summaries).not.toHaveBeenCalled();
  });
  it('requests summaries only for visible projects and preserves permission redaction', async () => {
    const response = await GET(new Request('https://bella.example/api/interior/projects?includeDesignSummary=true'));
    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('interior_list_projects');
    expect(summaries).toHaveBeenCalledWith(tenantId, [projectId]);
    expect((await response.json()).data.projects[0]).toMatchObject({ estimated_budget: null, customer_name: null, design: { access: 'restricted', visualCount: null, drawingCount: null } });
  });
  it.each([{ rows: [] }, { rows: [{ projectId: 'foreign', canReadDesign: true, revisions: [] }] }])('fails closed on an incomplete or mismatched summary', async ({ rows }) => {
    summaries.mockResolvedValue(rows);
    const response = await GET(new Request('https://bella.example/api/interior/projects?includeDesignSummary=true'));
    expect(response.status).toBe(503);
    expect((await response.json()).success).toBe(false);
  });
  it('returns upstream denial before reading projects or summaries', async () => {
    jest.mocked(resolveInteriorContext).mockResolvedValue({ ok: false, response: new Response(null, { status: 403 }) });
    expect((await GET(new Request('https://bella.example/api/interior/projects?includeDesignSummary=true'))).status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
    expect(summaries).not.toHaveBeenCalled();
  });
  it('reports DB failures without presenting a successful empty catalogue', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'offline' } });
    expect((await GET(new Request('https://bella.example/api/interior/projects?includeDesignSummary=true'))).status).toBe(503);
  });
});
