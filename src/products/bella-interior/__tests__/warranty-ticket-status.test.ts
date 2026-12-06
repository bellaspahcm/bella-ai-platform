import { toWarrantyTicketUpdateStatus } from '../lib/warranty-ticket-status';

describe('toWarrantyTicketUpdateStatus', () => {
  it('keeps an unassigned ticket in submitted state when opening its edit form', () => {
    expect(toWarrantyTicketUpdateStatus('open')).toBe('submitted');
  });

  it.each(['submitted', 'assigned', 'in_progress', 'resolved', 'closed'] as const)(
    'preserves the existing %s lifecycle state',
    (status) => {
      expect(toWarrantyTicketUpdateStatus(status)).toBe(status);
    },
  );
});
