# Bella Interior: workshop release exceptions and TT99 receivables

Status: draft
Scope: Bella Interior commercial and production release workflow
Target worktree: codex/interior-workshop-button-20261211

## Frozen intent

Replace the fixed 50% cash-collected release threshold with a project/contract-specific payment gate derived from the signed contract and its payment milestones. Where the business needs an exception, an authorized user can submit a reasoned, auditable request and a separately authorized approver decides it. An exception bypasses only the payment threshold; every other production-release condition remains mandatory.

Represent cash advances, issued-but-unpaid invoices, recognized revenue, and unbilled contract value as separate accounting facts. Apply TT99 account treatment only from verified contract basis, invoice, tax, performance, and period data. Never infer a receivable from contract value less cash received.

## Always

- Read the payment gate from the signed contract's persisted milestone schedule and posted receipts. Do not hard-code a 50% threshold or substitute a default when source data is absent.
- If the signed contract has no computable payment gate, show the missing source and block release until an authorized user resolves the contract data or submits a permitted exception request.
- Permit a one-time manual payment-gate exception with a required business reason, requester, approver, timestamps, tenant, project, signed contract, BOQ revision, approved BOM revision, receiving workshop, and resulting production order bound together.
- Enforce the exception at the authoritative release operation, not only in the browser. It must be decided and unused, match the same tenant/project/contract/order inputs, and be consumed atomically with release. Reject stale, cross-project, cross-tenant, duplicate, or already-consumed approvals.
- Use existing Interior approval permissions and scoped approval workflow. Owner/Admin may self-approve as previously authorized; PM and lower roles must be approved by a different eligible user. Every decision and release is audited.
- Keep all non-financial release gates intact: signed contract, approved design, sealed/approved BOQ, approved BOM, active authorized workshop and warehouse, project access, material reservation/availability, and current permissions.
- Keep customer advances separate from revenue and receivables. Cash receipt is posted to cash/bank against customer advances/receivable as supported by the source event, not directly to revenue.
- Recognize an account receivable only from an issued invoice supported by its actual invoice number/date, gross/net amounts, VAT amount/rate, customer, contract and applicable accounting period.
- Determine accounting basis from the signed contract and actual delivery terms:
  - For a construction contract with planned payment schedule, use account 337 only when reliable measurement of completed work and the applicable invoice are evidenced; post revenue/337 and invoice/receivable/VAT legs according to TT99.
  - For an actual-quantity basis, use customer-confirmed completed-work evidence and the actual issued invoice before recording receivable/revenue/VAT.
  - If the contract type, evidence, invoice or tax facts cannot be established, leave posting pending with a specific reason; do not guess a basis, progress percentage, account, amount or VAT treatment.
- Expose unpaid issued invoices and unbilled signed contract balance separately in the project finance view. Only issued invoices contribute to accounts receivable. Cash received, unpaid receivable, recognized revenue and contract balance must not be merged into one total.
- Keep Accounting F1 and broad client table grants unchanged. Use the existing restricted Accounting API/RPC pattern, idempotent source references, RLS, project/tenant scoping and audit trail.

## Never

- Never treat the contract total minus cash collected as automatically receivable.
- Never bypass non-financial production gates using a payment exception.
- Never let a UI-only flag, arbitrary client payload or stale approval authorize release.
- Never post an estimated invoice, guessed VAT or unsupported progress, or change Finance F1.
- Never expand anon/authenticated table grants or weaken tenant/project RLS.

## Input/output matrix

| Input | Required handling | Result |
|---|---|---|
| Signed contract and milestone schedule | Compute the configured payment gate from persisted terms and verified receipts | Show exact threshold, qualifying paid amount and source |
| Below-threshold contract | Submit exception with reason and source references | Pending approval; release remains blocked |
| Eligible approver decision | Verify scoped permission and separation-of-duties rule | Approved or rejected, with immutable audit evidence |
| Approved exception at release | Recheck all gates and consume approval atomically | One production order; exception cannot be reused |
| Customer receipt | Match actual receipt to invoice/advance source | Separate cash/advance/receivable ledger event |
| Issued invoice with complete facts | Validate contract basis, invoice facts, VAT and period | TT99 journal through restricted accounting path |
| Missing contract basis or source facts | Preserve the issue and explain it | No guessed receivable or journal |
| Signed balance not yet invoiced | Display as unbilled contract value | Not accounts receivable |

## Code map and ownership

- Bella Interior commercial UI and release dialog: derive and display eligibility, submit/decide exception, show source and audit state.
- Interior contract API/service and Manufacturing release RPC: authoritative gate, scoped approval validation and single-use consumption.
- Interior approval tables/RPC: reuse existing permission and approval model; add only the product-local subject/stage support required for payment-gate exceptions.
- Bella Interior contract and milestone persistence: store contract settlement basis and actual invoice facts only where those facts are currently missing.
- Accounting source worker/API: reuse the restricted idempotent posting contract for TT99-supported source events.
- Project finance read model: separate collected advances, issued receivables, recognized revenue and unbilled contract balance.
- Ownership boundary: Interior owns contract and approval intent; Manufacturing owns production order/release and inventory reservation; Accounting owns journal entries and period/account validation.

## Design notes

The 50% gate is a commercial release policy, not a TT99 accounting rule. Derive it from signed payment terms; allow an auditable approval exception when business discretion is needed. Keep the exception and TT99 accounting paths independent: an approved workshop exception does not create an invoice, receivable or revenue.

The contract must identify which settlement basis applies. The system may not infer that a Bella Interior contract is a planned-payment construction contract solely from its milestone schedule. TT99 handling follows verified contract terms and actual source evidence. Any unverified item remains visibly pending rather than being filled from a demo/default value.

## Implementation tasks

1. Add a Bella Interior scoped, auditable payment-gate exception request/decision record, binding it to signed contract and project/release source identifiers.
2. Add or extend only the approval subject/stage needed for this exception, preserving the existing Owner/Admin self-approval rule and lower-role separation of duties.
3. Add authoritative validation and atomic single-use consumption to the production-release path; preserve all existing workshop, material, design, BOQ, BOM and access checks.
4. Replace the fixed UI threshold with eligibility computed from the signed contract terms and persisted receipts; show the decision trail and precise blockers.
5. Persist the contract settlement basis and actual invoice facts needed by the supported workflow. Do not invent missing customer/legal/accounting data.
6. Extend the restricted accounting source path and project readback for supported TT99 events, with idempotency and evidence references; keep incomplete evidence pending.
7. Update the project finance view to distinguish customer advances, issued unpaid invoices, recognized revenue and unbilled value.

## Acceptance criteria

- A signed contract with a 30% first milestone is evaluated against its own terms; the UI and server agree on the threshold and paid amount.
- A below-threshold release cannot proceed without an approved, matching, unused exception. A valid exception works once and does not bypass any other gate.
- The requester/approver rule, tenant/project scoping, audit record and idempotency are enforced server-side.
- A normal release meeting contract terms continues to use the standard release path.
- Receipts, advances, issued receivables, revenue and unbilled contract value are separately represented and reconciled from persisted records.
- No receivable is posted for an unissued invoice or merely because a signed contract remains unpaid.
- TT99 entries are generated only when settlement basis and source evidence support the applicable treatment; missing facts are displayed as blockers, not defaults.
- No changes are made to Finance F1, broad client grants, unrelated products or protected kernels.

## Change authority and verification boundary

The implementation was approved before runtime changes. The owner then authorized a scoped commit, push and draft PR. The Production workflow may apply only these two exact, SHA-pinned migrations on protected `main`, after its validation and verified pre-migration backup stages. The runner targets only the reviewed Bella Production Supabase project, checks database-owner execution, applies both migrations in one transaction, and reads back the migration ledger, RLS and RPC boundaries. The first migration preserves the old RPC signature behind the same payment gate so the existing app remains safe during the migration-before-deploy window. No direct Production SQL or out-of-band migration is authorized.

Do not merge around required checks or claim Production readiness before the protected Production workflow completes. CI may run asynchronously; do not poll it continuously. Production remains unchanged while this PR is unmerged.
