# Interior automated posting through the existing accounting owner

Status: APPROVED by the repository owner on 2026-12-06: “Duyệt API kế toán và RPC ghi sổ hẹp theo proposal”. Implementation and evidence are recorded in spec-interior-accounting-readback.md and interior-accounting-verification-20261206.md. The held-scope paragraphs below describe the pre-approval baseline, not a remaining authorization request.

## Evidence and held scope

User decided on 2026-12-06: track advances separately and recognize revenue only after qualifying acceptance. Production uses legacy journal_entries/journal_lines. Its 14 Interior journals link to outbox IDs and credit revenue at receipt time; two more receipt events are pending. Source has no Interior outbox consumer. Finance F1 has no accounts or periods for this tenant, and deployed finance_post_transaction signature differs from the existing SDK. A second ledger or a frozen F1 rewrite is not authorized by a Product read integration.

Readback, tenant-scoped source links and evidence readiness are implemented independently. Automated postings and historical reclassification remain held at the owning posting contract boundary; do not edit posted lines or set outbox COMPLETED without committed journal evidence.

## Concrete proposed change for owner approval

Extend the existing accounting public API, keeping journal_entries as the accounting source:

1. src/lib/accounting-outbox.ts: add explicit INTERIOR_PAYMENT / INTERIOR_HANDOVER / INTERIOR_RECLASSIFICATION document types; retain existing types and cases.
2. src/services/accounting-engine.ts: add a separate postIdempotentJournalEntry entrypoint with source key, immutable request comparison, explicit returned persisted journal ID and retry semantics; preserve current postJournalEntry consumers.
3. Add an accounting-owned transactional RPC through an additive migration. Existing account/tenant/period/balance/audit checks stay active. Trusted accounting backend only; no client table grants, no security-policy rewrites and no F1 changes. A same-key/different-payload retry must fail.
4. Product-local Interior adapter/worker: derive source only from persisted receipt or verified handover, never caller-supplied amounts/tenant; claim retry safely, post through the owner API, then mark outbox completed after persistence. Separate advance and earned-revenue events with stable source keys. Retain approved quotation tax basis and reject missing monetary lineage instead of guessing.
5. Historical seed correction: preview exact affected journals and replacement/reclassification entries; use reversals/adjustments through canonical owner, preserving audit and periods. No direct edits/deletes of posted entries.
6. Verify positive/denial, balancing, closed-period rejection, retry/concurrent claims, rollback and post-persistence outbox completion. Production test-tenant application remains bounded to the previewed IDs.

Authority requested: this narrow Accounting/Core public-contract extension and additive posting RPC, separate from the already authorized Product readback. Constitution sections Scoped Autonomy and Approval / Protection Changes Require Independent Authority preserve that boundary. This proposal does not request a Finance F1 unlock or permission to change protection controls.
