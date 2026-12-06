export type InteriorWarrantyTicketDisplayStatus =
  | 'open'
  | 'submitted'
  | 'assigned'
  | 'in_progress'
  | 'resolved'
  | 'closed';

export type InteriorWarrantyTicketUpdateStatus = Exclude<InteriorWarrantyTicketDisplayStatus, 'open'>;

/** Maps the UI's legacy "open" label to the persisted initial workflow state. */
export function toWarrantyTicketUpdateStatus(
  status: InteriorWarrantyTicketDisplayStatus,
): InteriorWarrantyTicketUpdateStatus {
  return status === 'open' ? 'submitted' : status;
}
