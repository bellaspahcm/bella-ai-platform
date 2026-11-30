---
title: 'Bella Interior UI theme consistency'
type: 'feature'
created: '2026-11-30'
status: 'done'
route: 'one-shot'
---

# Bella Interior UI theme consistency

## Intent

**Problem:** Bella Interior pages mix banner, background, typography, and selector styles, so the tenant theme does not read as one consistent interface.

**Approach:** Apply existing theme and font tokens to Interior-only presentation styles, add scoped banner and selector hooks, and preserve the production timeline SVG aspect ratio without changing data, business behavior, permissions, or actions.

## Suggested Review Order

**Theme and shared presentation**

- Start with tenant-scoped tokens for background, font, banners, dropdowns, and navigation.
  [`globals.css:7512`](../src/app/globals.css#L7512)

- Remove the fixed page canvas so the preset-aware Interior surface is visible.
  [`layout.tsx:12`](../src/app/dashboard/interior/layout.tsx#L12)

**Page banners and selector hooks**

- Review dashboard hero, image, and period-selector hooks.
  [`page.tsx:283`](../src/app/dashboard/interior/page.tsx#L283)

- Check the role-preview trigger and option classes.
  [`InteriorRoleSelector.tsx:60`](../src/components/interior/InteriorRoleSelector.tsx#L60)

- Confirm the navigation hooks stay conditional on the Interior shell.
  [`sidebar.tsx:1167`](../src/components/layout/sidebar.tsx#L1167)

- Check the Design Studio banner treatment.
  [`page.tsx:949`](../src/app/dashboard/interior/design/page.tsx#L949)

- Check the Finance and QC image frames.
  [`page.tsx:861`](../src/app/dashboard/interior/finance/page.tsx#L861)
  [`page.tsx:668`](../src/app/dashboard/interior/qc-handover/page.tsx#L668)
