# Edge Case Hunter — Bella Interior workflow remediation

Review the current worktree diff against implementation-artifacts/spec-bella-interior-workflow-remediation.md and the full workflow audit report.

Walk boundary states: no projects, one/many projects, invalid or switched project IDs, missing/null RPC fields, empty BOQ, missing design revision, failed/partial API responses, stale user/tenant session, unassigned schedule tasks, partial QC evidence, zero source records, contradictory contract/milestone totals, empty accounting readiness, and historical rows affected by NOT VALID constraints.

Do not edit files or mutate data. Report only actionable unhandled cases with file/line evidence, expected behavior, actual behavior, and severity. Separate static reasoning from runtime proof.
