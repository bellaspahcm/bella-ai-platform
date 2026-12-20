/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import WarrantyDashboardPage from './page';
import { InteriorWarrantyAnalyticsService } from '@/products/bella-interior/services/interior-warranty-analytics.service';

let projectId: string | null = null;
jest.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(projectId ? { projectId } : ''),
  useRouter: () => ({ push: jest.fn(), back: jest.fn(), refresh: jest.fn(), replace: jest.fn() }),
  usePathname: () => '/dashboard/interior/warranty',
}));

jest.mock('@/lib/user-context', () => ({
  useUser: () => ({ user: null, role: null, isLoading: false }),
  useOptionalUser: () => null,
}));

jest.mock('@/lib/supabase-client', () => ({
  createClient: () => ({
    auth: {
      getSession: async () => ({ data: { session: null } }),
      signOut: async () => ({}),
    },
  }),
  supabase: {
    auth: {
      getSession: async () => ({ data: { session: null } }),
      signOut: async () => ({}),
    },
  },
}));

jest.mock('@/lib/dashboard-client-context', () => ({
  clearDashboardClientContextCache: jest.fn(),
}));

describe('Warranty project entry', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    projectId = null;
    if (originalFetch) globalThis.fetch = originalFetch;
    else Reflect.deleteProperty(globalThis, 'fetch');
    jest.restoreAllMocks();
  });

  it('loads tenant-wide warranty overview directly when no projectId is in the URL', async () => {
    const overview = await InteriorWarrantyAnalyticsService.getWarrantyOverview('test-tenant');
    const fetchMock = jest.fn().mockImplementation(async (url: string) => {
      if (url === '/api/interior/projects') {
        return { ok: true, json: async () => ({ success: true, data: { projects: [] } }) };
      }
      return { ok: true, json: async () => ({ success: true, data: { overview } }) };
    });
    globalThis.fetch = fetchMock;
    render(<WarrantyDashboardPage />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      '/api/interior/warranty/analytics',
      { cache: 'no-store' },
    ));
    expect(await screen.findByText('Warranty & Aftercare')).toBeInTheDocument();
    expect(screen.getByLabelText('Chọn dự án bảo hành')).toHaveValue('all');
  });

  it('renders the warranty overview and enables service ticket creation for a selected project', async () => {
    projectId = '123e4567-e89b-42d3-a456-426614174000';
    const overview = await InteriorWarrantyAnalyticsService.getWarrantyOverview('test-tenant', projectId);
    const fetchMock = jest.fn().mockImplementation(async (url: string) => {
      if (url === '/api/interior/projects') {
        return { ok: true, json: async () => ({ success: true, data: { projects: [] } }) };
      }
      return { ok: true, json: async () => ({ success: true, data: { overview } }) };
    });
    globalThis.fetch = fetchMock;
    render(<WarrantyDashboardPage />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      `/api/interior/warranty/analytics?projectId=${projectId}`,
      { cache: 'no-store' },
    ));
    expect(await screen.findByText('Warranty & Aftercare')).toBeInTheDocument();
    expect(screen.getByText('Tổng Chứng Thư')).toBeInTheDocument();
  });

  it('warns with missing mandatory steps and disables issuance until all prerequisites pass', async () => {
    const overview = await InteriorWarrantyAnalyticsService.getWarrantyOverview('test-tenant');
    overview.certificates = [
      {
        ...overview.certificates[0],
        id: 'd9e9176d-8941-485b-9de7-d733e0a39cb7',
        projectId: '7d9e18ed-cb26-44cf-98b9-0ee26d0207a4',
        project: 'Quang Villa',
        status: 'pending_issuance',
        statusLabel: 'Chưa phát hành',
        issuanceReadiness: {
          isReadyToIssue: false,
          completedCount: 2,
          totalCount: 4,
          missingCount: 2,
          summaryMessage: 'Chưa đủ điều kiện phát hành — còn thiếu 2/4 quy trình bắt buộc.',
          checks: [
            {
              key: 'contract',
              label: '1. Hợp đồng đã ký kết / có hiệu lực',
              passed: false,
              currentState: 'Chưa đạt — Hợp đồng hiện ở trạng thái Nháp (draft).',
              guidance: 'Vào mục Báo giá & Hợp đồng để ký kết hợp đồng.',
              actionLabel: 'Mở Báo giá & Hợp đồng',
              actionHref: '/dashboard/interior/contracts?projectId=7d9e18ed-cb26-44cf-98b9-0ee26d0207a4',
            },
            {
              key: 'internal_approval',
              label: '2. Nghiệm thu bàn giao nội bộ (O4) đạt & được phê duyệt',
              passed: false,
              currentState: 'Chưa đạt — Thiếu đợt Nghiệm thu bàn giao chính thức.',
              guidance: 'Vào mục QC & Nghiệm thu để phê duyệt đợt FINAL_HANDOVER.',
              actionLabel: 'Mở QC & Nghiệm thu',
              actionHref: '/dashboard/interior/qc-handover?projectId=7d9e18ed-cb26-44cf-98b9-0ee26d0207a4',
            },
            {
              key: 'handover_accepted',
              label: '3. Biên bản bàn giao hoàn tất & khách hàng xác nhận',
              passed: true,
              currentState: 'Đã đạt.',
              guidance: '',
            },
            {
              key: 'permission',
              label: '4. Quyền phát hành chứng thư bảo hành',
              passed: true,
              currentState: 'Đã đạt.',
              guidance: '',
            },
          ],
        },
      },
    ];

    const fetchMock = jest.fn().mockImplementation(async (url: string) => {
      if (url === '/api/interior/projects') {
        return { ok: true, json: async () => ({ success: true, data: { projects: [] } }) };
      }
      return { ok: true, json: async () => ({ success: true, data: { overview } }) };
    });
    globalThis.fetch = fetchMock;
    render(<WarrantyDashboardPage />);

    const missingBtn = await screen.findByRole('button', { name: /Thiếu 2 bước/i });
    fireEvent.click(missingBtn);

    expect(await screen.findByText(/Cảnh báo: Còn thiếu 2\/4 quy trình bắt buộc để phát hành/i)).toBeInTheDocument();
    expect(screen.getByText(/Vào mục Báo giá & Hợp đồng để ký kết hợp đồng/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Xác nhận điều khoản & Phát hành chứng thư/i })).toBeDisabled();
  });

  it('submits POST /api/interior/warranty/issue when all prerequisites pass and terms are confirmed', async () => {
    const overview = await InteriorWarrantyAnalyticsService.getWarrantyOverview('test-tenant');
    overview.certificates = [
      {
        ...overview.certificates[0],
        id: 'd9e9176d-8941-485b-9de7-d733e0a39cb7',
        projectId: '7d9e18ed-cb26-44cf-98b9-0ee26d0207a4',
        project: 'Quang Villa',
        certificateNo: 'WAR-INT-2026-026-2026-c6b02dde',
        status: 'pending_issuance',
        statusLabel: 'Chưa phát hành',
        issuanceReadiness: {
          isReadyToIssue: true,
          completedCount: 4,
          totalCount: 4,
          missingCount: 0,
          summaryMessage: 'Đã hoàn tất 4/4 quy trình bắt buộc.',
          checks: [
            { key: 'contract', label: '1. Hợp đồng đã ký kết / có hiệu lực', passed: true, currentState: 'Đã đạt', guidance: '' },
            { key: 'internal_approval', label: '2. Nghiệm thu bàn giao nội bộ (O4) đạt & được phê duyệt', passed: true, currentState: 'Đã đạt', guidance: '' },
            { key: 'handover_accepted', label: '3. Biên bản bàn giao hoàn tất & khách hàng xác nhận', passed: true, currentState: 'Đã đạt', guidance: '' },
            { key: 'permission', label: '4. Quyền phát hành chứng thư bảo hành', passed: true, currentState: 'Đã đạt', guidance: '' },
          ],
        },
      },
    ];

    const fetchMock = jest.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === '/api/interior/projects') {
        return { ok: true, json: async () => ({ success: true, data: { projects: [] } }) };
      }
      if (url === '/api/interior/warranty/issue' && init?.method === 'POST') {
        return {
          ok: true,
          json: async () => ({
            success: true,
            data: { certificateNumber: 'WAR-INT-2026-026-2026-c6b02dde', warrantyTermsStatus: 'CONFIRMED' },
          }),
        };
      }
      return { ok: true, json: async () => ({ success: true, data: { overview } }) };
    });
    globalThis.fetch = fetchMock;
    render(<WarrantyDashboardPage />);

    const openBtn = await screen.findByRole('button', { name: /Xác nhận & Phát hành/i });
    fireEvent.click(openBtn);

    const checkbox = await screen.findByRole('checkbox');
    fireEvent.click(checkbox);

    const issueBtn = screen.getByRole('button', { name: /Xác nhận điều khoản & Phát hành chứng thư/i });
    expect(issueBtn).not.toBeDisabled();
    fireEvent.click(issueBtn);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      '/api/interior/warranty/issue',
      expect.objectContaining({ method: 'POST' }),
    ));
  });
});
