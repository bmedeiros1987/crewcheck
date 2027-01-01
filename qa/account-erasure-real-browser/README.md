# Integrated release QA — exact current #1546 draft

This draft contains only the original 12 QA paths. Its product is now the
direct remote #1546 commit 1d045d26b16c7cee28246cb662fe7535e7178240, raw tree
2c4d7bfbbe38b19d9ff0b83a2bc9cb0d2b84d664. The existing workflow requires the
exact draft QA head ref and exact parent branch/SHA; two-parent composition
preserves the old QA review head and compares the tree to the product.
The runner fetches that pinned product from the already-fetched local Git
object store and checks raw tree and clean checkout. Canonical preparation
is run once and the expanded product fingerprints are verified.

Historical candidate-account.patch, candidate-commit.txt and
financial-cache-fixture-review.patch are retained as archival evidence only.
They are NOT applied or loaded by this runner: #1546 already contains the
reviewed product and the current cache regression. The archived allowance
browser test is also retained; the runner uses the exact product script,
which preserves the eight synthetic scenarios and rejects baseline exceptions.

Chromium runs with its sandbox enabled. Both original deletion entry flows
run the real handlers against a disposable pinned MySQL image with networking
disabled, private socket, no external fetch, and fictional accounts.
The original 13 checks per screen remain required; additional tests cover
same-email replacement after deletion, an untouched old browser session,
and the generation of the replacement. Actual browser + MySQL evidence
for this exact product is pending CI. No FCM/FX/notification/provider or
deployment step; no claim of universal revocation or real delivery.

## Prior evidence, different immutable product

Old QA commit c77614136ef1f41f3f3e16a072625a3be69b0099 ran product
0c8a333eb0d9baacaf395976f8138d07e31a4d23/tree b60449aea060b32afbfad3afb062f4bc3206ffef.
It passed 13/13 per entry and eight allowance cases, but that is not evidence
for the present product. See original history, including failed #1374 baseline
and old [reviewed run](https://github.com/bmedeiros1987/crewcheck/actions/runs/45308612295/job/138158444191).
A new exact disposable CI run and review are mandatory; mixed-version and
other security lanes remain separate HOLD.
