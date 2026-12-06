# Proposed historical index exception for PR 666

Status: APPROVED by the repository owner on 2026-12-06: “Duyệt ngoại lệ hẹp cho migration lịch sử”. Approval covers only the one-line statement exception below; it does not expand guard, workflow or global bypass authority.

## Exact failure

At head 46ef59dd7c1a56762bc37a8faccf3a7589c3827f, both Migration Gates and Real Database Business E2E stopped at the unchanged zero-downtime guard:

`supabase/migrations/20261206125220_interior_accounting_scoped_journal_evidence.sql:58 [blocking-index] CREATE UNIQUE INDEX`

All Required Gates Passed is the downstream aggregate failure. E2E did not reach business execution in this run. This proposal does not claim that a later E2E replay will pass.

## Proposed one-line change

Immediately above the existing CREATE UNIQUE INDEX, add:

```sql
-- zero-downtime: allow blocking-index - owner-reviewed historical Production migration already applied; valid unique index verified; recorded Production version is not replayed; isolated E2E replay only
```

The SQL statements, index definition, migration version, Production migration ledger and existing data remain unchanged. No guard, workflow, required check, protected selector or global exception is edited. New future indexes remain subject to the normal nonblocking-index rule. This is a per-statement reviewed exception under the guard's existing supported interface, requiring independent approval rather than agent-authored approval text.

## Why this bounded proposal

The source migration was already applied and recorded in Production before this CI run. Live readback verifies the exact named unique partial index is valid and ready. Rewriting the historical SQL to split transaction boundaries or move the index would diverge from recorded execution. Adding a new forward migration cannot remove the guard finding in the already-applied historical file. No Production DDL or index rebuild is needed for this correction.

## Verification before push

- Reproduce original blocking-index denial.
- Analyze the proposed source in memory with the existing guard: only the exact reviewed statement becomes accepted.
- Negative control: the original unannotated statement and a separate new blocking-index statement still fail.
- Compare actual executable SQL before/after excluding the one comment: unchanged.
- Run the existing zero-downtime migration gate and its regression tests after approval; leave CI to run normally, without continuous polling.

Authority: Constitution, Protection Changes Require Independent Authority: approval independent of the protected feature is required. The earlier accounting API/RPC approval is not treated as approval for this exception.

Executed after approval: zero-downtime gate PASS for six migrations; both existing migration-control suites PASS (60 tests). Exact comment-only comparison and independent negative blocking-index control PASS. No changes to DB state or guard implementation.
