---
title: 'Bella Interior quotation preview and customer approval link'
type: feature
created: '2026-12-09'
status: in-review
route: plan-code-review
baseline_commit: 'ac72b26c978bcfa5f0ee2a480595e1f496adbcb9'
context: []
---
# Spec: Xem trước báo giá và tạo liên kết duyệt khách hàng

**Status:** In review
**Worktree:** `D:\CodexWorktrees\interior-quotation-preview-link\BELLA SPA ERP`
**Branch:** `codex/interior-quotation-preview-link-20261209`
**Baseline:** `ac72b26c978bcfa5f0ee2a480595e1f496adbcb9`
**Classification:** `EXISTING_CAPABILITY_REUSE` + `BACKEND_EXTENSION` + `CONTRACT_OR_SCHEMA_CHANGE` (one additive Product RPC migration)

## Problem and evidence

The commercial modal creates a customer approval request directly from a quotation row. `InteriorCustomerApprovalService.sendApprovalRequest` accepts quotations in `draft`, `sent_to_client`, or `negotiating`; creating a request returns a single-use token URL and the existing DB transition changes the quotation to `sent_to_client`. The modal keeps the URL only in React state, so closing/reloading loses it. The application code found in this scope publishes an internal domain event but has no email/SMS delivery integration. Therefore the UI must describe link creation and manual sharing accurately; it must not say or imply that an email was sent or the customer received the link.

The customer approval page reads immutable `interior_quotation_items` snapshots and shows only customer-facing fields. The authenticated `interior_read_quotation(UUID)` RPC returns quotation totals but no item snapshots, while direct table reads are intentionally constrained. The preview must use the saved quotation snapshot, never a later BOQ state, and must not expose internal cost, markup, margin, or cost breakdown.

## User outcome

Staff can open and inspect a saved quotation before creating a customer approval link. After confirming, the application creates the existing approval request and shows the actual link with copy/open actions and a clear “link created; share manually” message. A saved quotation with a pending request can have a replacement link issued; the user is warned that the previous pending link will be invalidated. Creating a link is not represented as email delivery or customer acceptance.

## Ownership and change map

- **Canonical data owner:** Interior commercial workflow owns quotation state. `interior_quotation_items` owns the immutable line snapshot; its `client_*` price fields and non-financial descriptors are the only line data allowed in customer preview.
- **UI action:** “Xem trước báo giá” loads the saved quotation; “Tạo liên kết duyệt cho khách” is a separate, explicit action. Existing link generation remains the approval transition and keeps existing RBAC, actor, tenant, project, expiry, token, and audit behavior.
- **Contracts:** Map `GET /api/interior/quotations/:id/preview` to the existing `interior:contract:read` permission in `server-context.ts`. Add an authenticated, read-only Product RPC `interior_read_quotation_client_preview(UUID)` that enforces active tenant, actor, and the existing route's `interior:contract:read` project permission. It returns a safe projection of quote identity/version/status, commercial terms/totals, and ordered snapshot lines. No internal financial fields. Add a scoped no-store GET endpoint using `resolveInteriorContext`; use Next.js 16 async route params where a dynamic segment is used.
- **Reissue:** Reuse the existing customer approval service/API. Its existing status contract permits draft/sent/negotiating quotations, and the current approval persistence supersedes an earlier pending request for the same subject. Show the invalidation warning before reissue, and show the new token only once. Accepted/rejected quotations do not offer link creation.
- **Delivery:** No email/SMS provider, background send, new delivery state, or claim of delivery. The link is manually shared outside Bella. If the token is lost after the modal closes, create a replacement link; do not recover or expose an old token.
- **Isolation:** Keep direct client table access closed; the RPC is executable by authenticated actors only and retains tenant/project authorization. Do not add service-role or broad table grants, storage, or another source of quotation truth.
- **Migration:** One additive SQL function only; no table/column/index changes. Preserve existing RPC and quotation transition semantics. Migration apply to Production is a separate release action, not part of source implementation.

## Tasks & Acceptance

- [x] **Database / RPC** — Add `supabase/migrations/20261209000511_interior_quotation_customer_preview_rpc.sql` with only `interior_read_quotation_client_preview(UUID)`. Given an authenticated actor, when they request a quote, then the RPC returns its persisted customer-visible snapshot only after active tenant and project-scoped commercial read checks; a foreign or unauthorized quote returns no data/denies access. The output contains no COGS, markup, margin, or cost breakdown fields.
- [x] **Domain / repository** — Add the customer-preview DTO in `src/products/bella-interior/domain/commercial-costing/quotation.types.ts`; expose a tenant-scoped read in `src/products/bella-interior/repositories/interior-repository.interface.ts`, implemented by `supabase.repository.ts` and `in-memory.repository.ts`. Given a quote, when read, then the returned items come from that quote's immutable line snapshot and include only customer-safe fields.
- [x] **API** — Add `src/app/api/interior/quotations/[quotationId]/preview/route.ts`. Given a valid authenticated Interior context, when preview is requested, then the endpoint uses the repository/RPC, enforces tenant/project authorization, returns `no-store`, and never exposes internal costing. Missing or project-mismatched quotes return not-found; denied access fails closed.
- [x] **Modal preview** — Update `src/app/dashboard/interior/contracts/commercial-workflow-modal.tsx` to open a distinct preview from each saved quotation. Given a saved quote, when the user opens preview, then displayed line items, payment terms and totals match that quote snapshot and are clearly separate from link creation. Show loading/error states and localized quotation statuses.
- [x] **Link creation / reissue** — In the same modal, allow explicit link creation only through the existing approval endpoint and permission for statuses accepted by the current service. Given a draft quote, when the user confirms from preview, then a customer approval URL is displayed with Copy/Open controls and a message that no email was sent. Given a sent/negotiating quote, when reissue is chosen, then a confirmation warns that any existing pending request will be superseded; after confirmation the existing service replaces it, the preview preserves the persisted negotiating status, the server-provided expiry is displayed, and the new token is displayed once. A draft changes to sent_to_client when the request is created. Accepted/rejected states cannot create a link.
- [x] **Preservation** — Keep BOQ calculations, discount/VAT terms, contract creation, approval decisions, role checks, and unrelated workflows unchanged. No email/SMS provider, delivery tracking field, new table, broad grant, or Production migration apply.

## Verification and release boundary

Inspect the focused RPC/API/UI diff and run `git diff --check`. Do not claim the Production RPC exists until its migration has been applied and verified there. No commit, push, PR, merge, or deploy is included in this spec. Any follow-up release must retain the repo's migration and CI requirements.
