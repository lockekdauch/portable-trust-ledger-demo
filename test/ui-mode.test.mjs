import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  FINAL_STAMP_DISCLAIMER,
  LEGAL_REVIEW_DISCLAIMER,
  MAX_FLAGS,
  REFERENCE_VERSION,
  compareFlags,
  computeBaselineHash,
  computeFinalStampedHash,
  computeProposedRedlineHash,
  hashReviewReport,
  runLegalReview
} from '../public/js/legal-review.js';
import {
  ADVANCED_TAB_ORDER,
  DEFAULT_UI_MODE,
  SIMPLE_AGGREGATE_FORMAT,
  SIMPLE_REFERENCE_SCOPE,
  SIMPLE_REVIEWS_KEY,
  SIMPLE_STAMPED_BADGE,
  SIMPLE_TAB_ORDER,
  SIMPLE_UNSTAMPED_BADGE,
  UI_MODE_STORAGE_KEY,
  aggregateSimpleReviews,
  buildSimpleReportPdf,
  normalizeUiMode,
  parseStoredSimpleReviews,
  parseStoredUiMode,
  readStoredUiMode,
  redlineAcceptedForMode,
  serializeSimpleReviews,
  simpleComparisonTemplates,
  simpleReviewBadge,
  simpleReviewTitle,
  tabLabelForMode,
  upsertSimpleReview,
  visibleTabsForMode,
  writeStoredUiMode
} from '../public/js/ui-mode.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const library = JSON.parse(await readFile(path.join(ROOT, 'public/js/legal-templates.json'), 'utf8'));
const indexHtml = await readFile(path.join(ROOT, 'public/index.html'), 'utf8');
const cssText = await readFile(path.join(ROOT, 'public/styles.css'), 'utf8');
const appJs = await readFile(path.join(ROOT, 'public/js/app.js'), 'utf8');

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value))
  };
}

const BROAD_CONTRACT = [
  'Section 1. Exclusivity. The Fighter grants the Promoter exclusive worldwide rights for 60 months with no guaranteed bouts and no geographic limit.',
  'Section 2. Purse. The Promoter shall pay the Fighter a purse of $25,000 net within 90 days after the bout, with no win bonus, no deductions cap, and all taxes and travel costs paid by the Fighter.',
  'Section 3. Cancellation. The Promoter may cancel or replace the bout at any time without notice or compensation, and shall have no obligation to reschedule.',
  'Section 4. Medical Suspension. The Fighter bears all medical costs and the Promoter has no obligation to honor the contract after any suspension.',
  'Section 5. Matchmaking. The Promoter has sole discretion to select opponents and may change opponents at any time without Fighter approval.',
  'Section 6. Weight. The Fighter shall pay all fines for missing weight, with no limit, and shall forfeit the entire purse.',
  'Section 7. Termination. The Promoter may terminate this agreement for any reason without cause or cure period.',
  'Section 8. One-sided Termination. The Promoter may terminate immediately without cause, while the Fighter has no right to terminate.',
  'Section 9. PPV Revenue. The Promoter shall retain all pay-per-view revenue and shall have no obligation to pay the Fighter any share or provide accounting.',
  'Section 10. Likeness. The Fighter grants the Promoter perpetual worldwide rights to use the Fighter name, image and likeness in any media without compensation.',
  'Section 11. Sponsorship. The Promoter solely controls all sponsorship and endorsement agreements, and the Fighter may not accept any sponsor without approval.',
  'Section 12. Champions Clause. The Promoter may extend the term indefinitely if the Fighter becomes champion, at the Promoter sole option.',
  'Section 13. Assignment. The Promoter may assign this agreement to any third party without consent, while the Fighter may not assign.'
].join('\n\n');

async function runAllFourteen(legalText) {
  const templates = simpleComparisonTemplates(library);
  const results = [];
  for (const template of templates) {
    const result = await runLegalReview({
      baselineTerms: 'Audit record only — not compared.',
      legalText,
      template,
      referenceId: template.id,
      referenceVersion: library.version
    });
    results.push({ reference_id: template.id, ...result });
  }
  return results;
}

/* -------------------------------------------------------------------------- */
/* Mode persistence and navigation                                             */
/* -------------------------------------------------------------------------- */

test('UI mode defaults to simple on a fresh visit and persists Simple/Advanced choices', () => {
  assert.equal(DEFAULT_UI_MODE, 'simple');
  assert.equal(UI_MODE_STORAGE_KEY, 'ptl_mma_ui_mode');
  assert.equal(normalizeUiMode(undefined), 'simple');
  assert.equal(normalizeUiMode('nonsense'), 'simple');
  assert.equal(normalizeUiMode('ADVANCED'), 'advanced');
  assert.equal(parseStoredUiMode(null), 'simple');
  assert.equal(parseStoredUiMode('"advanced"'), 'advanced');
  assert.equal(parseStoredUiMode('simple'), 'simple');

  const storage = memoryStorage();
  assert.equal(readStoredUiMode(storage), 'simple');
  assert.equal(storage.getItem(UI_MODE_STORAGE_KEY), null);

  assert.equal(writeStoredUiMode(storage, 'advanced'), 'advanced');
  assert.equal(storage.getItem(UI_MODE_STORAGE_KEY), 'advanced');
  assert.equal(readStoredUiMode(storage), 'advanced');
  assert.equal(writeStoredUiMode(storage, 'garbage'), 'simple');
  assert.equal(storage.getItem(UI_MODE_STORAGE_KEY), 'simple');

  // Unavailable storage falls back to the safe default without throwing.
  assert.equal(readStoredUiMode({ getItem() { throw new Error('blocked'); } }), 'simple');
  assert.doesNotThrow(() => writeStoredUiMode({ setItem() { throw new Error('blocked'); } }, 'advanced'));
});

test('Simple nav exposes only Review Contract and My Bouts; Advanced keeps the full 7-tab order', () => {
  assert.deepEqual(visibleTabsForMode('simple'), ['legal', 'bouts']);
  assert.deepEqual(visibleTabsForMode('simple'), SIMPLE_TAB_ORDER);
  assert.deepEqual(visibleTabsForMode('advanced'), [
    'simple',
    'bouts',
    'verify',
    'why',
    'pilot',
    'legal',
    'developer'
  ]);
  assert.deepEqual(visibleTabsForMode('advanced'), ADVANCED_TAB_ORDER);
  assert.equal(visibleTabsForMode('unknown').length, 2);

  assert.equal(tabLabelForMode('legal', 'simple'), 'Review Contract');
  assert.equal(tabLabelForMode('bouts', 'simple'), 'My Bouts');
  assert.equal(tabLabelForMode('legal', 'advanced'), 'Legal Diff');
  assert.equal(tabLabelForMode('simple', 'advanced'), 'Create Contract');
  assert.equal(tabLabelForMode('developer', 'advanced'), 'Developer Tools');

  // Wiring: toggle exists, persists, reorders/filters tabs and labels them per mode.
  assert.match(indexHtml, /id="ui-mode-simple"/);
  assert.match(indexHtml, /id="ui-mode-advanced"/);
  assert.match(indexHtml, /Simple<\/button>/);
  assert.match(indexHtml, /Advanced<\/button>/);
  assert.match(cssText, /\.ui-mode-simple \.mode-advanced-only/);
  assert.match(cssText, /\.ui-mode-advanced \.mode-simple-only/);
  assert.match(appJs, /ptl_mma_ui_mode|UI_MODE_STORAGE_KEY/);
  assert.match(appJs, /function setUiMode\(/);
  assert.match(appJs, /tabLabelForMode\(button\.dataset\.tab, mode\)/);
});

/* -------------------------------------------------------------------------- */
/* Simple mode hides Advanced-only controls                                    */
/* -------------------------------------------------------------------------- */

test('Simple mode markup has no category picker, mode radios, provider config, redline checkbox or stage log', () => {
  const simpleStart = indexHtml.indexOf('id="legal-simple-view"');
  const advancedStart = indexHtml.indexOf('id="legal-advanced-view"');
  assert.ok(simpleStart > 0 && advancedStart > simpleStart, 'simple and advanced legal views must exist');
  const simpleMarkup = indexHtml.slice(simpleStart, advancedStart);
  const advancedMarkup = indexHtml.slice(advancedStart, indexHtml.indexOf('id="panel-developer"'));

  // Required Simple Screen 1 labels and copy.
  assert.match(simpleMarkup, /<span>Your contract<\/span>/);
  assert.match(simpleMarkup, /<span>What you agreed to <em>\(audit record — stored and hashed for reference\. Not compared against the contract\.\)<\/em><\/span>/);
  assert.match(simpleMarkup, /id="btn-simple-review">Review<\/button>/);
  assert.match(simpleMarkup, /accept="\.txt,\.md,text\/plain,text\/markdown"/);
  assert.match(simpleMarkup, /Auto-compares against all <strong>14 reference categories<\/strong>/);

  // Simple Screen 2 actions and default-rejected redline text-only presentation.
  assert.match(simpleMarkup, /id="btn-simple-stamp-export">Stamp &amp; Export<\/button>/);
  assert.match(simpleMarkup, /id="simple-redline-text"/);
  assert.doesNotMatch(simpleMarkup, /type="checkbox"/);

  // Simple Screen 3 identity gate, editable final text and bundle download.
  assert.match(
    simpleMarkup,
    /id="simple-stamp-gate" hidden>Final Stamp requires a persistent identity\. Generate one in Developer Tools → Keys first\.<\/p>/
  );
  assert.match(simpleMarkup, /id="simple-final-text"/);
  assert.match(simpleMarkup, /id="btn-simple-stamp">Generate Final Stamp<\/button>/);
  assert.match(simpleMarkup, /id="btn-simple-download-stamp">Download Final Stamp Bundle<\/button>/);

  // No Advanced-only controls in the Simple view.
  for (const forbidden of [
    'id="legal-reference"',
    'id="legal-bout-select"',
    'id="legal-provider"',
    'id="legal-base-url"',
    'name="legal-mode"',
    'id="legal-redline-accept"',
    'id="legal-stage-log"',
    'id="legal-stage-log-wrap"',
    'id="btn-print-addendum"'
  ]) {
    assert.equal(simpleMarkup.includes(forbidden), false, `Simple view must not expose ${forbidden}`);
  }

  // Advanced view retains the full controls from v0.2.
  for (const expected of [
    'id="legal-reference"',
    'id="legal-bout-select"',
    'id="legal-provider"',
    'id="legal-base-url"',
    'name="legal-mode"',
    'id="legal-redline-accept"',
    'id="legal-stage-log"',
    'id="btn-print-addendum"'
  ]) {
    assert.equal(advancedMarkup.includes(expected), true, `Advanced view must keep ${expected}`);
  }

  // Simple mode has its own My Bouts list and no Legal Diff action wiring there.
  const simpleBoutsStart = indexHtml.indexOf('id="bouts-simple-view"');
  const advancedBoutsStart = indexHtml.indexOf('id="bouts-advanced-view"');
  const simpleBouts = indexHtml.slice(simpleBoutsStart, advancedBoutsStart);
  assert.match(simpleBouts, /id="simple-reviews-list"/);
  assert.doesNotMatch(simpleBouts, /data-action="legal"/);
  assert.doesNotMatch(simpleBouts, /Legal Diff/);
  assert.match(simpleBouts, /Click a review to open its report/);
});

/* -------------------------------------------------------------------------- */
/* Simple redline default = rejected                                           */
/* -------------------------------------------------------------------------- */

test('Simple mode always treats redline suggestions as rejected while Advanced keeps the v0.2 toggle', () => {
  assert.equal(redlineAcceptedForMode('simple', true), false);
  assert.equal(redlineAcceptedForMode('simple', false), false);
  assert.equal(redlineAcceptedForMode('simple', undefined), false);
  assert.equal(redlineAcceptedForMode('advanced', true), true);
  assert.equal(redlineAcceptedForMode('advanced', false), false);
  assert.equal(redlineAcceptedForMode('advanced', undefined), false);

  // Simple flow records redlineAccepted=false and the stamp path forces false.
  assert.match(appJs, /\/\/ Simple mode never accepts the redline draft into the Final Stamp\.\s*review\.redlineAccepted = false;/);
  assert.match(appJs, /const redlineAccepted = isSimple \? false : review\.redlineAccepted === true;/);
  assert.match(appJs, /redlineAccepted:\s*false,\s*finalText:/);
  assert.match(appJs, /redline_accepted:\s*false,\s*disclaimer: LEGAL_REVIEW_DISCLAIMER/);
});

/* -------------------------------------------------------------------------- */
/* Simple auto-compare-all aggregation                                         */
/* -------------------------------------------------------------------------- */

test('simpleComparisonTemplates selects exactly the 14 full reference categories and excludes flag-only entries', () => {
  const templates = simpleComparisonTemplates(library);
  assert.equal(library.templates.length, 18);
  assert.equal(templates.length, 14);
  assert.equal(templates.every((template) => template.flag_only !== true && typeof template.reference_language === 'string'), true);
  assert.equal(templates.some((template) => template.id === 'ref_arbitration'), false);
  assert.equal(templates.some((template) => template.id === 'ref_exclusivity_bout'), true);
});

test('aggregateSimpleReviews merges all 14 categories deterministically with provenance, ordering and disclaimer', async () => {
  const results = await runAllFourteen(BROAD_CONTRACT);
  const first = await aggregateSimpleReviews(library, results);
  const second = await aggregateSimpleReviews(library, results);

  assert.deepEqual(first, second);
  assert.equal(first.review_report.format, SIMPLE_AGGREGATE_FORMAT);
  assert.equal(first.review_report.scope, SIMPLE_REFERENCE_SCOPE);
  assert.equal(first.review_report.reference_id, SIMPLE_REFERENCE_SCOPE);
  assert.equal(first.review_report.reference_version, library.version);
  assert.equal(first.review_report.compared_reference_ids.length, 14);
  assert.equal(first.review_report.categories.length, 14);
  assert.equal(first.review_report.disclaimer, LEGAL_REVIEW_DISCLAIMER);
  assert.equal(first.report_hash, await hashReviewReport(first.review_report));
  assert.equal(first.review_report.escalation_required, true);

  const flags = first.review_report.flags;
  assert.ok(flags.length > 0 && flags.length <= MAX_FLAGS);
  assert.equal(flags.some((flag) => flag.id === 'ESCALATION_MULTI_MAJOR'), true);
  for (const flag of flags) {
    if (flag.id === 'ESCALATION_MULTI_MAJOR' || flag.id === 'TRUNCATED') continue;
    assert.match(flag.id, /^ref_[a-z_]+:/);
    assert.equal(typeof flag.reference_id, 'string');
    assert.equal(typeof flag.reference_category, 'string');
  }
  for (let i = 1; i < flags.length; i += 1) {
    if (flags[i].id === 'TRUNCATED') continue;
    assert.ok(compareFlags(flags[i - 1], flags[i]) <= 0, 'aggregate flags remain deterministically sorted');
  }
  assert.ok(typeof first.review_report.redline_draft === 'string' && first.review_report.redline_draft.length > 0);
  assert.ok(first.review_report.redline_draft.split('\n').length <= 5);
});

test('aggregateSimpleReviews caps at 20 flags and appends TRUNCATED when categories overflow', async () => {
  const templates = simpleComparisonTemplates(library);
  const syntheticFlag = (referenceId, index) => ({
    id: `${referenceId.toUpperCase()}_FLAG_${index}`,
    severity: index === 0 ? 'major' : 'minor',
    party_impact: index === 0 ? 'fighter' : 'mutual',
    clause_ref: `Clause ${index + 1}`,
    contract_excerpt: 'Contract excerpt',
    reference_excerpt: 'Reference excerpt',
    summary: 'Deviation from reference language.',
    asymmetry_flag: index === 0,
    escalation_recommended: index === 0
  });
  const results = templates.map((template) => ({
    reference_id: template.id,
    report_hash: 'a'.repeat(64),
    review_report: {
      reference_id: template.id,
      flags: [syntheticFlag(template.id, 0), syntheticFlag(template.id, 1)]
    }
  }));
  const aggregate = await aggregateSimpleReviews(library, results);
  const flags = aggregate.review_report.flags;
  assert.equal(flags.length, MAX_FLAGS);
  assert.equal(flags.at(-1).id, 'TRUNCATED');
  // 28 category flags + 1 aggregate escalation flag = 29; 19 kept + TRUNCATED = 20.
  assert.equal(flags.at(-1).summary, '10 additional flags suppressed; see full report');
  assert.equal(aggregate.review_report.escalation_required, true);

  await assert.rejects(
    () => aggregateSimpleReviews(library, results.slice(0, 13)),
    /missing reference category/
  );
});

test('Simple hash chain links baseline_hash → review_report_hash → final_stamped_hash with redline_accepted=false', async () => {
  const baselineTerms = 'What I agreed to — audit record only.';
  const baselineHash = await computeBaselineHash(baselineTerms);
  const results = await runAllFourteen(BROAD_CONTRACT);
  const aggregate = await aggregateSimpleReviews(library, results);
  const proposedRedlineHash = await computeProposedRedlineHash(aggregate.review_report.redline_draft);
  assert.match(proposedRedlineHash, /^[0-9a-f]{64}$/);

  const bundle = {
    baseline_hash: baselineHash,
    reference_id: SIMPLE_REFERENCE_SCOPE,
    review_report_hash: aggregate.report_hash,
    redline_accepted: false
  };
  const rejectedHash = await computeFinalStampedHash({
    finalTextSha256: 'b'.repeat(64),
    finalSignature: 'signature',
    otsRef: 'ots-ref',
    reviewReportHash: bundle.review_report_hash,
    baselineHash: bundle.baseline_hash,
    referenceId: bundle.reference_id,
    redlineAccepted: false
  });
  const acceptedHash = await computeFinalStampedHash({
    finalTextSha256: 'b'.repeat(64),
    finalSignature: 'signature',
    otsRef: 'ots-ref',
    reviewReportHash: bundle.review_report_hash,
    baselineHash: bundle.baseline_hash,
    referenceId: bundle.reference_id,
    redlineAccepted: true
  });
  assert.match(rejectedHash, /^[0-9a-f]{64}$/);
  assert.notEqual(rejectedHash, acceptedHash);
  assert.equal(bundle.redline_accepted, false);
  assert.equal(aggregate.review_report.disclaimer, LEGAL_REVIEW_DISCLAIMER);
});

/* -------------------------------------------------------------------------- */
/* Simple My Bouts history and PDF report                                      */
/* -------------------------------------------------------------------------- */

test('Simple review history persists, upserts and renders the Reviewed ✓ · Stamped ✓ badge', () => {
  const baseRecord = {
    id: 'a'.repeat(64),
    title: 'sample-contract.txt',
    reviewedText: BROAD_CONTRACT,
    baselineTerms: 'Audit record',
    baselineHash: 'c'.repeat(64),
    review_report: { flags: [], escalation_required: false, redline_draft: null, disclaimer: LEGAL_REVIEW_DISCLAIMER },
    report_hash: 'd'.repeat(64),
    created_at: '2026-12-29T10:00:00.000Z',
    updated_at: '2026-12-29T10:00:00.000Z',
    stamped: null
  };
  assert.equal(SIMPLE_REVIEWS_KEY, 'ptl_simple_reviews_v1');
  assert.equal(simpleReviewBadge(baseRecord), SIMPLE_UNSTAMPED_BADGE);
  assert.equal(SIMPLE_UNSTAMPED_BADGE, 'Reviewed ✓ · Not stamped');
  assert.equal(SIMPLE_STAMPED_BADGE, 'Reviewed ✓ · Stamped ✓');

  const stampedRecord = {
    ...baseRecord,
    updated_at: '2026-12-29T11:00:00.000Z',
    stamped: {
      bundle: { final_stamped_hash: 'e'.repeat(64), redline_accepted: false },
      lineage: null
    }
  };
  assert.equal(simpleReviewBadge(stampedRecord), 'Reviewed ✓ · Stamped ✓');

  let history = upsertSimpleReview([], stampedRecord);
  assert.equal(history.length, 1);
  assert.equal(history[0].created_at, '2026-12-29T10:00:00.000Z');

  // Re-stamping the same contract updates in place and keeps created_at.
  const updated = { ...stampedRecord, updated_at: '2026-12-29T12:00:00.000Z' };
  history = upsertSimpleReview(history, updated);
  assert.equal(history.length, 1);
  assert.equal(history[0].updated_at, '2026-12-29T12:00:00.000Z');
  assert.equal(history[0].created_at, '2026-12-29T10:00:00.000Z');

  const raw = serializeSimpleReviews(history);
  const parsed = parseStoredSimpleReviews(raw);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].id, baseRecord.id);
  assert.equal(simpleReviewBadge(parsed[0]), 'Reviewed ✓ · Stamped ✓');

  // Malformed storage is ignored safely and records without required fields are dropped.
  assert.deepEqual(parseStoredSimpleReviews('not json'), []);
  assert.deepEqual(parseStoredSimpleReviews(JSON.stringify({ reviews: [{ id: 'x' }] })), []);
  assert.equal(simpleReviewTitle('  First line of the contract\nSecond line', null), 'First line of the contract');
  assert.equal(simpleReviewTitle('text', 'my-contract.md'), 'my-contract.md');

  assert.throws(() => upsertSimpleReview([], { id: '' }), /requires an id/);
});

test('Simple matrix: PDF report is non-trivial, valid-looking and carries disclaimer, redline_accepted=false and stamp details', async () => {
  const results = await runAllFourteen(BROAD_CONTRACT);
  const aggregate = await aggregateSimpleReviews(library, results);
  const record = {
    id: 'f'.repeat(64),
    title: 'sample-contract.txt',
    baseline_hash: '1'.repeat(64),
    baselineHash: '1'.repeat(64),
    intakeDocSha256: 'f'.repeat(64),
    report_hash: aggregate.report_hash,
    review_report: aggregate.review_report,
    updated_at: '2026-12-29T12:00:00.000Z',
    stamped: {
      bundle: {
        final_stamped_hash: '2'.repeat(64),
        final_text_sha256: '3'.repeat(64),
        review_report_hash: aggregate.report_hash,
        baseline_hash: '1'.repeat(64),
        reference_id: SIMPLE_REFERENCE_SCOPE,
        redline_accepted: false,
        final_signature: 'signature-b64url',
        public_key: 'public-key-b64url',
        ots_ref: 'https://a.pool.opentimestamps.org · digest',
        stamped_at: '2026-12-29T12:05:00.000Z'
      }
    }
  };
  const pdf = buildSimpleReportPdf(record);
  assert.equal(pdf instanceof Uint8Array, true);
  assert.ok(pdf.length > 1500, 'PDF should be a real multi-section document');
  const text = new TextDecoder().decode(pdf);
  assert.ok(text.startsWith('%PDF-1.4\n'));
  assert.match(text, /%%EOF\n$/);
  assert.match(text, /Portable Trust Ledger - MMA/);
  assert.ok(text.includes('Contract Review Report \\(Simple mode\\)'));
  assert.match(text, /REQUIRED DISCLAIMER/);
  assert.ok(text.includes(LEGAL_REVIEW_DISCLAIMER.slice(0, 80)));
  assert.match(text, /redline_accepted: false/);
  assert.match(text, /Final stamp SHA-256: 2222/);
  assert.match(text, /OTS reference:/);
  assert.ok(text.includes(FINAL_STAMP_DISCLAIMER.slice(0, 60)));
  assert.match(text, /\/Type \/Catalog/);
  assert.match(text, /xref/);

  // Unstamped reports still generate, with a clear not-stamped section.
  const unstampedPdf = buildSimpleReportPdf({ ...record, stamped: null });
  const unstampedText = new TextDecoder().decode(unstampedPdf);
  assert.ok(unstampedPdf.length > 1000);
  assert.match(unstampedText, /Not stamped yet/);
  assert.ok(unstampedText.includes(LEGAL_REVIEW_DISCLAIMER.slice(0, 80)));

  // Reference version defaults are stable for Simple records.
  assert.equal(aggregate.review_report.reference_version, REFERENCE_VERSION);
});
