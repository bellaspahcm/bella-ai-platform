# Interior source posting rules and evidence

Authority: on 2026-12-06 the owner chose customer advances tracked separately and recognition only upon qualifying acceptance; explicitly approved the narrow API/RPC proposal. Scope is existing legacy Accounting, not frozen Finance F1. Product orchestration consumes accounting owner RPCs. No client ledger access or policy rewrite.

| Rule | Evidence and applicability | Posting | Verification |
| --- | --- | --- | --- |
| Customer payment/advance | TT133/2016/TT-BTC effective 2017-01-01; TT99/2025/TT-BTC effective 2026-01-01, Appendix II account 131 section 3.5. Official MOF explanation confirms buyer advances before service delivery belong on the credit of 131, not 3387. | Cash 1111 or bank 1121 debit, customer balance 131 credit. Supports these two persisted payment methods only. | Common treatment verified; tenant-specific expanded regime/tax filing compliance is not certified. |
| Fully accepted Interior service | TT133 account 511 and TT99 Appendix II account 131 construction/service recognition on reliable customer-confirmed completed work. User policy restricts this implementation to fully signed final settlement. | 131 debit gross; 5113 credit approved quotation net; 3331 credit stored quotation VAT. No guessed VAT percent, no partial recognition, no unsupported addendum tax allocation. | Requires signed contract, completed accepted dossier, persisted customer signature evidence, verified QC/clean inspection, exact quote/contract/settlement totals. |
| Historical seed reclassification | Same buyer-advance rule; owner explicitly authorized adjustment with audit, not editing posted lines. | 5113 debit / 131 credit for exact legacy cash receipt. Cash unchanged. Separate full acceptance journal then recognizes net service and VAT only when eligible. | Only exact two-line legacy cash/revenue journals; mismatches require review. |

Official sources inspected on 2026-12-06:

- [MOF explanation published by the Government portal](https://chinhsachonline.chinhphu.vn/khoan-hoc-phi-thu-truoc-hach-toan-the-nao-23200.htm), answer paragraphs on buyer advances and account 131.
- [TT99 official publication](https://congbao.chinhphu.vn/van-ban/thong-tu-so-99-2025-tt-btc-46529/59634.htm); official indexed PDF pages 70-71 for account 131, sections 3.5 and construction receipts/recognition.
- [TT99 account 511 official indexed PDF](https://congbao.chinhphu.vn/tai-ve-van-ban-so-99-2025-tt-btc-46529-59646?format=pdf#page=27), service and customer-confirmed completed construction work.
- [TT133 official indexed PDF](https://congbao.chinhphu.vn/tai-ve-van-ban-so-133-2016-tt-btc-21048-15522?format=pdf#page=65), customer-confirmed construction revenue; issue/effective date verified on official publication.

Accounting periods, active tenant accounts, balance, immutable source request and transactional audit are enforced by the owning posting RPC. It reuses existing ensure_open_period behavior, rejects CLOSED and LOCKED periods, never sets a period bypass. Same source with changed payload fails. Invalid tax/acceptance/source evidence remains a visible issue and is not silently substituted with zero.

Architecture gate: PASS for the explicitly approved bounded owning API/RPC extension and Product-local orchestration. Ownership remains Accounting for journals, Interior for receipts/contracts/acceptance. Additive migrations only; no protected Kernel artifacts modified. Database worker runs after source COMMIT, is not client-callable and cannot authorize arbitrary client amounts/tenant IDs. Existing source receipts and signature workflows are preserved.
