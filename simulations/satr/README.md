# SATR Simulation

Runs the Social & Advertising Terms Review module against six fixtures and models illustrative financial exposure with the six-scenario addendum. Zero npm dependencies; the original TypeScript driver/test are adapted to `.mjs` and Node's built-in test runner because this repo has no TypeScript or Vitest toolchain.

## Scenarios
- SIM-A-clear — negotiated deal, clean terms
- SIM-B-vague — regional boilerplate, multiple red flags
- SIM-C-none — regional bout agreement, no social terms (module inactive)
- SIM-D-predatory-before — extraction-style deal as signed
- SIM-D-predatory-after — same deal after suggested counters
- SIM-E-amateur-none — amateur bout, one weak trigger (module inactive)

## Files
- `contracts/*.txt` — the six contract fixtures
- `expected/*.expected.json` — expected activation, grades, exposure ranges, recoverable ranges and purse multiples
- `financial_model.json` — illustrative defaults and per-scenario overrides (same file as `modules/satr/financial_model.json`)
- `out/` — generated reports and `summary.txt` (gitignored)

## Run
```sh
node simulations/satr/run.mjs
```

This prints one summary line per scenario and writes `out/<SIM-id>.report.json` (the existing 14-category `ptl-legal-review-all-v1` report shape plus `module_active`, `satr`, `satr_section`, `financial_impact`, `financial_disclaimer`, and a canonical `report_hash`).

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
- Only `Red` and `Negotiable` SATR terms generate quantified line items; `Standard` terms do not.
- `SM-07`, `SM-08`, `SM-11`, `SM-12` are listed as unquantified (zero dollar value).
- `SM-01` is never valued separately; posting exposure is carried once under `SM-02`.
- `recoverable_*` uses the model's 70% / 90% fractions applied to Red-term exposure only. Negotiable terms contribute high-side residual exposure with `$0` low and `$0` recoverable.
- Every generated report includes: `Illustrative exposure model; not legal advice or a valuation. Assumptions in appendix.`
- The calibration factors and effective assumptions are printed in `financial_impact.assumptions` and `financial_impact.line_items`; the model label is `Illustrative model — not verified market rates`.

## Disclosure
This is an illustrative screening model, not legal advice, a valuation, or verified market data. It does not predict a tribunal, insurer, or counterparty outcome.
