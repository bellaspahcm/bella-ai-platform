/** @jest-environment jsdom */
import React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { OperationalFinanceView } from '@/components/interior/OperationalFinanceView';
import type { OperationalFinanceOverview } from '../domain/operational-finance.types';

describe('Finance persisted view', () => {
  it('shows empty persisted sources and unavailable accounting measurements without profit claims', () => {
    const data: OperationalFinanceOverview = { kind: 'persisted_operational_finance', generatedAt: '2026-12-06',
      period: { from: '2026-10-01', to: '2026-12-31', label: 'Kỳ hiện tại' },
      totals: { contractValue: 0, scheduled: 0, collectedBySchedule: 0, recordedReceipts: 0, remaining: 0, overdue: 0, periodReceipts: 0 },
      projects: [], contracts: [], milestones: [], receipts: [], monthlyCollections: [], unavailable: ['Giá vốn thực tế và lợi nhuận'] };
    render(<OperationalFinanceView data={data} period="3_months" refreshing={false} onPeriod={jest.fn()} onRefresh={jest.fn()}/>);
    expect(screen.getByText('Chưa có lịch thu của hợp đồng đã ký.')).toBeInTheDocument();
    expect(screen.getByText('Chưa có nguồn đối soát')).toBeInTheDocument();
    expect(screen.queryByText('100%')).not.toBeInTheDocument();
  });
});
