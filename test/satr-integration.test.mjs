import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  AOC_FOOTER,
  AOC_HEADER,
  FINANCIAL_DISCLAIMER,
  SATR_DISCLAIMER,
  SATR_TERMS,
  attachSocialAdvertising,
  buildSocialAdvertising,
  detectTerms
} from '../modules/satr/index.mjs';
import {
  LEGAL_REVIEW_DISCLAIMER,
  buildReviewReport,
  hashReviewReport,
  normalizeExternalReview,
  reportDisplayChrome,
  runLegalReview
} from '../public/js/legal-review.js';
import {
  aggregateSimpleReviews,
  buildSimpleReportPdf,
  simpleComparisonTemplates
} from '../public/js/ui-mode.js';
import { SIM_PROHIBITED_PHRASES } from '../public/js/sim-evidence.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const library = JSON.parse(
  await readFile(path.join(ROOT, 'public/js/legal-templates.json'), 'utf8')
);
const termsRaw = await readFile(path.join(ROOT, 'modules/satr/terms.json'), 'utf8');
const termsJson = JSON.parse(termsRaw);
const moduleDoc = await readFile(path.join(ROOT, 'modules/satr/module.md'), 'utf8');
const indexHtml = await readFile(path.join(ROOT, 'public/index.html'), 'utf8');
const appJs = await readFile(path.join(ROOT, 'public/js/app.js'), 'utf8');
const agentsDoc = await readFile(path.join(ROOT, 'AGENTS.md'), 'utf8');
const readme = await readFile(path.join(ROOT, 'README.md'), 'utf8');
const samplePdfText = (await readFile(path.join(ROOT, 'public/sample-report.pdf'))).toString('latin1');

function pdfVisibleText(pdfLatin1) {
  const lines = [...pdfLatin1.matchAll(/\(((?:\\.|[^\\)])*)\) Tj/g)].map((match) =>
    match[1].replace(/\\([()\\])/g, '$1')
  );
  return lines.join(' ').replace(/\s+/g, ' ');
}
const samplePdfVisibleText = pdfVisibleText(samplePdfText);

const likenessTemplate = library.templates.find((template) => template.id === 'ref_likeness_rights');

const ACTIVE_CONTRACT = [
  '1. Posting. Fighter shall post three promotional posts on Instagram per event within 48 hours with Fighter approval.',
  "2. Likeness. Fighter grants Promoter a limited license to use Fighter's name, likeness, and biographical information for the promotion of events under this Agreement. This license does not extend to merchandise without separate written consent.",
  '3. Social. Promoter may require Fighter to post on social media as directed by the Promoter.',
  '4. Content. Promoter owns all right, title and interest in all work product, including fighter-generated content.',
  '5. Accounts. Fighter shall share account credentials and password with Promoter and Promoter may post on behalf of Fighter.',
  '6. Data. Promoter has full access to raw data and account login.',
  '7. Exclusivity. Fighter grants Promoter exclusive rights for 24 months within 500 miles, and Fighter shall not promote any competing event for 30 days.'
].join('\n\n');

// Contains a SATR term trigger ("purse") but no activation.any_of phrase, so
// the AND gate keeps SATR off.
const INACTIVE_CONTRACT =
  'Section 1. The term of this Agreement is 60 months and the Promoter shall pay a purse of $25,000 within 30 days after the bout.';

const NO_TRIGGER_TEXT = 'Section 1. The parties agree to the bout date and venue.';

const EXPECTED_ROW_KEYS = [
  'term_id',
  'term_name',
  'found',
  'extracted_text',
  'grade',
  'favors',
  'severity',
  'note',
  'suggested_counter'
];
const BASE_SINGLE_KEYS = [
  'reference_id',
  'reference_version',
  'flags',
  'redline_draft',
  'escalation_required',
  'disclaimer'
];
const BASE_AGGREGATE_KEYS = [
  'format',
  'scope',
  'reference_id',
  'reference_version',
  'compared_reference_ids',
  'categories',
  'flags',
  'redline_draft',
  'escalation_required',
  'disclaimer'
];
const ACTIVE_AGGREGATE_KEYS = [
  ...BASE_AGGREGATE_KEYS,
  'social_advertising',
  'social_advertising_disclaimer',
  'financial_impact'
];

async function reviewSingle(legalText, template = likenessTemplate) {
  return runLegalReview({
    baselineTerms: 'Audit record only.',
    legalText,
    template,
    referenceId: template.id,
    referenceVersion: library.version
  });
}

async function runAllFourteen(legalText) {
  const results = [];
  for (const template of simpleComparisonTemplates(library)) {
    const result = await runLegalReview({
      baselineTerms: 'Audit record only.',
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
/* Report builder, aggregate, external normalization                           */
/* -------------------------------------------------------------------------- */

test('report builder appends SATR only when active, keeps the old schema byte-identical and rehashes canonically', async () => {
  assert.equal(buildSocialAdvertising(NO_TRIGGER_TEXT), null);
  assert.equal(buildSocialAdvertising(INACTIVE_CONTRACT), null);
  const activeSection = buildSocialAdvertising(ACTIVE_CONTRACT);
  assert.ok(activeSection);
  assert.equal(activeSection.rows.length, 12);
  assert.equal(activeSection.disclaimer, 'Screening aid only — not legal advice.');
  assert.equal(SATR_DISCLAIMER, 'Screening aid only — not legal advice.');

  const baseReport = { disclaimer: LEGAL_REVIEW_DISCLAIMER, flags: [] };
  assert.equal(attachSocialAdvertising(baseReport, INACTIVE_CONTRACT), baseReport);
  const attached = attachSocialAdvertising(baseReport, ACTIVE_CONTRACT);
  assert.notEqual(attached, baseReport);
  assert.equal('social_advertising' in baseReport, false);
  assert.equal(attached.social_advertising.length, 12);
  assert.equal(attached.social_advertising_disclaimer, SATR_DISCLAIMER);
  assert.equal(typeof attached.financial_impact, 'object');
  assert.equal(attached.financial_impact.disclaimer, FINANCIAL_DISCLAIMER);
  assert.ok(Array.isArray(attached.financial_impact.line_items));

  const inactive = await reviewSingle(INACTIVE_CONTRACT);
  assert.deepEqual(Object.keys(inactive.review_report), BASE_SINGLE_KEYS);
  assert.equal('social_advertising' in inactive.review_report, false);
  assert.equal('social_advertising_disclaimer' in inactive.review_report, false);
  assert.equal(inactive.review_report.disclaimer, LEGAL_REVIEW_DISCLAIMER);
  assert.equal(inactive.report_hash, await hashReviewReport(inactive.review_report));
  // Byte-identity guard: this exact hash/report was produced by the pre-SATR
  // build for the same inactive input (verified by diffing against HEAD).
  assert.equal(inactive.report_hash, '0dbf32efed2112d94ebb2c99238e1ee920458e0cc7865e939c18109074a41f7d');
  const inactiveAgain = await reviewSingle(INACTIVE_CONTRACT);
  assert.deepEqual(inactive, inactiveAgain);

  const active = await reviewSingle(ACTIVE_CONTRACT);
  assert.deepEqual(Object.keys(active.review_report), [
    ...BASE_SINGLE_KEYS,
    'social_advertising',
    'social_advertising_disclaimer',
    'financial_impact'
  ]);
  assert.equal(active.review_report.social_advertising.length, 12);
  assert.equal(active.review_report.social_advertising_disclaimer, SATR_DISCLAIMER);
  assert.equal(active.review_report.financial_impact.disclaimer, FINANCIAL_DISCLAIMER);
  assert.equal(active.review_report.disclaimer, LEGAL_REVIEW_DISCLAIMER);
  assert.equal(active.report_hash, await hashReviewReport(active.review_report));
  assert.notEqual(active.report_hash, inactive.report_hash);
  for (const row of active.review_report.social_advertising) {
    assert.deepEqual(Object.keys(row), EXPECTED_ROW_KEYS);
  }
  const activeAgain = await reviewSingle(ACTIVE_CONTRACT);
  assert.deepEqual(active, activeAgain);

  // Direct builder (including no-template calls) follows the same gate.
  const directInactive = buildReviewReport({ legalText: NO_TRIGGER_TEXT });
  assert.deepEqual(Object.keys(directInactive), BASE_SINGLE_KEYS);
  const directInactiveTerm = buildReviewReport({ legalText: INACTIVE_CONTRACT });
  assert.deepEqual(Object.keys(directInactiveTerm), BASE_SINGLE_KEYS);
  const directActive = buildReviewReport({ legalText: ACTIVE_CONTRACT });
  assert.equal(directActive.social_advertising.length, 12);
  assert.equal(directActive.social_advertising_disclaimer, SATR_DISCLAIMER);

  // Flag-only categories still add the gated section after their consult flag.
  const flagOnly = library.templates.find((template) => template.flag_only === true);
  const flagOnlyResult = await reviewSingle(ACTIVE_CONTRACT, flagOnly);
  assert.equal(flagOnlyResult.review_report.flags[0].id, 'FLAG_ONLY_CONSULT_COUNSEL');
  assert.equal(flagOnlyResult.review_report.social_advertising.length, 12);
});

test('external review normalization attaches SATR from legalText and stays unchanged without it', () => {
  const payload = { flags: [], redline_draft: null };
  const options = {
    template: likenessTemplate,
    referenceId: likenessTemplate.id,
    referenceVersion: library.version
  };
  const plain = normalizeExternalReview(payload, options);
  assert.deepEqual(Object.keys(plain), BASE_SINGLE_KEYS);

  const active = normalizeExternalReview(payload, { ...options, legalText: ACTIVE_CONTRACT });
  assert.deepEqual(Object.keys(active), [
    ...BASE_SINGLE_KEYS,
    'social_advertising',
    'social_advertising_disclaimer',
    'financial_impact'
  ]);
  assert.equal(active.social_advertising.length, 12);
  assert.equal(active.social_advertising_disclaimer, SATR_DISCLAIMER);
  assert.equal(active.disclaimer, LEGAL_REVIEW_DISCLAIMER);

  const inactive = normalizeExternalReview(payload, { ...options, legalText: INACTIVE_CONTRACT });
  assert.deepEqual(Object.keys(inactive), BASE_SINGLE_KEYS);
  assert.equal('social_advertising' in inactive, false);
});

test('SATR attachment is idempotent and never duplicated across external + aggregate paths', async () => {
  const base = { disclaimer: LEGAL_REVIEW_DISCLAIMER, flags: [] };
  const once = attachSocialAdvertising(base, ACTIVE_CONTRACT);
  const twice = attachSocialAdvertising(once, ACTIVE_CONTRACT);
  assert.deepEqual(twice, once);
  assert.equal((JSON.stringify(twice).match(/"social_advertising":/g) || []).length, 1);

  // External normalization already attaches SATR; re-attaching must be a no-op.
  const external = normalizeExternalReview(
    { flags: [], redline_draft: null },
    {
      template: likenessTemplate,
      referenceId: likenessTemplate.id,
      referenceVersion: library.version,
      legalText: ACTIVE_CONTRACT
    }
  );
  assert.equal(Array.isArray(external.social_advertising), true);
  assert.deepEqual(attachSocialAdvertising(external, ACTIVE_CONTRACT), external);

  // All 14 category reports carry the same section; the aggregate keeps it once.
  const activeResults = await runAllFourteen(ACTIVE_CONTRACT);
  assert.ok(activeResults.every((result) => Array.isArray(result.review_report.social_advertising)));
  const aggregate = await aggregateSimpleReviews(library, activeResults);
  assert.equal((JSON.stringify(aggregate.review_report).match(/"social_advertising":/g) || []).length, 1);
  assert.equal(aggregate.review_report.social_advertising.length, 12);
});

test('14-category aggregate carries SATR once when active and is unchanged when inactive', async () => {
  const activeResults = await runAllFourteen(ACTIVE_CONTRACT);
  assert.ok(activeResults.every((result) => Array.isArray(result.review_report.social_advertising)));
  const activeAggregate = await aggregateSimpleReviews(library, activeResults);
  assert.deepEqual(Object.keys(activeAggregate.review_report), ACTIVE_AGGREGATE_KEYS);
  assert.equal(activeAggregate.review_report.social_advertising.length, 12);
  assert.equal(activeAggregate.review_report.social_advertising[2].term_id, 'SM-03');
  assert.equal(activeAggregate.review_report.social_advertising[2].grade, 'Standard');
  assert.equal(activeAggregate.review_report.social_advertising_disclaimer, SATR_DISCLAIMER);
  assert.equal(activeAggregate.review_report.financial_impact.disclaimer, FINANCIAL_DISCLAIMER);
  assert.equal(activeAggregate.review_report.disclaimer, LEGAL_REVIEW_DISCLAIMER);
  assert.equal(activeAggregate.review_report.compared_reference_ids.length, 14);
  assert.equal(activeAggregate.report_hash, await hashReviewReport(activeAggregate.review_report));
  assert.deepEqual(activeAggregate, await aggregateSimpleReviews(library, await runAllFourteen(ACTIVE_CONTRACT)));

  const inactiveResults = await runAllFourteen(INACTIVE_CONTRACT);
  assert.ok(inactiveResults.every((result) => !('social_advertising' in result.review_report)));
  const inactiveAggregate = await aggregateSimpleReviews(library, inactiveResults);
  assert.deepEqual(Object.keys(inactiveAggregate.review_report), BASE_AGGREGATE_KEYS);
  assert.equal('social_advertising' in inactiveAggregate.review_report, false);
  assert.equal('social_advertising_disclaimer' in inactiveAggregate.review_report, false);
  assert.equal(inactiveAggregate.report_hash, await hashReviewReport(inactiveAggregate.review_report));
});

/* -------------------------------------------------------------------------- */
/* PDF and UI surface                                                          */
/* -------------------------------------------------------------------------- */

test('SATR PDF and UI surfaces are gated on the section and keep the disclaimer', async () => {
  const activeAggregate = await aggregateSimpleReviews(library, await runAllFourteen(ACTIVE_CONTRACT));
  const inactiveAggregate = await aggregateSimpleReviews(library, await runAllFourteen(INACTIVE_CONTRACT));
  const record = {
    id: 'f'.repeat(64),
    title: 'sample-contract.txt',
    baseline_hash: '1'.repeat(64),
    report_hash: activeAggregate.report_hash,
    review_report: activeAggregate.review_report,
    updated_at: '2026-12-30T12:00:00.000Z',
    stamped: null
  };

  const activePdf = new TextDecoder().decode(buildSimpleReportPdf(record));
  const activePdfVisible = pdfVisibleText(activePdf);
  assert.match(activePdf, /SOCIAL & ADVERTISING TERMS REVIEW/);
  assert.ok(activePdf.includes('Screening aid only - not legal advice.'));
  assert.ok(activePdf.includes('SM-03 Image and likeness licence [Standard]'));
  assert.ok(activePdf.includes('[Red]'));
  assert.ok(activePdf.includes('Suggested counter:'));
  // Part 4: manager-facing display labels only; schema keys unchanged.
  assert.ok(activePdf.includes('EXTRACTION EXPOSURE'));
  assert.ok(activePdf.includes('USD'));
  assert.ok(activePdf.includes('Extraction multiple = exposure / purse'));
  assert.ok(activePdf.includes('recoverable via suggested counters'));
  assert.equal(activePdf.includes('FINANCIAL IMPACT'), false);
  assert.equal(activePdf.includes('purse multiple'), false);
  assert.ok(activePdf.includes('Assumptions: events/yr'));
  assert.ok(activePdf.includes(FINANCIAL_DISCLAIMER));
  assert.match(activePdf, /REQUIRED DISCLAIMER/);

  // AOC header/footer are rendered on active and inactive reports; schema is unchanged.
  assert.deepEqual(reportDisplayChrome(), { header: AOC_HEADER, footer: AOC_FOOTER });
  assert.equal(
    AOC_HEADER,
    'This review applies the Architecture of Care to the whole agreement. AOC holds that extraction — shifting risk onto the party least able to carry it, or hiding asymmetry in clauses that outlast the deal — lowers coherence. PTL is the evidence layer: it makes those terms visible, grades them, and suggests counter-positions. Screening aid, not legal advice.'
  );
  assert.equal(
    AOC_FOOTER,
    'PTL is an Architecture of Care tool. It reviews whole contracts for extraction and produces a timestamped evidence record. Self-reported or model-derived findings are illustrative; not legal advice.'
  );
  for (const sourceFile of [
    'public/js/legal-review.js',
    'public/js/ui-mode.js',
    'public/js/app.js',
    'public/index.html'
  ]) {
    const source = await readFile(path.join(ROOT, sourceFile), 'utf8');
    assert.equal(
      source.includes('FINANCIAL IMPACT (ILLUSTRATIVE, USD)') || source.includes('FINANCIAL IMPACT'),
      false,
      `${sourceFile} must not carry the old display label`
    );
  }
  for (const [label, text] of [
    ['active', activePdfVisible],
    [
      'inactive',
      pdfVisibleText(
        new TextDecoder().decode(
          buildSimpleReportPdf({
            ...record,
            report_hash: inactiveAggregate.report_hash,
            review_report: inactiveAggregate.review_report
          })
        )
      )
    ]
  ]) {
    assert.ok(text.includes(AOC_HEADER.replace(/—/g, '-')), `${label} PDF has AOC header`);
    assert.ok(text.includes(AOC_FOOTER), `${label} PDF has AOC footer`);
    assert.equal('aoc_header' in record.review_report, false, `${label}: no aoc schema key`);
    assert.equal('aoc_footer' in record.review_report, false, `${label}: no aoc schema key`);
  }
  const inactivePdf = new TextDecoder().decode(
    buildSimpleReportPdf({
      ...record,
      report_hash: inactiveAggregate.report_hash,
      review_report: inactiveAggregate.review_report
    })
  );
  assert.equal(inactivePdf.includes('SOCIAL & ADVERTISING'), false);
  assert.equal(inactivePdf.includes('Screening aid only'), false);
  assert.equal(inactivePdf.includes('EXTRACTION EXPOSURE (ILLUSTRATIVE'), false);
  assert.ok(samplePdfVisibleText.includes(AOC_HEADER.replace(/—/g, '-')));
  assert.ok(samplePdfVisibleText.includes(AOC_FOOTER));

  // HTML lanes exist hidden by default and app.js renders rows safely.
  for (const id of [
    'simple-social',
    'simple-social-disclaimer',
    'simple-social-terms',
    'legal-social',
    'legal-social-disclaimer',
    'legal-social-terms',
    'simple-social-financial',
    'legal-social-financial',
    'simple-aoc-header',
    'simple-aoc-footer',
    'legal-aoc-header',
    'legal-aoc-footer'
  ]) {
    assert.match(indexHtml, new RegExp(`id="${id}"`));
  }
  assert.match(indexHtml, /id="simple-social" hidden/);
  assert.match(indexHtml, /id="legal-social" hidden/);
  assert.match(appJs, /function buildSocialTermItem\(row\)/);
  assert.match(appJs, /function renderSocialAdvertising\(/);
  assert.match(appJs, /renderSocialAdvertising\(\s*\{\s*containerId: 'simple-social'/);
  assert.match(appJs, /renderSocialAdvertising\(\s*\{\s*containerId: 'legal-social'/);
  assert.match(appJs, /SATR_DISCLAIMER/);
  assert.match(appJs, /function setupAocChrome\(\)/);
  assert.match(appJs, /reportDisplayChrome\(\)/);
  assert.match(appJs, /setupAocChrome\(\);/);
  assert.match(appJs, /EXTRACTION EXPOSURE \(ILLUSTRATIVE, USD\)/);
  assert.equal(appJs.includes('FINANCIAL IMPACT (ILLUSTRATIVE, USD)'), false);
  assert.match(indexHtml, /data-aoc="header"/);
  assert.match(indexHtml, /data-aoc="footer"/);
});

/* -------------------------------------------------------------------------- */
/* Docs, guardrails and prohibited wording                                     */
/* -------------------------------------------------------------------------- */

test('SATR module.md, AGENTS.md and README document the gate, disclaimer and additive boundary', () => {
  for (const phrase of [
    '## Role',
    '## Activation',
    '## Detection (deterministic, rules first)',
    '## Output',
    '## Guardrails',
    'Screening aid only — not legal advice.',
    'Not a separate product.',
    'omit the SATR section from the report entirely'
  ]) {
    assert.ok(
      moduleDoc.toLowerCase().includes(phrase.toLowerCase()),
      `module.md must include ${phrase}`
    );
  }
  for (const phrase of [
    '## SATR module rules',
    'SATR is a gated module inside the contract check. Never a separate report.',
    'Detection is deterministic (keyword/regex). LLM may refine `note` only.',
    'Grade only against `modules/satr/terms.json`. No freestyle legal opinions.',
    'If activation is false, omit the SATR section entirely.',
    'Keep the disclaimer: "Screening aid only — not legal advice."',
    'Do not alter the 14-category output schema; SATR is additive.'
  ]) {
    assert.ok(agentsDoc.includes(phrase), `AGENTS.md must include: ${phrase}`);
  }
  assert.match(readme, /SATR/);
  assert.match(readme, /Social & Advertising Terms/);
  assert.match(readme, /## Framing/);
  assert.ok(readme.includes(AOC_HEADER));
  assert.ok(readme.includes(AOC_FOOTER));
  assert.ok(samplePdfVisibleText.includes('SOCIAL & ADVERTISING TERMS REVIEW'));
  assert.ok(samplePdfVisibleText.includes('EXTRACTION EXPOSURE (ILLUSTRATIVE, USD)'));
  assert.equal(samplePdfVisibleText.includes('FINANCIAL IMPACT'), false);
  assert.ok(samplePdfVisibleText.includes(AOC_HEADER.replace(/—/g, '-')));
  assert.ok(samplePdfVisibleText.includes(AOC_FOOTER));
});

test('SATR library, docs and active reports avoid prohibited wording and stay plain-text deterministic', async () => {
  const activeAggregate = await aggregateSimpleReviews(library, await runAllFourteen(ACTIVE_CONTRACT));
  const targets = [
    ['terms.json', termsRaw],
    ['module.md', moduleDoc],
    ['active report', JSON.stringify(activeAggregate.review_report)]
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
  // No new dependencies or non-deterministic APIs in the SATR modules.
  for (const file of ['loader.mjs', 'detect.mjs', 'activation.mjs', 'report.mjs', 'index.mjs']) {
    const source = await readFile(path.join(ROOT, 'modules/satr', file), 'utf8');
    assert.equal(/from ['"]node:(?!fs|url)/.test(source), false, `${file} should have no extra node imports`);
    assert.equal(/Math\.random|Date\.now|new Date\(/.test(source), false, `${file} should be deterministic`);
  }
});

/* -------------------------------------------------------------------------- */
/* Server integration                                                          */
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

function reviewPayload(legalText) {
  return {
    baselineTerms: 'Audit record only.',
    baselineHash: '1'.repeat(64),
    legalText,
    referenceId: 'ref_likeness_rights',
    mode: 'heuristic'
  };
}

test('POST /api/legal-review returns SATR and a canonical report hash only when activated', async () => {
  for (const [legalText, expectSatr] of [
    [ACTIVE_CONTRACT, true],
    [INACTIVE_CONTRACT, false]
  ]) {
    const response = await fetch(`${appServer.baseUrl}/api/legal-review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(reviewPayload(legalText))
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.mode, 'heuristic');
    assert.equal(await hashReviewReport(body.review_report), body.report_hash);

    const local = await runLegalReview({
      baselineTerms: 'Audit record only.',
      legalText,
      template: likenessTemplate,
      referenceId: likenessTemplate.id,
      referenceVersion: library.version
    });
    assert.deepEqual(body.review_report, local.review_report);
    assert.equal(body.report_hash, local.report_hash);
    assert.equal(body.review_report.disclaimer, LEGAL_REVIEW_DISCLAIMER);

    if (expectSatr) {
      assert.deepEqual(Object.keys(body.review_report), [
        ...BASE_SINGLE_KEYS,
        'social_advertising',
        'social_advertising_disclaimer',
        'financial_impact'
      ]);
      assert.equal(body.review_report.social_advertising.length, 12);
      assert.equal(body.review_report.social_advertising_disclaimer, SATR_DISCLAIMER);
      assert.equal(body.review_report.financial_impact.disclaimer, FINANCIAL_DISCLAIMER);
      assert.ok(Array.isArray(body.review_report.financial_impact.line_items));
    } else {
      assert.deepEqual(Object.keys(body.review_report), BASE_SINGLE_KEYS);
      assert.equal('social_advertising' in body.review_report, false);
    }
  }
});

test('server serves the read-only SATR modules and blocks traversal', async () => {
  const termsResponse = await fetch(`${appServer.baseUrl}/modules/satr/terms.json`);
  assert.equal(termsResponse.status, 200);
  assert.match(termsResponse.headers.get('content-type'), /^application\/json; charset=utf-8/);
  assert.equal(termsResponse.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(termsResponse.headers.get('referrer-policy'), 'no-referrer');
  assert.match(termsResponse.headers.get('content-security-policy'), /script-src 'self'/);
  assert.equal((await termsResponse.text()).trim(), termsRaw.trim());

  for (const file of ['index.mjs', 'loader.mjs', 'detect.mjs', 'activation.mjs', 'report.mjs']) {
    const response = await fetch(`${appServer.baseUrl}/modules/satr/${file}`);
    assert.equal(response.status, 200, file);
    assert.match(response.headers.get('content-type'), /^text\/javascript; charset=utf-8/);
    assert.ok((await response.text()).length > 20);
  }

  for (const badPath of [
    '/modules/satr/%2e%2e/%2e%2e/package.json',
    '/modules/satr/%2e%2e/package.json',
    '/modules/satr/..%2f..%2fpackage.json'
  ]) {
    const response = await fetch(`${appServer.baseUrl}${badPath}`);
    assert.ok([403, 404].includes(response.status), `${badPath} must not be served`);
    const body = await response.text();
    assert.equal(body.includes('"portable-trust-ledger"'), false);
  }
});
