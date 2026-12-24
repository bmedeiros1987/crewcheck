# Financial reference and credit periods

This increment is a projection and navigation adapter, not a new salary engine or a paid-roster decision. Existing canonical monetary components and unknown/explicit-zero handling remain authoritative.

The configured product reference is TAM/LATAM Brasil cabin. It is identified as a **system calculation default**, not an employment confirmation or a saved personal declaration. Unknown rank does not use the legacy cabin fallback. Incompatible carrier metadata excludes the default; compatible roster metadata does not prove employment. An existing owner declaration is assessed for every day of the production month. Expiry, revocation, incompatible role, unreadable records and stale identity cannot silently revive a system default.

The default connects period metadata, documentary reference inspection and the enterprise allowance forecast for the configured LATAM cabin profile. It never silently adopts a floor as a personal base or writes a journal. Missing owner declaration can use this explicitly labelled product reference; unreadable, invalid, revoked or expired owner records cannot be bypassed. Unknown roles and incompatible operators remain pending. Personal reviewed rates and explicit zeros keep their existing precedence. ACT applicability and enterprise allowance reference adoption remain distinct from this salary navigation adapter.

Production M uses the existing ACT variable cycle: tariff/folha M+1 and expected credit M+2. Fixed-month M+1 follows the company guidance provided by the user, separately identified from the ACT variable clause. October production therefore maps to November tariff/fixed-month sources and expected December credit. This mapping does not establish a bank date or receipt. The existing reviewed owner cycle takes precedence. Weekly allowances keep their own independent calendar.

The existing historical roster reader supplies available month metadata. Opening a payment requests the production and fixed months by read-only history lookup. No roster activation, replacement, source saving, planned/executed revision merging, or new persistence is performed. Existing latest-publication/conflict and account/session fences remain in force.

The ACT source in `client/public/legal/ACT-Comissarios-2025-2027.pdf` has SHA-256 `79d568813993a0d9f84c7adb915cebe4aa548655b7087fcb4efa50f2d4360628`. Independent comparison verified the extracted text against the user-supplied original (different PDF encoding). The implementer did not read original Library pixels after its transfer failed. Public source: https://aeronautas.org.br/wp-content/uploads/2025/12/20251208-ACT-Aeronautas-Comissarios-25-27_v9-site.pdf . Specific monetary notes, rather than the inconsistent generic index-period wording, support the existing one-time 2.09% adjustment. No new adjustment is introduced here.

Floors include CO and are references, not observed individual fixed pay. Unknown experience stage shows both references and adds neither to the salary subtotal. Printed amounts, exact internal precision and displayed cents remain separate. The five variable defaults already exist in `cabinSalaryRateReference.ts`; this increment does not index them again. November2026 production needs December2026 tariffs, which are now an identified estimate (see below). October keeps its own tariff month and is not recalculated.

The existing local PDF importer remains the personal-calibration path: PDF.js extraction, per-page provenance, candidate/conflict review, explicit owner/competence confirmation, printed base and individually reviewed deduction groups. Prior-month amounts do not automatically configure later months. No real statement, source text, identity or document is a public fixture. This increment does not claim exhaustive category inventory, integral gross/net, remunerable corporate KM, corporate night classification or actual payment.

## Optional collective learning: contract only, no transmission

Personal calculation and local import must work without participation. No upload endpoint, central record, telemetry payload, extra access, provider or opt-in is activated by this increment. The previously held consent-host work is not activated.

Before any future transmission: specify destination/controller and purpose; identify the smallest necessary fields; present a separate unchecked consent with the exact reviewed payload; define revocation, deletion and a retention deadline; validate deduplication and account isolation. PDFs, raw text, names, CPF, IDs, routes, exact dates and unneeded rubric/amount combinations must not be sent by default. Merely removing names does not make a payroll anonymous: rare rubrics, dates and amounts can reidentify. A deidentification threat model and retention/deletion implementation are release gates, not optional tooltip text. No consent or irreversible anonymity is presumed here.

## Allowance occurrence reconciliation

The private import preview counts individually dated occurrences by rubric, page and line, compares their integer-cent sum against the single deposit already validated by the existing payment-date parser, and blocks reviewed application on mismatch/conflict. A repeated footer does not create a second payment. Historical advance rows outside the work period do not become current tariff observations. Coffee and taxi remain distinct even on the same date/flight/amount. Undated or unsupported layouts stay unconfirmed; absence never certifies zero. The two numerical structural fixtures use entirely fictitious identities/dates and independently corroborated enterprise units; they are not copies of personal statements. The administrative reference remains independently sourced and bounded; September/October statements are not asserted to establish all January–November validity. International floors are not promoted to enterprise tariffs and overnight admission is retained.

## Reproduced checkpoint and page continuity

The original e7b12c27 checkpoint is preserved in its original branch plus a local patch/bundle. Its code effects and historical logs were readable, but operational authorship could not be established from permitted evidence. The inspected four-file delta was reapplied on known checkpoint748c7a40 in a separate local worktree/branch, yielding8d13f09b with exactly the same tree696d45eb. New runs and revisions are attributed to this reproduced branch; historical log filenames do not substitute for new execution proof. No original branch or source data was discarded.

Ambiguous/historical section state survives page boundaries. Report/period headers alone cannot clear it. Dates do not inherit across pages. After ambiguity/history, only a current-period dated structured occurrence (flight identifier and route) can resume occurrence evidence; unsupported layouts require review rather than a guessed date. Ambiguous monetary rows cause conflict and block importer confirmation, even if a scalar sum happens to match. Bare historical units and totals cannot become current tariffs. Legitimate current dated continuation retains physical page/line/origin and equal coffee/taxi as distinct rubrics. The existing prior owner record remains unchanged until a valid explicit review is confirmed.

A line total or quantity is not a unit tariff. Quantity markers, unsupported numeric prefixes, unit/subtotal columns or ambiguous multiple monetary fields fail closed; the importer does not divide an extended amount or guess quantity. ISO dates are excluded from quantity-prefix checks. A coincident deposit/line sum cannot override this conflict or authorize saving. Valid unit observations and the previous reviewed record remain distinct from unsupported source rows.

Supported unit lines use an optional ISO date/flight/route prefix, one or more explicit rubric–BRL-price pairs and known separators only. The extractor validates all residual tokens before, between and after those pairs. Unknown trailing numeric columns cannot become unit prices; equal coffee/taxi pairs on one line remain separate. Richer quantity/unit/subtotal layouts require a separately proved layout contract rather than a blacklist, guessed division or first/last-price choice.

## December 2026 estimate

At the user's request (2026-12-24), values from 2026-12-01 use the INPC of 4.89% (December 2025 to November 2026) and are shown as estimates. They are not LATAM's payroll table, which has not been checked.

- Domestic allowance: the BRL109.44 November reference × 1.0489 = BRL114.79; breakfast BRL28.70. Taxi stays pending because the ACT has no adjustment rule for it.
- Mexico (USD23.00) and England (GBP24.00) keep their printed amounts from 2026-12-01 as minimum references. The earlier period stays unresolved.
- Cabin and pilot KM, reserve and standby: printed amount × 1.0209 × 1.0489, once each, without intermediate rounding, for rate months 2026-12 to 2027-11. Production of November 2026 is therefore the first one affected.
- Pilot rate months before 2026-12 still use the printed amounts, without the 2.09% adjustment. Changing them would alter past months and needs a separate decision.
- Salary floors use the same two factors and remain references, never an individual salary.

Reviewed statements and manual values, including zero, keep precedence and are never indexed or marked as estimates. Nothing is carried past 2027-11-30. When LATAM's table is available, replace the estimate instead of applying another index to it.
