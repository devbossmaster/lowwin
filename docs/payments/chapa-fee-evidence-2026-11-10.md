# Chapa Direct verification amount evidence

## Observed production mismatch

The supplied production diagnostic for checkout `a5822778-3f77-42c4-95a9-3dee2ddffb07` showed a saved Direct V2 principal of 100 cents (ETB 1.00). Chapa's private verification returned `SUCCESS`, the matching merchant and Chapa references, ETB currency, live mode, and matching metadata, but reported `amount: 103` and `service_fee: 3`. Lowwin compared 103 cents directly with the saved 100-cent principal and moved the otherwise matching checkout to `NEEDS_REVIEW / EVIDENCE_MISMATCH`.

This is evidence from the user-provided production output. No live Chapa request or production database change was made during this fix. Chapa's V2 docs describe `amount` and `service_fee` as separate integer-cent fields; the exact amount-plus-fee shape here is an observed response and is not assumed to apply to every payment method or flow.

## Verification rule

For current V2 **Direct** charges only, private verification may match either:

- the exact saved principal; or
- the saved principal plus the positive `service_fee` returned in the same verified response.

All existing checks for successful provider status, merchant reference, currency, exact Chapa reference binding, mode, and current Direct authorization binding remain required. A missing fee, unrelated amount delta, zero/negative fee delta, or fee-inclusive amount on Inline, Hosted, or legacy flows does not pass this rule.

On success, Lowwin credits only the immutable principal saved on the checkout (100 cents / ETB 1.00 in the reported case). The separately reported provider service fee is recorded independently and is never credited to the wallet or used to increase bid value. Idempotent receipt processing and the existing lease fencing continue to prevent duplicate fulfillment.

## Validation

`tests/chapa-fee-evidence.test.ts` covers exact-principal matching, the exact reported-fee sum, rejection of mismatched deltas, and leaving other flow types strict. Its isolated PostgreSQL cases also assert that the original principal is credited exactly once. `tests/chapa-direct-batch.test.ts` covers fulfillment of a bid batch from its original principal.

Integration cases require disposable loopback PostgreSQL databases ending in `_test`; they never target production. No production command or live checkout mutation is part of this change.
