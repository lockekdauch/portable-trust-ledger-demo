import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { canonicalJSON, sha256Hex } from '../public/js/canonical.js';
import {
  LEGAL_REVIEW_DISCLAIMER,
  MAX_FLAGS,
  hashReviewReport,
  runLegalReview
} from '../public/js/legal-review.js';
import {
  CROSS_CHECK_IDS,
  FULL_AUDIT_DISCLAIMER,
  FULL_AUDIT_FORMAT,
  FULL_AUDIT_ROLES,
  FULL_AUDIT_SCOPE,
  FULL_AUDIT_STATUS,
  FULL_AUDIT_VERSION,
  MAX_FULL_AUDIT_DOCUMENTS,
  MAX_FULL_AUDIT_DOCUMENT_BYTES,
  MAX_FULL_AUDIT_TOTAL_BYTES,
  runFullAudit,
  validateFullAuditDocuments
} from '../public/js/full-audit.js';
import {
  ADVANCED_TAB_ORDER,
  SIMPLE_TAB_ORDER,
  aggregateSimpleReviews,
  appTabsForMode,
  simpleComparisonTemplates,
  visibleTabsForMode
} from '../public/js/ui-mode.js';
import { SIM_PROHIBITED_PHRASES } from '../public/js/sim-evidence.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const encoder = new TextEncoder();

const library = JSON.parse(
  await readFile(path.join(ROOT, 'public/js/legal-templates.json'), 'utf8')
);
const indexHtml = await readFile(path.join(ROOT, 'public/index.html'), 'utf8');
const appJs = await readFile(path.join(ROOT, 'public/js/app.js'), 'utf8');
const fullAuditSource = await readFile(path.join(ROOT, 'public/js/full-audit.js'), 'utf8');
const readme = await readFile(path.join(ROOT, 'README.md'), 'utf8');

/* -------------------------------------------------------------------------- */
/* Fixtures                                                                    */
/* -------------------------------------------------------------------------- */

const CONFLICT_DOCUMENTS = [
  {
    id: 'bout-agreement',
    label: 'Bout Agreement',
    role: 'bout',
    text: [
      '1. Exclusivity. The Fighter grants the Promoter exclusive promotional rights for 36 months within a 500 mile radius of Las Vegas, Nevada.',
      "2. Purse. The Promoter shall pay the Fighter a purse of $10,000 for the bout. The Promoter may deduct any amount from the purse at its sole discretion. The Promoter shall hold 20% of the purse in escrow.",
      "3. Assignment. The Promoter may assign this Agreement to any affiliate without the Fighter's consent.",
      '4. Likeness. The Fighter grants the Promoter perpetual, worldwide, all-media likeness, merchandising and endorsement rights without restriction.'
    ].join('\n')
  },
  {
    id: 'addendum',
    label: 'Addendum',
    role: 'addendum',
    text: [
      "1. Exclusivity. The Promoter's promotional rights are non-exclusive, for 60 months, and apply worldwide.",
      '2. Purse. The purse is increased to $25,000. Deductions shall be limited to documented, itemized amounts not to exceed 10%. There shall be no escrow.',
      '3. Reporting. The Promoter shall provide the Fighter with quarterly bout reports.',
      "4. Likeness. The Promoter may use the Fighter's likeness for promotional purposes only with the Fighter's prior written consent for 12 months within 100 miles."
    ].join('\n')
  }
];

const ALIGNED_TEXT = [
  "1. Exclusivity. Fighter grants Promoter exclusive rights to promote Fighter's professional bouts for a period not exceeding 24 months from the date of execution, within a geographic radius not exceeding 500 miles of a designated city.",
  '2. Purse. Promoter shall pay Fighter a contracted purse of $10,000 for each bout. Any deductions for taxes, commission fees, or agreed expenses shall be itemized in writing prior to payment.',
  "3. Likeness. Fighter grants Promoter a limited license to use Fighter's name, likeness, and biographical information for the promotion of events under this Agreement. This license does not extend to merchandise, video games, or use after the term without separate written consent.",
  '4. Assignment. Neither Party may assign or transfer this Agreement without the written consent of the other Party. Consent shall not be unreasonably withheld.'
].join('\n');

const ALIGNED_DOCUMENTS = [
  { id: 'aligned-bout', label: 'Aligned Bout Agreement', role: 'bout', text: ALIGNED_TEXT },
  {
    id: 'release',
    label: 'Release',
    role: 'release',
    text: 'Release. The Fighter releases the Promoter from claims arising out of the bout.'
  }
];

// Missing the purse section keeps the purse category's "not stated" flag, which
// pushes the aggregate past the global 20-flag cap and triggers TRUNCATED.
const BROAD_TRUNCATED_DOCUMENT = [
  'Section 1. Exclusivity. The Fighter grants the Promoter exclusive worldwide rights for 60 months with no guaranteed bouts and no geographic limit.',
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

async function computeAuditHash(report) {
  const { full_audit_hash: _ignored, ...rest } = report;
  return sha256Hex(encoder.encode(canonicalJSON(rest)));
}

function expectedPartyBalance(report) {
  const allFindings = [
    ...report.documents.flatMap((doc) => doc.review_report.flags || []),
    ...report.cross_document_checks
  ];
  return {
    fighter_adverse_count: allFindings.filter((item) => item.party_impact === 'fighter').length,
    promoter_adverse_count: allFindings.filter((item) => item.party_impact === 'promoter').length,
    mutual_flags: allFindings.filter(
      (item) => item.party_impact !== 'fighter' && item.party_impact !== 'promoter'
    ).length,
    escalation_required:
      report.documents.some((doc) => doc.review_report.escalation_required === true) ||
      report.cross_document_checks.some((check) => check.escalation_recommended === true)
  };
}

function previewMarkup() {
  const marker = indexHtml.indexOf('id="full-audit-preview"');
  assert.ok(marker > 0, 'dormant Full Audit preview container must exist');
  const tagStart = indexHtml.lastIndexOf('<article', marker);
  const innerStart = indexHtml.indexOf('>', marker) + 1;
  const close = indexHtml.indexOf('</article>', innerStart);
  assert.ok(tagStart > 0 && close > innerStart, 'preview article must be well formed');
  return {
    openTag: indexHtml.slice(tagStart, innerStart),
    inner: indexHtml.slice(innerStart, close),
    outer: indexHtml.slice(tagStart, close + '</article>'.length)
  };
}

/* -------------------------------------------------------------------------- */
/* Module contract, determinism and reuse of the existing review engine        */
/* -------------------------------------------------------------------------- */

test('Full Audit constants expose the format, roles, exact disclaimer and default-off status', () => {
  assert.equal(FULL_AUDIT_FORMAT, 'ptl-full-audit-v1');
  assert.equal(FULL_AUDIT_VERSION, 1);
  assert.equal(FULL_AUDIT_SCOPE, 'full_audit');
  assert.equal(FULL_AUDIT_STATUS, 'scaffold-disabled-by-default');
  assert.equal(FULL_AUDIT_DISCLAIMER, LEGAL_REVIEW_DISCLAIMER);
  assert.deepEqual(FULL_AUDIT_ROLES, ['bout', 'addendum', 'release', 'roster']);
  assert.deepEqual(CROSS_CHECK_IDS, [
    'CROSS_EXCLUSIVITY_CONFLICT',
    'CROSS_PURSE_DRIFT',
    'CROSS_ASSIGNMENT_CHAIN',
    'CROSS_LIKENESS_OVERREACH'
  ]);
  assert.equal(MAX_FLAGS, 20);
  assert.equal(MAX_FULL_AUDIT_DOCUMENTS, 12);
  assert.equal(MAX_FULL_AUDIT_DOCUMENT_BYTES, 200 * 1024);
  assert.equal(MAX_FULL_AUDIT_TOTAL_BYTES, 1024 * 1024);
  assert.equal(
    FULL_AUDIT_DISCLAIMER,
    'This tool produces a structural comparison between a contract and reference language. It is not legal advice, not a compliance check, and not a substitute for licensed counsel. Athletic commission rules, union agreements, and jurisdiction-specific enforceability may apply and are outside the scope of this comparison. Consult a licensed attorney in the relevant jurisdiction before signing.'
  );
  assert.equal(FULL_AUDIT_STATUS, 'scaffold-disabled-by-default');
});

test('runFullAudit is deterministic, canonical-hash verifiable, and reuses the existing review engine per document', async () => {
  const first = await runFullAudit({ documents: CONFLICT_DOCUMENTS, options: { library } });
  const second = await runFullAudit({
    documents: JSON.parse(JSON.stringify(CONFLICT_DOCUMENTS)),
    options: { library }
  });

  assert.equal(JSON.stringify(first), JSON.stringify(second));
  assert.equal(first.full_audit_hash, second.full_audit_hash);
  assert.match(first.full_audit_hash, /^[0-9a-f]{64}$/);
  assert.equal(await computeAuditHash(first), first.full_audit_hash);

  assert.equal(first.format, FULL_AUDIT_FORMAT);
  assert.equal(first.version, FULL_AUDIT_VERSION);
  assert.equal(first.status, 'scaffold-disabled-by-default');
  assert.equal(first.scope, FULL_AUDIT_SCOPE);
  assert.equal(first.disclaimer, LEGAL_REVIEW_DISCLAIMER);
  assert.equal(first.reference_version, library.version);
  assert.equal(first.summary.document_count, 2);
  assert.equal(
    first.summary.per_document_flags,
    first.documents.reduce((sum, doc) => sum + doc.flags.length, 0)
  );
  assert.equal(first.summary.cross_document_issues, CROSS_CHECK_IDS.length);

  assert.deepEqual(
    first.documents.map((doc) => doc.id),
    ['bout-agreement', 'addendum']
  );

  for (let index = 0; index < first.documents.length; index += 1) {
    const doc = first.documents[index];
    const source = CONFLICT_DOCUMENTS[index];
    assert.equal(doc.label, source.label);
    assert.equal(doc.role, source.role);
    assert.equal(doc.text_sha256, await sha256Hex(encoder.encode(source.text)));
    assert.equal(doc.flags, doc.review_report.flags);
    assert.equal(doc.review_report_hash, await hashReviewReport(doc.review_report));
    assert.equal(doc.review_report.format, 'ptl-legal-review-all-v1');
    assert.equal(doc.review_report.scope, 'all_reference_categories');
    assert.equal(doc.review_report.reference_version, library.version);
    assert.equal(doc.review_report.compared_reference_ids.length, 14);
    assert.equal(doc.review_report.disclaimer, LEGAL_REVIEW_DISCLAIMER);
    assert.equal(doc.review_report.escalation_required, true);
    assert.ok(doc.flags.length > 0 && doc.flags.length <= MAX_FLAGS);
    assert.equal(doc.flags_summary.total, doc.flags.length);
    assert.equal(
      doc.flags_summary.major,
      doc.flags.filter((flag) => flag.severity === 'major').length
    );
    assert.equal(
      doc.flags_summary.minor,
      doc.flags.filter((flag) => flag.severity === 'minor').length
    );

    // Direct comparison with the existing 14-category pipeline.
    const templates = simpleComparisonTemplates(library);
    const results = [];
    for (const template of templates) {
      const { review_report } = await runLegalReview({
        baselineTerms: '',
        legalText: source.text,
        template,
        referenceId: template.id,
        referenceVersion: library.version
      });
      results.push({ reference_id: template.id, review_report });
    }
    const direct = await aggregateSimpleReviews(library, results);
    assert.equal(doc.review_report_hash, direct.report_hash);
    assert.deepEqual(doc.review_report, direct.review_report);
  }
});

test('runFullAudit caps per-document flags at 20 and appends TRUNCATED when categories overflow', async () => {
  const report = await runFullAudit({
    documents: [
      {
        id: 'broad-contract',
        label: 'Broad Contract',
        role: 'bout',
        text: BROAD_TRUNCATED_DOCUMENT
      }
    ],
    options: { library }
  });
  const doc = report.documents[0];
  assert.equal(doc.flags.length, MAX_FLAGS);
  assert.equal(doc.flags.at(-1).id, 'TRUNCATED');
  assert.match(doc.flags.at(-1).summary, /additional flags suppressed/);
  assert.equal(doc.flags_summary.truncated, true);
  assert.equal(doc.flags_summary.total, MAX_FLAGS);
  assert.equal(doc.review_report.escalation_required, true);
  // Canonical hashing still holds with the truncated flag list.
  assert.equal(await computeAuditHash(report), report.full_audit_hash);
});

/* -------------------------------------------------------------------------- */
/* Cross-document checks                                                       */
/* -------------------------------------------------------------------------- */

test('cross-document checks detect exclusivity, purse, assignment and likeness conflicts deterministically', async () => {
  const report = await runFullAudit({ documents: CONFLICT_DOCUMENTS, options: { library } });
  const checks = report.cross_document_checks;
  assert.deepEqual(
    checks.map((check) => check.id),
    CROSS_CHECK_IDS
  );

  const byId = Object.fromEntries(checks.map((check) => [check.id, check]));
  for (const check of checks) {
    assert.equal(check.severity, 'major');
    assert.equal(check.party_impact, 'fighter');
    assert.equal(check.clause_ref, 'Cross-document');
    assert.equal(check.escalation_recommended, true);
    assert.deepEqual(check.document_ids, ['bout-agreement', 'addendum']);
    assert.ok(check.evidence.length > 0, `${check.id} must carry evidence`);
    for (const item of check.evidence) {
      assert.ok(check.document_ids.includes(item.document_id));
      assert.ok(typeof item.clause_ref === 'string' && item.clause_ref.length > 0);
      assert.ok(typeof item.excerpt === 'string' && item.excerpt.length > 0);
      assert.ok(item.excerpt.length <= 260);
    }
    assert.ok(typeof check.summary === 'string' && check.summary.length > 0);
  }

  const exclusivity = byId.CROSS_EXCLUSIVITY_CONFLICT;
  const exclusivityAspects = exclusivity.details.pairs[0].differences
    .map((difference) => difference.aspect)
    .sort();
  assert.deepEqual(exclusivityAspects, ['exclusivity', 'term_months', 'territory']);

  const purse = byId.CROSS_PURSE_DRIFT;
  const purseAspects = purse.details.pairs[0].differences
    .map((difference) => difference.aspect)
    .sort();
  assert.deepEqual(purseAspects, ['deductions', 'escrow', 'purse_amount']);

  const assignment = byId.CROSS_ASSIGNMENT_CHAIN;
  assert.deepEqual(assignment.details.pairs, [
    {
      document_ids: ['bout-agreement', 'addendum'],
      issues: ['missing_consent_in_other_document']
    }
  ]);

  const likeness = byId.CROSS_LIKENESS_OVERREACH;
  assert.ok(likeness.details.pairs[0].issues.includes('broad_rights_without_scope_alignment'));
  assert.ok(likeness.details.pairs[0].issues.includes('scope_mismatch'));

  // Re-running yields byte-identical findings and hash.
  const again = await runFullAudit({ documents: CONFLICT_DOCUMENTS, options: { library } });
  assert.equal(JSON.stringify(report), JSON.stringify(again));
  assert.equal(report.full_audit_hash, again.full_audit_hash);
});

test('aligned or silent companion documents produce no cross-document findings', async () => {
  const report = await runFullAudit({ documents: ALIGNED_DOCUMENTS, options: { library } });
  assert.deepEqual(report.cross_document_checks, []);
  assert.equal(report.summary.cross_document_issues, 0);
  assert.equal(report.party_balance.fighter_adverse_count + report.party_balance.mutual_flags > 0, true);
  assert.equal(await computeAuditHash(report), report.full_audit_hash);

  const bothAligned = await runFullAudit({
    documents: ALIGNED_DOCUMENTS.map((doc) => ({ ...doc, text: ALIGNED_TEXT })),
    options: { library }
  });
  assert.deepEqual(bothAligned.cross_document_checks, []);
});

test('runFullAudit tolerates a missing reference library and computes party_balance deterministically', async () => {
  const report = await runFullAudit({ documents: CONFLICT_DOCUMENTS });
  assert.equal(report.reference_version, '0.2.0');
  assert.equal(report.documents[0].review_report.flags.length, 0);
  assert.equal(report.documents[1].review_report.flags.length, 0);
  assert.deepEqual(
    report.cross_document_checks.map((check) => check.id),
    CROSS_CHECK_IDS
  );
  assert.equal(await computeAuditHash(report), report.full_audit_hash);

  const expected = expectedPartyBalance(report);
  assert.deepEqual(report.party_balance, expected);
  assert.deepEqual(Object.keys(report.party_balance).sort(), [
    'escalation_required',
    'fighter_adverse_count',
    'mutual_flags',
    'promoter_adverse_count'
  ]);
  assert.equal(report.party_balance.escalation_required, true);
  assert.equal(report.party_balance.fighter_adverse_count >= CROSS_CHECK_IDS.length, true);

  const withLibrary = await runFullAudit({ documents: CONFLICT_DOCUMENTS, options: { library } });
  assert.deepEqual(withLibrary.party_balance, expectedPartyBalance(withLibrary));
  assert.equal(withLibrary.party_balance.escalation_required, true);
  assert.ok(withLibrary.party_balance.fighter_adverse_count > report.party_balance.fighter_adverse_count);

  // Also accept the library top-level alias and an array of templates.
  const aliased = await runFullAudit({ documents: CONFLICT_DOCUMENTS, library });
  const direct = await runFullAudit({ documents: CONFLICT_DOCUMENTS, options: { library } });
  assert.deepEqual(aliased, direct);
  const templateAlias = await runFullAudit({
    documents: CONFLICT_DOCUMENTS,
    options: { templates: library.templates, referenceVersion: library.version }
  });
  assert.deepEqual(templateAlias, direct);
});

/* -------------------------------------------------------------------------- */
/* Validation and limits                                                       */
/* -------------------------------------------------------------------------- */

test('document validation enforces types, roles, duplicate ids, count and byte limits without mutating input', async () => {
  const isStatus = (status) => (err) => err && err.status === status;

  assert.throws(() => validateFullAuditDocuments(null), isStatus(400));
  assert.throws(() => validateFullAuditDocuments('documents'), isStatus(400));
  assert.throws(() => validateFullAuditDocuments({}), isStatus(400));
  assert.throws(() => validateFullAuditDocuments([]), isStatus(400));
  assert.throws(() => validateFullAuditDocuments([null]), isStatus(400));
  assert.throws(
    () => validateFullAuditDocuments([{ id: '', label: 'A', role: 'bout', text: 'x' }]),
    isStatus(400)
  );
  assert.throws(
    () => validateFullAuditDocuments([{ id: 'a', label: 'A', role: 'sideletter', text: 'x' }]),
    (err) => err.status === 400 && /role/.test(err.message)
  );
  assert.throws(
    () => validateFullAuditDocuments([{ id: 'a', label: 'A', role: 'bout', text: 42 }]),
    (err) => err.status === 400 && /text/.test(err.message)
  );
  assert.throws(
    () =>
      validateFullAuditDocuments([
        { id: 'dup', label: 'One', role: 'bout', text: 'x' },
        { id: 'dup', label: 'Two', role: 'release', text: 'y' }
      ]),
    (err) => err.status === 400 && /duplicated/.test(err.message)
  );

  const tooMany = Array.from({ length: MAX_FULL_AUDIT_DOCUMENTS + 1 }, (_, index) => ({
    id: `doc-${index}`,
    label: `Document ${index}`,
    role: 'bout',
    text: 'x'
  }));
  assert.throws(
    () => validateFullAuditDocuments(tooMany),
    (err) => err.status === 413 && /12-document limit/.test(err.message)
  );

  const maxAllowed = tooMany.slice(0, MAX_FULL_AUDIT_DOCUMENTS);
  const normalized = validateFullAuditDocuments(maxAllowed);
  assert.equal(normalized.length, MAX_FULL_AUDIT_DOCUMENTS);

  const normalizedRole = validateFullAuditDocuments([
    { id: 'a', label: 'A', role: '  BOUT  ', text: 'x', extra: 'ignored' }
  ]);
  assert.deepEqual(normalizedRole, [{ id: 'a', label: 'A', role: 'bout', text: 'x' }]);

  // A missing label falls back to the document id.
  assert.deepEqual(
    validateFullAuditDocuments([{ id: 'no-label', role: 'bout', text: 'x' }]),
    [{ id: 'no-label', label: 'no-label', role: 'bout', text: 'x' }]
  );

  assert.throws(
    () =>
      validateFullAuditDocuments([
        {
          id: 'big',
          label: 'Big',
          role: 'bout',
          text: 'x'.repeat(MAX_FULL_AUDIT_DOCUMENT_BYTES + 1)
        }
      ]),
    (err) => err.status === 413 && /byte limit/.test(err.message)
  );

  const totalOverflow = Array.from({ length: 6 }, (_, index) => ({
    id: `total-${index}`,
    label: `Total ${index}`,
    role: 'bout',
    text: 'x'.repeat(190 * 1024)
  }));
  assert.throws(
    () => validateFullAuditDocuments(totalOverflow),
    (err) => err.status === 413 && /total size/.test(err.message)
  );

  const snapshot = JSON.parse(JSON.stringify(CONFLICT_DOCUMENTS));
  await runFullAudit({ documents: CONFLICT_DOCUMENTS, options: { library } });
  assert.deepEqual(CONFLICT_DOCUMENTS, snapshot, 'input documents must not be mutated');

  await assert.rejects(
    () =>
      runFullAudit({
        documents: [{ id: 'a', label: 'A', role: 'unknown', text: 'x' }],
        options: { library }
      }),
    isStatus(400)
  );
});

/* -------------------------------------------------------------------------- */
/* Dormant UI and navigation contract                                          */
/* -------------------------------------------------------------------------- */

test('Full Audit UI stays dormant by default, never appears in Simple mode, and preserves the 7-tab contract', () => {
  // Explicit default-off config flag and hidden preview mount inside Developer Tools.
  assert.match(indexHtml, /<meta name="ptl-full-audit-enabled" content="false">/);
  const preview = previewMarkup();
  assert.match(preview.openTag, /data-full-audit-enabled="false"/);
  assert.match(preview.openTag, /\bhidden\b/);
  assert.match(preview.inner, /id="full-audit-preview-controls" hidden/);
  assert.match(preview.inner, /id="btn-full-audit-preview"/);
  assert.ok(indexHtml.indexOf('id="full-audit-preview"') > indexHtml.indexOf('id="panel-for-developers"'));
  assert.ok(indexHtml.indexOf('id="full-audit-preview"') > indexHtml.indexOf('id="panel-developer"'));
  assert.equal(preview.outer.includes('role="tab"'), false);
  assert.equal(preview.outer.includes('data-tab='), false);

  // Never placed inside the Simple-mode or Advanced-mode Legal Diff views.
  const simpleLegal = indexHtml.slice(
    indexHtml.indexOf('id="legal-simple-view"'),
    indexHtml.indexOf('id="legal-advanced-view"')
  );
  const advancedLegal = indexHtml.slice(
    indexHtml.indexOf('id="legal-advanced-view"'),
    indexHtml.indexOf('id="panel-developer"')
  );
  assert.equal(simpleLegal.includes('full-audit'), false);
  assert.equal(advancedLegal.includes('full-audit'), false);

  // Static nav stays exactly seven main tabs; no new tab button was added anywhere.
  const navMatch = indexHtml.match(/<nav class="wrap tabs" role="tablist"[\s\S]*?<\/nav>/);
  assert.ok(navMatch, 'main tablist exists');
  assert.equal([...navMatch[0].matchAll(/role="tab"/g)].length, 7);
  assert.equal(navMatch[0].includes('full-audit'), false);
  assert.equal(navMatch[0].includes('tab-full-audit'), false);
  assert.equal((indexHtml.match(/role="tab"/g) || []).length, 10);
  assert.equal(indexHtml.includes('data-tab="full-audit"'), false);
  assert.equal(indexHtml.includes('id="tab-full-audit"'), false);

  // Tab-order helpers are unchanged; Full Audit is not a tab in either mode.
  assert.deepEqual(SIMPLE_TAB_ORDER, ['legal', 'bouts']);
  assert.deepEqual(ADVANCED_TAB_ORDER, [
    'simple',
    'bouts',
    'verify',
    'why',
    'pilot',
    'legal',
    'developer'
  ]);
  assert.deepEqual(visibleTabsForMode('simple'), ['legal', 'bouts']);
  assert.deepEqual(visibleTabsForMode('advanced'), ADVANCED_TAB_ORDER);
  assert.deepEqual(appTabsForMode('simple'), ['legal', 'bouts']);
  assert.deepEqual(appTabsForMode('advanced'), [
    'simple',
    'bouts',
    'verify',
    'why',
    'pilot',
    'legal',
    'sim',
    'developer'
  ]);
  for (const list of [
    ADVANCED_TAB_ORDER,
    SIMPLE_TAB_ORDER,
    visibleTabsForMode('simple'),
    visibleTabsForMode('advanced'),
    appTabsForMode('simple'),
    appTabsForMode('advanced')
  ]) {
    assert.equal(list.some((tab) => /audit|full/i.test(tab)), false);
  }

  // Dormant app.js hook: guarded by explicit config/flag and Advanced mode only.
  assert.match(appJs, /function fullAuditConfigEnabled\(\)/);
  assert.match(appJs, /ptl-full-audit-enabled/);
  assert.match(appJs, /fullAuditConfigEnabled\(\) && state\.uiMode !== 'simple'/);
  assert.match(appJs, /fullAuditPreview\.dataset\.fullAuditEnabled = String\(enabled\)/);
  assert.match(appJs, /fullAuditPreview\.hidden = !enabled/);
  assert.match(appJs, /syncFullAuditPreview\(\);/);
  assert.match(appJs, /if \(!fullAuditPreviewEnabled\(\)\) \{/);
  // The Full Audit module is only invoked by the preview button handler, not during init.
  const initStart = appJs.indexOf('/* Init ---');
  assert.ok(initStart > 0);
  assert.equal(appJs.slice(initStart).includes('runFullAudit'), false);
});

/* -------------------------------------------------------------------------- */
/* Prohibited wording                                                          */
/* -------------------------------------------------------------------------- */

test('Full Audit outputs, module, preview markup and README section avoid prohibited wording', async () => {
  const report = await runFullAudit({ documents: CONFLICT_DOCUMENTS, options: { library } });
  const preview = previewMarkup();
  const readmeStart = readme.indexOf('## Full Audit');
  assert.ok(readmeStart > 0, 'README must document the Full Audit scaffold');
  const nextHeading = readme.indexOf('\n## ', readmeStart + 1);
  const readmeSection = readme.slice(readmeStart, nextHeading > 0 ? nextHeading : undefined);

  const targets = [
    ['module', fullAuditSource],
    ['preview markup', preview.outer],
    ['report JSON', JSON.stringify(report)],
    ['README Full Audit section', readmeSection]
  ];
  for (const [label, text] of targets) {
    const lower = text.toLowerCase();
    for (const phrase of SIM_PROHIBITED_PHRASES) {
      assert.equal(
        lower.includes(phrase.toLowerCase()),
        false,
        `${label} must not contain "${phrase}"`
      );
    }
  }
});

/* -------------------------------------------------------------------------- */
/* Server route: default-disabled, env-gated, bounded                          */
/* -------------------------------------------------------------------------- */

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

async function startServer({ fullAuditEnv, removeFullAudit = false } = {}) {
  const port = await getFreePort();
  const env = {
    ...process.env,
    PORT: String(port),
    HOST: '127.0.0.1',
    PINATA_JWT: '',
    PILOT_WEBHOOK_URL: '',
    OPENAI_API_KEY: '',
    ANTHROPIC_API_KEY: '',
    OLLAMA_HOST: ''
  };
  delete env.FULL_AUDIT_ENABLED;
  if (!removeFullAudit) env.FULL_AUDIT_ENABLED = fullAuditEnv;
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let output = '';
  child.stdout.on('data', (chunk) => (output += chunk));
  child.stderr.on('data', (chunk) => (output += chunk));
  const baseUrl = `http://127.0.0.1:${port}`;
  let ready = false;
  for (let i = 0; i < 80; i += 1) {
    if (child.exitCode !== null) throw new Error(`Server exited early: ${output}`);
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) {
        ready = true;
        break;
      }
    } catch {
      /* server still starting */
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (!ready) {
    child.kill('SIGKILL');
    throw new Error(`Server did not start: ${output}`);
  }
  return {
    baseUrl,
    output: () => output,
    stop: async () => {
      if (child.exitCode !== null) return;
      await new Promise((resolve) => {
        const timer = setTimeout(() => {
          try {
            child.kill('SIGKILL');
          } catch {
            /* already gone */
          }
          resolve();
        }, 1500);
        child.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
        child.kill('SIGTERM');
      });
    }
  };
}

function postFullAudit(baseUrl, payload, { raw = false } = {}) {
  return fetch(`${baseUrl}/api/full-audit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: raw ? payload : JSON.stringify(payload)
  });
}

let defaultServer;
let truthyServer;
let enabledServer;

before(async () => {
  defaultServer = await startServer({ removeFullAudit: true });
  truthyServer = await startServer({ fullAuditEnv: 'TRUE' });
  enabledServer = await startServer({ fullAuditEnv: 'true' });
});

after(async () => {
  await Promise.all([
    defaultServer?.stop(),
    truthyServer?.stop(),
    enabledServer?.stop()
  ]);
});

test('POST /api/full-audit is disabled by default when FULL_AUDIT_ENABLED is unset or not exactly true', async () => {
  const validPayload = { documents: CONFLICT_DOCUMENTS };

  for (const [label, server] of [
    ['unset', defaultServer],
    ['uppercase TRUE', truthyServer]
  ]) {
    const post = await postFullAudit(server.baseUrl, validPayload);
    assert.ok([404, 503].includes(post.status), `${label}: expected 404/503, got ${post.status}`);
    const body = await post.json();
    assert.equal(body.enabled, false, `${label}: response must declare enabled:false`);
    assert.equal('full_audit_hash' in body, false);
    assert.equal('documents' in body, false);
    assert.equal('disclaimer' in body, false);
    assert.match(body.error, /FULL_AUDIT_ENABLED=true/);

    const get = await fetch(`${server.baseUrl}/api/full-audit`);
    assert.ok([404, 503].includes(get.status));
    const getBody = await get.json();
    assert.equal(getBody.enabled, false);

    // The rest of the app keeps working while Full Audit is off.
    const health = await fetch(`${server.baseUrl}/api/health`);
    assert.equal(health.status, 200);
    const healthBody = await health.json();
    assert.equal(healthBody.heuristic, true);
  }

  const defaultOutput = defaultServer.output().toLowerCase();
  assert.match(defaultOutput, /full audit: disabled by default/);
  assert.match(truthyServer.output().toLowerCase(), /full audit: disabled by default/);
});

test('POST /api/full-audit runs deterministically with the server library when FULL_AUDIT_ENABLED=true', async () => {
  // Client-supplied options must be ignored: the server always uses its loaded library.
  const payload = {
    documents: CONFLICT_DOCUMENTS,
    options: { library: { version: '0.0.0-client', templates: [] } }
  };
  const response = await postFullAudit(enabledServer.baseUrl, payload);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /^application\/json/);
  const remote = await response.json();

  const local = await runFullAudit({ documents: CONFLICT_DOCUMENTS, options: { library } });
  assert.deepEqual(remote, local);
  assert.equal(remote.format, FULL_AUDIT_FORMAT);
  assert.equal(remote.status, 'scaffold-disabled-by-default');
  assert.equal(remote.disclaimer, LEGAL_REVIEW_DISCLAIMER);
  assert.equal(remote.reference_version, library.version);
  assert.deepEqual(
    remote.cross_document_checks.map((check) => check.id),
    CROSS_CHECK_IDS
  );
  assert.equal(await computeAuditHash(remote), remote.full_audit_hash);

  const repeated = await postFullAudit(enabledServer.baseUrl, { documents: CONFLICT_DOCUMENTS });
  assert.equal(repeated.status, 200);
  const repeatedBody = await repeated.json();
  assert.equal(repeatedBody.full_audit_hash, remote.full_audit_hash);
  assert.equal(JSON.stringify(repeatedBody), JSON.stringify(remote));

  const get = await fetch(`${enabledServer.baseUrl}/api/full-audit`);
  assert.equal(get.status, 405);
  const getBody = await get.json();
  assert.match(getBody.error, /Method not allowed/);

  // Static assets for the dormant preview are served with the default-off flag.
  const appResponse = await fetch(`${enabledServer.baseUrl}/app`);
  assert.equal(appResponse.status, 200);
  assert.match(appResponse.headers.get('content-security-policy'), /script-src 'self'/);
  const appText = await appResponse.text();
  assert.equal(appText, indexHtml);
  assert.match(appText, /data-full-audit-enabled="false"/);
  assert.match(appText, /<meta name="ptl-full-audit-enabled" content="false">/);

  const moduleResponse = await fetch(`${enabledServer.baseUrl}/js/full-audit.js`);
  assert.equal(moduleResponse.status, 200);
  assert.match(moduleResponse.headers.get('content-type'), /javascript/);
  assert.equal(await moduleResponse.text(), fullAuditSource);
});

test('POST /api/full-audit enforces payload and document limits and rejects API key fields', async () => {
  const url = `${enabledServer.baseUrl}/api/full-audit`;

  const expectError = async (payload, status, pattern, options = {}) => {
    const response = await postFullAudit(enabledServer.baseUrl, payload, options);
    assert.equal(response.status, status, `expected ${status} for ${JSON.stringify(payload).slice(0, 120)}`);
    const body = await response.json();
    assert.equal(typeof body.error, 'string');
    assert.equal('full_audit_hash' in body, false);
    if (pattern) assert.match(body.error, pattern);
    return body;
  };

  await expectError({}, 400, /documents must be an array/);
  await expectError({ documents: {} }, 400, /documents must be an array/);
  await expectError({ documents: [] }, 400, /at least one document/);
  await expectError({ documents: 'not-an-array' }, 400, /documents must be an array/);
  await expectError('[]', 400, /JSON object/, { raw: true });
  await expectError('{not-json', 400, /not valid JSON/, { raw: true });

  await expectError(
    {
      documents: [{ id: 'a', label: 'A', role: 'sideletter', text: 'Some text.' }]
    },
    400,
    /role must be one of/
  );
  await expectError(
    {
      documents: [
        { id: 'a', label: 'A', role: 'bout', text: 'Some text.' },
        { id: 'a', label: 'Duplicate', role: 'release', text: 'Other text.' }
      ]
    },
    400,
    /duplicated/
  );

  const tooMany = Array.from({ length: MAX_FULL_AUDIT_DOCUMENTS + 1 }, (_, index) => ({
    id: `doc-${index}`,
    label: `Document ${index}`,
    role: 'bout',
    text: 'Some text.'
  }));
  await expectError({ documents: tooMany }, 413, /12-document limit/);

  await expectError(
    {
      documents: [
        {
          id: 'oversized',
          label: 'Oversized',
          role: 'bout',
          text: 'x'.repeat(MAX_FULL_AUDIT_DOCUMENT_BYTES + 1)
        }
      ]
    },
    413,
    /byte limit/
  );

  const totalOverflow = Array.from({ length: 6 }, (_, index) => ({
    id: `total-${index}`,
    label: `Total ${index}`,
    role: 'bout',
    text: 'x'.repeat(190 * 1024)
  }));
  await expectError({ documents: totalOverflow }, 413, /total size/);

  const secretValue = 'placeholder-value-not-a-real-credential';
  for (const payload of [
    { documents: ALIGNED_DOCUMENTS, apiKey: secretValue },
    { documents: ALIGNED_DOCUMENTS, openaiKey: secretValue },
    { documents: ALIGNED_DOCUMENTS, openai_api_key: secretValue },
    { documents: ALIGNED_DOCUMENTS, options: { apiKey: secretValue } },
    { documents: ALIGNED_DOCUMENTS, providerConfig: { apiKey: secretValue } }
  ]) {
    const body = await expectError(
      payload,
      400,
      /API keys must be configured via server environment variables, not passed in requests/
    );
    assert.equal(JSON.stringify(body).includes(secretValue), false);
  }

  // Sanity check: the same request without key fields succeeds on the enabled server.
  const ok = await postFullAudit(enabledServer.baseUrl, { documents: ALIGNED_DOCUMENTS });
  assert.equal(ok.status, 200);
});
