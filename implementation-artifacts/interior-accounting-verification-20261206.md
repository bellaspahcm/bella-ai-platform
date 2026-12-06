# Interior accounting posting and readback verification

Scope: user-approved accounting API/RPC extension, source-driven worker and test-tenant seed adjustment, 2026-12-06. Single agent; no delegated review. Branch codex/interior-accounting-readback, baseline e430a54f58f2d88aa865378d3134535aa2eabc9a. Prior unrelated untracked artifacts preserved.

## Result and data boundaries

- Production database schema and scoped financial correction applied. Fourteen legacy cash/revenue journals remain unchanged; exact header/line hash before and after: ac9a41f636eb72e6b1df7153061a78a7.
- Added fourteen separate reclassification journals totaling 3,825,000,000 VND (debit service revenue / credit customer balance). Posted four missing receipts totaling 1,225,000,000 VND from persisted receipts (cash/bank debit / customer balance credit). No posted line edited/deleted.
- Final Interior state in the named test tenant: 18 payment journals, 14 adjustments, 18 completed receipt outbox events, 18 mandatory transaction audit records. Net bank debit 5,050,000,000 VND, customer credit 5,050,000,000 VND, service revenue zero. Operational Finance intentionally excludes unsigned contract seed receipts from signed contract collections.
- No persisted synthetic recognition or QC result added. Existing legacy customer acceptance lacks QC evidence, so actual revenue recognition remains blocked until supporting work is completed. This is correct operational gating, not proof of project acceptance.
- Do not equate this scoped accounting proof with full Interior Go-Live, legal tax compliance, complete COGS, warranty coverage, or cross-session Realtime proof.

## Executed verification

- Focused Jest: 9 suites, 63 tests PASS, covering owner service compatibility, route permission mapping, reconciliation, adjustments, VAT split, no monetary/tenant overrides, denied context and response failure handling. Logs in tmp/interior-accounting-final-tests.log.
- Architecture Guard PASS; secret/log leak guard PASS; changed-file ESLint PASS (existing .eslintignore deprecation warning).
- Full production webpack build PASS. Initial sandbox build hit output-folder EPERM; reran with host output access, without changing checks. A second build includes the browser-discovered owning-read correction.
- Full TypeScript no-emit check PASS, exit 0.
- Production owner RPC rollback test: balanced posting, persisted ID retry with reversed line order, changed payload rejection, different-key/same-document rejection, missing/inactive account handling, closed-period rejection, atomic rollback, mandatory audit presence. All fixtures rolled back.
- Production Product recognition rollback fixture: missing QC produced no recognition; a clearly synthetic QC state fixture plus the pre-existing signed acceptance produced net revenue 1,250,000,000 and stored VAT 100,000,000; retry produced no extra journal. All fixture writes rolled back. This is DB contract proof, not browser or actual inspection evidence.
- Production queue rollback fixture: valid new receipt atomically enqueued, processed and acknowledged after journal persistence; retry did not duplicate; unsupported method stayed FAILED and had no journal. Receipt balance guard initially rejected a fully collected milestone; used the actually outstanding milestone for the valid fixture. All fixture writes rolled back.
- Concurrent authenticated reconciliation: results 18 changes and zero changes, both zero issues. Subsequent source preview zero changes, zero issues.
- Executed denials: unauthenticated/nonexistent actor and unknown project denied; authenticated client cannot invoke generic owner posting or queue. New request table has no client SELECT/INSERT grants. Existing protected table grants/policies unchanged.
- Scoped read RPC exposes 18 source links and 32 exact owning journal evidence records, not an RLS-filtered legacy empty list. It calls the Accounting document-read contract internally; Product does not read ledger tables or require a service-role fallback.
- Supabase security advisor notes for the new surfaces: RLS/no policies on the deliberately closed request table; authenticated SECURITY DEFINER on the intentionally scoped reconciliation RPC. These are expected architecture choices with explicit ACL and positive/denied verification, not a claim that unrelated project-wide advisories are resolved.

## Migrations and worker

Six local migration filenames match their actual Production ledger versions. Exact SQL comparisons PASS for each; full remote-version comparison uses the unchanged checker's exported analysis and MCP-supplied live versions: zero new pending, zero remote-only, 183 historical pending versions already present at origin/main. No alias/control changes. Direct CLI entrypoint could not inspect this unlinked checkout; it is not recorded as a passed CLI run.

Worker is scheduled through installed pg_cron every minute, backend-only; observed successful scheduled runs. Source enqueue is transactional, scheduler sees committed sources, contract/global locks serialize retries, failed events back off and reach DEAD after configured retries. Client cannot select tenant/actor/amounts. Owner/Admin can preview/apply exact persisted sources for projects covered by finance write permissions.

## Self-review and publication boundary

Three review concerns were checked sequentially by this agent because the user prohibited subagents: accounting/ownership, tenant and failure boundaries, acceptance and UI evidence. Fixed findings: deployed audit column/check mismatch; insufficient legacy clean-QC gating; adjustment identity validation; legacy owner read silently empty without backend configuration; account-row stability and source-document uniqueness. No independent review is claimed.

Chrome on the new localhost production build showed all eight signed-scope receipts matched to journals, actual revenue zero, and customer credit amounts matching receipts. The preview action returned zero new documents and zero issues. No browser mutation was needed after the scoped DB correction.

Runtime source changes are not deemed deployed merely because migrations or local build pass. Record PR and Production deployment separately. CI is left to run normally without continuous polling, as requested.

## PR 666 CI follow-up

At head 46ef59dd7c1a56762bc37a8faccf3a7589c3827f, Migration Gates and Real Database Business E2E both stopped at the same blocking-index check for the historical migration 20261206125220. The aggregate required-gates failure was downstream; this E2E job did not reach business execution. Build, unit tests, typecheck, lint and security checks passed in that observed run.

The owner separately approved the exact per-statement historical index exception in proposal-interior-historical-index-ci-exception.md. Live Production catalog confirms the existing index is unique, valid and ready and its migration version is recorded. Added only the supported review comment; executable SQL, DB state, migration version, guard and workflows remain unchanged. Raw file/comment equality to the earlier recorded SQL is no longer asserted for this file; removing the approved single comment reproduces the original executed SQL exactly.

Verification after the approved comment: zero-downtime gate PASS for all six PR migrations; 2 migration-control suites / 60 tests PASS; original unannotated index and a separate unreviewed blocking index remain denied. Removing the single approved comment exactly reproduces the prior source SQL after line-ending normalization. No application rebuild or DB write was needed for this comment-only correction. A new CI pass is not claimed until observed; user will monitor the fresh run.
