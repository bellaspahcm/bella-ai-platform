---
title: Interior BOQ to commercial workflow project routing
created: 2026-12-07
baseline_commit: e430a54f58f2d88aa865378d3134535aa2eabc9a
status: done
route: one-shot
---

# Intent

Keep the selected Interior project and BOQ revision attached when opening the commercial workflow. An unavailable project or linked BOQ must fail closed rather than silently selecting another project or revision.

# Acceptance

- The BOQ handoff carries `projectId` and the exact `boqId` when available.
- An invalid explicit project ID does not fall back to the first project.
- A deep-linked BOQ can be quoted only when that exact BOQ remains eligible in that project.
- Missing BOQ identity is described honestly and leaves the user within the selected project.

# Suggested Review Order

1. [BOQ handoff preserves project and revision identity](../src/app/dashboard/interior/boq/page.tsx#L1683)
2. [Invalid project links fail closed](../src/app/dashboard/interior/contracts/page.tsx#L159)
3. [Commercial selection and create action enforce the linked BOQ](../src/app/dashboard/interior/contracts/commercial-workflow-modal.tsx#L246)
4. [Regression coverage rejects fallback to a different BOQ](../src/app/dashboard/interior/contracts/commercial-workflow-modal.test.tsx#L71)
