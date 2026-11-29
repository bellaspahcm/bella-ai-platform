/** @jest-environment jsdom */
import { render, screen, waitFor } from '@testing-library/react';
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
});
