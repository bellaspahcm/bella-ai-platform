# Blind Hunter — Bella Interior workflow remediation

Review the current worktree diff independently against the approved spec at implementation-artifacts/spec-bella-interior-workflow-remediation.md and audit baseline implementation-artifacts/investigations/bella-interior-full-workflow-audit-20261201.md.

Look only for concrete defects with file/line evidence. Focus on tenant/project isolation, RLS/grants, authorization fail-open paths, cross-project routing, false success, in-memory writes, misleading financial/accounting values, and empty QC being treated as approval evidence. Check that migrations preserve data and have a safe recovery path. Treat a disabled or unavailable workflow as an unresolved acceptance gap, not a pass.

Do not edit files or run commands that mutate data. Return severity, exact location, exploit/operational impact, and a minimal recommendation. State what you could not verify.
