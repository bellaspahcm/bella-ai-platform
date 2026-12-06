---
status: done
baseline_commit: e430a54f58f2d88aa865378d3134535aa2eabc9a
---

# Interior accounting readback and recognition policy

User authorized continuation and explicitly decided: receipts before qualifying acceptance remain separate; revenue is recognized only after qualifying acceptance. Direct single-agent execution. Preserve prior untracked files and shared finance/Logistics freezes.

Architecture gate: PASS under the explicit narrow owner approval. Reuse Accounting-owned document-read and atomic-posting RPCs; do not access Finance Kernel tables or change F1. The scoped authenticated Product read RPC invokes the owning document contract for exact permitted receipt/contract identities, preserving project permissions and closed tables. Product-local source orchestration derives tenant, actor, amounts and tax basis from persisted documents. UI exposes preview/apply only to scoped Owner/Admin with finance write permissions; no caller monetary input, client table grants or policy rewrites. No fake customer acceptance, guessed tax, partial earnings, COGS or second ledger.

Production baseline: 14 INTERIOR_PAYMENT legacy journals reference Interior outbox UUIDs, not receipt UUIDs. 16 outbox events: 14 completed, 2 pending. F1 tenant has no accounts/periods; deployed finance_post_transaction signature differs from SDK; do not provision a second ledger or modify frozen kernel to force integration.

Acceptance: authenticated/denied/project-bound reads; typed reconciliation showing exact linked posted balance and amounts, duplicate/missing journals; advance-vs-acceptance policy readiness; source errors and owner read cap remain explicit. Validate regression, types/lint, new RPC permitted/denied reads. Deployed browser and full revenue-posting execution remain separate proof; report any unresolved owning-contract or amount/tax semantics rather than infer them.

## Approved extension, 2026-12-06

The user explicitly approved proposal-interior-accounting-posting-contract.md. This supersedes the earlier held auto-posting scope above. Implement atomic/idempotent owning API, persisted-source Product worker, durable receipt/handover enqueue, bounded scheduled retries and scoped Admin/Owner preview/apply. The legal-source check corrected buyer advance treatment to credit 131 (not 3387); see interior-accounting-policy-evidence.md. No F1 or protected policy change. Source/DB/browser/publication evidence must be recorded separately.

## Tasks and acceptance

- [x] Owning posting RPC is balanced, atomic, audited, active-account/period checked and immutable on retry.
- [x] Given a persisted receipt, post cash/131 once; given verified full acceptance with matching approved tax basis, post 131/net revenue/VAT once; invalid sources remain pending/reviewable.
- [x] Given a legacy seed payment/revenue entry, preview and apply an exact separate 5113/131 reclassification without changing the original.
- [x] Admin/Owner preview and apply respect tenant/project finance rights; generic posting, queue and internal functions remain unavailable to clients.
- [x] Readback includes adjustments and contract-level revenue without allocating fictitious earnings to receipts.
- [x] Verify tests/types/lint/build, Production denied/positive/retry/rollback/concurrency, migration exact history, and handoff without CI polling.

## Suggested review order

1. [Source permissions, receipt and acceptance orchestration](../supabase/migrations/20261206122911_interior_accounting_source_worker.sql:1).
2. [Accounting owner atomic transaction](../supabase/migrations/20261206122855_interior_accounting_atomic_posting.sql:1), [deployed audit contract correction](../supabase/migrations/20261206123540_interior_accounting_readiness_activation.sql:1), [scoped owning evidence and uniqueness](../supabase/migrations/20261206125220_interior_accounting_scoped_journal_evidence.sql:1).
3. [HTTP mutation boundary](../src/app/api/interior/finance/reconcile/route.ts:1) and [owner public service](../src/services/accounting-engine.ts:1).
4. [Readback reconciliation](../src/products/bella-interior/services/accounting-readback.service.ts:1) and [preview UI](../src/components/interior/AccountingPostingPanel.tsx:1).
5. [Legal-source policy](interior-accounting-policy-evidence.md:1), [verification and release boundary](interior-accounting-verification-20261206.md:1), [rollback DB checks](../scripts/interior-accounting-real-db-check.sql:1).

Source implementation and scoped database verification are complete. Source publication and Production web deployment remain separately evidenced; this status does not certify global Interior Go-Live.
