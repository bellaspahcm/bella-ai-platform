---
title: 'Ảnh vật tư thực tế trên Cloudflare R2'
type: 'feature'
created: '2026-11-30'
status: 'in-review'
baseline_commit: 'dfac422d5912f16c96f2ae8312a847c16c3fc1fd'
context:
  - '{project-root}/AGENTS.md'
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** Trang Vật liệu hiển thị ảnh mẫu cố định; form thêm và Excel không lưu ảnh lên cloud. DB Production chưa có trường ảnh trong `interior_design_material_specs`.

**Approach:** Cho chọn ảnh thật khi thêm vật tư và cập nhật ảnh trong chi tiết vật tư đã lưu. Server xác thực rồi tải ảnh lên R2 riêng tư, lưu object key theo vật tư; đọc ảnh qua API có kiểm tra quyền. Tải lại trang hoặc đổi thiết bị vẫn đọc cùng dữ liệu DB.

## Boundaries & Constraints

**Always:** Một ảnh đại diện/vật tư, JPEG/PNG/WebP tối đa 4 MB; kiểm tra kích thước, định dạng thực trên server. Tenant lấy từ session; dự án và revision phải thuộc tenant, quyền thiết kế hiện hữu được áp dụng trước upload/read/update. Object key do server tạo, không nhận bucket hoặc key tùy ý từ client. Giữ quy trình khóa/duyệt revision, quyền nghiệp vụ và theme. Chỉ thông báo thành công khi R2 và DB xác nhận; lỗi giữ form và cho thử lại.

**Ask First:** Thay đổi quyền hay quy trình phê duyệt; dùng ảnh dự án công khai; thay đổi lớp Platform/Kernel; mở rộng sang tài liệu thiết kế hoặc nhật ký công trình. Nếu thiếu quyền quản trị Cloudflare/Vercel, yêu cầu đúng quyền cần thiết, tiếp tục phần độc lập.

**Never:** Lưu base64 trong DB/localStorage; gửi secret R2 ra trình duyệt; dùng URL mẫu làm ảnh của vật tư thật; ghi đè ảnh cũ trước khi ảnh thay thế lưu thành công; mở lại API upload tài liệu đang bị khóa.

## I/O & Edge-Case Matrix

| Tình huống | Đầu vào/trạng thái | Kết quả | Xử lý lỗi |
|---|---|---|---|
| Thêm vật tư có ảnh | Form hợp lệ, ảnh hợp lệ | Lưu vật tư và object key; thẻ hiển thị ảnh thật | Bảo toàn form nếu lưu thất bại |
| Thay ảnh | Vật tư thật có quyền cập nhật | Ảnh mới hiện sau xác nhận DB | Giữ ảnh cũ khi lỗi |
| Không có ảnh | Bản ghi cũ hoặc Excel | Hiện “Chưa có ảnh”; có thao tác bổ sung | Không tự gán ảnh mẫu |
| File giả/quá lớn | SVG, executable, MIME giả, >4 MB | Từ chối trước ghi R2 | Thông báo định dạng/kích thước |
| Scope sai | Sai tenant/dự án/revision hoặc hết phiên | Không upload hoặc cấp ảnh | 401/403/404; không lộ object |
| Hạ tầng lỗi | R2 thiếu cấu hình, DB/R2 lỗi | Không báo lưu thành công | Thử lại; dọn object mới nếu DB thất bại |

</frozen-after-approval>

## Code Map

- `src/app/dashboard/interior/materials/page.tsx`: form, thẻ/chi tiết, Excel, cache mẫu.
- `src/app/api/interior/materials/route.ts`: đọc/ghi vật tư; hiện gán DEFAULT_IMAGES, bỏ qua một số lỗi ghi.
- `src/products/bella-interior/lib/r2-storage.ts`: SigV4 hiện có dành cho public bucket; không đổi hành vi caller cũ.
- `src/app/api/interior/upload/route.ts`: upload tài liệu bị vô hiệu do yêu cầu private storage; giữ nguyên.
- `src/products/bella-interior/lib/server-context.ts`: nguồn actor/tenant và permission hiện hữu.
- `supabase/migrations/`: bổ sung lưu object key; RLS hiện hữu của material specs/revision là ranh giới dữ liệu.

## Tasks & Acceptance

**Execution:**
- [x] Tạo branch sạch từ main mới nhất trong checkout hiện tại sau khi duyệt; giữ lịch sử phần sản xuất đã hoàn tất.
- [x] `supabase/migrations/` — tạo migration bằng CLI, thêm trường nullable `image_object_key` tương thích bản ghi cũ; không backfill ảnh mẫu; kiểm tra guard revision trước triển khai.
- [x] `src/products/bella-interior/lib/material-image-storage.ts` — bổ sung storage riêng cho ảnh: cấu hình private bucket tường minh, upload/read/delete object thuộc scope; dùng cơ chế ký S3 được hỗ trợ.
- [x] `src/app/api/interior/materials/[id]/image/route.ts` — POST ảnh và GET nội dung sau kiểm tra session, record, revision, permission; không cache ảnh dùng chung, không nhận key tùy ý.
- [x] `src/app/api/interior/materials/route.ts` — trả ID thật và URL API ảnh, kiểm tra lỗi persistence; bỏ ảnh mặc định. Không fallback sang dự án khác khi scope truyền vào không hợp lệ.
- [x] `src/app/dashboard/interior/materials/page.tsx` — chọn/xem trước ảnh, trạng thái upload và retry; thêm vật tư trước rồi gắn ảnh bằng ID thật; sửa cache để không trộn mẫu hay bản ghi dự án khác. Excel tạo vật tư không ảnh và cho bổ sung ở chi tiết.
- [x] `.env.example` và cấu hình triển khai — khai báo private bucket riêng, xác minh public access tắt; kiểm tra quyền credentials hiện có. Không dùng lại public bucket bằng cách chỉ đổi prefix.
- [x] `src/products/bella-interior/__tests__/material-images*.test.ts*` — kiểm tra file, scope, quyền, DB/R2 lỗi, thay ảnh và refresh.

**Acceptance Criteria:**
- Given vật tư vừa tạo, when chọn ảnh và lưu thành công rồi tải lại, then ảnh tải từ R2 gắn đúng ID vật tư qua DB.
- Given vật tư thiếu ảnh, when mở thẻ/chi tiết, then thấy trạng thái thiếu ảnh và thao tác bổ sung.
- Given user không có quyền dự án, when truy cập endpoint ảnh, then không nhận hoặc thay đổi được ảnh.
- Given revision đang khóa, when cập nhật ảnh, then tuân thủ guard hiện hữu; không tự mở khóa hoặc sửa trạng thái duyệt.

## Design Notes / Change Map

Phân loại: EXISTING_CAPABILITY_REUSE + BACKEND_EXTENSION + CONTRACT_OR_SCHEMA_CHANGE. Owner: Bella Interior material spec. Canonical truth: DB giữ liên kết vật tư; R2 giữ binary; UI không sở hữu trạng thái lưu. Migration thêm nullable field, không sửa dữ liệu cũ. Giới hạn quyền thay đổi: Product-local API/UI/storage và migration cộng thêm cho liên kết ảnh. Không tạo OS/engine, không chạm frozen layer. Đã đọc schema Production ngày 2026-11-30: chưa có cột ảnh. Private bucket chưa được xác minh; đây là điều kiện triển khai, không thể coi credentials public hiện có là bằng chứng private storage.

## Verification

- Targeted Jest, changed-file ESLint, TypeScript, architecture guard và CI theo scope phải pass.
- Kiểm tra thực tế ảnh upload → object R2 → DB readback → refresh UI; từ chối truy cập không quyền. Bất kỳ dữ liệu kiểm chứng Production nào phải là bản ghi được phép, không tự tạo dữ liệu nghiệp vụ để giả lập.
- Kiểm tra cấu hình bucket bằng quyền quản trị phù hợp; link ảnh không được tải ẩn danh. Rollback ứng dụng giữ cột nullable và ảnh đã lưu; không tự xóa dữ liệu cloud.
- Release theo ủy quyền hiện có: commit/push/PR/CI/main/deploy; không thêm label CI E2E.

## Spec Change Log



## Execution evidence / trạng thái triển khai

- Baseline `dfac422d5912f16c96f2ae8312a847c16c3fc1fd`, branch `codex/interior-material-images-r2`; người dùng duyệt spec ngày 2026-11-30.
- Software Engineer / bmad-quick-dev: subagent triển khai duy nhất sở hữu runtime; Lead sở hữu spec, kiểm chứng hạ tầng, review và release. Security & Reliability / bella-security-reliability: kiểm chứng scope và khóa, dùng cùng task record.
- Main mới nhất đã có chỉnh sửa metadata và bỏ cache dữ liệu mẫu trong trang vật tư; giữ lại các chỉnh sửa đó. API vẫn còn thumbnail mặc định cần thay bằng nguồn ảnh thật.
- Read-only Production: RLS có restrictive tenant isolation và permissions design read/create/update theo project; chưa có trigger material. Toàn bộ 22 revision hiện approved; không tự mở khóa để kiểm thử.
- Cloudflare UI: tạo bucket `bella-interior-materials-private`, thấy `Public Access: Disabled`. Form token mới đã chuẩn bị quyền Object Read & Write chỉ bucket này, chưa submit.
- Credentials R2 local hiện tại trả HTTP401 cho ListBuckets và HeadBucket; không thay khóa dùng chung. Chưa có private credentials hợp lệ; kiểm chứng upload thật và Production activation phụ thuộc bước cấu hình này.
- Vercel browser đang đăng nhập team baphouseshop, không có Bella Production team trong scope switcher. Đối chiếu repo vars cho target: `team_kg7CifjtXEyimzm7HFU5xiYZ` / `prj_Rgncynqz8ptznREGggMxPfjwoikW`. Không sửa project của team khác.
- Tài liệu private access: https://developers.cloudflare.com/r2/buckets/public-buckets/ và https://developers.cloudflare.com/r2/api/s3/presigned-urls/.


### Source preflight 2026-11-30

- Final TypeScript exit0; changed-file ESLint PASS; targeted Jest7 suites/48 tests PASS; diff check PASS.
- Blind/edge/acceptance independent reviews: no remaining P1/P2 after patches. Fixed project-scoped sample lookup, invalid-ID fallthrough, explicit image project scope, bounded parser ordering, conservative R2 cleanup on ambiguous DB commit, and server-confirmed lock UI.
- `image_object_key` migration is prepared locally, not applied to Production yet. Private bucket exists; private credentials and correct Vercel project configuration remain pending. Status stays in-progress; cloud upload→DB→refresh and Production activation NOT_PROVEN.
- Image API requires explicit projectId; persisted parent comparison and existing design permissions/RLS enforce scope. It does not extend the DB resolver contract.
- Legacy repository saveDesignRevision deletes/reinserts material specs without image field; no live app caller found in scoped investigation. Current design approval uses canonical RPC/header update. No legacy repository rewrite in this feature.

### Production migration readback

- Applied via Supabase apply_migration on reviewed Production project lvnvkpyxtuilhrabtlwv; returned success.
- Server-assigned ledger version20261130163547; local migration filename aligned to that actual ledger version, unchanged SQL.
- Readback confirms nullable text image_object_key and trg_interior_guard_material_image. Existing12 materials remain without images; no business rows changed.

### Private R2 connectivity

- User completed creation of the bucket-scoped credential. Saved to ignored local environment without printing credential values; existing shared R2 keys unchanged.
- Real helper probe PASS: normalized2x2 image uploaded and read back byte-identical; unsigned S3 request returned400; exact probe object removed. No business rows created or edited for the probe.
- Automatic review refused access to a Notepad window containing an unrelated document. Resolved with a one-use loopback-only form writing the approved ignored env file; no document read/edit, no credential output. Local bridge stopped after save.
- Production Vercel page confirmed current baphouseshop account lacks target team access (404). Correct hosting login is prepared; Production configuration/activation and actual material-image browser roundtrip remain pending.

### Continuation 2026-12-01

- Local private R2 credentials are configured in ignored .env.local. Prior real R2 helper probe remains valid; no credentials changed since that probe.
- PR640 commit06c1e75bc has no failing/pending checks at refresh (Semgrep OSS neutral from existing configuration). Source/type/lint48-test evidence retained; this follow-up changes only migration filename to match applied ledger and evidence.
- Correct Vercel Production settings URL currently redirects to login; hosting authentication is still required before Production env configuration and deployment. Do not merge/deploy without configured private storage.

### Production configuration / release hold 2026-12-01

- Correct Chrome profile Mommy authenticated as Bella Spa, project bella-spa-erp. User explicitly approved Save at action time. Four variables saved as Secret for Production only: R2_ACCOUNT_ID, R2_PRIVATE_BUCKET_NAME, R2_PRIVATE_ACCESS_KEY_ID, R2_PRIVATE_SECRET_ACCESS_KEY. Readback UI confirmed all four names + Secret + Production. Temporary scoped env import file removed.
- Latest PR CI Migration Gates reports orphan E2E ledger version20261130160829 after Git aligned the identical SQL to Production MCP version20261130163547. Both E2E versions exist; Production only has163547. Schema proof: nullable image_object_key, identical guard md5 39cfb6dd35e0deec877dccc3c1e1acbc and matching trigger definition across both DBs.
- Proposed deletion was strictly the superseded E2E ledger row, guarded by current version/name/marker/function equality. Automatic approval rejected it because the user's environment authority was Production-only. No deletion executed. Requested specific owner approval for E2E ledger repair; no bypass or baseline weakening.
- Failed-job rerun46528409150 was requested before rejection surfaced; it cannot close the known gate until ledger repair is approved. Hold merge/deploy. Existing runtime source unchanged.


### Scoped E2E ledger repair approved / completed

- User explicitly authorized the proposed E2E ledger repair after automatic review held the Production-only authority boundary.
- Executed guarded transaction only on E2E project bmnbqbcdbuklhopfbopv: deleted superseded version20261130160829 after asserting canonical version20261130163547/name/CI marker and guard hash39cfb6dd35e0deec877dccc3c1e1acbc. Readback shows only canonical version remains. No schema or business-row mutation; Production ledger unchanged.
- Production R2 configuration is saved and confirmed. Remaining closure: current-head CI, main integration, protected deployment/health. Real business-photo upload through the Production UI remains NOT_PROVEN because this task does not fabricate or unlock business records for tests.

## Suggested Review Order

- Scope, authorization and bounded image I/O:
  [image/route.ts:30](../src/app/api/interior/materials/[id]/image/route.ts#L30)
- Private R2 normalization and signed storage access:
  [material-image-storage.ts:24](../src/products/bella-interior/lib/material-image-storage.ts#L24)
- Draft serialization and persisted object ownership:
  [image migration:1](../supabase/migrations/20261130163547_interior_material_image_object_key.sql#L1)
- Persisted IDs and explicit project mapping:
  [materials/route.ts:112](../src/app/api/interior/materials/route.ts#L112)
- User upload, replacement and retry:
  [materials/page.tsx:295](../src/app/dashboard/interior/materials/page.tsx#L295)
- Security and failure-path regressions:
  [material-images-route.test.ts:1](../src/products/bella-interior/__tests__/material-images-route.test.ts#L1)
