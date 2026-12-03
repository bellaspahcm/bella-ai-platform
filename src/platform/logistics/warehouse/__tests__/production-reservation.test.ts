import { consumeProductionReservation, reserveProductionMaterial, type ReservationTransaction } from '../production-reservation';

const request = { tenantId: 'tenant', actorId: 'actor', orderId: 'order', itemId: 'item', locationId: 'warehouse', quantity: 7 };

describe('production material reservation', () => {
  it('locks inventory rows and allocates across lots', async () => {
    const query = jest.fn()
      .mockResolvedValueOnce({ rows: [{ lot_number: 'A', serial_number: null, quantity_available: 3 }, { lot_number: 'B', serial_number: null, quantity_available: 6 }] })
      .mockResolvedValue({ rows: [{ item_id: 'item' }] });
    await reserveProductionMaterial({ query } as ReservationTransaction, request);
    expect(query.mock.calls[0][0]).toContain('FOR UPDATE');
    expect(query.mock.calls[1][1][5]).toBe(3);
    expect(query.mock.calls[3][1][5]).toBe(4);
    expect(query).toHaveBeenCalledTimes(5);
  });

  it('throws on shortage so the surrounding transaction must roll back', async () => {
    const query = jest.fn()
      .mockResolvedValueOnce({ rows: [{ lot_number: 'A', serial_number: null, quantity_available: 2 }] })
      .mockResolvedValue({ rows: [{ item_id: 'item' }] });
    await expect(reserveProductionMaterial({ query } as ReservationTransaction, request)).rejects.toThrow('RESERVATION_INSUFFICIENT_STOCK');
  });

  it('rejects invalid quantities without touching inventory', async () => {
    const query = jest.fn();
    await expect(reserveProductionMaterial({ query } as ReservationTransaction, { ...request, quantity: NaN })).rejects.toThrow('RESERVATION_QUANTITY_INVALID');
    expect(query).not.toHaveBeenCalled();
  });
});

describe('production reservation consumption', () => {
  it('consumes only the selected order and lot and releases the same reserved quantity', async () => {
    const query = jest.fn().mockResolvedValueOnce({ rows: [{ id: 'r1', remaining: '5' }] }).mockResolvedValue({ rows: [{ id: 'r1' }] });
    await consumeProductionReservation({ query } as ReservationTransaction, { ...request, quantity: 3, lotNumber: 'LOT', serialNumber: null });
    expect(query.mock.calls[0][1]).toEqual(['tenant', 'order', 'item', 'warehouse', 'LOT', null]);
    expect(query.mock.calls[1][1]).toEqual(['tenant', 'r1', 3]);
    expect(query.mock.calls[2][1][5]).toBe(3);
  });

  it('rejects an issue exceeding the reserved amount', async () => {
    const query = jest.fn().mockResolvedValueOnce({ rows: [{ id: 'r1', remaining: '2' }] }).mockResolvedValue({ rows: [{ id: 'r1' }] });
    await expect(consumeProductionReservation({ query } as ReservationTransaction, { ...request, lotNumber: null, serialNumber: null })).rejects.toThrow('RESERVATION_INSUFFICIENT');
  });
});
