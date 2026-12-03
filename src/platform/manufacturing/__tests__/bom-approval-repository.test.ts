import { ManufacturingStateError } from '../domain/errors';
import type { BOMRevision } from '../domain/types';
import { InMemoryManufacturingRepository } from '../in-memory.repository';
import { PostgresManufacturingRepository, type ManufacturingSqlClient } from '../postgres.repository';

const revision: BOMRevision = {
  id: 'revision-1',
  tenantId: 'tenant-1',
  finishedGoodItemId: 'item-1',
  revisionCode: 'R1',
  status: 'approved',
  components: [{ id: 'component-1', componentItemId: 'material-1', quantityPerUnit: 2, uom: 'EA' }],
  createdBy: 'creator',
  createdAt: '2026-12-02T00:00:00Z',
  approvedBy: 'approver',
  approvedAt: '2026-12-02T01:00:00Z',
};

describe('Postgres BOM approval', () => {
  it('approves a draft without deleting or recreating its components', async () => {
    const query = jest.fn().mockResolvedValueOnce({ rows: [{ id: revision.id }] });
    const repository = new PostgresManufacturingRepository({ query } as ManufacturingSqlClient);

    await repository.saveBOMRevision(revision);

    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][0]).toMatch(/UPDATE\s+public\.manufacturing_bom_revisions/i);
    expect(query.mock.calls[0][0]).toMatch(/status\s*=\s*'draft'/i);
    expect(query.mock.calls[0][1]).toEqual([
      revision.tenantId, revision.id, revision.approvedBy, revision.approvedAt,
    ]);
  });

  it('rejects a stale or inaccessible revision instead of claiming approval', async () => {
    const query = jest.fn().mockResolvedValueOnce({ rows: [] });
    const repository = new PostgresManufacturingRepository({ query } as ManufacturingSqlClient);

    await expect(repository.saveBOMRevision(revision)).rejects.toBeInstanceOf(ManufacturingStateError);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('cannot reset an approved Postgres revision to draft or replace its components', async () => {
    const draft = { ...revision, status: 'draft' as const, approvedBy: undefined, approvedAt: undefined };
    const query = jest.fn().mockResolvedValueOnce({ rows: [] });
    const repository = new PostgresManufacturingRepository({ query } as ManufacturingSqlClient);

    await expect(repository.saveBOMRevision(draft)).rejects.toBeInstanceOf(ManufacturingStateError);

    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][0]).toMatch(/manufacturing_bom_revisions\.status\s*=\s*'draft'/i);
  });

  it('keeps approved in-memory revision components immutable', async () => {
    const repository = new InMemoryManufacturingRepository();
    const draft = { ...revision, status: 'draft' as const, approvedBy: undefined, approvedAt: undefined };
    await repository.saveBOMRevision(draft);
    await repository.saveBOMRevision(revision);

    await expect(repository.saveBOMRevision({ ...draft, components: [] }))
      .rejects.toBeInstanceOf(ManufacturingStateError);
    await expect(repository.getBOMRevision(revision.tenantId, revision.id))
      .resolves.toMatchObject({ status: 'approved', components: revision.components });
  });
});
