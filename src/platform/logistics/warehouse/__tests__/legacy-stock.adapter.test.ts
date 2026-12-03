import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database.types';
import { changeLinkedLegacyStock } from '../legacy-stock.adapter';

const input = { itemId: 'source-item', change: -2, commandKey: 'command-1' };
function client(response: unknown) {
  const rpc = jest.fn().mockResolvedValue(response);
  return { rpc, client: { rpc } as unknown as SupabaseClient<Database> };
}

describe('existing stock source adapter', () => {
  it('delegates deltas and returns the DB-confirmed balance', async () => {
    const db = client({ data: { handled: true, newStock: 8 }, error: null });
    await expect(changeLinkedLegacyStock(db.client, input)).resolves.toEqual({ handled: true, newStock: 8 });
    expect(db.rpc).toHaveBeenCalledWith('logistics_change_interior_legacy_stock', {
      p_item_id: 'source-item', p_change: -2, p_unit_price: null, p_notes: '', p_command_key: 'command-1', p_order_id: null,
    });
  });
  it('preserves the existing flow for items explicitly reported as not linked', async () => {
    const db = client({ data: { handled: false }, error: null });
    await expect(changeLinkedLegacyStock(db.client, input)).resolves.toEqual({ handled: false });
  });
  it('does not fall back to unguarded writes on a reservation or permission failure', async () => {
    const db = client({ data: null, error: { code: '23514' } });
    await expect(changeLinkedLegacyStock(db.client, input)).rejects.toThrow('Không thể ghi biến động kho');
  });
  it('does not report success without a numeric confirmed balance', async () => {
    const db = client({ data: { handled: true, newStock: '8' }, error: null });
    await expect(changeLinkedLegacyStock(db.client, input)).rejects.toThrow('Chưa xác nhận');
  });
});
