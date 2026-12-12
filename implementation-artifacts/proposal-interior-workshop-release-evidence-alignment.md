# Bella Interior workshop release: align approved contract evidence and BOQ seal

Status: prepared for owner decision; not applied to Production
Branch: `codex/interior-workshop-release-followup`

## Observed Production blockers

Read-only Production evidence for Quang Villa confirms an active workshop and warehouse, approved BOM, sufficient source stock, a signed contract and qualifying first-milestone receipts. No production order exists for this project.

Two persisted source-chain fields prevent release:

1. The BOQ is already `locked_for_contract`, but `snapshot_sealed_at` is `NULL`. The existing lock RPC changes status without setting the seal, while Manufacturing requires both.
2. The contract was signed through the already-approved internal-consent workflow. Its evidence is in `interior_contract_internal_signoffs`; Manufacturing release and payment-exception request only accept a verified uploaded signature from `interior_customer_approvals`.

The internal consent row remains distinct from a customer signature. This change does not create signature metadata or relax the other source, permission, payment, workshop, warehouse or stock gates.

## Prepared change

- Migration `supabase/migrations/20261212150000_interior_workshop_release_evidence_alignment.sql` updates the existing permission-checked BOQ lock RPC to seal and audit the BOQ in the same transaction; it can safely repair an already-locked unsealed BOQ when an authorized user invokes it.
- The authoritative release resolver and payment-exception request accept either complete, verified customer-signature evidence or the exact, audited internal sign-off for that same tenant/project/contract.
- The resolver returns a specific unsealed-BOQ blocker. The production release dialog offers an explicit, permission-checked `Khóa và niêm phong BOQ` action using the existing BOQ API, then the operator retries release.
- The API maps source-chain failures to distinct safe error codes. Existing RLS, tenant/project checks, factory access, payment decision rules, single-use exceptions, idempotency, inventory reservation and database grants remain in force.
- No BOQ row is rewritten by the migration. The actual BOQ seal is written by the authenticated RPC and added to its audit log.

## Exact Production migration artifact

- Version/name: `20261212150000_interior_workshop_release_evidence_alignment`
- SHA-256 (LF-normalized UTF-8): `30130332BF863C21385AFA0A1BF81DD0088311D4907570A8BEB020E7B3F2B47A`
- The protected runner is prepared to pin this one exact artifact and read back its RPC definitions, permissions and private sign-off table, alongside the previously approved two migrations.

## Authority boundary

The approved `spec-interior-workshop-exception-and-tt99-receivables.md` currently authorizes exactly two SHA-pinned Production migrations and forbids out-of-band SQL. This release fix requires a third migration, so the prepared runner change expands that exact list by one pinned artifact. Production has not been mutated. Approve this exact third migration/allowlist extension before merging the change that would let the protected Production workflow apply it.
