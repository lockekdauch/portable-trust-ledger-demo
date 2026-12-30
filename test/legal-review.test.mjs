import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  FINAL_STAMP_DISCLAIMER,
  LEGAL_REVIEW_DISCLAIMER,
  MAX_FLAGS,
  MAX_LEGAL_TEXT_BYTES,
  MAX_BASELINE_BYTES,
  REFERENCE_VERSION,
  appendReviewStage,
  buildFinalStampBundle,
  buildLegalLineage,
  buildReviewReport,
  compareFlags,
  computeBaselineHash,
  computeFinalStampedHash,
  computeProposedRedlineHash,
  detokenizePii,
  finalizeFlags,
  findReferenceTemplate,
  hashReviewReport,
  isFlagOnlyTemplate,
  normalizeReviewChain,
  parseContractClauses,
  redactPii,
  reviewChainStageStatus,
  runLegalReview,
  sanitizeLegalLineage,
  validateReferenceLibrary
} from '../public/js/legal-review.js';
import {
  BOUTS_STORAGE_KEY,
  createBoutRecord,
  exportDashboardJson,
  parseDashboardImport,
  parseStoredBouts,
  sanitizeBoutRecord,
  upsertBout
} from '../public/js/bouts.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const templateLibrary = JSON.parse(await readFile(path.join(ROOT, 'public/js/legal-templates.json'), 'utf8'));
const cssText = await readFile(path.join(ROOT, 'public/styles.css'), 'utf8');
const DIGEST_A = 'a'.repeat(64);
const DIGEST_B = 'b'.repeat(64);
const DIGEST_C = 'c'.repeat(64);
const digestOf = (char) => char.repeat(64);

function template(id) {
  return findReferenceTemplate(templateLibrary, id);
}

function sampleBundle(digest = DIGEST_A, timestamp = '2026-12-20T12:00:00.000Z') {
  return {
    format: 'ptl-simple-contract-v1',
    type: 'simple-contract',
    timestamp,
    digest_sha256: digest
  };
}

function sampleBout(overrides = {}) {
  return createBoutRecord({
    bundle: sampleBundle(),
    eventName: 'Iron Fist 12 — Main Event',
    date: '2026-12-20',
    weightClass: '155 lb Lightweight',
    isMma: true,
    status: 'ANCHORED',
    now: '2026-12-20T12:05:00.000Z',
    ...overrides
  });
}

async function review(id, legalText, baselineTerms = 'Baseline intent for the bout agreement.') {
  const reference = template(id);
  return runLegalReview({
    baselineTerms,
    legalText,
    template: reference,
    referenceId: reference.id,
    referenceVersion: templateLibrary.version
  });
}

/* -------------------------------------------------------------------------- */
/* Server helpers                                                              */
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

async function startAppServer(extraEnv = {}) {
  const port = await getFreePort();
  const env = {
    ...process.env,
    PORT: String(port),
    HOST: '127.0.0.1',
    PINATA_JWT: '',
    PILOT_WEBHOOK_URL: '',
    OPENAI_API_KEY: '',
    ANTHROPIC_API_KEY: '',
    OLLAMA_HOST: '',
    ...extraEnv
  };
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let output = '';
  child.stdout.on('data', (chunk) => {
    output += chunk;
  });
  child.stderr.on('data', (chunk) => {
    output += chunk;
  });

  const baseUrl = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 80; i += 1) {
    if (child.exitCode !== null) throw new Error(`Server exited early: ${output}`);
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) {
        return {
          baseUrl,
          child,
          logs: () => output,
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
    } catch {
      /* server still starting */
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  child.kill('SIGKILL');
  throw new Error(`Server did not start: ${output}`);
}

async function startMockOllama(handler) {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const bodyText = Buffer.concat(chunks).toString('utf8');
    const request = { url: req.url, headers: req.headers, body: bodyText };
    requests.push(request);
    const result = await handler(request);
    res.writeHead(result.status || 200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(result.json));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () => new Promise((resolve) => server.close(resolve))
  };
}

let mainServer;
before(async () => {
  mainServer = await startAppServer();
});
after(async () => {
  await mainServer?.stop();
});

const EXCLUSIVITY_60_MONTHS = [
  'Section 4.1 Exclusivity. Fighter grants Promoter exclusive rights to promote Fighter professional MMA bouts for a term of 60 months worldwide, with no guaranteed bout minimum.',
  'Section 4.2 Payment. Promoter shall pay Fighter a purse of $25,000 within 30 days after the bout.'
].join('\n\n');

const EXCLUSIVITY_COMPLIANT = [
  'Section 4.2 Exclusivity. Fighter grants Promoter exclusive rights to promote Fighter professional MMA bouts for a period of 24 months, within a geographic radius of 500 miles of Las Vegas, subject to Promoter offering Fighter not fewer than 3 bouts during the term.'
].join('\n');

const HEURISTIC_REQUEST = (overrides = {}) => ({
  baselineTerms: 'The bout agreement should be balanced and time-limited.',
  baselineHash: digestOf('1'),
  legalText: EXCLUSIVITY_60_MONTHS,
  referenceId: 'ref_exclusivity_bout',
  mode: 'heuristic',
  ...overrides
});

/* -------------------------------------------------------------------------- */
/* 5.1 Backward compatibility                                                  */
/* -------------------------------------------------------------------------- */

test('v0.1 bout records without legal_lineage still load, sanitize, upsert and export', () => {
  const v01 = sampleBout();
  assert.equal('legal_lineage' in v01, false);

  const stored = JSON.stringify([v01]);
  const loaded = parseStoredBouts(stored);
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].id, DIGEST_A);
  assert.equal(loaded[0].eventName, 'Iron Fist 12 — Main Event');
  assert.equal(loaded[0].status, 'ANCHORED');
  assert.equal('legal_lineage' in loaded[0], false);

  const { bouts, created } = upsertBout([], v01);
  assert.equal(created, true);
  assert.equal(bouts.length, 1);
  const exported = JSON.parse(exportDashboardJson(bouts, '2026-12-30T00:00:00.000Z'));
  assert.equal(exported.bouts[0].id, DIGEST_A);
  assert.equal('legal_lineage' in exported.bouts[0], false);
  assert.equal(parseDashboardImport(JSON.stringify(exported)).length, 1);
});

test('adding legal_lineage to a v0.1 record preserves existing fields and lineage on re-save', () => {
  const lineage = buildLegalLineage({
    baselineHash: digestOf('2'),
    intakeDocSha256: digestOf('3'),
    intakeFilename: 'contract.txt',
    intakeSource: 'text-file',
    reviewReportHash: digestOf('4'),
    referenceId: 'ref_exclusivity_bout',
    referenceVersion: REFERENCE_VERSION,
    flags: [
      {
        id: 'REF_EXCLUSIVITY_BOUT_TERM_EXCEEDS_24_MONTHS',
        severity: 'major',
        party_impact: 'fighter',
        clause_ref: 'Section 4.1',
        contract_excerpt: '60 months',
        reference_excerpt: '24 months',
        summary: 'Term exceeds 24 months.',
        asymmetry_flag: true,
        escalation_recommended: true
      }
    ],
    proposedRedlineHash: digestOf('5'),
    redlineAccepted: true
  });

  const base = sampleBout();
  const withLineage = sanitizeBoutRecord({ ...base, legal_lineage: lineage });
  assert.equal(withLineage.id, base.id);
  assert.equal(withLineage.eventName, base.eventName);
  assert.equal(withLineage.status, base.status);
  assert.equal(withLineage.publicBundle.digest_sha256, base.publicBundle.digest_sha256);
  assert.deepEqual(withLineage.legal_lineage, lineage);
  assert.equal(withLineage.legal_lineage.flags.length, 1);
  assert.equal(withLineage.legal_lineage.redline_accepted, true);

  // Re-saving the same contract from Create Contract (no lineage supplied) keeps it.
  const { bouts, created } = upsertBout([withLineage], sampleBout({ eventName: 'Renamed Bout' }));
  assert.equal(created, false);
  assert.equal(bouts[0].eventName, 'Renamed Bout');
  assert.deepEqual(bouts[0].legal_lineage, lineage);
  assert.equal('legal_lineage' in sanitizeBoutRecord(base), false);
});

test('ptl_mma_bouts_v1 key and dashboard JSON export/import preserve legal_lineage', () => {
  assert.equal(BOUTS_STORAGE_KEY, 'ptl_mma_bouts_v1');
  const lineage = buildLegalLineage({
    baselineHash: digestOf('6'),
    intakeDocSha256: digestOf('7'),
    intakeSource: 'paste',
    reviewReportHash: digestOf('8'),
    referenceId: 'ref_purse_schedule',
    referenceVersion: REFERENCE_VERSION,
    flags: []
  });
  const record = sanitizeBoutRecord({ ...sampleBout(), legal_lineage: lineage });
  assert.deepEqual(record.legal_lineage, lineage);

  const loaded = parseStoredBouts(JSON.stringify([record]));
  assert.deepEqual(loaded[0].legal_lineage, lineage);

  const exported = JSON.parse(exportDashboardJson([record], '2026-12-30T00:00:00.000Z'));
  assert.equal(exported.bouts[0].legal_lineage.review_report_hash, digestOf('8'));
  const imported = parseDashboardImport(JSON.stringify(exported));
  assert.deepEqual(imported[0].legal_lineage, lineage);
});

/* -------------------------------------------------------------------------- */
/* 5.2 Deterministic diff                                                      */
/* -------------------------------------------------------------------------- */

test('heuristic exclusivity flags a 60-month term as major, asymmetric and fighter-impacting', async () => {
  const { review_report } = await review('ref_exclusivity_bout', EXCLUSIVITY_60_MONTHS);
  const termFlag = review_report.flags.find((flag) => flag.id.endsWith('TERM_EXCEEDS_24_MONTHS'));
  assert.ok(termFlag, 'term flag present');
  assert.equal(termFlag.severity, 'major');
  assert.equal(termFlag.asymmetry_flag, true);
  assert.equal(termFlag.party_impact, 'fighter');
  assert.equal(termFlag.escalation_recommended, true);
  assert.equal(review_report.escalation_required, true);
  assert.equal(review_report.disclaimer, LEGAL_REVIEW_DISCLAIMER);
  for (const flag of review_report.flags) {
    assert.ok(flag.contract_excerpt.length <= 500);
    assert.ok(flag.reference_excerpt.length <= 500);
    assert.ok(flag.summary.length <= 200);
  }
});

test('heuristic exclusivity produces no major flags for 24 months, 500 miles and 3 guaranteed bouts', async () => {
  const { review_report } = await review('ref_exclusivity_bout', EXCLUSIVITY_COMPLIANT);
  assert.deepEqual(review_report.flags, []);
  assert.equal(review_report.escalation_required, false);
  assert.equal(review_report.redline_draft, null);
});

test('heuristic review is deterministic for identical input', async () => {
  const first = await review('ref_exclusivity_bout', EXCLUSIVITY_60_MONTHS);
  const second = await review('ref_exclusivity_bout', EXCLUSIVITY_60_MONTHS);
  assert.deepEqual(first.review_report, second.review_report);
  assert.equal(first.report_hash, second.report_hash);
  assert.match(first.report_hash, /^[0-9a-f]{64}$/);
});

test('finalizeFlags sorts major before minor, asymmetry, party impact and clause_ref', () => {
  const raw = [
    { id: 'F_MINOR_MUTUAL', severity: 'minor', party_impact: 'mutual', asymmetry_flag: true, clause_ref: 'Section 1.1', summary: 'minor mutual' },
    { id: 'F_MINOR_PROMOTER', severity: 'minor', party_impact: 'promoter', asymmetry_flag: true, clause_ref: 'Section 1.1', summary: 'minor promoter' },
    { id: 'F_MINOR_FIGHTER_NO_ASYM', severity: 'minor', party_impact: 'fighter', asymmetry_flag: false, clause_ref: 'Section 1.1', summary: 'minor fighter no asymmetry' },
    { id: 'F_MINOR_FIGHTER_B', severity: 'minor', party_impact: 'fighter', asymmetry_flag: true, clause_ref: 'Section 4.2', summary: 'minor fighter B' },
    { id: 'F_MINOR_FIGHTER_A', severity: 'minor', party_impact: 'fighter', asymmetry_flag: true, clause_ref: 'Section 1.1', summary: 'minor fighter A' },
    { id: 'F_MINOR_MUTUAL_NO_ASYM', severity: 'minor', party_impact: 'mutual', asymmetry_flag: false, clause_ref: 'Section 1.1', summary: 'minor mutual no asymmetry' },
    { id: 'F_MAJOR_FIGHTER_B', severity: 'major', party_impact: 'fighter', asymmetry_flag: true, clause_ref: 'Section 4.2', summary: 'major fighter B' }
  ];
  const flags = finalizeFlags(raw);
  assert.deepEqual(
    flags.map((flag) => flag.id),
    [
      'F_MAJOR_FIGHTER_B',
      'F_MINOR_FIGHTER_A',
      'F_MINOR_FIGHTER_B',
      'F_MINOR_MUTUAL',
      'F_MINOR_PROMOTER',
      'F_MINOR_FIGHTER_NO_ASYM',
      'F_MINOR_MUTUAL_NO_ASYM'
    ]
  );
  for (let i = 0; i < flags.length - 1; i += 1) {
    assert.ok(compareFlags(flags[i], flags[i + 1]) <= 0);
  }
});

test('finalizeFlags caps flags at 20 and appends a TRUNCATED flag when flags are suppressed', () => {
  const raw = Array.from({ length: 30 }, (_, index) => ({
    id: `FLAG_${String(index + 1).padStart(2, '0')}`,
    severity: 'minor',
    party_impact: 'mutual',
    clause_ref: `Section ${String(index + 1).padStart(2, '0')}`,
    summary: `Flag ${index + 1}`
  }));
  const flags = finalizeFlags(raw);
  assert.equal(flags.length, MAX_FLAGS);
  assert.equal(flags.length, 20);
  assert.equal(flags.at(-1).id, 'TRUNCATED');
  assert.equal(flags.at(-1).summary, '11 additional flags suppressed; see full report');

  const exact = finalizeFlags(raw.slice(0, 20));
  assert.equal(exact.length, 20);
  assert.equal(exact.some((flag) => flag.id === 'TRUNCATED'), false);
});

test('parseContractClauses extracts numbered Section references and flags use them', async () => {
  const parsed = parseContractClauses(
    '1. Term. The term is 60 months.\n2. Payment. Payment is due within 30 days.\nSection 4.2 Exclusivity. Worldwide exclusivity applies.'
  );
  assert.deepEqual(
    parsed.map((clause) => clause.ref),
    ['Section 1', 'Section 2', 'Section 4.2']
  );
  assert.match(parsed[2].text, /Worldwide exclusivity applies/);

  const { review_report } = await review('ref_exclusivity_bout', EXCLUSIVITY_60_MONTHS);
  const termFlag = review_report.flags.find((flag) => flag.id.endsWith('TERM_EXCEEDS_24_MONTHS'));
  assert.equal(termFlag.clause_ref, 'Section 4.1');
});

test('redline draft contains at most five deterministic suggestions', async () => {
  const { review_report } = await review('ref_exclusivity_bout', EXCLUSIVITY_60_MONTHS);
  assert.ok(review_report.redline_draft);
  const lines = review_report.redline_draft.split('\n');
  assert.ok(lines.length >= 1 && lines.length <= 5);
  const second = await review('ref_exclusivity_bout', EXCLUSIVITY_60_MONTHS);
  assert.equal(review_report.redline_draft, second.review_report.redline_draft);
});

/* -------------------------------------------------------------------------- */
/* 5.3 Hash chain                                                              */
/* -------------------------------------------------------------------------- */

test('baseline → review report → final stamp hash chain computes consistently', async () => {
  const baselineTerms = 'The bout agreement should be balanced and time-limited.';
  const baselineHash = await computeBaselineHash(baselineTerms);
  assert.match(baselineHash, /^[0-9a-f]{64}$/);

  const { review_report, report_hash } = await review('ref_exclusivity_bout', EXCLUSIVITY_60_MONTHS, baselineTerms);
  assert.equal(await hashReviewReport(review_report), report_hash);
  assert.match(report_hash, /^[0-9a-f]{64}$/);

  const finalTextSha256 = await computeBaselineHash(`${EXCLUSIVITY_60_MONTHS}\nFinal redline.`);
  const redlineHash = await computeProposedRedlineHash(review_report.redline_draft);
  assert.match(redlineHash, /^[0-9a-f]{64}$/);

  const finalStampedHash = await computeFinalStampedHash({
    finalTextSha256,
    finalSignature: 'c2lnbmF0dXJl',
    otsRef: 'ots-ref-1',
    reviewReportHash: report_hash,
    baselineHash,
    referenceId: 'ref_exclusivity_bout',
    redlineAccepted: true
  });
  assert.match(finalStampedHash, /^[0-9a-f]{64}$/);

  const bundle = buildFinalStampBundle({
    boutId: DIGEST_A,
    finalTextSha256,
    finalSignature: 'c2lnbmF0dXJl',
    otsRef: 'ots-ref-1',
    reviewReportHash: report_hash,
    baselineHash,
    referenceId: 'ref_exclusivity_bout',
    referenceVersion: REFERENCE_VERSION,
    redlineAccepted: true,
    finalStampedHash,
    stampedAt: '2026-12-30T10:30:00.000Z',
    publicKey: 'public-key',
    publicKeyJwk: { kty: 'OKP', crv: 'Ed25519' }
  });
  assert.equal(bundle.review_report_hash, report_hash);
  assert.equal(bundle.baseline_hash, baselineHash);
  assert.equal(bundle.final_stamped_hash, finalStampedHash);
  assert.equal(bundle.disclaimer, FINAL_STAMP_DISCLAIMER);
  assert.equal(bundle.public_key, 'public-key');
  assert.deepEqual(bundle.public_key_jwk, { kty: 'OKP', crv: 'Ed25519' });
  assert.equal(bundle.redline_accepted, true);

  const lineage = buildLegalLineage({
    baselineHash,
    intakeDocSha256: finalTextSha256,
    intakeSource: 'paste',
    reviewReportHash: report_hash,
    referenceId: 'ref_exclusivity_bout',
    flags: review_report.flags,
    proposedRedlineHash: redlineHash,
    redlineAccepted: true,
    finalStampedHash,
    finalSignature: 'c2lnbmF0dXJl',
    finalOtsRef: 'ots-ref-1',
    stampedAt: '2026-12-30T10:30:00.000Z'
  });
  assert.equal(lineage.baseline_hash, baselineHash);
  assert.equal(lineage.review_report_hash, report_hash);
  assert.equal(lineage.final_stamped_hash, finalStampedHash);
});

test('review_report_hash changes when flags change', async () => {
  const strict = await review('ref_exclusivity_bout', EXCLUSIVITY_60_MONTHS);
  const compliant = await review('ref_exclusivity_bout', EXCLUSIVITY_COMPLIANT);
  assert.notEqual(strict.report_hash, compliant.report_hash);
  assert.notDeepEqual(strict.review_report.flags, compliant.review_report.flags);
});

test('final_stamped_hash changes when redline is accepted', async () => {
  const base = {
    finalTextSha256: digestOf('9'),
    finalSignature: 'c2lnbmF0dXJl',
    otsRef: 'ots-ref-2',
    reviewReportHash: digestOf('8'),
    baselineHash: digestOf('7'),
    referenceId: 'ref_exclusivity_bout'
  };
  const rejected = await computeFinalStampedHash({ ...base, redlineAccepted: false });
  const accepted = await computeFinalStampedHash({ ...base, redlineAccepted: true });
  assert.notEqual(rejected, accepted);
  assert.equal(await computeFinalStampedHash({ ...base, redlineAccepted: true }), accepted);
});

/* -------------------------------------------------------------------------- */
/* 5.4 Offline / no-key fallback + server endpoints                            */
/* -------------------------------------------------------------------------- */

test('POST /api/legal-review heuristic works with no external env keys', async () => {
  const response = await fetch(`${mainServer.baseUrl}/api/legal-review`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(HEURISTIC_REQUEST())
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.mode, 'heuristic');
  assert.equal(typeof body.timing_ms, 'number');
  assert.ok(body.timing_ms >= 0);
  assert.match(body.report_hash, /^[0-9a-f]{64}$/);
  assert.equal(body.review_report.disclaimer, LEGAL_REVIEW_DISCLAIMER);
  assert.equal(body.review_report.reference_id, 'ref_exclusivity_bout');
  assert.equal(body.review_report.reference_version, templateLibrary.version);
  assert.ok(body.review_report.flags.length >= 1);
  assert.equal(await hashReviewReport(body.review_report), body.report_hash);

  const expected = await review('ref_exclusivity_bout', EXCLUSIVITY_60_MONTHS);
  assert.equal(body.report_hash, expected.report_hash);

  const { mode: _omitted, ...withoutMode } = HEURISTIC_REQUEST();
  const defaulted = await fetch(`${mainServer.baseUrl}/api/legal-review`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(withoutMode)
  });
  assert.equal(defaulted.status, 200);
  assert.equal((await defaulted.json()).mode, 'heuristic');

  const invalidMode = await fetch(`${mainServer.baseUrl}/api/legal-review`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(HEURISTIC_REQUEST({ mode: 'bogus' }))
  });
  assert.equal(invalidMode.status, 400);
  assert.match((await invalidMode.json()).error, /mode must be/);
});

test('GET /api/health reports provider availability booleans only', async () => {
  const response = await fetch(`${mainServer.baseUrl}/api/health`);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body, {
    providers: { openai: false, anthropic: false, ollama: false },
    heuristic: true
  });
  const raw = JSON.stringify(body);
  assert.equal(/key|secret|token/i.test(raw), false);
});

test('POST /api/legal-review external without server API key returns 400 with clear message', async () => {
  const response = await fetch(`${mainServer.baseUrl}/api/legal-review`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(
      HEURISTIC_REQUEST({
        mode: 'external',
        providerConfig: { providerId: 'openai' }
      })
    )
  });
  assert.equal(response.status, 400);
  const body = await response.json();
  assert.equal(
    body.error,
    'External mode requires server-side API key configuration. Set OPENAI_API_KEY or ANTHROPIC_API_KEY env var. Falling back to heuristic is recommended.'
  );
});

test('POST /api/legal-review rejects key-like providerConfig fields with 400', async () => {
  const badConfigs = [
    { providerId: 'openai', apiKey: 'sk-fake' },
    { providerId: 'openai', key: 'sk-fake' },
    { providerId: 'openai', token: 'sk-fake' },
    { providerId: 'openai', secret: 'sk-fake' },
    { providerId: 'openai', nested: { api_key: 'sk-fake' } }
  ];
  for (const providerConfig of badConfigs) {
    const response = await fetch(`${mainServer.baseUrl}/api/legal-review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(HEURISTIC_REQUEST({ mode: 'external', providerConfig }))
    });
    assert.equal(response.status, 400);
    const body = await response.json();
    assert.equal(
      body.error,
      'API keys must be configured via server environment variables, not passed in requests.'
    );
  }
});

test('POST /api/legal-review enforces 50 KB baseline and 200 KB contract limits with 413', async () => {
  const oversizedBaseline = await fetch(`${mainServer.baseUrl}/api/legal-review`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(
      HEURISTIC_REQUEST({
        baselineTerms: 'a'.repeat(MAX_BASELINE_BYTES + 1)
      })
    )
  });
  assert.equal(oversizedBaseline.status, 413);
  assert.match((await oversizedBaseline.json()).error, /baselineTerms exceeds/);

  const oversizedContract = await fetch(`${mainServer.baseUrl}/api/legal-review`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(
      HEURISTIC_REQUEST({
        legalText: 'a'.repeat(MAX_LEGAL_TEXT_BYTES + 1)
      })
    )
  });
  assert.equal(oversizedContract.status, 413);
  assert.match((await oversizedContract.json()).error, /legalText exceeds/);
});

test('POST /api/legal-review falls back to heuristic when external returns malformed JSON', async () => {
  const mock = await startMockOllama(() => ({
    json: { message: { content: 'this is not json' } }
  }));
  const app = await startAppServer({ OLLAMA_HOST: mock.url });
  try {
    const response = await fetch(`${app.baseUrl}/api/legal-review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(
        HEURISTIC_REQUEST({
          mode: 'external',
          providerConfig: { providerId: 'ollama' }
        })
      )
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.mode, 'heuristic');
    assert.match(body.warning, /malformed JSON/i);
    assert.match(body.warning, /fell back to deterministic heuristic mode/i);
    assert.equal(body.review_report.disclaimer, LEGAL_REVIEW_DISCLAIMER);
    assert.ok(body.review_report.flags.length >= 1);

    const expected = await review('ref_exclusivity_bout', EXCLUSIVITY_60_MONTHS);
    assert.equal(body.report_hash, expected.report_hash);
    assert.equal(mock.requests.length, 1);
    assert.match(app.logs(), /External mode fell back to heuristic/i);
  } finally {
    await app.stop();
    await mock.close();
  }
});

test('POST /api/legal-review external mode redacts PII and restores names locally', async () => {
  const mock = await startMockOllama(() => ({
    json: {
      message: {
        content: JSON.stringify({
          flags: [
            {
              id: 'EXT_TERM_1',
              severity: 'major',
              party_impact: 'fighter',
              clause_ref: 'Section 4.1',
              contract_excerpt: '[PARTY_A] grants [PARTY_B] an exclusive term of 60 months.',
              reference_excerpt: 'not exceeding 24 months',
              summary: '[PARTY_A] exclusive term exceeds the reference baseline.',
              asymmetry_flag: true,
              escalation_recommended: true
            }
          ],
          redline_draft: 'Replace the 60-month term benefiting [PARTY_B] with 24 months.'
        })
      }
    }
  }));
  const app = await startAppServer({ OLLAMA_HOST: mock.url });
  try {
    const legalText = [
      'Section 4.1 Exclusivity. John Smith grants Acme Promotions LLC exclusive rights to promote his MMA bouts for 60 months worldwide with no guaranteed bouts.',
      'Section 9.2 Notices. Notices may be sent to Jane Doe at 555-123-4567 or jane@example.com on 2026-12-30.'
    ].join('\n\n');
    const response = await fetch(`${app.baseUrl}/api/legal-review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(
        HEURISTIC_REQUEST({
          legalText,
          mode: 'external',
          providerConfig: { providerId: 'ollama' }
        })
      )
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.mode, 'external');
    assert.equal(body.review_report.reference_id, 'ref_exclusivity_bout');
    assert.equal(body.report_hash, await hashReviewReport(body.review_report));

    // Outgoing request is redacted and contains no local token map.
    assert.equal(mock.requests.length, 1);
    const outgoing = mock.requests[0];
    assert.equal(outgoing.url, '/api/chat');
    assert.equal(outgoing.body.includes('John Smith'), false);
    assert.equal(outgoing.body.includes('Acme Promotions LLC'), false);
    assert.equal(outgoing.body.includes('555-123-4567'), false);
    assert.equal(outgoing.body.includes('2026-12-30'), false);
    assert.equal(outgoing.body.includes('tokenMap'), false);
    assert.equal(outgoing.body.includes('"headers"'), false);
    assert.ok(outgoing.body.includes('[PARTY_A]'));
    assert.ok(outgoing.body.includes('[PARTY_B]'));
    assert.ok(outgoing.body.includes('[PHONE_1]'));
    assert.ok(outgoing.body.includes('[DATE_1]'));

    // Response is detokenized locally with the local token map.
    const flag = body.review_report.flags.find((item) => item.id === 'EXT_TERM_1');
    assert.ok(flag);
    assert.match(flag.summary, /John Smith/);
    assert.match(flag.contract_excerpt, /Acme Promotions LLC/);
    assert.match(body.review_report.redline_draft, /Acme Promotions LLC/);
    assert.equal(body.review_report.disclaimer, LEGAL_REVIEW_DISCLAIMER);
  } finally {
    await app.stop();
    await mock.close();
  }
});

/* -------------------------------------------------------------------------- */
/* 5.5 Escalation logic                                                        */
/* -------------------------------------------------------------------------- */

test('single major flag with escalation_recommended raises escalation_required', async () => {
  const { review_report } = await review(
    'ref_term_duration',
    'Section 1. The term of this Agreement is 60 months.'
  );
  assert.equal(review_report.flags.length, 1);
  assert.equal(review_report.flags[0].severity, 'major');
  assert.equal(review_report.flags[0].escalation_recommended, true);
  assert.equal(review_report.escalation_required, true);
  assert.equal(review_report.flags.some((flag) => flag.id === 'ESCALATION_MULTI_MAJOR'), false);
});

test('two major flags add an ESCALATION_MULTI_MAJOR aggregate flag', async () => {
  const flags = finalizeFlags([
    { id: 'A', severity: 'major', party_impact: 'fighter', clause_ref: 'Section 1', summary: 'First major deviation.' },
    { id: 'B', severity: 'major', party_impact: 'promoter', clause_ref: 'Section 2', summary: 'Second major deviation.' }
  ]);
  assert.equal(flags.length, 3);
  const aggregate = flags.find((flag) => flag.id === 'ESCALATION_MULTI_MAJOR');
  assert.ok(aggregate);
  assert.equal(aggregate.severity, 'major');
  assert.equal(aggregate.party_impact, 'mutual');
  assert.equal(aggregate.asymmetry_flag, true);
  assert.equal(aggregate.escalation_recommended, true);
  assert.match(aggregate.summary, /2 major deviations/);

  const report = await review('ref_exclusivity_bout', EXCLUSIVITY_60_MONTHS);
  assert.ok(report.review_report.flags.some((flag) => flag.id === 'ESCALATION_MULTI_MAJOR'));
  assert.equal(report.review_report.escalation_required, true);
});

test('zero flags keeps escalation_required false', async () => {
  const { review_report } = await review('ref_exclusivity_bout', EXCLUSIVITY_COMPLIANT);
  assert.deepEqual(review_report.flags, []);
  assert.equal(review_report.escalation_required, false);
});

/* -------------------------------------------------------------------------- */
/* 5.6 Reference library                                                       */
/* -------------------------------------------------------------------------- */

test('all 14 full reference templates load from legal-templates.json in order', () => {
  assert.equal(templateLibrary.version, '0.2.0');
  assert.equal(REFERENCE_VERSION, templateLibrary.version);
  assert.equal(validateReferenceLibrary(templateLibrary), '');
  const full = templateLibrary.templates.filter((item) => !isFlagOnlyTemplate(item));
  assert.equal(full.length, 14);
  assert.deepEqual(
    full.map((item) => item.id),
    [
      'ref_exclusivity_bout',
      'ref_term_duration',
      'ref_purse_schedule',
      'ref_cancellation',
      'ref_medical_suspension',
      'ref_matchmaking',
      'ref_weight_cut',
      'ref_termination_cause',
      'ref_termination_asymmetric',
      'ref_ppv_revenue',
      'ref_likeness_rights',
      'ref_sponsorship_rights',
      'ref_champions_clause',
      'ref_assignment_transfer'
    ]
  );
  for (const item of full) {
    assert.equal(typeof item.reference_language, 'string');
    assert.ok(item.reference_language.length > 20);
    assert.ok(Array.isArray(item.common_deviations));
    assert.equal(typeof item.jurisdiction_note, 'string');
    assert.ok(item.escalation_prompt.length > 0);
  }
  assert.match(template('ref_ppv_revenue').jurisdiction_note, /Reference structure only/);
  assert.match(template('ref_champions_clause').reference_language, /not a formula/i);
});

test('four flag-only categories have no reference language', () => {
  const flagOnly = templateLibrary.templates.filter((item) => item.flag_only === true);
  assert.equal(flagOnly.length, 4);
  assert.deepEqual(
    flagOnly.map((item) => item.id),
    ['ref_liability_waivers', 'ref_arbitration', 'ref_venue_jurisdiction', 'ref_medical_clearance']
  );
  for (const item of flagOnly) {
    assert.equal(item.reference_language, null);
    assert.equal(item.flag_only, true);
    assert.match(item.flag_only_message, /cannot be compared against a reference\. Consult licensed counsel\./i);
    assert.equal(isFlagOnlyTemplate(item), true);
  }
});

test('selecting a flag-only category returns a consult-counsel flag and no redline', async () => {
  const { review_report, report_hash } = await review(
    'ref_arbitration',
    'Section 12. Any dispute shall be resolved by binding arbitration in the promoter state.'
  );
  assert.equal(review_report.reference_id, 'ref_arbitration');
  assert.equal(review_report.flags.length, 1);
  assert.equal(review_report.flags[0].id, 'FLAG_ONLY_CONSULT_COUNSEL');
  assert.match(review_report.flags[0].summary, /consult licensed counsel/i);
  assert.equal(review_report.escalation_required, false);
  assert.equal(review_report.redline_draft, null);
  assert.match(report_hash, /^[0-9a-f]{64}$/);
});

test('template JSON contains the required reference-library disclaimer', () => {
  assert.match(templateLibrary.disclaimer, /Reference language for comparison purposes only/);
  assert.match(templateLibrary.disclaimer, /Not a contract/);
  assert.match(templateLibrary.disclaimer, /Not legal advice/);
});

/* -------------------------------------------------------------------------- */
/* 5.7 Print CSS                                                               */
/* -------------------------------------------------------------------------- */

function printBlock() {
  const mediaIndex = cssText.indexOf('@media print');
  assert.ok(mediaIndex >= 0, '@media print exists');
  const start = cssText.indexOf('{', mediaIndex);
  let depth = 0;
  for (let i = start; i < cssText.length; i += 1) {
    if (cssText[i] === '{') depth += 1;
    else if (cssText[i] === '}') {
      depth -= 1;
      if (depth === 0) return cssText.slice(start, i + 1);
    }
  }
  throw new Error('Unterminated @media print block');
}

test('normal print mode hides the final stamp addendum', () => {
  const beforePrint = cssText.slice(0, cssText.indexOf('@media print'));
  assert.match(beforePrint, /\.print-contract,\s*\.final-stamp-addendum\s*\{[^}]*display:\s*none\s*;/);
  const print = printBlock();
  assert.match(print, /\.final-stamp-addendum,\s*[\s\S]*?display:\s*none\s*!important;/);
  // Opt-in addendum rules must not activate without the body class.
  assert.match(print, /body\.print-addendum\s*>\s*\*:not\(\.final-stamp-addendum\)/);
});

test('print-addendum body class shows only the addendum and hides app chrome', () => {
  const print = printBlock();
  assert.match(print, /body\.print-addendum\s*>\s*\*:not\(\.final-stamp-addendum\)\s*\{[^}]*display:\s*none\s*!important;/);
  assert.match(print, /body\.print-addendum\s+\.print-contract\s*\{[^}]*display:\s*none\s*!important;/);
  assert.match(print, /body\.print-addendum\s+\.final-stamp-addendum\s*\{[^}]*display:\s*block\s*!important;/);
  assert.match(print, /\.site-header,[\s\S]*?#panel-bouts,[\s\S]*?display:\s*none\s*!important;/);
});

/* -------------------------------------------------------------------------- */
/* 5.8 PII redaction (unit)                                                    */
/* -------------------------------------------------------------------------- */

test('redactPii replaces proper nouns, dates, amounts, locations and phones with tokens', () => {
  const { redactedText, tokenMap } = redactPii(
    'John Smith agrees to fight for Acme Promotions LLC in Las Vegas, Nevada on 2026-12-30 for $25,000. Call 555-123-4567.'
  );
  assert.equal(redactedText.includes('John Smith'), false);
  assert.equal(redactedText.includes('Acme Promotions LLC'), false);
  assert.equal(redactedText.includes('Las Vegas'), false);
  assert.equal(redactedText.includes('2026-12-30'), false);
  assert.equal(redactedText.includes('$25,000'), false);
  assert.equal(redactedText.includes('555-123-4567'), false);
  assert.ok(redactedText.includes('[PARTY_A]'));
  assert.ok(redactedText.includes('[PARTY_B]'));
  assert.ok(redactedText.includes('[LOCATION_1]'));
  assert.ok(redactedText.includes('[DATE_1]'));
  assert.ok(redactedText.includes('[AMOUNT_1]'));
  assert.ok(redactedText.includes('[PHONE_1]'));
  assert.equal(tokenMap['[PARTY_A]'], 'John Smith');
  assert.equal(tokenMap['[PARTY_B]'], 'Acme Promotions LLC');

  const firstNameOnly = redactPii('John Smith shall compete at the event.');
  assert.equal(firstNameOnly.tokenMap['[PARTY_A]'], 'John Smith');
  assert.ok(firstNameOnly.redactedText.startsWith('[PARTY_A]'));
});

test('detokenizePii restores names using the local token map', () => {
  const { tokenMap } = redactPii('John Smith fights for Acme Promotions LLC.');
  const restored = detokenizePii(
    {
      flags: [{ summary: '[PARTY_A] term is longer than the reference.', contract_excerpt: 'Between [PARTY_A] and [PARTY_B].' }],
      redline_draft: 'Ask [PARTY_A] to confirm.'
    },
    tokenMap
  );
  assert.equal(restored.flags[0].summary, 'John Smith term is longer than the reference.');
  assert.equal(restored.flags[0].contract_excerpt, 'Between John Smith and Acme Promotions LLC.');
  assert.equal(restored.redline_draft, 'Ask John Smith to confirm.');
});

/* -------------------------------------------------------------------------- */
/* Review-chain extension (ptl.review-chains.v1)                               */
/* -------------------------------------------------------------------------- */

test('appendReviewStage extends existing v0.1 review chains without breaking old entries', () => {
  const legacyEntry = {
    format: 'ptl-contract-review-v1',
    status: 'Neutral',
    note: 'Legacy review note',
    timestamp: '2026-12-20T12:00:00.000Z',
    review_sha256: digestOf('d'),
    previous_review_sha256: ''
  };
  const legacyChain = [legacyEntry];

  const withClause = appendReviewStage(legacyChain, {
    stage: 'CLAUSE_REVIEWED',
    at: '2026-12-30T10:00:00.000Z',
    hash: digestOf('a')
  });
  assert.equal(withClause.length, 2);
  assert.deepEqual(withClause[0], legacyEntry);
  assert.deepEqual(withClause[1], {
    stage: 'CLAUSE_REVIEWED',
    at: '2026-12-30T10:00:00.000Z',
    hash: digestOf('a')
  });
  assert.equal(legacyChain.length, 1, 'original chain array is not mutated');

  let chain = appendReviewStage(withClause, {
    stage: 'REDLINE_DRAFTED',
    at: '2026-12-30T10:15:00.000Z',
    hash: digestOf('b')
  });
  chain = appendReviewStage(chain, {
    stage: 'FINAL_STAMPED',
    at: '2026-12-30T10:30:00.000Z',
    hash: digestOf('c')
  });
  assert.equal(chain.length, 4);
  assert.deepEqual(reviewChainStageStatus(chain), {
    CLAUSE_REVIEWED: true,
    REDLINE_DRAFTED: true,
    FINAL_STAMPED: true
  });
  assert.deepEqual(reviewChainStageStatus(legacyChain), {
    CLAUSE_REVIEWED: false,
    REDLINE_DRAFTED: false,
    FINAL_STAMPED: false
  });
  assert.deepEqual(normalizeReviewChain([null, 'junk', legacyEntry]), [legacyEntry]);
  assert.throws(() => appendReviewStage(chain, { stage: 'LEGAL_REVIEWED' }), /Unknown review stage/);
  assert.equal(sanitizeLegalLineage({ nope: true }), null);
});
