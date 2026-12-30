import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  b64urlToBytes,
  canonicalJSON,
  sha256Hex
} from '../public/js/canonical.js';
import {
  LEGAL_REVIEW_DISCLAIMER,
  computeBaselineHash,
  computeFinalStampedHash,
  hashReviewReport
} from '../public/js/legal-review.js';
import { verifySignature } from '../public/js/identity.js';
import {
  ADVANCED_TAB_ORDER,
  SIMPLE_TAB_ORDER,
  appTabsForMode,
  tabLabelForMode,
  visibleTabsForMode
} from '../public/js/ui-mode.js';
import {
  SIM_CASE_FORMAT,
  SIM_DEMO_KEY_TAG,
  SIM_DISCLAIMER,
  SIM_EVIDENCE_DIR,
  SIM_MANIFEST_FORMAT,
  SIM_MANIFEST_URL,
  SIM_PROHIBITED_PHRASES,
  runSimCaseReview,
  simCaseFileUrl,
  simFlagsSummary,
  truncateHash,
  verifySimCaseEvidence
} from '../public/js/sim-evidence.js';
import { buildSimEvidence } from '../scripts/generate-sim-evidence.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SIM_DIR = path.join(ROOT, 'public', 'sim-evidence');

const EXPECTED_CASE_FILES = [
  'case-01-marcus-vale.json',
  'case-02-dante-cross.json',
  'case-03-rafael-okafor.json',
  'case-04-andre-kovac.json',
  'case-05-jun-tan.json',
  'case-06-dario-reyes.json'
];

const EXPECTED_FIGHTERS = [
  'Marcus Vale',
  'Dante Cross',
  'Rafael Okafor',
  'Andre Kovac',
  'Jun Tan',
  'Dario Reyes'
];

const normalize = (text) =>
  String(text || '')
    .replace(/\s+/g, ' ')
    .trim();

const manifestRaw = await readFile(path.join(SIM_DIR, 'manifest.json'), 'utf8');
const manifest = JSON.parse(manifestRaw);
const cases = [];
for (const file of EXPECTED_CASE_FILES) {
  const raw = await readFile(path.join(SIM_DIR, file), 'utf8');
  cases.push({ file, raw, data: JSON.parse(raw) });
}
const caseByFile = new Map(cases.map((entry) => [entry.file, entry.data]));
const caseByNumber = new Map(cases.map((entry) => [entry.data.case_number, entry.data]));

const library = JSON.parse(
  await readFile(path.join(ROOT, 'public/js/legal-templates.json'), 'utf8')
);
const indexHtml = await readFile(path.join(ROOT, 'public/index.html'), 'utf8');
const appJs = await readFile(path.join(ROOT, 'public/js/app.js'), 'utf8');
const simJs = await readFile(path.join(ROOT, 'public/js/sim-evidence.js'), 'utf8');
const stylesCss = await readFile(path.join(ROOT, 'public/styles.css'), 'utf8');
const generatorSource = await readFile(
  path.join(ROOT, 'scripts/generate-sim-evidence.mjs'),
  'utf8'
);

const panelStart = indexHtml.indexOf('<section role="tabpanel" id="panel-sim"');
const panelEnd = indexHtml.indexOf('<!-- Developer Tools');
const panelHtml = indexHtml.slice(panelStart, panelEnd);
const panelText = normalize(panelHtml.replace(/<[^>]+>/g, ' '));
const appSimStart = appJs.indexOf('/* Simulated Results');
const appSimEnd = appJs.indexOf('/* Init ---');
const appSim = appJs.slice(appSimStart, appSimEnd);

function caseData(number) {
  const data = caseByNumber.get(number);
  assert.ok(data, `case ${number} fixture exists`);
  return data;
}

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

/* -------------------------------------------------------------------------- */
/* Fixture set and manifest                                                    */
/* -------------------------------------------------------------------------- */

test('manifest and six simulated case fixtures exist with required labeling and portfolio metrics', async () => {
  assert.equal(manifest.format, SIM_MANIFEST_FORMAT);
  assert.equal(manifest.simulated, true);
  assert.equal(manifest.disclaimer, SIM_DISCLAIMER);
  assert.equal(manifest.generated_by, 'scripts/generate-sim-evidence.mjs');

  assert.equal(manifest.simulation.horizon_months, 18);
  assert.equal(manifest.simulation.fighters, 12);
  assert.equal(manifest.simulation.contracts_reviewed, 24);
  assert.equal(manifest.simulation.featured_case_studies, 6);
  assert.equal(manifest.simulation.signing_key.key_tag, SIM_DEMO_KEY_TAG);
  assert.equal(manifest.simulation.signing_key.algorithm, 'Ed25519');
  assert.match(manifest.simulation.signing_key.public_key, /^[A-Za-z0-9_-]{43}$/);
  assert.match(manifest.simulation.signing_key.note, /not a user identity/i);

  assert.deepEqual(manifest.metrics.adverse_clauses_caught, { baseline: 0, with_ptl: 9 });
  assert.deepEqual(manifest.metrics.disputes, { baseline: 4, with_ptl: 1, reduction_pct: 75 });
  assert.equal(manifest.metrics.dispute_cycle_time.baseline, '4 months');
  assert.equal(manifest.metrics.dispute_cycle_time.with_ptl, '3 weeks');
  assert.deepEqual(manifest.metrics.estimated_legal_dispute_cost_saved_usd, {
    min: 48000,
    max: 70000
  });
  assert.equal(manifest.metrics.total_effort_hours, 2.5);

  assert.deepEqual(
    (await readdir(SIM_DIR)).sort(),
    ['manifest.json', ...EXPECTED_CASE_FILES].sort(),
    'only the manifest and six JSON case bundles live under public/sim-evidence (no unlabelled .ots files)'
  );
  assert.deepEqual(manifest.cases.map((entry) => entry.file), EXPECTED_CASE_FILES);
  assert.equal(manifest.cases.length, 6);
  assert.deepEqual(manifest.cases.map((entry) => entry.fighter), EXPECTED_FIGHTERS);

  const requiredCaseStrings = [
    'case_id',
    'title',
    'fighter',
    'manager',
    'promoter',
    'scenario_summary',
    'simulated_outcome',
    'illustrative_contract_text',
    'review_report_hash'
  ];
  for (const [index, entry] of manifest.cases.entries()) {
    const data = caseByFile.get(entry.file);
    assert.ok(data, `${entry.file} parses`);
    assert.equal(data.format, SIM_CASE_FORMAT);
    assert.equal(data.case_id, entry.case_id);
    assert.equal(data.case_id, entry.file.replace(/\.json$/, ''));
    assert.equal(data.case_number, index + 1);
    assert.equal(data.fighter, EXPECTED_FIGHTERS[index]);
    assert.equal(data.simulated, true);
    assert.equal(data.fictional, true);
    assert.equal(data.disclaimer, SIM_DISCLAIMER);
    for (const key of requiredCaseStrings) {
      assert.equal(typeof data[key], 'string', `${data.case_id}.${key}`);
      assert.ok(data[key].length > 0, `${data.case_id}.${key} is non-empty`);
    }
    for (const key of ['fighter', 'manager', 'promoter']) {
      assert.equal(typeof data[key], 'string');
      assert.ok(data[key].length > 0);
    }
    assert.equal(typeof data.failure_archetype.id, 'string');
    assert.equal(typeof data.failure_archetype.label, 'string');
    assert.equal(typeof data.failure_archetype.description, 'string');
    assert.equal(typeof data.baseline_summary.terms, 'string');
    assert.equal(typeof data.baseline_summary.canonical_json, 'string');
    assert.match(data.baseline_summary.baseline_hash, /^[0-9a-f]{64}$/);
    assert.match(data.review_report_hash, /^[0-9a-f]{64}$/);
    assert.equal(Array.isArray(data.review_report.flags), true);
    assert.equal(typeof data.review_report.escalation_required, 'boolean');
    assert.equal(data.review_report.disclaimer, LEGAL_REVIEW_DISCLAIMER);
    assert.match(data.final_stamp.final_stamped_hash, /^[0-9a-f]{64}$/);
    assert.equal(typeof data.public_proof_bundle.signature, 'string');
    assert.equal(typeof data.public_proof_bundle.digest_sha256, 'string');
    assert.equal(manifest.cases[index].review_report_hash, data.review_report_hash);
    assert.equal(manifest.cases[index].final_stamped_hash, data.final_stamp.final_stamped_hash);
  }
});

/* -------------------------------------------------------------------------- */
/* Deterministic heuristic engine + hash chain + signatures                     */
/* -------------------------------------------------------------------------- */

test('baseline and review hashes recompute and rerunning the 14-category engine reproduces every stored review_report_hash', async () => {
  for (const { data } of cases) {
    assert.equal(
      data.baseline_summary.baseline_hash,
      await computeBaselineHash(data.baseline_summary.terms),
      `${data.case_id} baseline hash`
    );
    assert.equal(
      data.baseline_summary.canonical_json,
      canonicalJSON({ baseline_terms: data.baseline_summary.terms }),
      `${data.case_id} baseline canonical JSON`
    );
    assert.equal(
      await hashReviewReport(data.review_report),
      data.review_report_hash,
      `${data.case_id} stored review report hash`
    );

    const rerun = await runSimCaseReview(library, {
      legalText: data.illustrative_contract_text,
      baselineTerms: data.baseline_summary.terms
    });
    assert.equal(rerun.report_hash, data.review_report_hash, `${data.case_id} rerun review hash`);
    assert.deepEqual(rerun.review_report, data.review_report, `${data.case_id} full review report`);
    assert.deepEqual(simFlagsSummary(data.review_report), data.flags_summary);

    assert.equal(data.review_report.scope, 'all_reference_categories');
    assert.equal(data.review_report.compared_reference_ids.length, 14);
    assert.ok(data.review_report.flags.length > 0, `${data.case_id} has flags`);
    assert.ok(data.flags_summary.major > 0, `${data.case_id} has at least one major flag`);

    for (const flag of data.review_report.flags) {
      assert.ok(['major', 'minor'].includes(flag.severity));
      assert.equal(typeof flag.party_impact, 'string');
      assert.ok(flag.party_impact.length > 0);
      assert.equal(typeof flag.clause_ref, 'string');
      assert.ok(flag.clause_ref.length > 0);
      assert.equal(typeof flag.contract_excerpt, 'string');
      assert.equal(typeof flag.reference_excerpt, 'string');
      assert.equal(typeof flag.summary, 'string');
      if (flag.id !== 'ESCALATION_MULTI_MAJOR') {
        assert.ok(
          flag.contract_excerpt.length > 0 || flag.reference_excerpt.length > 0,
          `${data.case_id} ${flag.id} carries an excerpt`
        );
      }
    }
    assert.ok(
      data.illustrative_contract_text.startsWith(
        'SIMULATED PROJECTION — NOT MEASURED DATA. Fictional fighters, managers, and promoters.'
      )
    );
    assert.ok(data.illustrative_contract_text.includes('14. Assignment and Transfer.'));
  }
});

test('Final Stamp signatures, hash chains, and mock OTS receipts verify for all six bundles', async () => {
  for (const { data } of cases) {
    const result = await verifySimCaseEvidence(data);
    assert.equal(result.ok, true, `${data.case_id}: ${JSON.stringify(result.checks)}`);
    for (const [check, ok] of Object.entries(result.checks)) {
      assert.equal(ok, true, `${data.case_id} ${check}`);
    }

    const stamp = data.final_stamp;
    assert.equal(stamp.format, 'ptl-final-stamp-bundle-v1');
    assert.equal(stamp.public_key, manifest.simulation.signing_key.public_key);
    assert.equal(stamp.public_key_jwk.x, stamp.public_key);
    assert.equal(stamp.key_tag, SIM_DEMO_KEY_TAG);
    assert.equal(stamp.signature_algorithm, 'Ed25519');
    assert.equal(stamp.review_report_hash, data.review_report_hash);
    assert.equal(stamp.baseline_hash, data.baseline_summary.baseline_hash);
    assert.equal(stamp.signed_payload.review_report_hash, data.review_report_hash);
    assert.equal(stamp.signed_payload.baseline_hash, data.baseline_summary.baseline_hash);
    assert.equal(stamp.signed_payload.bout_id, stamp.final_text_sha256);
    assert.equal(
      stamp.final_stamped_hash,
      await computeFinalStampedHash({
        finalTextSha256: stamp.final_text_sha256,
        finalSignature: stamp.final_signature,
        otsRef: stamp.ots_ref,
        reviewReportHash: stamp.review_report_hash,
        baselineHash: stamp.baseline_hash,
        referenceId: stamp.reference_id,
        redlineAccepted: stamp.redline_accepted
      }),
      `${data.case_id} final stamped hash recomputes`
    );
    assert.match(stamp.ots_ref, /^mock /);
    assert.equal(stamp.simulation_disclaimer, SIM_DISCLAIMER);
    assert.equal(stamp.ots_receipt.format, 'ptl-mock-ots-v1');
    assert.equal(stamp.ots_receipt.mock, true);
    assert.equal(stamp.ots_receipt.digest_sha256, stamp.final_text_sha256);
    assert.deepEqual(stamp.ots_receipt.calendar_attempts, []);
    assert.match(stamp.ots_receipt.note, /NOT an OpenTimestamps proof/i);

    const bundle = data.public_proof_bundle;
    assert.equal(bundle.alg, 'Ed25519');
    assert.equal(bundle.type, 'contract');
    assert.equal(bundle.key_tag, SIM_DEMO_KEY_TAG);
    assert.equal(bundle.key_mode, 'simulated_demo');
    assert.equal(bundle.public_key, manifest.simulation.signing_key.public_key);
    assert.ok(bundle.statement.startsWith(SIM_DISCLAIMER));
    assert.ok(bundle.statement.includes(data.case_id));
    assert.equal(bundle.ots_base64, '');
    assert.equal(bundle.ots_receipt.format, 'ptl-mock-ots-v1');
    assert.equal(bundle.ots_receipt.mock, true);
    assert.equal(bundle.ots_receipt.digest_sha256, bundle.digest_sha256);

    const proofPayload = {
      alg: bundle.alg,
      counterparty_pubkey: typeof bundle.counterparty_pubkey === 'string' ? bundle.counterparty_pubkey : '',
      public_key: bundle.public_key,
      statement: bundle.statement,
      timestamp: bundle.timestamp,
      type: bundle.type
    };
    const proofBytes = new TextEncoder().encode(canonicalJSON(proofPayload));
    assert.equal(await sha256Hex(proofBytes), bundle.digest_sha256);
    assert.equal(
      await verifySignature(
        proofBytes,
        b64urlToBytes(bundle.signature),
        manifest.simulation.signing_key.public_key
      ),
      true,
      `${data.case_id} proof bundle signature`
    );
    assert.equal(bundle.final_stamped_hash, stamp.final_stamped_hash);
    assert.equal(bundle.timestamp, stamp.stamped_at);
  }
});

test('generator is deterministic and its in-memory output matches the committed fixtures byte-for-byte', async () => {
  const { manifest: generatedManifest, cases: generatedCases } = await buildSimEvidence();
  assert.deepEqual(generatedManifest, manifest);
  assert.equal(generatedCases.length, 6);
  for (const [index, { def, data }] of generatedCases.entries()) {
    assert.equal(def.id, EXPECTED_CASE_FILES[index].replace(/\.json$/, ''));
    assert.equal(
      `${JSON.stringify(data, null, 2)}\n`,
      cases[index].raw,
      `${def.id} matches the committed fixture byte-for-byte`
    );
  }
});

test('only Cases 3 and 5 include a roadmap-preview simulated post-bout attestation', () => {
  for (const { data } of cases) {
    const attestation = data.simulated_post_bout_attestation;
    if (data.case_number === 3 || data.case_number === 5) {
      assert.ok(attestation, `${data.case_id} has the preview`);
      assert.equal(attestation.phase, 'roadmap_preview');
      assert.equal(attestation.simulated, true);
      assert.equal(attestation.disclaimer, SIM_DISCLAIMER);
      assert.match(attestation.note, /roadmap preview/i);
      assert.equal(attestation.data.fighter, `${data.fighter} (fictional)`);
    } else {
      assert.equal(attestation, undefined, `${data.case_id} has no post-bout preview`);
    }
  }

  const okafor = caseData(3).simulated_post_bout_attestation.data;
  assert.equal(okafor.commission_medical_suspension_days, 90);
  assert.ok(okafor.reschedule_deadline_days >= okafor.commission_medical_suspension_days);
  assert.match(okafor.dispute_status, /no dispute/i);

  const tan = caseData(5).simulated_post_bout_attestation.data;
  assert.ok(tan.ppv_share_paid_usd > 0);
  assert.ok(tan.ppv_revenue_reported_usd > tan.ppv_share_paid_usd);
  assert.ok(tan.audit_window_days >= 30);
  assert.match(tan.dispute_status, /no dispute/i);

  assert.deepEqual(
    manifest.cases
      .filter((entry) => entry.has_post_bout_attestation === true)
      .map((entry) => entry.case_number),
    [3, 5]
  );
  assert.equal(caseData(3).flags_summary.major >= 2, true);
  assert.equal(caseData(5).flags_summary.major >= 4, true);
});

/* -------------------------------------------------------------------------- */
/* UI markup, Advanced-only wiring, prohibited wording and self-hosting        */
/* -------------------------------------------------------------------------- */

test('Simulated Results is an Advanced-only tab injected before Developer Tools while Simple and the 7-tab contract stay intact', () => {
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
  assert.equal(appTabsForMode('unknown').includes('sim'), false);
  assert.equal(appTabsForMode('advanced').indexOf('sim'), appTabsForMode('advanced').indexOf('developer') - 1);
  assert.equal(tabLabelForMode('sim', 'advanced'), 'Simulated Results');

  // Static nav stays exactly seven tabs; Simulated Results is injected by app.js.
  const navMatch = indexHtml.match(/<nav class="wrap tabs" role="tablist"[\s\S]*?<\/nav>/);
  assert.ok(navMatch, 'main tablist exists');
  assert.equal([...navMatch[0].matchAll(/role="tab"/g)].length, 7);
  assert.equal(navMatch[0].includes('id="tab-sim"'), false);
  assert.equal(navMatch[0].includes('data-tab="sim"'), false);

  assert.ok(panelStart > 0 && panelEnd > panelStart, 'Simulated Results panel exists');
  assert.ok(indexHtml.indexOf('id="panel-sim"') > indexHtml.indexOf('id="panel-legal"'));
  assert.ok(indexHtml.indexOf('id="panel-sim"') < indexHtml.indexOf('id="panel-developer"'));
  assert.match(
    panelHtml,
    /<section role="tabpanel" id="panel-sim" aria-labelledby="tab-sim" tabindex="0" hidden>/
  );

  // Simple-mode legal markup never mentions Simulated Results or its fixtures.
  const simpleMarkup = indexHtml.slice(
    indexHtml.indexOf('id="legal-simple-view"'),
    indexHtml.indexOf('id="legal-advanced-view"')
  );
  assert.equal(simpleMarkup.includes('Simulated Results'), false);
  assert.equal(simpleMarkup.includes('sim-evidence'), false);
  assert.equal(simpleMarkup.includes('panel-sim'), false);

  assert.match(appJs, /button\.dataset\.tab = SIMULATED_RESULTS_TAB/);
  assert.match(appJs, /tabNav\.insertBefore\(button, developer \|\| null\)/);
  assert.match(appJs, /appTabsForMode\(state\.uiMode\)/);
  assert.match(appJs, /const order = appTabsForMode\(mode\)/);
  assert.match(appJs, /const allowed = appTabsForMode\(next\)/);
  assert.match(appJs, /if \(target === 'sim'\) \{\s*void ensureSimulatedResultsReady\(\);/);
  assert.match(appJs, /tabLabelForMode\(button\.dataset\.tab, mode\)/);
});

test('Simulated Results panel carries the exact banner, KPI strip, comparison table, card actions, limits and pilot callout', () => {
  const disclaimerMatch = panelHtml.match(/<p id="sim-disclaimer">([\s\S]*?)<\/p>/);
  assert.ok(disclaimerMatch, 'top disclaimer exists');
  assert.equal(disclaimerMatch[1], SIM_DISCLAIMER);

  for (const expected of [
    'Adverse Clauses Caught',
    '0 → 9',
    'Disputes',
    '4 → 1 (−75%)',
    'Dispute Cycle Time',
    '4 mo → 3 wk',
    'Estimated Legal/Dispute Cost Saved',
    '$48k–$70k',
    'For 2.5 hrs total effort',
    'Without PTL vs. with PTL',
    'Without PTL (simulated baseline)',
    'With PTL (simulated projection)',
    '24 signed ad hoc, no systematic reference check',
    '24 reviewed against all 14 reference categories',
    '4 months',
    '3 weeks',
    '$48k–$70k saved',
    '2.5 hrs',
    'What This Simulation Does NOT Prove',
    'Promoter cooperation is assumed',
    'The heuristic review engine has limits',
    'A hash chain is not legal enforcement',
    'Nothing here is measured field data',
    'Offline OTS receipts are mock-labelled',
    'Live Pilot Targets',
    'lockekdauch@proton.me'
  ]) {
    assert.ok(panelText.includes(expected), `Simulated Results panel includes: ${expected}`);
  }

  assert.match(panelHtml, /id="sim-kpis"/);
  assert.match(panelHtml, /id="sim-cases-status"/);
  assert.match(panelHtml, /id="sim-cases"/);
  assert.match(panelHtml, /id="sim-inspector" hidden/);
  assert.match(panelHtml, /id="btn-sim-inspector-close"/);
  assert.match(panelHtml, /href="mailto:lockekdauch@proton\.me\?subject=PTL%20MMA%20pilot"/);
  assert.match(panelHtml, /href="mailto:lockekdauch@proton\.me"/);

  // Interactive card/inspector/verify/download wiring in app.js.
  assert.ok(appSim.length > 0, 'Simulated Results app section exists');
  for (const expected of [
    "simActionButton('Inspect Evidence', 'primary', 'inspect'",
    "simActionButton('Verify in App', '', 'verify'",
    "simActionButton('Download Proof Bundle', '', 'download'",
    'Hash-chain breakdown: baseline → review → final',
    'Raw canonical JSON',
    'Exact review flags',
    'Simulated post-bout attestation',
    "state.verify.proof = { kind: 'mock', receipt: bundle.ots_receipt }",
    "selectTab('verify')",
    'await runVerification()',
    'verifySimCaseEvidence(data)',
    'downloadFile(`${base}.json`',
    'downloadFile(`${base}.ots`',
    'bundle.ots_base64',
    'truncateHash(value)',
    'simFlagCountLabel(data.review_report)'
  ]) {
    assert.ok(appSim.includes(expected), `Simulated Results app wiring includes: ${expected}`);
  }
  assert.match(appSim, /function ensureSimulatedResultsReady\(/);
  assert.match(appSim, /async function loadSimulatedResults\(/);
  assert.match(appSim, /async function openSimInspector\(/);
  assert.match(appSim, /async function verifySimCaseInApp\(/);
  assert.match(appSim, /function downloadSimCaseBundle\(/);
  assert.match(appSim, /fetch\(SIM_MANIFEST_URL/);
  assert.match(appSim, /fetch\(simCaseFileUrl\(entry\.file\)/);
  assert.match(appSim, /SIM_DISCLAIMER/);

  // Styles for the new panel exist and the Simple/Advanced visibility CSS is unchanged.
  for (const selector of [
    '.sim-banner',
    '.sim-kpis',
    '.sim-kpi',
    '.sim-compare-table',
    '.sim-cases',
    '.sim-case-card',
    '.sim-card-banner',
    '.sim-chain',
    '.sim-inspector',
    '.sim-flags',
    '.sim-attestation',
    '.sim-callout'
  ]) {
    assert.ok(stylesCss.includes(selector), `styles.css includes ${selector}`);
  }
  assert.match(stylesCss, /\.ui-mode-simple \.mode-advanced-only/);
  assert.match(stylesCss, /\.ui-mode-advanced \.mode-simple-only/);
});

test('Simulated Results avoids prohibited wording and loads zero third-party scripts or resources', () => {
  const fixturesAndSurface = [
    manifestRaw,
    ...cases.map((entry) => entry.raw),
    panelHtml,
    appSim,
    generatorSource
  ]
    .join('\n')
    .toLowerCase();
  for (const phrase of SIM_PROHIBITED_PHRASES) {
    assert.equal(
      fixturesAndSurface.includes(phrase.toLowerCase()),
      false,
      `prohibited wording found in Simulated Results: ${phrase}`
    );
  }
  // The Simulated Results panel is static markup: no scripts, frames, images,
  // stylesheets, inline handlers, or external URLs (only mailto links).
  assert.doesNotMatch(panelHtml, /<script\b|<iframe\b|<img\b|<link\b|<form\b/i);
  assert.doesNotMatch(panelHtml, /\son[a-z]+\s*=/i);
  assert.doesNotMatch(panelHtml, /javascript:/i);
  assert.doesNotMatch(panelHtml, /(?:href|src)="(?:https?:)?\/\//i);
  const panelUrls = [...panelHtml.matchAll(/(?:href|src)="([^"]+)"/g)].map((match) => match[1]);
  assert.ok(panelUrls.length > 0);
  for (const url of panelUrls) {
    assert.equal(
      url.startsWith('mailto:') || url.startsWith('#'),
      true,
      `unexpected resource URL in Simulated Results panel: ${url}`
    );
  }

  // Simulated evidence fetches only root-absolute, first-party paths.
  const fetchCalls = [...appSim.matchAll(/fetch\(/g)];
  assert.ok(fetchCalls.length >= 2, 'manifest and case fixtures are fetched');
  assert.match(appSim, /fetch\(SIM_MANIFEST_URL/);
  assert.match(appSim, /fetch\(simCaseFileUrl\(entry\.file\)/);
  assert.equal(SIM_EVIDENCE_DIR, '/sim-evidence/');
  assert.equal(SIM_MANIFEST_URL, '/sim-evidence/manifest.json');
  assert.equal(SIM_MANIFEST_URL.startsWith('/'), true);
  assert.equal(SIM_EVIDENCE_DIR.startsWith('/'), true);
  assert.equal(simCaseFileUrl('case-01-marcus-vale.json'), '/sim-evidence/case-01-marcus-vale.json');
  assert.equal(simCaseFileUrl('/case-01-marcus-vale.json'), '/sim-evidence/case-01-marcus-vale.json');
  assert.doesNotMatch(appSim, /https?:\/\//i);
  assert.doesNotMatch(simJs, /https?:\/\//i);
  assert.doesNotMatch(generatorSource, /https?:\/\//i);
  assert.doesNotMatch(simJs, /document\.|window\.|localStorage|sessionStorage/);
  assert.equal(simJs.includes('eval('), false);
  assert.equal(simJs.includes('new Function'), false);

  // Full app keeps only its own module script and first-party stylesheet.
  const scriptTags = [...indexHtml.matchAll(/<script\b[^>]*>/gi)].map((match) => match[0]);
  assert.equal(scriptTags.length, 1);
  assert.match(scriptTags[0], /src="\/js\/app\.js"/);
  assert.equal(/https?:\/\//i.test(scriptTags[0]), false);

  // truncateHash helper produces the short form used on cards.
  assert.equal(truncateHash('0123456789abcdef0123456789abcdef'), '0123456789…abcdef');
  assert.equal(truncateHash(''), '—');
});

/* -------------------------------------------------------------------------- */
/* Static server routes                                                        */
/* -------------------------------------------------------------------------- */

let appServer;

before(async () => {
  const port = await getFreePort();
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      PINATA_JWT: '',
      PILOT_WEBHOOK_URL: '',
      OPENAI_API_KEY: '',
      ANTHROPIC_API_KEY: '',
      OLLAMA_HOST: ''
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let output = '';
  child.stdout.on('data', (chunk) => (output += chunk));
  child.stderr.on('data', (chunk) => (output += chunk));
  const baseUrl = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 80; i += 1) {
    if (child.exitCode !== null) throw new Error(`Server exited early: ${output}`);
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) break;
    } catch {
      /* server still starting */
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
    if (i === 79) throw new Error(`Server did not start: ${output}`);
  }
  appServer = {
    baseUrl,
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
});

after(async () => {
  if (appServer) await appServer.stop();
});

test('server serves the /sim-evidence/*.json fixtures, the sim helper module and the Advanced panel markup with security headers', async () => {
  const manifestRes = await fetch(`${appServer.baseUrl}/sim-evidence/manifest.json`);
  assert.equal(manifestRes.status, 200);
  assert.match(manifestRes.headers.get('content-type'), /^application\/json; charset=utf-8/);
  assert.equal(manifestRes.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(manifestRes.headers.get('referrer-policy'), 'no-referrer');
  assert.match(manifestRes.headers.get('content-security-policy'), /script-src 'self'/);
  assert.equal(await manifestRes.text(), manifestRaw);

  for (const { file, raw } of cases) {
    const res = await fetch(`${appServer.baseUrl}/sim-evidence/${file}`);
    assert.equal(res.status, 200, `/sim-evidence/${file}`);
    assert.match(res.headers.get('content-type'), /^application\/json; charset=utf-8/);
    assert.equal(await res.text(), raw, `/sim-evidence/${file} is served verbatim`);
  }

  const helperRes = await fetch(`${appServer.baseUrl}/js/sim-evidence.js`);
  assert.equal(helperRes.status, 200);
  assert.match(helperRes.headers.get('content-type'), /^text\/javascript; charset=utf-8/);

  const appRes = await fetch(`${appServer.baseUrl}/app`);
  assert.equal(appRes.status, 200);
  const appText = await appRes.text();
  assert.ok(appText.includes('id="panel-sim"'));
  assert.ok(appText.includes('id="sim-disclaimer"'));
  assert.ok(appText.includes('mailto:lockekdauch@proton.me'));

  const missing = await fetch(`${appServer.baseUrl}/sim-evidence/case-99-missing.json`);
  assert.equal(missing.status, 404);
  const rawManifest = await fetch(`${appServer.baseUrl}/sim-evidence/manifest.json`, {
    headers: { Accept: 'text/html' }
  });
  assert.equal(rawManifest.status, 200);
});
