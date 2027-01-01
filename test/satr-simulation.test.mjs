import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  FINANCIAL_DISCLAIMER,
  FINANCIAL_FACTORS,
  FINANCIAL_MODEL,
  UNQUANTIFIED_TERM_IDS,
  computeFinancialImpact,
  detectTerms,
  loadFinancialModel,
  shouldActivate,
  validateFinancialModel
} from '../modules/satr/index.mjs';
import { buildReport } from '../modules/report.mjs';
import { hashReviewReport } from '../public/js/legal-review.js';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SIM_DIR = path.join(ROOT, 'simulations', 'satr');
const SCENARIOS = [
  'SIM-A-clear',
  'SIM-B-vague',
  'SIM-C-none',
  'SIM-D-predatory-before',
  'SIM-D-predatory-after',
  'SIM-E-amateur-none',
  'SIM-F-open-ended-exclusivity'
];

const fixtures = {};
for (const id of SCENARIOS) {
  fixtures[id] = {
    text: await readFile(path.join(SIM_DIR, 'contracts', `${id}.txt`), 'utf8'),
    expected: JSON.parse(
      await readFile(path.join(SIM_DIR, 'expected', `${id}.expected.json`), 'utf8')
    )
  };
}

const simModel = JSON.parse(await readFile(path.join(SIM_DIR, 'financial_model.json'), 'utf8'));
const moduleModel = JSON.parse(
  await readFile(path.join(ROOT, 'modules', 'satr', 'financial_model.json'), 'utf8')
);

/* -------------------------------------------------------------------------- */
/* Six scenarios: activation, red count, exposure and purse multiple           */
/* -------------------------------------------------------------------------- */

for (const id of SCENARIOS) {
  const { text, expected } = fixtures[id];
  const detected = detectTerms(text);
  const active = shouldActivate(text, detected);

  test(`${id}: activation, red count, grades and financial range match expected`, () => {
    assert.equal(active, expected.module_active);
    assert.equal(
      detected.filter((row) => row.grade === 'Red').length,
      expected.red_count ?? 0
    );

    for (const [termId, grade] of Object.entries(expected.grades || {})) {
      const row = detected.find((item) => item.term_id === termId);
      assert.ok(row, `${id}: row ${termId} exists`);
      assert.equal(row.grade, grade, `${id}: ${termId} grade`);
    }
    for (const [termId, note] of Object.entries(expected.notes || {})) {
      const row = detected.find((item) => item.term_id === termId);
      assert.ok(row, `${id}: row ${termId} exists`);
      assert.equal(row.note, note, `${id}: ${termId} note`);
    }

    if (!expected.module_active) return;
    const fin = computeFinancialImpact(detected, { contract_id: id });
    assert.equal(fin.exposure_low, expected.exposure_low, `${id}: exposure_low`);
    assert.equal(fin.exposure_high, expected.exposure_high, `${id}: exposure_high`);
    assert.equal(fin.recoverable_low, expected.recoverable_low, `${id}: recoverable_low`);
    assert.equal(fin.recoverable_high, expected.recoverable_high, `${id}: recoverable_high`);
    assert.equal(fin.disclaimer, FINANCIAL_DISCLAIMER);
    if (expected.purse_multiple_low !== undefined) {
      assert.ok(
        Math.abs(fin.purse_multiple_low - expected.purse_multiple_low) < 0.05,
        `${id}: purse_multiple_low ${fin.purse_multiple_low}`
      );
    }
    if (expected.purse_multiple_high !== undefined) {
      assert.ok(
        Math.abs(fin.purse_multiple_high - expected.purse_multiple_high) < 0.05,
        `${id}: purse_multiple_high ${fin.purse_multiple_high}`
      );
    }
    assert.equal(Array.isArray(fin.line_items), true);
  });
}

/* -------------------------------------------------------------------------- */
/* Inactive scenarios and before/after delta                                   */
/* -------------------------------------------------------------------------- */

test('inactive scenarios (SIM-C-none, SIM-E-amateur-none) produce $0 exposure and empty line items', () => {
  for (const id of ['SIM-C-none', 'SIM-E-amateur-none']) {
    const { text, expected } = fixtures[id];
    const detected = detectTerms(text);
    assert.equal(shouldActivate(text, detected), false);
    assert.equal(expected.module_active, false);
    assert.equal(expected.exposure_low, 0);
    assert.equal(expected.exposure_high, 0);

    for (const fin of [
      computeFinancialImpact(detected, { contract_id: id, active: false }),
      computeFinancialImpact([], { contract_id: id })
    ]) {
      assert.equal(fin.exposure_low, 0);
      assert.equal(fin.exposure_high, 0);
      assert.equal(fin.recoverable_low, 0);
      assert.equal(fin.recoverable_high, 0);
      assert.deepEqual(fin.line_items, []);
      assert.equal(fin.disclaimer, FINANCIAL_DISCLAIMER);
    }
  }
});

test('before/after predatory deal removes all red flags and lowers modeled exposure', () => {
  const before = fixtures['SIM-D-predatory-before'];
  const after = fixtures['SIM-D-predatory-after'];
  const detectedBefore = detectTerms(before.text);
  const detectedAfter = detectTerms(after.text);
  const finBefore = computeFinancialImpact(detectedBefore, {
    contract_id: 'SIM-D-predatory-before'
  });
  const finAfter = computeFinancialImpact(detectedAfter, {
    contract_id: 'SIM-D-predatory-after'
  });

  assert.equal(
    detectedBefore.filter((row) => row.grade === 'Red').length,
    before.expected.red_count
  );
  assert.equal(detectedAfter.filter((row) => row.grade === 'Red').length, after.expected.red_count);
  assert.equal(detectedBefore.filter((row) => row.grade === 'Red').length, 8);
  assert.equal(detectedAfter.filter((row) => row.grade === 'Red').length, 0);

  assert.equal(finBefore.exposure_low, 29000);
  assert.equal(finBefore.exposure_high, 97000);
  assert.equal(finBefore.recoverable_low, 20300);
  assert.equal(finBefore.recoverable_high, 87300);
  assert.equal(finBefore.purse_multiple_low, 14.5);
  assert.equal(finBefore.purse_multiple_high, 48.5);

  assert.equal(finAfter.exposure_low, 0);
  assert.equal(finAfter.exposure_high, 5000);
  assert.equal(finAfter.recoverable_low, 0);
  assert.equal(finAfter.recoverable_high, 0);
  assert.equal(finAfter.purse_multiple_high, 2.5);

  assert.ok(after.expected.red_count < before.expected.red_count);
  assert.ok(after.expected.exposure_high < before.expected.exposure_high);
  assert.equal(after.expected.exposure_high, 5000);
  assert.equal(before.expected.exposure_high, 97000);
});

/* -------------------------------------------------------------------------- */
/* Financial model rules                                                       */
/* -------------------------------------------------------------------------- */

test('financial_model.json validates, matches the module copy, and has defaults + per-scenario overrides', () => {
  assert.equal(validateFinancialModel(FINANCIAL_MODEL), '');
  assert.equal(validateFinancialModel(simModel), '');
  assert.deepEqual(moduleModel, simModel);
  assert.equal(FINANCIAL_MODEL.version, '0.1.0');
  assert.equal(FINANCIAL_MODEL.label, 'Illustrative model — not verified market rates');
  assert.equal(FINANCIAL_MODEL.defaults.horizon_low_years, 3);
  assert.equal(FINANCIAL_MODEL.defaults.horizon_high_years, 10);
  assert.equal(FINANCIAL_MODEL.defaults.recoverable_fraction_low, 0.7);
  assert.equal(FINANCIAL_MODEL.defaults.recoverable_fraction_high, 0.9);
  assert.deepEqual(Object.keys(FINANCIAL_MODEL.scenarios), [
    'SIM-A-clear',
    'SIM-B-vague',
    'SIM-D-predatory-before',
    'SIM-D-predatory-after'
  ]);
  assert.equal(FINANCIAL_MODEL.scenarios['SIM-A-clear'].purse_usd, 40000);
  assert.equal(FINANCIAL_MODEL.scenarios['SIM-B-vague'].appearance_fee_usd, 1500);
  assert.equal(FINANCIAL_MODEL.scenarios['SIM-D-predatory-before'].events_per_year, 4);
  assert.equal(FINANCIAL_MODEL.scenarios['SIM-D-predatory-after'].purse_usd, 2000);

  assert.match(validateFinancialModel(null), /must be an object/);
  assert.match(validateFinancialModel({ ...FINANCIAL_MODEL, defaults: {} }), /events_per_year/);
  assert.match(
    validateFinancialModel({ ...FINANCIAL_MODEL, scenarios: { X: { bogus: 1 } } }),
    /not a known assumption/
  );
  assert.throws(() => loadFinancialModel('{not json'), /not valid JSON/);
  assert.equal(loadFinancialModel(JSON.stringify(simModel)).version, '0.1.0');
});

test('SM-07, SM-08, SM-11 and SM-12 are unquantified and never add dollar value', () => {
  const baseRows = [
    {
      term_id: 'SM-02',
      term_name: 'Compensation for posts',
      found: true,
      grade: 'Red',
      favors: 'promotion',
      severity: 3
    }
  ];
  const withUnquantified = [
    ...baseRows,
    { term_id: 'SM-07', term_name: 'Approval rights', found: true, grade: 'Red' },
    { term_id: 'SM-08', term_name: 'Account access', found: true, grade: 'Red' },
    { term_id: 'SM-11', term_name: 'Attribution and tagging', found: true, grade: 'Red' },
    { term_id: 'SM-12', term_name: 'Data and analytics', found: true, grade: 'Red' }
  ];
  const base = computeFinancialImpact(baseRows, { contract_id: 'SIM-B-vague' });
  const withExtras = computeFinancialImpact(withUnquantified, { contract_id: 'SIM-B-vague' });

  assert.equal(withExtras.exposure_low, base.exposure_low);
  assert.equal(withExtras.exposure_high, base.exposure_high);
  for (const termId of UNQUANTIFIED_TERM_IDS) {
    const item = withExtras.line_items.find((row) => row.term_id === termId);
    assert.ok(item, `${termId} line item exists`);
    assert.equal(item.quantified, false);
    assert.equal(item.amount_low, 0);
    assert.equal(item.amount_high, 0);
    assert.match(item.note, /Unquantified/);
  }
  assert.deepEqual(
    UNQUANTIFIED_TERM_IDS.slice().sort(),
    ['SM-07', 'SM-08', 'SM-11', 'SM-12']
  );
  assert.equal(FINANCIAL_FACTORS['SM-07'], undefined);
  assert.equal(FINANCIAL_FACTORS['SM-08'], undefined);
  assert.equal(FINANCIAL_FACTORS['SM-11'], undefined);
  assert.equal(FINANCIAL_FACTORS['SM-12'], undefined);
});

test('SM-01 and SM-02 are not double-counted financially while SM-01 stays in grading rows', () => {
  const sm02 = { term_id: 'SM-02', term_name: 'Compensation for posts', found: true, grade: 'Red' };
  const sm01 = { term_id: 'SM-01', term_name: 'Posting obligations', found: true, grade: 'Red' };
  const only02 = computeFinancialImpact([sm02], { contract_id: 'SIM-B-vague' });
  const both = computeFinancialImpact([sm01, sm02], { contract_id: 'SIM-B-vague' });
  assert.equal(both.exposure_low, only02.exposure_low);
  assert.equal(both.exposure_high, only02.exposure_high);
  assert.equal(both.line_items.some((item) => item.term_id === 'SM-01'), false);
  assert.equal(
    both.line_items.filter((item) => item.term_id === 'SM-02').length,
    1
  );

  // The contemporaneous fixture reports SM-01 in social_advertising while
  // carrying posting exposure only once under SM-02 in line_items.
  const detected = detectTerms(fixtures['SIM-D-predatory-before'].text);
  const sm01Row = detected.find((row) => row.term_id === 'SM-01');
  assert.ok(sm01Row);
  assert.equal(sm01Row.found, true);
  assert.equal(sm01Row.grade, 'Red');
  const fin = computeFinancialImpact(detected, { contract_id: 'SIM-D-predatory-before' });
  assert.equal(fin.line_items.some((item) => item.term_id === 'SM-01'), false);
  assert.equal(fin.line_items.filter((item) => item.term_id === 'SM-02').length, 1);
});

test('line items sum exactly to exposure and the disclaimer/assumptions are present', () => {
  for (const id of SCENARIOS.filter((name) => fixtures[name].expected.module_active)) {
    const expected = fixtures[id].expected;
    const fin = computeFinancialImpact(detectTerms(fixtures[id].text), { contract_id: id });
    const lowSum = fin.line_items.reduce((sum, item) => sum + item.amount_low, 0);
    const highSum = fin.line_items.reduce((sum, item) => sum + item.amount_high, 0);
    assert.equal(lowSum, fin.exposure_low, `${id} low sum`);
    assert.equal(highSum, fin.exposure_high, `${id} high sum`);
    assert.equal(fin.exposure_low, expected.exposure_low);
    assert.equal(fin.exposure_high, expected.exposure_high);
    assert.equal(fin.disclaimer, 'Illustrative exposure model; not legal advice or a valuation. Assumptions in appendix.');
    assert.equal(fin.model_label, 'Illustrative model — not verified market rates');
    assert.equal(fin.currency, 'USD');
    assert.equal(fin.assumptions.currency, 'USD');
    assert.equal(typeof fin.one_liner, 'string');
    assert.ok(fin.one_liner.length > 0);
    assert.equal(typeof fin.assumptions, 'object');
    assert.equal(fin.assumptions.horizon_high_years, 10);
    for (const item of fin.line_items) {
      assert.equal(item.currency, 'USD', `${id} ${item.term_id} currency`);
    }
  }
});

test('contracts without a scenario override fall back to defaults, not a fixture override', () => {
  const detected = detectTerms(fixtures['SIM-B-vague'].text);
  const fallback = computeFinancialImpact(detected, { contract_id: 'REAL-CONTRACT-NO-OVERRIDE' });
  assert.equal(fallback.currency, 'USD');
  assert.equal(fallback.assumptions.purse_usd, FINANCIAL_MODEL.defaults.purse_usd);
  assert.equal(fallback.assumptions.events_per_year, FINANCIAL_MODEL.defaults.events_per_year);
  assert.equal(fallback.assumptions.post_rate_usd, FINANCIAL_MODEL.defaults.post_rate_usd);
  assert.equal(
    fallback.assumptions.licence_value_per_year_usd,
    FINANCIAL_MODEL.defaults.licence_value_per_year_usd
  );
  assert.notEqual(fallback.assumptions.purse_usd, 40000);
  assert.notEqual(fallback.assumptions.post_rate_usd, 1500);
  assert.equal(fallback.assumptions.currency, 'USD');
  assert.ok(fallback.exposure_high > 0);

  // Default context (no contract_id) also uses defaults, while a listed
  // scenario uses its override.
  const noId = computeFinancialImpact(detected);
  assert.equal(noId.assumptions.purse_usd, FINANCIAL_MODEL.defaults.purse_usd);
  const scenarioA = computeFinancialImpact(detectTerms(fixtures['SIM-A-clear'].text), {
    contract_id: 'SIM-A-clear'
  });
  assert.equal(scenarioA.assumptions.purse_usd, 40000);
  assert.equal(scenarioA.assumptions.events_per_year, 2);
  assert.notEqual(scenarioA.assumptions.purse_usd, FINANCIAL_MODEL.defaults.purse_usd);
});

test('SIM-D-predatory-after literally contains the mitigators the 0-red result relies on', () => {
  const after = fixtures['SIM-D-predatory-after'].text.replace(/\s+/g, ' ').toLowerCase();
  for (const phrase of [
    'non-exclusive',
    '12 months',
    'non-sublicensable',
    'disclosed at signing',
    '30 days thereafter, with a $1,500 reciprocal fee',
    "14 days' cure",
    'earned pay is not withheld',
    'fighter may remove own posts',
    'existing sponsors honored'
  ]) {
    assert.ok(after.includes(phrase), `SIM-D-predatory-after must contain: ${phrase}`);
  }
  const before = fixtures['SIM-D-predatory-before'].text.replace(/\s+/g, ' ').toLowerCase();
  assert.equal(before.includes('non-exclusive'), false);
  assert.equal(before.includes('non-sublicensable'), false);
  assert.equal(before.includes('reciprocal fee'), false);
  assert.equal(detectTerms(fixtures['SIM-D-predatory-before'].text).filter((row) => row.grade === 'Red').length, 8);
  assert.equal(detectTerms(fixtures['SIM-D-predatory-after'].text).filter((row) => row.grade === 'Red').length, 0);
});

test('SIM-F open-ended exclusivity grades SM-06 Negotiable with a non-mitigation note', () => {
  const fixture = fixtures['SIM-F-open-ended-exclusivity'];
  const detected = detectTerms(fixture.text);
  assert.equal(shouldActivate(fixture.text, detected), true);
  const row = detected.find((item) => item.term_id === 'SM-06');
  assert.ok(row);
  assert.equal(row.grade, 'Negotiable');
  assert.equal(row.note, 'Duration not specified — require a cap and fee.');
  assert.equal(row.note.includes('Mitigat'), false);
  assert.equal(detected.filter((item) => item.grade === 'Red').length, 0);
  assert.ok(fixture.text.includes('Fighter shall not promote any competing event or brand during the Term and thereafter, without compensation.'));

  const fin = computeFinancialImpact(detected, { contract_id: 'SIM-F-open-ended-exclusivity' });
  assert.ok(fin.exposure_high > 0);
  // No stated duration mirrors the detector branch: price against the high
  // horizon (default appearance fee $1,500 x 10 years = $15,000), not zero.
  const expectedHigh =
    FINANCIAL_MODEL.defaults.appearance_fee_usd * FINANCIAL_MODEL.defaults.horizon_high_years;
  assert.equal(expectedHigh, 15000);
  assert.equal(fin.exposure_low, expectedHigh);
  assert.equal(fin.exposure_high, expectedHigh);
  assert.equal(fin.recoverable_low, 10500);
  assert.equal(fin.recoverable_high, 13500);
  assert.equal(fin.purse_multiple_low, 5);
  assert.equal(fin.purse_multiple_high, 5);
  const sm06Line = fin.line_items.find((item) => item.term_id === 'SM-06');
  assert.ok(sm06Line);
  assert.equal(sm06Line.grade, 'Negotiable');
  assert.equal(sm06Line.amount_low, 15000);
  assert.equal(sm06Line.amount_high, 15000);
  assert.match(sm06Line.note, /Open-ended duration/);
});

test('SM-06: fee marker with no stated duration keeps Negotiable with a fee-present note; 90 days + fee stays Red', () => {
  const openEndedFee =
    'Section 5. Fighter shall not promote any competing event or brand during the Term and thereafter, without compensation, with a $1,500 reciprocal fee.';
  const feeRow = detectTerms(openEndedFee).find((item) => item.term_id === 'SM-06');
  assert.ok(feeRow);
  assert.equal(feeRow.grade, 'Negotiable');
  assert.equal(feeRow.note, 'Duration not specified; fee present — require a cap.');
  const feeFin = computeFinancialImpact([feeRow], { contract_id: 'SIM-F-open-ended-exclusivity' });
  const expectedHigh =
    FINANCIAL_MODEL.defaults.appearance_fee_usd * FINANCIAL_MODEL.defaults.horizon_high_years;
  assert.equal(feeFin.exposure_high, expectedHigh);
  assert.equal(feeFin.exposure_low, expectedHigh);
  assert.equal(feeFin.recoverable_low, 10500);
  assert.equal(feeFin.recoverable_high, 13500);
  assert.equal(feeFin.purse_multiple_high, 5);

  const ninetyDaysFee =
    'Section 5. Fighter shall not promote any competing event for 90 days thereafter, with a $1,500 reciprocal fee.';
  const ninetyRow = detectTerms(ninetyDaysFee).find((item) => item.term_id === 'SM-06');
  assert.ok(ninetyRow);
  assert.equal(ninetyRow.grade, 'Red');
  assert.match(ninetyRow.note, /any competing/);

  // The before/after pair remains 8 reds -> 0 reds.
  assert.equal(
    detectTerms(fixtures['SIM-D-predatory-before'].text).filter((row) => row.grade === 'Red').length,
    8
  );
  assert.equal(
    detectTerms(fixtures['SIM-D-predatory-after'].text).filter((row) => row.grade === 'Red').length,
    0
  );
});

/* -------------------------------------------------------------------------- */
/* Report continuity + runnable driver                                         */
/* -------------------------------------------------------------------------- */

test('simulation report_hash is canonical, recomputable, deterministic and tamper-evident', async () => {
  const fixture = fixtures['SIM-A-clear'];
  const detected = detectTerms(fixture.text);
  const financial = computeFinancialImpact(detected, { contract_id: 'SIM-A-clear' });
  const input = {
    contract_id: 'SIM-A-clear',
    contract_text: fixture.text,
    satr: { detected },
    financial_impact: financial
  };
  const report = await buildReport(input);
  const { report_hash, ...content } = report;

  assert.match(report_hash, /^[0-9a-f]{64}$/);
  // Same canonical-JSON SHA-256 pipeline as hashReviewReport, with the hash
  // field omitted from the preimage.
  assert.equal(await hashReviewReport(content), report_hash);

  const again = await buildReport(input);
  assert.deepEqual(again, report);
  assert.equal(again.report_hash, report_hash);

  // Mutating any covered field invalidates the hash.
  const mutated = JSON.parse(JSON.stringify(content));
  mutated.financial_impact.exposure_high += 1;
  assert.notEqual(await hashReviewReport(mutated), report_hash);
  const mutated2 = JSON.parse(JSON.stringify(content));
  mutated2.module_active = !mutated2.module_active;
  assert.notEqual(await hashReviewReport(mutated2), report_hash);
});

test('modules/report.mjs is simulation-only and not part of the live browser/server report path', async () => {
  for (const file of [
    'server.mjs',
    'public/js/legal-review.js',
    'public/js/ui-mode.js',
    'public/js/app.js'
  ]) {
    const source = await readFile(path.join(ROOT, file), 'utf8');
    assert.equal(
      /modules\/report\.mjs/.test(source),
      false,
      `${file} must not import the simulation-only report builder`
    );
  }
  for (const file of ['modules/report.mjs', 'simulations/satr/run.mjs']) {
    const source = await readFile(path.join(ROOT, file), 'utf8');
    assert.ok(source.length > 0);
  }
  // The simulation report builder is only imported by the simulation driver
  // and the simulation tests.
  const serverSource = await readFile(path.join(ROOT, 'server.mjs'), 'utf8');
  assert.equal(serverSource.includes('buildReport'), false);
});

test('buildReport keeps the existing ptl-legal-review-all-v1 format and appends SATR/financial only when active', async () => {
  const active = fixtures['SIM-D-predatory-before'];
  const activeDetected = detectTerms(active.text);
  const activeFin = computeFinancialImpact(activeDetected, {
    contract_id: 'SIM-D-predatory-before'
  });
  const activeReport = await buildReport({
    contract_id: 'SIM-D-predatory-before',
    contract_text: active.text,
    satr: { detected: activeDetected },
    financial_impact: activeFin
  });
  assert.equal(activeReport.format, 'ptl-legal-review-all-v1');
  assert.equal(activeReport.module_active, true);
  assert.equal(activeReport.satr.red_count, 8);
  assert.equal(activeReport.satr_section.length, 12);
  assert.equal(activeReport.financial_impact.exposure_low, 29000);
  assert.equal(activeReport.financial_impact.exposure_high, 97000);
  assert.equal(activeReport.financial_impact.currency, 'USD');
  assert.equal(activeReport.financial_impact.assumptions.currency, 'USD');
  assert.equal(activeReport.financial_impact.assumptions.events_per_year, 4);
  assert.equal(activeReport.financial_impact.disclaimer, FINANCIAL_DISCLAIMER);
  assert.equal(activeReport.financial_disclaimer, FINANCIAL_DISCLAIMER);
  assert.match(activeReport.report_hash, /^[0-9a-f]{64}$/);
  assert.equal(activeReport.disclaimer.includes('not legal advice'), true);

  const inactive = fixtures['SIM-C-none'];
  const inactiveReport = await buildReport({
    contract_id: 'SIM-C-none',
    contract_text: inactive.text,
    satr: null,
    financial_impact: computeFinancialImpact([], {
      contract_id: 'SIM-C-none',
      active: false
    })
  });
  assert.equal(inactiveReport.format, 'ptl-legal-review-all-v1');
  assert.equal(inactiveReport.module_active, false);
  assert.equal(inactiveReport.satr, null);
  assert.equal(inactiveReport.satr_section, null);
  assert.equal('social_advertising' in inactiveReport, false);
  assert.equal('social_advertising_disclaimer' in inactiveReport, false);
  // Inactive simulation reports match the live report shape: no
  // financial_impact and no financial_disclaimer keys at all.
  assert.equal('financial_impact' in inactiveReport, false);
  assert.equal('financial_disclaimer' in inactiveReport, false);
  assert.match(inactiveReport.report_hash, /^[0-9a-f]{64}$/);
});

test('simulation driver writes deterministic report files with disclaimers and the expected summary', async () => {
  const { stdout } = await execFileAsync(process.execPath, ['simulations/satr/run.mjs'], {
    cwd: ROOT,
    timeout: 60000
  });
  const lines = stdout.trim().split('\n');
  assert.equal(lines.length, 7);
  assert.ok(lines[0].startsWith('SIM-A-clear: active=true red=0 exposure=$0-$1000'));
  assert.ok(lines[1].startsWith('SIM-B-vague: active=true red=5 exposure=$15500-$40500'));
  assert.ok(lines[2].startsWith('SIM-C-none: active=false red=0 exposure=$0-$0'));
  assert.ok(lines[3].startsWith('SIM-D-predatory-before: active=true red=8 exposure=$29000-$97000'));
  assert.ok(lines[4].startsWith('SIM-D-predatory-after: active=true red=0 exposure=$0-$5000'));
  assert.ok(lines[5].startsWith('SIM-E-amateur-none: active=false red=0 exposure=$0-$0'));
  assert.ok(lines[6].startsWith('SIM-F-open-ended-exclusivity: active=true red=0 exposure=$15000-$15000'));

  const files = (await readdir(path.join(SIM_DIR, 'out'))).sort();
  for (const id of SCENARIOS) {
    assert.ok(files.includes(`${id}.report.json`), `${id}.report.json exists`);
    const report = JSON.parse(
      await readFile(path.join(SIM_DIR, 'out', `${id}.report.json`), 'utf8')
    );
    assert.equal(report.contract_id, id);
    assert.equal(report.format, 'ptl-legal-review-all-v1');
    assert.equal(report.module_active, fixtures[id].expected.module_active);
    assert.match(report.report_hash, /^[0-9a-f]{64}$/);
    if (fixtures[id].expected.module_active) {
      assert.equal(report.financial_impact.disclaimer, FINANCIAL_DISCLAIMER);
      assert.equal(report.financial_disclaimer, FINANCIAL_DISCLAIMER);
      assert.equal(report.financial_impact.exposure_low, fixtures[id].expected.exposure_low);
      assert.equal(report.financial_impact.exposure_high, fixtures[id].expected.exposure_high);
    } else {
      assert.equal(report.satr, null);
      assert.equal(report.satr_section, null);
      assert.equal('financial_impact' in report, false);
      assert.equal('financial_disclaimer' in report, false);
    }
  }
  const summary = await readFile(path.join(SIM_DIR, 'out', 'summary.txt'), 'utf8');
  assert.equal(summary, `${lines.join('\n')}\n`);
  const gitignore = await readFile(path.join(ROOT, '.gitignore'), 'utf8');
  assert.match(gitignore, /simulations\/satr\/out\//);

  // A second run must produce byte-identical report files.
  const before = await Promise.all(
    SCENARIOS.map((id) => readFile(path.join(SIM_DIR, 'out', `${id}.report.json`), 'utf8'))
  );
  await execFileAsync(process.execPath, ['simulations/satr/run.mjs'], {
    cwd: ROOT,
    timeout: 60000
  });
  const after = await Promise.all(
    SCENARIOS.map((id) => readFile(path.join(SIM_DIR, 'out', `${id}.report.json`), 'utf8'))
  );
  assert.deepEqual(after, before);
});
