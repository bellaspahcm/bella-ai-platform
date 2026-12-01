/** @jest-environment jsdom */
import '@testing-library/jest-dom';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import Page from '@/app/dashboard/interior/design/page';
import { useDesignCatalogue } from '../lib/use-design-catalogue';
import { emptyDesignOverview } from '../lib/empty-design-overview';
const project = '10000000-0000-4000-8000-000000000001';
const tenant = '20000000-0000-4000-8000-000000000001';
const revision = '30000000-0000-4000-8000-000000000001';
const asset = '40000000-0000-4000-8000-000000000001';
let mockQuery = `projectId=${project}&revisionId=${revision}`;
const mockPush = jest.fn();
jest.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(mockQuery), useRouter: () => ({ push: mockPush }) }));
jest.mock('../lib/use-design-catalogue', () => ({ useDesignCatalogue: jest.fn() }));
jest.mock('@/components/interior/InteriorUserBar', () => ({ __esModule: true, default: () => <div /> }));
jest.mock('next/link', () => ({ __esModule: true, default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));
function overview(projectId = project, operational = false) {
  const base = emptyDesignOverview(tenant);
  return { ...base, project: { ...base.project, id: projectId, name: 'Actual project' }, versionLock: { ...base.versionLock, versionId: revision, status: 'draft' as const, statusLabel: 'Bản nháp' }, assetRevisionId: operational ? asset : revision, assetRevisionStatus: operational ? 'approved' : 'draft', assetRevisionNumber: 2, revisionView: 'revision' as const, availableVersions: [{ id: revision, versionNumber: 'R2.0', status: 'draft', isLatest: true, isCurrent: true }] };
}
const response = (data: unknown, ok = true) => ({ ok, json: async () => data } as Response);
async function chooseVisual(file = new File(['real image'], 'actual.png', { type: 'image/png' })) {
  const button = await screen.findByRole('button', { name: '+ Thêm phối cảnh 3D' });
  await waitFor(() => expect(button).not.toBeDisabled());
  fireEvent.click(button);
  fireEvent.change(screen.getByLabelText('Tệp phối cảnh'), { target: { files: [file] } });
  return screen.getByRole('button', { name: 'Xác nhận tải lên & Lưu' });
}
describe('Design upload scope and persisted UI', () => {
  beforeEach(() => {
    jest.clearAllMocks(); mockQuery = `projectId=${project}&revisionId=${revision}`;
    URL.createObjectURL = jest.fn(() => 'blob:preview'); URL.revokeObjectURL = jest.fn();
    (useDesignCatalogue as jest.Mock).mockReturnValue({ projects: [], loaded: true, error: false, tenantId: tenant, actorScope: 'actor-a', generation: 1, connection: 'connected', refresh: jest.fn() });
  });
  it('sends explicit project/revision and nested visual input, then renders only the re-read persisted snapshot', async () => {
    let saved = false;
    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith('/api/interior/upload')) return response({ success: true, url: `/api/interior/design/files/${asset}/actual.webp?projectId=${project}&revisionId=${revision}`, fileSize: '77 bytes' });
      if (init?.method === 'POST') { saved = true; return response({ success: true, data: { id: asset, projectId: project, revisionId: revision } }); }
      const data = overview();
      return response({ success: true, data: { overview: saved ? { ...data, visuals: [{ id: asset, title: 'Persisted actual visual', category: '3d', imageUrl: '/actual.webp', thumbnailUrl: '/actual.webp', roomZone: '', categoryLabel: '3D', isPrimary: false, viewAngleName: '' }] } : data } });
    });
    render(<Page />);
    fireEvent.click(await chooseVisual());
    await screen.findByText('Đã lưu phối cảnh vào revision và đọc lại hồ sơ.');
    const calls = (global.fetch as jest.Mock).mock.calls;
    const upload = calls.find(call => String(call[0]).startsWith('/api/interior/upload'));
    const form = upload?.[1].body as FormData;
    expect(form.get('projectId')).toBe(project); expect(form.get('revisionId')).toBe(revision); expect(form.get('tenantId')).toBeNull();
    const post = calls.find(call => call[0] === '/api/interior/design' && call[1]?.method === 'POST');
    expect(JSON.parse(post?.[1].body)).toMatchObject({ action: 'add_visual', projectId: project, revisionId: revision, visual: { title: 'actual', imageUrl: expect.stringContaining('/api/interior/design/files/'), fileSize: '77 bytes', authorName: '' } });
    expect(screen.getAllByText('Persisted actual visual').length).toBeGreaterThan(0);
  });
  it('keeps private-storage missing as an error and does not create an asset', async () => {
    global.fetch = jest.fn(async (input: RequestInfo | URL) => String(input).startsWith('/api/interior/upload') ? response({ success: false, error: 'INTERIOR_PRIVATE_STORAGE_NOT_CONFIGURED' }, false) : response({ success: true, data: { overview: overview() } }));
    render(<Page />); fireEvent.click(await chooseVisual());
    await screen.findByText('Kho lưu trữ riêng tư chưa được cấu hình. Chưa thể tải tệp thiết kế.');
    expect((global.fetch as jest.Mock).mock.calls.some(call => call[0] === '/api/interior/design' && call[1]?.method === 'POST')).toBe(false);
    expect(screen.queryByText('Đã lưu phối cảnh vào revision và đọc lại hồ sơ.')).not.toBeInTheDocument();
  });
  it('rejects an oversized file in the UI before upload', async () => {
    global.fetch = jest.fn(async () => response({ success: true, data: { overview: overview() } }));
    render(<Page />);
    const file = new File([new Uint8Array(4 * 1024 * 1024 + 1)], 'large.png', { type: 'image/png' });
    fireEvent.click(await chooseVisual(file));
    await screen.findByText('Mỗi tệp phải có dung lượng từ 1 byte đến 4 MiB.');
    expect((global.fetch as jest.Mock).mock.calls.some(call => String(call[0]).startsWith('/api/interior/upload'))).toBe(false);
  });
  it('does not persist or display a late upload response after project navigation', async () => {
    let release!: (value: Response) => void;
    const pending = new Promise<Response>(resolve => { release = resolve; });
    global.fetch = jest.fn(async (input: RequestInfo | URL) => String(input).startsWith('/api/interior/upload') ? pending : response({ success: true, data: { overview: overview(mockQuery.includes(`projectId=${asset}`) ? asset : project) } }));
    const { rerender } = render(<Page />); fireEvent.click(await chooseVisual());
    await waitFor(() => expect((global.fetch as jest.Mock).mock.calls.some(call => String(call[0]).startsWith('/api/interior/upload'))).toBe(true));
    mockQuery = `projectId=${asset}&revisionId=${revision}`; rerender(<Page />);
    await act(async () => { release(response({ success: true, url: '/late.webp' })); });
    expect((global.fetch as jest.Mock).mock.calls.some(call => call[0] === '/api/interior/design' && call[1]?.method === 'POST')).toBe(false);
    expect(screen.queryByText('Đã lưu phối cảnh vào revision và đọc lại hồ sơ.')).not.toBeInTheDocument();
  });
  it('never approves an unseen latest draft while operating assets show an older revision', async () => {
    global.fetch = jest.fn(async () => response({ success: true, data: { overview: overview(project, true) } }));
    render(<Page />);
    await screen.findByRole('button', { name: 'Duyệt & kích hoạt' });
    expect(screen.getByRole('button', { name: 'Duyệt & kích hoạt' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '+ Thêm phối cảnh 3D' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Lịch sử' }));
    fireEvent.click(screen.getByRole('button', { name: /R2.0 · Bản nháp/ }));
    expect(mockPush).toHaveBeenCalledWith(`/dashboard/interior/design?projectId=${project}&revisionId=${revision}`, { scroll: false });
  });
  it('preserves the selected file and open form on same-scope background refresh', async () => {
    global.fetch = jest.fn(async () => response({ success: true, data: { overview: overview() } }));
    const { rerender } = render(<Page />);
    await chooseVisual();
    const state = (useDesignCatalogue as jest.Mock).mock.results[0].value;
    (useDesignCatalogue as jest.Mock).mockReturnValue({ ...state, generation: 2 });
    rerender(<Page />);
    await waitFor(() => expect((global.fetch as jest.Mock).mock.calls.length).toBeGreaterThan(1));
    expect(screen.getByLabelText('Tệp phối cảnh')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Xác nhận tải lên & Lưu' })).toBeInTheDocument();
  });
  it('does not attach a late upload when a newer draft arrives on the same operational URL', async () => {
    mockQuery = `projectId=${project}`;
    let release!: (value: Response) => void;
    const pending = new Promise<Response>(resolve => { release = resolve; });
    let newer = false;
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      if (String(input).startsWith('/api/interior/upload')) return pending;
      const data = overview();
      return response({ success: true, data: { overview: newer ? { ...data, assetRevisionId: asset, versionLock: { ...data.versionLock, versionId: asset, versionNumber: 'R3.0' } } : data } });
    });
    const { rerender } = render(<Page />); fireEvent.click(await chooseVisual());
    await waitFor(() => expect((global.fetch as jest.Mock).mock.calls.some(call => String(call[0]).startsWith('/api/interior/upload'))).toBe(true));
    newer = true;
    const state = (useDesignCatalogue as jest.Mock).mock.results[0].value;
    (useDesignCatalogue as jest.Mock).mockReturnValue({ ...state, generation: 2 }); rerender(<Page />);
    await screen.findByText('R3.0');
    await act(async () => { release(response({ success: true, url: '/late.webp' })); });
    expect((global.fetch as jest.Mock).mock.calls.some(call => call[0] === '/api/interior/design' && call[1]?.method === 'POST')).toBe(false);
  });
  it.each(['network', 'json'])('reports committed-but-unverified after a %s read-back failure and prevents duplicate submission', async failure => {
    let committed = false;
    let recovered = false;
    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).startsWith('/api/interior/upload')) return response({ success: true, url: '/actual.webp' });
      if (init?.method === 'POST') { committed = true; return response({ success: true, data: { id: asset, projectId: project, revisionId: revision } }); }
      if (committed && !recovered) {
        if (failure === 'network') throw new Error('NETWORK');
        return { ok: true, json: async () => { throw new Error('INVALID_JSON'); } } as unknown as Response;
      }
      return response({ success: true, data: { overview: overview() } });
    });
    const { rerender } = render(<Page />); fireEvent.click(await chooseVisual());
    await screen.findByText('Đã lưu nhưng chưa đọc lại được revision. Vui lòng tải lại hồ sơ, không tải tệp lần nữa.');
    expect(screen.queryByRole('button', { name: 'Xác nhận tải lên & Lưu' })).not.toBeInTheDocument();
    expect(screen.queryByText('Đang tải dữ liệu thiết kế…')).not.toBeInTheDocument();
    recovered = true;
    const state = (useDesignCatalogue as jest.Mock).mock.results[0].value;
    (useDesignCatalogue as jest.Mock).mockReturnValue({ ...state, generation: 2 }); rerender(<Page />);
    const reopen = await screen.findByRole('button', { name: '+ Thêm phối cảnh 3D' });
    await waitFor(() => expect(reopen).not.toBeDisabled()); fireEvent.click(reopen);
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận tải lên & Lưu' }));
    expect((global.fetch as jest.Mock).mock.calls.filter(call => call[0] === '/api/interior/design' && call[1]?.method === 'POST')).toHaveLength(1);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:preview');
  });
  it('shows actual draft document metadata without fabricated approval or signatures', async () => {
    const data = { ...overview(), relatedDocuments: [{ id: asset, title: 'Actual document', fileType: 'PDF', author: 'Stored author', updatedDateFormatted: '01/12/2026', documentCategory: 'Tài liệu', fileSize: '100 bytes', fileUrl: '/actual.pdf', downloadUrl: '/actual.pdf', hasFile: true }] };
    global.fetch = jest.fn(async () => response({ success: true, data: { overview: data } }));
    render(<Page />);
    fireEvent.click(await screen.findByRole('button', { name: 'Tài liệu liên quan (1)' }));
    expect(screen.getByText('Đã có tệp')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Xem', exact: true }));
    expect(screen.getByText(/Trạng thái revision không xác nhận chữ ký/)).toBeInTheDocument();
    expect(screen.queryByText('APPROVED SIGN-OFF')).not.toBeInTheDocument();
    expect(screen.queryByText('Đã ký xác nhận')).not.toBeInTheDocument();
    expect(screen.queryByText(/Độ ẩm cốt gỗ tự nhiên/)).not.toBeInTheDocument();
  });
});
