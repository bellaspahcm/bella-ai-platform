---
title: 'Sửa điều kiện phát lệnh sản xuất trên dashboard #677'
type: 'bugfix'
created: '2026-12-11'
status: 'in-review'
baseline_commit: '9e50d53acd07d8d3df9a500962a03571e87c6292'
context: []
---

<frozen-after-approval reason="follow-up to the already approved workshop-selection workflow; user requested fixing PR #677 CI">

## Intent

**Problem:** PR #677 adds a required `WorkshopReleaseGating` input to the production release dialog, but the production dashboard opens the dialog without it. This creates a TypeScript failure and removes the dialog's eligibility display from that entry point.

**Approach:** Load the current project gate from the existing contracts endpoint when the user opens the dialog and pass the validated result to the dialog. If the project has no contract or the endpoint masks finance access, provide an explicitly ineligible state so workshop preparation remains available while release stays blocked.

## Boundaries & Constraints

**Always:** Preserve `releaseGating` as required. Use the existing authorized endpoint and typed gate. Keep unknown eligibility fail-closed and keep the server-side production-release checks authoritative.

**Ask First:** A new API, database, permission, or business-rule change is outside this hotfix.

**Never:** Make the gate optional, infer eligibility from client input, bypass release checks, or change payment thresholds.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| HAPPY_PATH | Endpoint returns a valid gate, eligible or not | Dialog opens and receives that gate | Release remains subject to server validation |
| NO_CONTRACT_OR_MASKED | Endpoint confirms no contract or finance fields are masked | Dialog opens with an ineligible explanation, allowing workshop selection | Release button remains disabled |
| GATE_UNAVAILABLE | Endpoint fails or returns an unknown gate shape | Dialog stays closed | Show a retryable error |

</frozen-after-approval>

## Code Map

- `src/app/dashboard/interior/production/page.tsx` -- fetches and validates the project's gate before mounting the release dialog.
- `src/components/interior/ProductionReleaseDialog.tsx` -- owns the required gate prop and existing client release guard.
- `src/app/api/interior/contracts/route.ts` -- existing authorized source for current project eligibility.

## Tasks & Acceptance

**Execution:**
- [x] `src/app/dashboard/interior/production/page.tsx` -- pass a validated gate at the call site and fail closed when contract eligibility is unavailable -- fix the #677 type error without weakening release conditions.

**Acceptance Criteria:**
- Given the API returns a valid eligibility object, when the user opens production release, then the dialog receives that object and displays the existing eligibility details.
- Given the API confirms no contract or masks finance access, when the user opens production release, then selection remains available but release is ineligible.
- Given eligibility cannot be read, when the user clicks the release action, then no dialog with unverifiable gate data is shown and an error is displayed.

## Verification

**Commands:**
- `git diff --check` -- PASS: no whitespace errors.
- `node scripts/ci-run-typecheck.mjs changed` -- NOT_PROVEN locally: this checkout has no `node_modules/typescript/bin/tsc`, so the compiler did not execute.

## Suggested Review Order

**Eligibility source and fail-closed behavior**

- The action reloads current project eligibility before opening the dialog.
  [`page.tsx:337`](../src/app/dashboard/interior/production/page.tsx#L337)

- Missing contract or masked finance access stays ineligible while workshop setup remains available.
  [`page.tsx:47`](../src/app/dashboard/interior/production/page.tsx#L47)

**Required gate wiring**

- The production entry passes the required gate prop into the dialog.
  [`page.tsx:403`](../src/app/dashboard/interior/production/page.tsx#L403)

- Gate read errors are visible and leave the dialog closed.
  [`page.tsx:517`](../src/app/dashboard/interior/production/page.tsx#L517)
