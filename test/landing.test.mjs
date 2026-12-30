import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { LEGAL_REVIEW_DISCLAIMER } from '../public/js/legal-review.js';
import { buildSimpleReportPdf } from '../public/js/ui-mode.js';
import { buildSampleReportFixture } from '../scripts/build-sample-report.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const landingHtml = await readFile(path.join(ROOT, 'public/landing.html'), 'utf8');
const landingCss = await readFile(path.join(ROOT, 'public/landing.css'), 'utf8');
const appHtml = await readFile(path.join(ROOT, 'public/index.html'));
const samplePdf = await readFile(path.join(ROOT, 'public/sample-report.pdf'));

const normalize = (text) =>
  String(text || '')
    .replace(/\s+/g, ' ')
    .trim();

const visibleText = normalize(
  landingHtml
    .replace(/<head[\s\S]*?<\/head>/i, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&mdash;/g, '—')
);

/* -------------------------------------------------------------------------- */
/* Static landing page content and constraints                                 */
/* -------------------------------------------------------------------------- */

test('landing page carries the exact marketing copy, pricing, pilot block, CTA links and disclaimer', () => {
  assert.match(landingHtml, /<h1[^>]*>PTL MMA<\/h1>/);
  assert.match(
    visibleText,
    /Verified contract review for fighters, managers, and promoters\./
  );
  assert.ok(
    visibleText.includes(
      normalize(
        'Most MMA contracts are signed without a second opinion. By the time something goes wrong, nobody remembers what was promised — and nobody can prove what was said.'
      )
    )
  );
  assert.ok(
    visibleText.includes(
      normalize(
        'PTL MMA compares your contract against standard reference terms, flags the deviations, and produces a signed, timestamped review report. Every review is hashed. You can prove what you were told on what date.'
      )
    )
  );

  // Four feature bullets, verbatim.
  const featuresBlock = landingHtml.match(/<ul class="landing-features">([\s\S]*?)<\/ul>/);
  assert.ok(featuresBlock, 'feature list exists');
  const features = [...featuresBlock[1].matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) =>
    normalize(m[1])
  );
  assert.deepEqual(features, [
    '14 MMA clause categories',
    '20 flags max sorted/tagged',
    'Final Stamp Ed25519 + OTS anchor',
    'local-first, zero trackers, open-source protocol'
  ]);

  // Pricing tiers: display only, labelled "pilot pricing — email to start".
  assert.ok(visibleText.includes('pilot pricing — email to start'));
  assert.ok(visibleText.includes('Single review $49'));
  assert.ok(visibleText.includes('Manager tier $99/mo (up to 20 fighters)'));
  assert.ok(visibleText.includes('Full audit $199 (promoter / gym)'));

  // Pilot block.
  assert.ok(
    visibleText.includes(
      normalize(
        "Free for the first 5 managers. Send 3 contracts. Get back full reviews, redlines, and stamped PDFs. In exchange: one 30-minute interview about what was useful, what was garbage, and whether you'd pay for it."
      )
    )
  );
  assert.ok(landingHtml.includes('href="mailto:lockekdauch@proton.me"'));
  assert.ok(visibleText.includes('lockekdauch@proton.me'));

  // Required §0.8 disclaimer, exact.
  const disclaimerMatch = landingHtml.match(/<p id="landing-disclaimer">([\s\S]*?)<\/p>/);
  assert.ok(disclaimerMatch, 'disclaimer paragraph exists');
  assert.equal(normalize(disclaimerMatch[1]), LEGAL_REVIEW_DISCLAIMER);

  // Primary and secondary CTAs.
  assert.match(
    landingHtml,
    /<a[^>]*href="mailto:lockekdauch@proton\.me"[^>]*>\s*Email to start a pilot\s*<\/a\s*>/
  );
  assert.match(
    landingHtml,
    /<a[^>]*href="\/sample-report\.pdf"[^>]*>\s*See a sample report\s*<\/a\s*>/
  );

  // Footer with SII / open-source protocol link + copyright line.
  assert.ok(
    visibleText.includes(
      normalize(
        'PTL MMA is part of the Sovereignty Integrity Institute (SII). Ledger protocol is open-source — verify receipts yourself: https://github.com/lockekdauch/portable-trust-ledger-demo'
      )
    )
  );
  assert.ok(landingHtml.includes('href="https://github.com/lockekdauch/portable-trust-ledger-demo"'));
  assert.match(visibleText, /© 2026 Sovereignty Integrity Institute \(SII\)/);
});

test('landing page uses no scripts, trackers, animations, inline styles or prohibited wording', () => {
  // Static HTML, no JavaScript at all, no inline event handlers or styles.
  assert.doesNotMatch(landingHtml, /<script\b/i);
  assert.doesNotMatch(landingHtml, /\son[a-z]+\s*=/i);
  assert.doesNotMatch(landingHtml, /\sstyle\s*=/i);
  assert.doesNotMatch(landingHtml, /javascript:/i);
  assert.doesNotMatch(landingHtml, /<iframe\b|<form\b|<img\b/i);

  // Only self-hosted stylesheet/favicon, plus mailto, the sample PDF and the
  // single GitHub repo link in the footer.
  const urls = [...landingHtml.matchAll(/(?:href|src)="([^"]+)"/g)].map((m) => m[1]);
  for (const url of urls) {
    const allowed =
      url === '/landing.css' ||
      url === '/favicon.svg' ||
      url === '/' ||
      url === '/sample-report.pdf' ||
      url === '#main' ||
      url === 'mailto:lockekdauch@proton.me' ||
      url === 'https://github.com/lockekdauch/portable-trust-ledger-demo';
    assert.equal(allowed, true, `unexpected landing URL: ${url}`);
  }
  assert.doesNotMatch(landingHtml, /google|analytics|gtag|googletagmanager|plausible|matomo|facebook|pixel|hotjar|segment/i);
  assert.doesNotMatch(landingHtml, /carousel|slideshow|marquee/i);

  // No external fonts/imports and no animations in the stylesheet.
  assert.doesNotMatch(landingCss, /@import|https?:\/\/|url\(/i);
  assert.doesNotMatch(landingCss, /@keyframes|animation\s*:|transition\s*:/i);
  assert.match(landingCss, /--paper:\s*#101614/i);
  assert.match(landingCss, /color-scheme:\s*dark/i);

  // Prohibited wording (and "buy now" / checkout) must not appear.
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
      `landing page must not contain "${phrase}"`
    );
  }
});

/* -------------------------------------------------------------------------- */
/* Sample report PDF                                                           */
/* -------------------------------------------------------------------------- */

test('sample-report.pdf is a non-trivial 6-page PDF with baseline, flags, escalation, Final Stamp and disclaimers', () => {
  assert.ok(samplePdf.length > 15000, `unexpectedly small PDF: ${samplePdf.length} bytes`);
  const text = samplePdf.toString('latin1');
  assert.ok(text.startsWith('%PDF-1.4\n'));
  assert.ok(text.trimEnd().endsWith('%%EOF'));
  assert.equal((text.match(/\/Type \/Page\b/g) || []).length, 6);

  assert.ok(text.includes('Portable Trust Ledger - MMA'));
  assert.ok(text.includes('Contract Review Report \\(Simple mode\\)'));
  assert.ok(text.includes('SAMPLE REPORT - illustrative data only'));
  assert.ok(
    text.includes(
      'Contract: SAMPLE REPORT - Illustrative bout agreement \\(no real client data\\)'
    )
  );
  assert.ok(
    text.includes('Reference baseline: All 14 reference categories \\(library v0.2.0\\)')
  );
  assert.ok(text.includes('FLAGS \\(sorted'));
  assert.match(text, /\[major\]/);
  assert.match(text, /\[minor\]/);
  assert.match(text, /Party impact: fighter/);
  assert.match(text, /Contract excerpt: /);
  assert.match(text, /Reference excerpt: /);
  assert.ok(text.includes('ESCALATION RECOMMENDED'));
  assert.ok(text.includes('TRUNCATED'));
  assert.ok(text.includes('FINAL STAMP'));
  assert.match(text, /Final stamp SHA-256: [0-9a-f]{64}/);
  assert.ok(text.includes('Ed25519 signature:'));
  assert.ok(text.includes('Public key: '));
  assert.ok(text.includes('OTS reference: mock \\(sample report'));
  assert.match(text, /Stamped at: 2026-12-30T15:02:00\.000Z/);
  assert.ok(text.includes('redline_accepted: false'));

  // Extract the text-showing operators so wrapped PDF lines can be joined.
  const pdfLines = [...text.matchAll(/\(((?:\\.|[^\\)])*)\) Tj/g)].map((m) =>
    m[1].replace(/\\([()\\])/g, '$1')
  );
  const flat = normalize(pdfLines.join('\n'));
  assert.match(flat, /Ed25519 signature: [A-Za-z0-9_-]{80,}/);
  assert.ok(flat.includes(LEGAL_REVIEW_DISCLAIMER), 'required §0.8 disclaimer is in the PDF');
  assert.ok(
    flat.includes(
      'This stamp confirms the existence and integrity of the reviewed documents. It does not constitute legal advice or validation of contract enforceability.'
    )
  );
  assert.ok(flat.includes('not a real client contract'));
});

test('sample-report.pdf matches the deterministic generator output', async () => {
  const fixture = await buildSampleReportFixture();
  const generated = buildSimpleReportPdf(fixture.record);
  assert.equal(Buffer.compare(Buffer.from(generated), samplePdf), 0);
  assert.equal(fixture.record.review_report.flags.length, 20);
  assert.equal(fixture.record.review_report.flags.at(-1).id, 'TRUNCATED');
  assert.equal(fixture.record.review_report.escalation_required, true);
  assert.equal(fixture.record.review_report.disclaimer, LEGAL_REVIEW_DISCLAIMER);
  assert.equal(fixture.record.review_report.compared_reference_ids.length, 14);
  assert.equal(fixture.record.stamped.bundle.redline_accepted, false);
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

test('GET /landing returns 200 with the static page; / stays the unchanged app; sample PDF and CSS are served', async () => {
  const landing = await fetch(`${appServer.baseUrl}/landing`);
  assert.equal(landing.status, 200);
  assert.match(landing.headers.get('content-type'), /^text\/html; charset=utf-8/);
  const landingBody = await landing.text();
  assert.equal(landingBody, landingHtml);
  assert.equal(landing.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(landing.headers.get('referrer-policy'), 'no-referrer');
  assert.match(landing.headers.get('content-security-policy'), /script-src 'self'/);

  // `/landing/` and `/landing.html` resolve to the same static page.
  const landingSlash = await fetch(`${appServer.baseUrl}/landing/`, { redirect: 'manual' });
  assert.equal(landingSlash.status, 200);
  assert.equal(await landingSlash.text(), landingHtml);
  const landingHtmlDirect = await fetch(`${appServer.baseUrl}/landing.html`);
  assert.equal(landingHtmlDirect.status, 200);
  assert.equal(await landingHtmlDirect.text(), landingHtml);

  // `/` is still the application, byte-for-byte.
  const app = await fetch(`${appServer.baseUrl}/`);
  assert.equal(app.status, 200);
  assert.match(app.headers.get('content-type'), /^text\/html; charset=utf-8/);
  const appBody = Buffer.from(await app.arrayBuffer());
  assert.equal(Buffer.compare(appBody, appHtml), 0);
  assert.ok(appBody.toString('utf8').includes('id="tab-legal"'));
  assert.ok(appBody.toString('utf8').includes('src="/js/app.js"'));

  // CSS and favicon referenced by the landing page are served.
  const css = await fetch(`${appServer.baseUrl}/landing.css`);
  assert.equal(css.status, 200);
  assert.match(css.headers.get('content-type'), /^text\/css; charset=utf-8/);
  assert.equal(await css.text(), landingCss);
  const favicon = await fetch(`${appServer.baseUrl}/favicon.svg`);
  assert.equal(favicon.status, 200);
  assert.match(favicon.headers.get('content-type'), /^image\/svg\+xml/);

  // Sample report PDF is served as a real PDF, byte-for-byte.
  const pdf = await fetch(`${appServer.baseUrl}/sample-report.pdf`);
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  const pdfBody = Buffer.from(await pdf.arrayBuffer());
  assert.equal(Buffer.compare(pdfBody, samplePdf), 0);
  assert.ok(pdfBody.subarray(0, 8).toString('latin1').startsWith('%PDF-1.4'));

  // Unknown paths stay 404.
  const missing = await fetch(`${appServer.baseUrl}/landing-missing`);
  assert.equal(missing.status, 404);
});
