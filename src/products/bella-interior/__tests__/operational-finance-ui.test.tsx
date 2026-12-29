/** @jest-environment jsdom */
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { OperationalFinanceView } from '@/components/interior/OperationalFinanceView';
import type { OperationalFinanceOverview } from '../domain/operational-finance.types';

const SAMPLE_OVERVIEW: OperationalFinanceOverview = {
  kind: 'persisted_operational_finance',
  generatedAt: '2026-12-20',
  period: { from: '2026-10-01', to: '2026-12-31', label: 'Kỳ hiện tại' },
  totals: {
    contractValue: 58320000,
    scheduled: 58320000,
    collectedBySchedule: 29160000,
    recordedReceipts: 29160000,
    remaining: 29160000,
    overdue: 0,
    periodReceipts: 29160000,
  },
  projects: [
    { id: '7d9e18ed-cb26-44cf-98b9-0ee26d0207a4', name: 'Quang Villa', contractValue: 58320000, collected: 29160000, remaining: 29160000 },
  ],
  contracts: [
    {
      id: 'dc6c5d05-bf80-4299-b97f-41a420bd42e7',
      projectId: '7d9e18ed-cb26-44cf-98b9-0ee26d0207a4',
      number: 'CTR-INT-2026-026',
      value: 58320000,
      scheduled: 58320000,
      collected: 29160000,
      recordedReceipts: 29160000,
      scheduleVariance: 0,
      receiptVariance: 0,
    },
  ],
  milestones: [
    {
      id: '4989d226-ef9f-40a0-a8c3-7fb82013aa02',
      projectId: '7d9e18ed-cb26-44cf-98b9-0ee26d0207a4',
      contractId: 'dc6c5d05-bf80-4299-b97f-41a420bd42e7',
      name: 'Đợt 3: Vận chuyển & Lắp đặt tại công trình',
      dueDate: '2027-01-14',
      amount: 11664000,
      collected: 0,
      remaining: 11664000,
      overdue: false,
    },
    {
      id: '3e7dcfe3-0860-431e-b39f-65cd97080c91',
      projectId: '7d9e18ed-cb26-44cf-98b9-0ee26d0207a4',
      contractId: 'dc6c5d05-bf80-4299-b97f-41a420bd42e7',
      name: 'Đợt 1: Đặt cọc ký hợp đồng',
      dueDate: '2026-12-13',
      amount: 17496000,
      collected: 17496000,
      remaining: 0,
      overdue: false,
    },
  ],
  receipts: [],
  monthlyCollections: [],
  unavailable: ['Giá vốn thực tế và lợi nhuận'],
};

describe('Finance persisted view', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    if (originalFetch) globalThis.fetch = originalFetch;
    else Reflect.deleteProperty(globalThis, 'fetch');
    jest.restoreAllMocks();
  });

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

  it('records milestone payment directly via POST /api/interior/contracts and refreshes finance data', async () => {
    const onRefresh = jest.fn();
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, data: { transaction: { id: 'tx-1' } } }),
    });
    globalThis.fetch = fetchMock;

    render(<OperationalFinanceView data={SAMPLE_OVERVIEW} period="3_months" refreshing={false} onPeriod={jest.fn()} onRefresh={onRefresh} />);

    fireEvent.click(screen.getAllByRole('button', { name: /Thu tiền/i })[0]);

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    const amountInput = screen.getByLabelText(/Số tiền thực nhận/i) as HTMLInputElement;
    expect(amountInput.value).toBe('11664000');

    fireEvent.change(screen.getByLabelText(/Mã tham chiếu chứng từ/i), { target: { value: 'UNC-20261220-003' } });
    fireEvent.change(screen.getByLabelText(/Ngày giao dịch thực tế/i), { target: { value: '2026-12-20' } });

    fireEvent.click(screen.getByRole('button', { name: /Xác nhận ghi nhận thu tiền/i }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      '/api/interior/contracts',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          action: 'record-payment',
          projectId: '7d9e18ed-cb26-44cf-98b9-0ee26d0207a4',
          contractId: 'dc6c5d05-bf80-4299-b97f-41a420bd42e7',
          milestoneId: '4989d226-ef9f-40a0-a8c3-7fb82013aa02',
          paymentAmount: 11664000,
          paymentMethod: 'bank_transfer',
          referenceCode: 'UNC-20261220-003',
          transactionDate: '2026-12-20',
        }),
      }),
    ));
    await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('shows Vietnamese error message when reference code is duplicated', async () => {
    const onRefresh = jest.fn();
    globalThis.fetch = jest.fn().mockResolvedValue({
      ok: false,
      json: async () => ({ success: false, error: 'INTERIOR_PAYMENT_REFERENCE_DUPLICATE' }),
    });

    render(<OperationalFinanceView data={SAMPLE_OVERVIEW} period="3_months" refreshing={false} onPeriod={jest.fn()} onRefresh={onRefresh} />);

    fireEvent.click(screen.getAllByRole('button', { name: /Thu tiền/i })[0]);
    fireEvent.change(screen.getByLabelText(/Mã tham chiếu chứng từ/i), { target: { value: 'HĐ002' } });
    fireEvent.change(screen.getByLabelText(/Ngày giao dịch thực tế/i), { target: { value: '2026-12-20' } });
    fireEvent.click(screen.getByRole('button', { name: /Xác nhận ghi nhận thu tiền/i }));

    expect(await screen.findByText(/Mã tham chiếu chứng từ đã tồn tại trong hợp đồng này/i)).toBeInTheDocument();
    expect(onRefresh).not.toHaveBeenCalled();
  });
});
