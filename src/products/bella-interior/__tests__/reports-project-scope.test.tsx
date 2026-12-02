/** @jest-environment jsdom */
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import InteriorReportsAnalyticsPage from '@/app/dashboard/interior/reports/page';
import { InteriorReportsAnalyticsService } from '../services/interior-reports-analytics.service';

jest.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams() }));
jest.mock('next/image', () => ({ __esModule: true, default: () => null }));

describe('Interior reports project scope', () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => { globalThis.fetch = originalFetch; });

  it('uses the selected project ID for the scope filter and can return to all projects', async () => {
    const overview = await InteriorReportsAnalyticsService.getReportsOverview();
    const fetchMock = jest.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), 'http://localhost');
      const id = url.searchParams.get('projectId');
      const selected = overview.availableProjects.find((project) => project.id === id);
      const result = selected ? { ...overview, project: { ...overview.project, ...selected } } : overview;
      return { ok: true, status: 200, json: async () => ({ success: true, data: { overview: result } }) } as Response;
    });
    globalThis.fetch = fetchMock as typeof fetch;
    render(<InteriorReportsAnalyticsPage />);
    const allScopeButtons = await screen.findAllByRole('button', { name: /Tất cả dự án/ });
    fireEvent.click(allScopeButtons[allScopeButtons.length - 1]);
    fireEvent.click(screen.getByRole('button', { name: 'Villa Ciputra Giai Đoạn 2 (INT-2024-002)' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('projectId=INT-2024-002'), expect.anything()));
    const selectedScopeButtons = await screen.findAllByRole('button', { name: /Villa Ciputra Giai Đoạn 2/ });
    fireEvent.click(selectedScopeButtons[selectedScopeButtons.length - 1]);
    fireEvent.click(screen.getByRole('button', { name: 'Tất cả dự án' }));
    await waitFor(() => {
      const lastUrl = String(fetchMock.mock.calls[fetchMock.mock.calls.length - 1][0]);
      expect(new URL(lastUrl, 'http://localhost').searchParams.has('projectId')).toBe(false);
    });
  });
});
