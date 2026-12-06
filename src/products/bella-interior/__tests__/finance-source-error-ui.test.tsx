/** @jest-environment jsdom */
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import InteriorProjectFinancePage from '@/app/dashboard/interior/finance/page';

describe('Interior finance unavailable state', () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => { globalThis.fetch = originalFetch; window.history.replaceState({}, '', '/'); });

  it('preserves the selected project alias in the Finance API request', async () => {
    window.history.replaceState({}, '', '/dashboard/interior/finance?project_id=123e4567-e89b-42d3-a456-426614174001');
    const fetchMock = jest.fn().mockResolvedValue({ ok: false, status: 403 });
    globalThis.fetch = fetchMock as typeof fetch;
    render(<InteriorProjectFinancePage />);
    await screen.findByRole('alert');
    const url = new URL(String(fetchMock.mock.calls[0][0]), 'https://bella.example');
    expect(url.searchParams.get('projectId')).toBe('123e4567-e89b-42d3-a456-426614174001');
  });

  it('distinguishes a network failure from an unverified finance source and supports retry', async () => {
    const fetchMock = jest.fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ ok: false, status: 503,
        json: async () => ({ error: 'INTERIOR_FINANCE_SOURCE_NOT_AUTHORITATIVE' }) });
    globalThis.fetch = fetchMock as typeof fetch;
    render(<InteriorProjectFinancePage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Không thể kết nối');
    expect(screen.getByRole('alert')).not.toHaveTextContent('milestone');
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Chưa có nguồn sổ cái đã đối soát'));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not describe an access denial as a financial mismatch', async () => {
    globalThis.fetch = jest.fn().mockResolvedValue({ ok: false, status: 403 }) as typeof fetch;
    render(<InteriorProjectFinancePage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('quyền của tài khoản');
    expect(screen.getByRole('alert')).not.toHaveTextContent('milestone');
  });
});
