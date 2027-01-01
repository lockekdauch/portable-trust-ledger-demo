# SATR Simulation

Runs the Social & Advertising Terms Review module against seven fixtures and models illustrative financial exposure with the scenario addendum. Zero npm dependencies; the original TypeScript driver/test are adapted to `.mjs` and Node's built-in test runner because this repo has no TypeScript or Vitest toolchain.

## Scenarios
- SIM-A-clear — negotiated deal, clean terms
- SIM-B-vague — regional boilerplate, multiple red flags
- SIM-C-none — regional bout agreement, no social terms (module inactive)
- SIM-D-predatory-before — extraction-style deal as signed
- SIM-D-predatory-after — same deal after suggested counters
- SIM-E-amateur-none — amateur bout, one weak trigger (module inactive)
- SIM-F-open-ended-exclusivity — open-ended exclusivity with no stated duration or fee (`SM-06` Negotiable, not a mitigation)

## Files
- `contracts/*.txt` — the seven contract fixtures
- `expected/*.expected.json` — expected activation, grades, exposure ranges, recoverable ranges and purse multiples
- `financial_model.json` — illustrative defaults and per-scenario overrides (same file as `modules/satr/financial_model.json`)
- `out/` — generated reports and `summary.txt` (gitignored)

## Run
```sh
node simulations/satr/run.mjs
```

This prints one summary line per scenario and writes `out/<SIM-id>.report.json` (the existing 14-category `ptl-legal-review-all-v1` report shape plus `module_active`, `satr`, `satr_section`, and a canonical `report_hash`; active reports also append `financial_impact` and `financial_disclaimer`).

## Verify
```sh
npm test
```
or just the simulation suite:
```sh
node --test test/satr-simulation.test.mjs
```

## Model notes
- Inactive scenarios (`SIM-C-none`, `SIM-E-amateur-none`) return `$0` exposure, empty `line_items`, and `satr_section: null`.
- Inactive scenarios omit `financial_impact`, matching the live report path.
- Only `Red` and `Negotiable` SATR terms generate quantified line items; `Standard` terms do not.
- `SM-07`, `SM-08`, `SM-11`, `SM-12` are listed as unquantified (zero dollar value).
- `SM-01` is never valued separately; posting exposure is carried once under `SM-02`.
- `recoverable_*` uses the model's 70% / 90% fractions applied to Red-term exposure only. Negotiable terms contribute high-side residual exposure with `$0` low and `$0` recoverable.
- Every active report includes: `Illustrative exposure model; not legal advice or a valuation. Assumptions in appendix.` Inactive reports omit `financial_impact` and its disclaimer.
- The calibration factors and effective assumptions are printed in `financial_impact.assumptions` and `financial_impact.line_items`; the model label comes from `financial_model.json`.

## Disclosure
This is an illustrative screening model, not legal advice, a valuation, or market data. It does not predict a tribunal, insurer, or counterparty outcome.
