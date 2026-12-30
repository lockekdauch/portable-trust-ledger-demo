import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  LEGAL_REVIEW_DISCLAIMER,
  runLegalReview
} from '../public/js/legal-review.js';
import {
  aggregateSimpleReviews,
  simpleComparisonTemplates
} from '../public/js/ui-mode.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const referenceHtml = await readFile(path.join(ROOT, 'public/reference-contract.html'), 'utf8');
const referenceCss = await readFile(path.join(ROOT, 'public/reference-contract.css'), 'utf8');
const landingHtml = await readFile(path.join(ROOT, 'public/landing.html'), 'utf8');
const appHtml = await readFile(path.join(ROOT, 'public/index.html'), 'utf8');
const library = JSON.parse(
  await readFile(path.join(ROOT, 'public/js/legal-templates.json'), 'utf8')
);

const normalize = (text) =>
  String(text || '')
    .replace(/\s+/g, ' ')
    .trim();

const visibleText = normalize(
  referenceHtml
    .replace(/<head[\s\S]*?<\/head>/i, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
);

const REFERENCE_HEADINGS = [
  '1. Exclusivity',
  '2. Term and Duration',
  '3. Purse and Payment Schedule',
  '4. Cancellation and Replacement',
  '5. Medical Suspension',
  '6. Matchmaking and Opponent Approval',
  '7. Weight-Cut and Missed Weight Penalties',
  '8. Termination for Cause',
  '9. Mutual Termination Rights',
  '10. Pay-Per-View and Revenue Share',
  '11. Likeness and Image Rights',
  '12. Sponsorship Rights',
  "13. Champion's Clause",
  '14. Assignment and Transfer'
];

/**
 * Extract the reading text of the example contract from the page, one block
 * per line, so the same text a reader copies can be fed to the review engine.
 */
function extractReferenceDocumentText(html) {
  const article = html.match(
    /<article[^>]*id="reference-contract-example"[^>]*>([\s\S]*?)<\/article>/
  );
  assert.ok(article, 'reference document article exists');
  return article[1]
    .replace(/<\/(?:p|h2|h3|li|header)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

async function runSimplePipeline(text) {
  const templates = simpleComparisonTemplates(library);
  const results = [];
  for (const template of templates) {
    const result = await runLegalReview({
      baselineTerms: 'Audit record only — not compared against the contract.',
      legalText: text,
      template,
      referenceId: template.id,
      referenceVersion: library.version
    });
    results.push({ reference_id: template.id, ...result });
  }
  return { templates, aggregate: await aggregateSimpleReviews(library, results) };
}

async function reviewOne(templateId, legalText) {
  const template = library.templates.find((entry) => entry.id === templateId);
  assert.ok(template, `template ${templateId} exists`);
  const result = await runLegalReview({
    baselineTerms: 'Audit record only.',
    legalText,
    template,
    referenceId: template.id,
    referenceVersion: library.version
  });
  return result.review_report;
}

/* -------------------------------------------------------------------------- */
/* Page content and safety boundary                                            */
/* -------------------------------------------------------------------------- */

test('reference contract page carries the exact title, subtitle, top disclaimer, all 14 clause headings, flag-only section, notes and §0.8 disclaimer', () => {
  // Title, subtitle and the document heading.
  assert.match(referenceHtml, /<h1 id="reference-title">Reference Contract Example<\/h1>/);
  assert.ok(visibleText.includes('Illustrative Only — Not for Signing'));
  assert.equal(
    referenceHtml.match(/<p class="reference-subtitle">Illustrative Only — Not for Signing<\/p>/g).length,
    1
  );
  assert.equal(
    referenceHtml.match(
      /<p class="reference-document-subtitle">Illustrative Only — Not for Signing<\/p>/g
    ).length,
    1
  );
  assert.ok(visibleText.includes('REFERENCE BOUT AGREEMENT — EXAMPLE'));

  // Top disclaimer, verbatim and above the fold (first content section).
  const topDisclaimer = referenceHtml.match(/<p id="reference-disclaimer-top">([\s\S]*?)<\/p>/);
  assert.ok(topDisclaimer, 'top disclaimer exists');
  assert.equal(
    normalize(topDisclaimer[1]),
    normalize(
      'This is an example of standard reference language assembled into a complete bout agreement. It is provided for comparison and education only. It is NOT a contract, NOT a template to fill in, NOT legal advice, and NOT intended to be signed. Athletic commission rules, union agreements, and jurisdiction-specific requirements are outside the scope of this example. Consult a licensed attorney in the relevant jurisdiction before signing any agreement.'
    )
  );

  // Parties + all 14 clause headings rendered as headings, plus the flag-only clause 15.
  const headings = [...referenceHtml.matchAll(/<h3>([\s\S]*?)<\/h3>/g)].map((match) =>
    normalize(match[1])
  );
  assert.equal(headings[0], 'Parties');
  assert.deepEqual(headings.slice(1, 15), REFERENCE_HEADINGS);
  assert.equal(
    headings[15],
    '15. Dispute Resolution, Liability Waivers, and Jurisdictional Provisions'
  );
  for (const heading of REFERENCE_HEADINGS) {
    assert.ok(headings.includes(heading), `missing heading: ${heading}`);
  }
  assert.ok(visibleText.includes('NOT intended to be signed'));
  assert.ok(
    visibleText.includes(
      normalize(
        'This example does not include language for dispute resolution, liability waivers, venue/jurisdiction selection, or medical clearance requirements. These categories are flagged in the review tool as requiring licensed counsel review, because they vary significantly by jurisdiction and athletic commission rules. Consult a licensed attorney in the relevant jurisdiction for these clauses.'
      )
    )
  );

  // Balanced language that makes the example pass the heuristic comparison.
  assert.ok(visibleText.includes('not fewer than three (3) bouts during the term'));
  assert.ok(visibleText.includes('a contracted purse of $10,000 for each bout'));
  assert.ok(visibleText.includes('not fewer than 14 days prior written notice'));
  assert.ok(visibleText.includes('net pay-per-view revenues'));
  assert.ok(visibleText.includes("right to audit the Promoter's books and records"));
  assert.ok(visibleText.includes('not competitors of Promoter\'s sponsors'));

  // Notes on this example, all four bullets.
  const notesBlock = referenceHtml.match(/<div class="reference-notes-card">([\s\S]*?)<\/div>/);
  assert.ok(notesBlock, 'notes block exists');
  assert.match(notesBlock[1], /<h2 id="notes-title">Notes on this example<\/h2>/);
  const notes = [...notesBlock[1].matchAll(/<li>([\s\S]*?)<\/li>/g)].map((match) =>
    normalize(match[1])
  );
  assert.deepEqual(notes, [
    'Every numbered clause above is drawn from the 14 reference categories used by the review tool.',
    'If you paste this example into the review tool, it should produce zero major flags — no escalation.',
    'Your real contract may differ. That difference is what the review tool is for: flag major deviations, tag which side bears the impact, and suggest escalation when appropriate.',
    'This example is not a contract. It is not legal advice. It is not intended to be signed.'
  ]);

  // Required §0.8 disclaimer at the bottom, exact.
  const legalDisclaimer = referenceHtml.match(/<p id="reference-legal-disclaimer">([\s\S]*?)<\/p>/);
  assert.ok(legalDisclaimer, 'bottom §0.8 disclaimer exists');
  assert.equal(normalize(legalDisclaimer[1]), LEGAL_REVIEW_DISCLAIMER);

  // Top navigation: back to the landing page and into the review tool.
  assert.match(
    referenceHtml,
    /<a class="landing-header-link" href="\/">← Back to PTL MMA<\/a>/
  );
  assert.match(
    referenceHtml,
    /<a class="landing-header-link" href="\/app">Open the review tool<\/a>/
  );
  // Links to the sample report so readers can compare good vs. flagged.
  assert.match(referenceHtml, /<a href="\/sample-report\.pdf">sample report<\/a>/);
});

test('reference contract page is static, self-hosted, and free of scripts, fillable fields, prohibited wording and template variables', () => {
  // Static reading material: no scripts, inline handlers/styles, forms or inputs.
  assert.doesNotMatch(referenceHtml, /<script\b/i);
  assert.doesNotMatch(referenceHtml, /\son[a-z]+\s*=/i);
  assert.doesNotMatch(referenceHtml, /\sstyle\s*=/i);
  assert.doesNotMatch(referenceHtml, /javascript:/i);
  assert.doesNotMatch(referenceHtml, /<form\b|<iframe\b|<img\b|<input\b|<textarea\b|<select\b|<button\b/i);
  assert.doesNotMatch(referenceHtml, /contenteditable/i);

  // Self-hosted assets plus the two internal links, the sample PDF, and the
  // single GitHub repo link in the footer.
  const urls = [...referenceHtml.matchAll(/(?:href|src)="([^"]+)"/g)].map((match) => match[1]);
  for (const url of urls) {
    const allowed =
      url === '/landing.css' ||
      url === '/reference-contract.css' ||
      url === '/favicon.svg' ||
      url === '/' ||
      url === '/app' ||
      url === '/sample-report.pdf' ||
      url === '#main' ||
      url === 'https://github.com/lockekdauch/portable-trust-ledger-demo';
    assert.equal(allowed, true, `unexpected reference contract URL: ${url}`);
  }
  assert.doesNotMatch(
    referenceHtml,
    /google|analytics|gtag|googletagmanager|plausible|matomo|facebook|pixel|hotjar|segment/i
  );
  assert.doesNotMatch(visibleText, /carousel|slideshow|marquee/i);

  // No external fonts/imports and no animations in the page stylesheet.
  assert.doesNotMatch(referenceCss, /@import|https?:\/\/|url\(/i);
  assert.doesNotMatch(referenceCss, /@keyframes|animation\s*:|transition\s*:/i);

  // Prohibited wording (case-insensitive), plus "buy now" and "checkout".
  for (const phrase of [
    'downloadable contract',
    'signable agreement',
    'fill in and sign',
    'standard contract',
    'compliant with',
    'buy now',
    'checkout'
  ]) {
    assert.equal(
      visibleText.toLowerCase().includes(phrase),
      false,
      `reference contract page must not contain "${phrase}"`
    );
  }

  // No template variables or placeholders of any kind.
  for (const token of ['${', '{{', '[date]', '[name]', '[insert', '[party', '[amount', 'todo']) {
    assert.equal(
      visibleText.toLowerCase().includes(token),
      false,
      `reference contract page must not contain template token ${token}`
    );
  }
  assert.doesNotMatch(visibleText, /[\[\]{}]/);
  assert.doesNotMatch(visibleText, /\b(?:use this contract|download as contract|download this contract)\b/i);
});

test('landing page links to the reference contract example alongside the sample report', () => {
  const ctaRow = landingHtml.match(/<div class="landing-cta-row">([\s\S]*?)<\/div>/);
  assert.ok(ctaRow, 'landing hero CTA row exists');
  assert.match(ctaRow[1], /<a[^>]*href="\/sample-report\.pdf"[^>]*>\s*See a sample report\s*<\/a\s*>/);
  assert.match(
    ctaRow[1],
    /<a[^>]*href="\/reference-contract\.html"[^>]*>\s*See the reference contract\s*<\/a\s*>/
  );
  assert.ok(
    ctaRow[1].indexOf('See a sample report') < ctaRow[1].indexOf('See the reference contract'),
    'reference contract link follows the sample report link'
  );
});

test('Simple mode contract intake links to the reference contract example in a new tab', () => {
  const appText = appHtml.toString('utf8');
  const simpleView = appText.match(
    /<div class="mode-simple-only" id="legal-simple-view">([\s\S]*?)<section id="simple-screen-2"/
  );
  assert.ok(simpleView, 'Simple mode view and screen 1 exist');
  const screen1 = simpleView[1];
  const contractField = screen1.indexOf('<textarea id="simple-contract-text"');
  assert.ok(contractField >= 0, 'contract textarea exists in Simple screen 1');

  const linkMatch = screen1.match(/<a id="simple-reference-link"[^>]*>([\s\S]*?)<\/a>/);
  assert.ok(linkMatch, 'Simple reference contract link exists below the contract textarea');
  assert.ok(screen1.indexOf('id="simple-reference-link"') > contractField, 'link comes below the textarea');
  assert.match(
    screen1,
    /<a id="simple-reference-link" href="\/reference-contract\.html" target="_blank" rel="noopener">Not sure what to look for\? View the reference contract example →<\/a>/
  );
  assert.equal(
    appText.split('id="simple-reference-link"').length - 1,
    1,
    'exactly one Simple reference contract link'
  );
  // It lives in the Simple-mode-only view, so Advanced mode does not show it.
  assert.ok(
    appText.indexOf('id="legal-simple-view"') < appText.indexOf('id="simple-reference-link"')
  );
});

/* -------------------------------------------------------------------------- */
/* The example actually passes the tool's own comparison                       */
/* -------------------------------------------------------------------------- */

test('pasting the reference contract example into the 14-category heuristic pipeline yields zero flags and no escalation', async () => {
  const text = extractReferenceDocumentText(referenceHtml);
  assert.ok(text.includes('1. Exclusivity'));
  assert.ok(text.includes('14. Assignment and Transfer'));
  assert.ok(text.includes('15. Dispute Resolution, Liability Waivers, and Jurisdictional Provisions'));

  const { templates, aggregate } = await runSimplePipeline(text);
  assert.equal(templates.length, 14);
  const report = aggregate.review_report;
  assert.equal(report.compared_reference_ids.length, 14);
  assert.deepEqual(report.flags, []);
  assert.equal(report.escalation_required, false);
  assert.equal(report.disclaimer, LEGAL_REVIEW_DISCLAIMER);
  assert.equal(aggregate.report_hash.length, 64);
});

test('heuristic rules treat the balanced reference wording as compliant and still flag one-sided wording', async () => {
  // Exclusivity: spelled-out numeral with "(3)" counts as 3 guaranteed bouts.
  const exclusivity =
    "1. Exclusivity\nFighter grants Promoter exclusive rights to promote Fighter's professional mixed martial arts bouts for a period not exceeding 24 months from the date of execution, within a geographic radius not exceeding 500 miles of a designated city, subject to Promoter offering Fighter not fewer than three (3) bouts during the term.";
  assert.deepEqual((await reviewOne('ref_exclusivity_bout', exclusivity)).flags, []);
  const noBouts = await reviewOne(
    'ref_exclusivity_bout',
    exclusivity.replace('not fewer than three (3) bouts during the term', 'no guaranteed bout minimum')
  );
  assert.ok(
    noBouts.flags.some((flag) => flag.id === 'REF_EXCLUSIVITY_BOUT_NO_GUARANTEED_BOUTS'),
    'exclusivity without a bout minimum still flags'
  );

  // Medical suspension: "reschedule" wording is recognised as protection.
  const medical =
    "5. Medical Suspension\nIf Fighter is placed on medical suspension by a regulatory body, Promoter shall hold Fighter's contract position and reschedule the bout within 120 days of the suspension lifting. Promoter shall not reduce Fighter's contracted purse due to a medically required reschedule.";
  assert.deepEqual((await reviewOne('ref_medical_suspension', medical)).flags, []);
  const medicalPenalty = await reviewOne(
    'ref_medical_suspension',
    '5. Medical Suspension. Any medical suspension imposed on the Fighter shall be deemed a breach of this Agreement by the Fighter, and the Fighter forfeits all payments.'
  );
  assert.ok(
    medicalPenalty.flags.some(
      (flag) => flag.id === 'REF_MEDICAL_SUSPENSION_MEDICAL_SUSPENSION_PENALTY'
    ),
    'medical suspension treated as a breach still flags'
  );

  // Matchmaking: "right to reasonable approval" plus a 14-day notice period.
  const matchmaking =
    '6. Matchmaking and Opponent Approval\nPromoter has the right to propose opponents and bout dates. Fighter has the right to reasonable approval of opponents, which shall not be unreasonably withheld. Both Parties shall cooperate in good faith to schedule bouts. Bout offers and opponent changes shall be provided to Fighter with not fewer than 14 days prior written notice.';
  assert.deepEqual((await reviewOne('ref_matchmaking', matchmaking)).flags, []);
  const unilateralMatchmaking = await reviewOne(
    'ref_matchmaking',
    '6. Matchmaking. The Promoter has sole discretion to select opponents at any time. No minimum notice period is required for bout offers.'
  );
  assert.ok(
    unilateralMatchmaking.flags.some((flag) => flag.id === 'REF_MATCHMAKING_UNILATERAL_MATCHMAKING'),
    'sole-discretion matchmaking still flags'
  );

  // PPV / revenue: "net pay-per-view revenues" is a revenue definition, and
  // an audit right clears the audit check.
  const ppv =
    "10. Pay-Per-View and Revenue Share\nIf a bout is featured on a pay-per-view event, Fighter shall receive points on net pay-per-view revenues as specified in Schedule A to be attached. The calculation methodology and payment schedule shall be provided in writing within 30 days of the event, and Fighter shall have the right to audit the Promoter's books and records relating to the calculation.";
  assert.deepEqual((await reviewOne('ref_ppv_revenue', ppv)).flags, []);
  const opaquePpv = await reviewOne(
    'ref_ppv_revenue',
    '10. Pay-Per-View. The Promoter shall retain all pay-per-view revenue and may deduct expenses from revenue at its sole discretion.'
  );
  const opaqueIds = opaquePpv.flags.map((flag) => flag.id);
  assert.ok(opaqueIds.includes('REF_PPV_REVENUE_NO_REVENUE_DEFINITION'));
  assert.ok(opaqueIds.includes('REF_PPV_REVENUE_NO_AUDIT_RIGHTS'));
  assert.ok(opaqueIds.includes('REF_PPV_REVENUE_OPAQUE_DEDUCTIONS'));

  // Sponsorship: "not competitors of Promoter's sponsors" is a conflict process.
  const sponsorship =
    "12. Sponsorship Rights\nFighter has the right to wear approved sponsors during bouts, subject to commission rules. Promoter shall not unreasonably withhold approval of sponsors who are not competitors of Promoter's sponsors.";
  assert.deepEqual((await reviewOne('ref_sponsorship_rights', sponsorship)).flags, []);
  const sponsorControl = await reviewOne(
    'ref_sponsorship_rights',
    '12. Sponsorship. The Promoter has sole control over all sponsorship and endorsement agreements.'
  );
  const sponsorIds = sponsorControl.flags.map((flag) => flag.id);
  assert.ok(sponsorIds.includes('REF_SPONSORSHIP_RIGHTS_NO_SPONSOR_APPROVAL'));
  assert.ok(sponsorIds.includes('REF_SPONSORSHIP_RIGHTS_SPONSOR_CONFLICT'));

  // Assignment: mutual written-consent wording is not unilateral.
  const assignment =
    '14. Assignment and Transfer\nNeither Party may assign or transfer this Agreement without the written consent of the other Party. Consent shall not be unreasonably withheld.';
  assert.deepEqual((await reviewOne('ref_assignment_transfer', assignment)).flags, []);
  const unilateralAssignment = await reviewOne(
    'ref_assignment_transfer',
    "14. Assignment. The Promoter may assign this Agreement to any third party without the Fighter's consent. The Fighter may not assign this Agreement."
  );
  assert.ok(
    unilateralAssignment.flags.some(
      (flag) => flag.id === 'REF_ASSIGNMENT_TRANSFER_UNILATERAL_ASSIGNMENT'
    ),
    'unilateral assignment still flags'
  );
  const mixedAssignment = await reviewOne(
    'ref_assignment_transfer',
    '14. Assignment. Neither Party may assign this Agreement without the written consent of the other Party. The Promoter may assign this Agreement to any affiliate without consent.'
  );
  assert.ok(
    mixedAssignment.flags.some(
      (flag) => flag.id === 'REF_ASSIGNMENT_TRANSFER_UNILATERAL_ASSIGNMENT'
    ),
    'a separate unilateral assignment sentence is still flagged'
  );
});

/* -------------------------------------------------------------------------- */
/* Server routes                                                               */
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

test('GET /reference-contract, /reference-contract/ and /reference-contract.html serve the static page; CSS is served; unknown paths 404', async () => {
  for (const route of ['/reference-contract', '/reference-contract/', '/reference-contract.html']) {
    const response = await fetch(`${appServer.baseUrl}${route}`, { redirect: 'manual' });
    assert.equal(response.status, 200, `${route} should be 200`);
    assert.match(response.headers.get('content-type'), /^text\/html; charset=utf-8/);
    assert.equal(await response.text(), referenceHtml, `${route} should serve reference-contract.html`);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
    assert.match(response.headers.get('content-security-policy'), /script-src 'self'/);
  }

  const css = await fetch(`${appServer.baseUrl}/reference-contract.css`);
  assert.equal(css.status, 200);
  assert.match(css.headers.get('content-type'), /^text\/css; charset=utf-8/);
  assert.equal(await css.text(), referenceCss);

  // The rest of the routing is unchanged.
  const landing = await fetch(`${appServer.baseUrl}/`);
  assert.equal(landing.status, 200);
  assert.equal(await landing.text(), landingHtml);
  const app = await fetch(`${appServer.baseUrl}/app`);
  assert.equal(app.status, 200);
  assert.equal(await app.text(), appHtml);

  for (const missingPath of [
    '/reference-contract-missing',
    '/reference-contract/extra',
    '/reference-contract.html/extra'
  ]) {
    const missing = await fetch(`${appServer.baseUrl}${missingPath}`);
    assert.equal(missing.status, 404, `${missingPath} should 404`);
  }
});
