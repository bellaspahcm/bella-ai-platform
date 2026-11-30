/** @jest-environment jsdom */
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
