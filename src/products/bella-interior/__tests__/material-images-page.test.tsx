/** @jest-environment jsdom */
import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import InteriorMaterialsPage from '@/app/dashboard/interior/materials/page';
jest.mock('@/components/interior/InteriorUserBar', () => ({ __esModule: true, default: () => <div /> }));
jest.mock('next/link', () => ({ __esModule: true, default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));

const PROJECT = '22222222-2222-4222-8222-222222222222';
const MATERIAL = '33333333-3333-4333-8333-333333333333';
const REV = '44444444-4444-4444-8444-444444444444';
describe('material image create and retry UI', () => {
  afterEach(() => jest.restoreAllMocks());
  it('keeps the persisted material ID when R2 upload fails so retry never creates a duplicate', async () => {
    URL.createObjectURL = jest.fn(() => 'blob:preview');
    URL.revokeObjectURL = jest.fn();
    let createCount = 0;
    let imageAttempts = 0;
    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      let data: unknown;
      let ok = true;
      if (url === '/api/interior/projects') data = { data: { projects: [{ id: PROJECT, code: 'P1', name: 'Project A' }] } };
      else if (url === '/api/interior/materials' && init?.method === 'POST') { createCount++; data = { success: true, data: [{ id: MATERIAL }] }; }
      else if (url.includes(`/materials/${MATERIAL}/image`)) { imageAttempts++; ok = imageAttempts > 1; data = ok ? { success: true, imageUrl: `/api/interior/materials/${MATERIAL}/image?projectId=${PROJECT}` } : { success: false, error: 'R2_IMAGE_REQUEST_FAILED' }; }
      else data = { success: true, materials: [], totalCount: 0, revisionId: REV, revisionStatus: 'draft' };
      return { ok, json: async () => data } as Response;
    });
    render(<InteriorMaterialsPage />);
    await waitFor(() => expect(screen.getByText('Project A')).toBeInTheDocument());
    await waitFor(() => expect(screen.getByText('Đang Soạn Thảo (Draft)')).toBeInTheDocument());
    fireEvent.click(screen.getAllByRole('button', { name: 'Thêm Vật Tư' })[0]);
    fireEvent.change(screen.getByPlaceholderText('VD: Gỗ Sồi Trắng Tự Nhiên Bắc Mỹ (White Oak FAS)'), { target: { value: 'Actual wood' } });
    fireEvent.change(screen.getByPlaceholderText('VD: SPEC-WD-03'), { target: { value: 'WOOD-REAL' } });
    fireEvent.change(screen.getByLabelText('Ảnh vật tư thực tế'), { target: { files: [new File(['valid file'], 'wood.png', { type: 'image/png' })] } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu Vật Tư Vào Bảng Spec' }));
    await waitFor(() => expect(screen.getByText(/Thông tin vật tư đã lưu/)).toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Lưu Vật Tư Vào Bảng Spec' })).not.toBeDisabled());
    expect(createCount).toBe(1);
    expect(imageAttempts).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: 'Lưu Vật Tư Vào Bảng Spec' }));
    await waitFor(() => expect(imageAttempts).toBe(2));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Lưu Vật Tư Vào Bảng Spec' })).not.toBeInTheDocument());
    expect(createCount).toBe(1);
  });
});


describe('material revision write boundaries in the UI', () => {
  afterEach(() => jest.restoreAllMocks());
  function setup(status: string, failure?: { success: false; error: string; message?: string }) {
    let revisionStatus = status;
    let latestRevision = REV;
    const mutations: Array<{ url: string; body: Record<string, unknown> }> = [];
    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      let data: unknown;
      let ok = true;
      if (url === '/api/interior/projects') data = { data: { projects: [{ id: PROJECT, code: 'P1', name: 'Project A' }] } };
      else if (init?.method === 'POST') {
        mutations.push({ url, body: JSON.parse(String(init.body)) as Record<string, unknown> });
        if (failure) { ok = false; data = failure; }
        else { revisionStatus = 'draft'; latestRevision = MATERIAL; data = { success: true }; }
      } else data = { success: true, materials: [], totalCount: 0, revisionId: latestRevision, revisionVersion: revisionStatus === 'approved' ? 2 : 3, revisionStatus };
      return { ok, json: async () => data } as Response;
    });
    return mutations;
  }
  it('disables material mutations for approved and creates a new empty draft using the canonical revision API', async () => {
    const mutations = setup('approved');
    render(<InteriorMaterialsPage />);
    await screen.findByText('Revision đã duyệt — giữ nguyên hồ sơ vật liệu');
    for (const button of screen.getAllByRole('button', { name: 'Thêm Vật Tư' })) expect(button).toBeDisabled();
    for (const button of screen.getAllByRole('button', { name: 'Nhập Excel' })) expect(button).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Tạo revision nháp mới' }));
    await screen.findByText('Đang Soạn Thảo (Draft)');
    expect(mutations).toEqual([{ url: '/api/interior/design/revisions', body: { projectId: PROJECT, revisionName: 'Hồ sơ vật tư R3.0', revisionNumber: 'R3.0' } }]);
    expect(screen.getAllByRole('button', { name: 'Thêm Vật Tư' })[0]).not.toBeDisabled();
    expect(screen.getByText('Đã tạo revision nháp trống. Lịch sử revision đã duyệt được giữ nguyên.')).toBeInTheDocument();
  });
  it('shows the technical drawing prerequisite and retains draft after canonical approval denial', async () => {
    const message = 'Cần tải lên ít nhất một bản vẽ kỹ thuật cho revision trước khi duyệt.';
    const mutations = setup('draft', { success: false, error: 'TECHNICAL_DRAWING_REQUIRED', message });
    render(<InteriorMaterialsPage />);
    const button = await screen.findByRole('button', { name: 'Đang Soạn Thảo (Draft)' });
    fireEvent.click(button);
    await screen.findByText(message);
    expect(mutations).toEqual([{ url: '/api/interior/materials', body: { projectId: PROJECT, revisionId: REV, action: 'toggle_spec_lock', locked: true } }]);
    expect(screen.getByText('Đang Soạn Thảo (Draft)')).toBeInTheDocument();
    expect(screen.queryByText('Đã duyệt revision.')).not.toBeInTheDocument();
  });
  it('separates unavailable material data from empty data and retries without enabling writes', async () => {
    let reads = 0;
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/interior/projects') return { ok: true, json: async () => ({ data: { projects: [{ id: PROJECT, code: 'P1', name: 'Project A' }] } }) } as Response;
      reads++;
      return { ok: reads > 1, json: async () => reads > 1 ? { success: true, materials: [], totalCount: 0, revisionId: REV, revisionStatus: 'draft' } : { success: false } } as Response;
    });
    render(<InteriorMaterialsPage />);
    await screen.findByRole('alert');
    expect(screen.getByText('Chưa thể xác định danh mục vật liệu.')).toBeInTheDocument();
    for (const button of screen.getAllByRole('button', { name: 'Thêm Vật Tư' })) expect(button).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }));
    await screen.findByText('Đang Soạn Thảo (Draft)');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(reads).toBe(2);
  });
});
