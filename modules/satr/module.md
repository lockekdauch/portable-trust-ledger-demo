# SATR — Social & Advertising Terms Review

## Role
A gated module inside the PTL contract check. Not a separate product.

## Activation
Run only if the agreement text matches at least one `activation.any_of`
phrase AND at least `activation.min_terms_found` terms are detected.
If not activated, omit the SATR section from the report entirely.

## Detection (deterministic, rules first)
1. For each term, scan for any `triggers` phrase (case-insensitive) inside a
   clause window.
2. If a `red_triggers` phrase also matches in the same clause window,
   grade = Red.
3. Else if the clause matches a `standard_triggers` phrase in the same
   clause window (the machine-readable form of the `standard` semantics),
   grade = Standard.
4. Else grade = Negotiable.
5. No match = found=false, grade=N/A. Do not infer.

`standard_triggers` is an additive machine-readable field on each term in
`terms.json`; the supplied human-readable `standard`, `negotiable`, and
`red_flag` language is unchanged. Matching lowercases text, normalises
`licence` to `license`, collapses whitespace, and checks phrase starts on a
word boundary so stems such as `assign` cover `assignment` without matching
inside unrelated words.

### Mitigation and variant rules
Mitigation is categorical, lives in `terms.json` (`mitigable_red_triggers`,
`mitigation_triggers`, `mitigation_max_days`, `red_requires_duration`), and is
evaluated only inside the same clause window — a scope marker or fee in the
preamble or another clause never downgrades a red flag.

- `SM-03`: a lone `worldwide` red touchpoint is graded `Negotiable` instead
  of `Red` when the same window also has a scope limit (`non-exclusive`,
  `non-sublicensable`, `no sublicensing`) **or** a stated duration at or
  below the 365-day cap (`mitigation_max_days`). Other red triggers
  (`perpetual`, `in perpetuity`, `sublicense`, `sublicensable`,
  `sublicensing`, `assign`, `any purpose`) are non-mitigable and stay `Red`;
  negated forms such as `non-sublicensable` do not count as red triggers.
- `SM-06`: `any competing` requires a stated duration (`red_requires_duration`).
  It is graded `Negotiable` when the same window states a duration at or
  below the 60-day cap **and** carries a fee marker (`reciprocal fee` or
  `exclusivity fee`). An open-ended clause with no stated duration is also
  `Negotiable`, never `Standard`, but is **not** presented as a mitigation:
  - no duration and no fee marker → note `Duration not specified — require a cap and fee.`
  - no duration with a fee marker → note `Duration not specified; fee present — require a cap.`
  A duration above the 60-day cap (for example 90 days or 12 months) with a
  fee, a short duration without a fee, or a fee in another window stays `Red`.
- `SM-02` treats `without additional compensation` as the same red family as
  `no additional compensation`.
- `SM-04` detects `fighter-generated content` / `all content` ownership
  language; `SM-05` grades single-category limits (`category only`) and
  listed/identified/approved schedules as `Standard`, and broader reserved
  category language as `Negotiable`.

## Output
Append a `social_advertising` section to the existing report when activated:

    {
      "social_advertising": [
        { "term_id", "term_name", "found", "extracted_text", "grade", "favors",
          "severity", "note", "suggested_counter" }
      ],
      "social_advertising_disclaimer": "Screening aid only — not legal advice.",
      "financial_impact": {
        "contract_id": "default",
        "exposure_low": 0,
        "exposure_high": 0,
        "recoverable_low": 0,
        "recoverable_high": 0,
        "purse_multiple_low": 0,
        "purse_multiple_high": 0,
        "line_items": [],
        "one_liner": "…",
        "model_label": "Illustrative model",
        "disclaimer": "Illustrative exposure model; not legal advice or a valuation. Assumptions in appendix.",
        "assumptions": { }
      }
    }

One row per term in `terms.json`, in library order, including `found: false`
/ `grade: "N/A"` rows. `extracted_text` is the relevant sentence from the
matched clause window (clipped to 500 characters). The existing 14-category
Legal Diff report is not changed; when SATR is inactive these keys are absent
and the report is byte-identical. The existing `disclaimer` stays unchanged.
Same timestamped PDF, same hash/report format, and the same hash chain when
enabled (the report hash covers the added keys).

## Financial layer (illustrative)
`financial.mjs` loads `financial_model.json` (defaults + scenario overrides
keyed by `contract_id`) and exports `computeFinancialImpact(detected, ctx)`.
When active, the report also gets `financial_impact`:

- `SM-02` direct unpaid posting (SM-01 is never valued separately; no
  double-count between SM-01 and SM-02).
- `SM-03` / `SM-04` licence and content value over
  `horizon_low_years` / `horizon_high_years` (defaults 3 / 10 years).
- `SM-05` blocked sponsor categories over the horizon.
- `SM-06` foregone appearance fees over the horizon.
- `SM-09` purse at risk (`purse_usd * withheld_pay_probability`, one-time).
- `SM-10` surviving obligations (`licence + content` after year one).
- `SM-07`, `SM-08`, `SM-11`, `SM-12` are listed as `quantified: false` with
  `$0` value — unquantified review/negotiation items.
- `Standard` terms produce no exposure line item. `Red` terms use the full
  low/high range; `Negotiable` terms are high-side residual exposure only
  (`$0` low, `$0` recoverable).
- `recoverable_*` applies `recoverable_fraction_low` / `_high` (0.7 / 0.9)
  to Red-term exposure only.
- Inactive module (or empty detected rows / `ctx.active === false`) returns
  `$0` exposure, `$0` recoverable, `$0` purse multiple, and empty
  `line_items`.
- Every result carries `currency: "USD"` (and every line item does too) and
  the disclaimer: `Illustrative exposure model; not legal advice or a
  valuation. Assumptions in appendix.` The `assumptions` block on every
  result is the appendix: effective model rates, horizon, recoverability
  fractions, currency, and mechanism calibration factors.
- Contracts whose `contract_id` is not listed under `scenarios` fall back to
  `defaults`; no fixture override leaks into unrelated contracts.
- The mechanism calibration factors are illustrative overlays declared in
  `financial.mjs` (`FINANCIAL_FACTORS`) and echoed in `assumptions` in every
  result; they are illustrative market assumptions.

### Display framing and labels
`AOC_HEADER` and `AOC_FOOTER` live in `loader.mjs` and are rendered as
display-only chrome on every report view (Simple, Advanced, and the PDF top /
bottom). They are not added to report JSON keys or hashes. In rendered UI and
PDF output only, the illustrative financial section is labelled
`EXTRACTION EXPOSURE (ILLUSTRATIVE, USD)`, with `recoverable via suggested
counters` and `Extraction multiple = exposure / purse`; JSON keys stay
`financial_impact`, `exposure_low`, `exposure_high`, `purse_multiple_low`, and
`purse_multiple_high`.

`modules/report.mjs` (`buildReport`) is a simulation-only builder over the
existing `ptl-legal-review-all-v1` aggregate format. It appends the
simulation/SATR blocks and a canonical `report_hash` (SHA-256 of canonical
JSON with the hash field omitted, using the existing `hashReviewReport`
pipeline). The live browser/server report path does not import it; an
inactive live report remains byte-identical to pre-SATR output and never
receives a `financial_impact: null` placeholder. Simulation inactive reports
also omit `financial_impact` and `financial_disclaimer`, matching the live
shape.

The six-scenario fixture set (`simulations/satr/`) exercises activation,
grading, exposure ranges, unquantified terms, the inactive edge case, and
the before/after negotiation delta.

Red-trigger matching ignores a plain negation immediately before a
negation-sensitive red word ("no credentials", "not be assigned", "shall not
remain") because that language describes the opposite of the red flag.
Library red phrases that intentionally begin with a negation ("no limit",
"no compensation", "without notice") remain Red.

In this repository the pure modules live under `modules/satr/` as `.mjs`
(no TypeScript build is available with zero dependencies). `loader.mjs`
loads and validates `terms.json` for Node and the browser; the server
exposes the directory read-only under `/modules/satr/`.

## Guardrails
- Screening aid only, not legal advice. Keep the disclaimer.
- Financial exposure is an illustrative range, not a valuation; keep the
  financial disclaimer and assumptions appendix on every generated report.
- Grade only against terms.json. Do not freestyle legal opinions.
- Do not grade terms that are not present.
- Optional LLM assist may refine `note` only; grade stays rule-derived.
  No LLM assist is wired into this implementation; all notes are
  deterministic.
