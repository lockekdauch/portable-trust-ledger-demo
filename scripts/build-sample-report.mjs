#!/usr/bin/env node
/**
 * Build `public/sample-report.pdf` for the landing page.
 *
 * This runs the real deterministic Simple-mode review pipeline against an
 * illustrative, deliberately one-sided sample bout agreement (no real client
 * data), signs the Final Stamp payload with a fixed *sample-only* Ed25519 key,
 * and writes the PDF with the same `buildSimpleReportPdf` builder the browser
 * uses. Output is deterministic for a given script + reference library.
 *
 *   node scripts/build-sample-report.mjs
 */

import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { bytesToB64url, canonicalJSON, sha256Hex } from '../public/js/canonical.js';
import {
  FINAL_STAMP_DISCLAIMER,
  FINAL_STAMP_FORMAT,
  FINAL_STAMP_VERSION,
  LEGAL_REVIEW_DISCLAIMER,
  buildFinalStampBundle,
  computeBaselineHash,
  computeFinalStampedHash,
  computeProposedRedlineHash,
  runLegalReview
} from '../public/js/legal-review.js';
import {
  SIMPLE_REFERENCE_SCOPE,
  aggregateSimpleReviews,
  buildSimpleReportPdf,
  simpleComparisonTemplates
} from '../public/js/ui-mode.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUTPUT = path.join(ROOT, 'public', 'sample-report.pdf');

export const SAMPLE_CONTRACT = [
  'SAMPLE BOUT AGREEMENT (ILLUSTRATIVE ONLY - NOT A REAL CONTRACT)',
  '',
  'This Professional Mixed Martial Arts Bout Agreement ("Agreement") is entered into between Frontier Fighting Championship ("Promoter") and the Fighter identified in the bout offer.',
  '',
  '1. EXCLUSIVITY. The Fighter grants the Promoter exclusive worldwide rights to promote the Fighter\'s professional mixed martial arts bouts for a term of 60 months. The Promoter has no obligation to offer any minimum number of bouts during the term, and the exclusivity territory is worldwide with no geographic limit. The exclusivity also covers boxing, kickboxing, and other combat sports.',
  '',
  '2. TERM. The initial term of this Agreement is 60 months and renews automatically for successive 12-month periods unless either party gives notice. The Promoter may terminate this Agreement at any time for any reason without cause or cure period.',
  '',
  '3. PURSE AND PAYMENT. The Promoter shall pay the Fighter a purse of $25,000 for a winning performance. Payment is due within 90 days after the bout. The Promoter may deduct taxes, travel, licensing, and training expenses from the purse without limit, and no win bonus or additional compensation is provided.',
  '',
  '4. CANCELLATION AND REPLACEMENT. The Promoter may cancel the bout at any time, with or without notice, and shall have no obligation to reschedule or pay the Fighter. The Fighter shall have no right to cancel or withdraw from a scheduled bout.',
  '',
  '5. MEDICAL SUSPENSION. Any medical suspension imposed on the Fighter shall be deemed a breach of this Agreement by the Fighter, and the Fighter forfeits all payments. The Fighter bears all medical costs and release requirements.',
  '',
  '6. MATCHMAKING. The Promoter has sole discretion to select opponents and may change the opponent at any time without Fighter approval. No minimum notice period is required for bout offers or opponent changes.',
  '',
  '7. WEIGHT AND PENALTIES. The Fighter shall pay all fines for missing weight, with no cap, and shall forfeit the entire purse if the Fighter misses weight. No medical review applies to weight-cut penalties.',
  '',
  '8. TERMINATION FOR CAUSE. The Promoter may terminate this Agreement immediately upon any suspected breach, without notice and with no opportunity to cure. All purses are forfeited.',
  '',
  '9. ONE-SIDED TERMINATION. The Promoter may terminate this Agreement immediately without cause. The Fighter has no right to terminate this Agreement.',
  '',
  '10. PAY-PER-VIEW AND REVENUE. The Promoter shall retain all pay-per-view revenue, sponsorship revenue, and broadcast revenue. The Promoter may deduct expenses from revenue at its sole discretion and has no obligation to pay the Fighter any share of revenue.',
  '',
  '11. LIKENESS AND IMAGE RIGHTS. The Fighter grants the Promoter perpetual, worldwide, irrevocable rights to use the Fighter\'s name, image, likeness, and biography in any media, now known or later developed, without additional compensation, and those rights survive termination of this Agreement. The Promoter may use the Fighter\'s likeness in merchandise and endorsement campaigns.',
  '',
  '12. SPONSORSHIP. The Promoter has sole control over all sponsorship and endorsement agreements. The Promoter may replace the Fighter\'s sponsors without compensation.',
  '',
  '13. CHAMPION\'S CLAUSE. If the Fighter becomes a champion, the Promoter may extend the term indefinitely at the Promoter\'s sole option, and the terms of the extension are not specified.',
  '',
  '14. ASSIGNMENT. The Promoter may assign or transfer this Agreement to any third party without the Fighter\'s consent. The Fighter may not assign this Agreement.',
  '',
  '15. ACKNOWLEDGEMENT. The Fighter acknowledges reviewing this Agreement and agrees that the Promoter\'s decisions on matchmaking and cancellation are final.'
].join('\n');

export const SAMPLE_BASELINE_TERMS =
  'What the Fighter understood was promised: a balanced multi-fight agreement with guaranteed bouts, a limited exclusivity radius, and a share of revenue. (Audit record only - not compared against the contract.)';

export const SAMPLE_REVIEWED_AT = '2026-12-30T15:00:00.000Z';
export const SAMPLE_STAMPED_AT = '2026-12-30T15:02:00.000Z';
export const SAMPLE_TITLE = 'SAMPLE REPORT - Illustrative bout agreement (no real client data)';

/**
 * Fixed sample-only Ed25519 key derived from a public string. It is not a
 * secret and must never be used for a real identity or a real contract.
 */
function sampleIdentity() {
  const seed = createHash('sha256').update('ptl-mma-public-sample-report-key-v1').digest();
  const pkcs8Prefix = Buffer.from('302e020100300506032b657004220420', 'hex');
  const privateKey = createPrivateKey({
    key: Buffer.concat([pkcs8Prefix, seed]),
    format: 'der',
    type: 'pkcs8'
  });
  const spki = createPublicKey(privateKey).export({ format: 'der', type: 'spki' });
  const rawPublic = new Uint8Array(spki.subarray(spki.length - 32));
  const publicKey = bytesToB64url(rawPublic);
  const publicKeyJwk = { kty: 'OKP', crv: 'Ed25519', x: publicKey };
  return { privateKey, publicKey, publicKeyJwk };
}

export async function buildSampleReportFixture() {
  const library = JSON.parse(
    await readFile(path.join(ROOT, 'public', 'js', 'legal-templates.json'), 'utf8')
  );
  const templates = simpleComparisonTemplates(library);
  const results = [];
  for (const template of templates) {
    const result = await runLegalReview({
      baselineTerms: SAMPLE_BASELINE_TERMS,
      legalText: SAMPLE_CONTRACT,
      template,
      referenceId: template.id,
      referenceVersion: library.version
    });
    results.push({ reference_id: template.id, ...result });
  }
  const aggregate = await aggregateSimpleReviews(library, results);

  const encoder = new TextEncoder();
  const baselineHash = await computeBaselineHash(SAMPLE_BASELINE_TERMS);
  const intakeDocSha256 = await sha256Hex(encoder.encode(SAMPLE_CONTRACT));
  const finalText = SAMPLE_CONTRACT;
  const finalTextSha256 = await sha256Hex(encoder.encode(finalText));
  // Sample report only: never actually submitted to OpenTimestamps calendars.
  const otsRef = `mock (sample report - not submitted to OpenTimestamps calendars) · ${finalTextSha256}`;
  const identity = sampleIdentity();

  const signedPayload = {
    format: FINAL_STAMP_FORMAT,
    version: FINAL_STAMP_VERSION,
    bout_id: intakeDocSha256,
    final_text_sha256: finalTextSha256,
    review_report_hash: aggregate.report_hash,
    baseline_hash: baselineHash,
    reference_id: SIMPLE_REFERENCE_SCOPE,
    reference_version: library.version,
    redline_accepted: false,
    ots_ref: otsRef,
    stamped_at: SAMPLE_STAMPED_AT,
    disclaimer: FINAL_STAMP_DISCLAIMER
  };
  const payloadBytes = Buffer.from(canonicalJSON(signedPayload), 'utf8');
  const signatureBytes = sign(null, payloadBytes, identity.privateKey);
  if (!verify(null, payloadBytes, createPublicKey(identity.privateKey), signatureBytes)) {
    throw new Error('Sample Final Stamp signature failed self-verification.');
  }
  const finalSignature = bytesToB64url(new Uint8Array(signatureBytes));
  const finalStampedHash = await computeFinalStampedHash({
    finalTextSha256,
    finalSignature,
    otsRef,
    reviewReportHash: aggregate.report_hash,
    baselineHash,
    referenceId: SIMPLE_REFERENCE_SCOPE,
    redlineAccepted: false
  });
  const proposedRedlineHash = await computeProposedRedlineHash(
    aggregate.review_report.redline_draft || ''
  );

  const bundle = buildFinalStampBundle({
    boutId: intakeDocSha256,
    finalTextSha256,
    finalSignature,
    otsRef,
    reviewReportHash: aggregate.report_hash,
    baselineHash,
    referenceId: SIMPLE_REFERENCE_SCOPE,
    referenceVersion: library.version,
    redlineAccepted: false,
    finalStampedHash,
    stampedAt: SAMPLE_STAMPED_AT,
    publicKey: identity.publicKey,
    publicKeyJwk: identity.publicKeyJwk
  });
  bundle.ots_status = 'mock';
  bundle.signature_algorithm = 'Ed25519';
  bundle.signed_payload = signedPayload;
  bundle.review_report = aggregate.review_report;
  bundle.legal_review_disclaimer = LEGAL_REVIEW_DISCLAIMER;

  const record = {
    id: intakeDocSha256,
    title: SAMPLE_TITLE,
    sample: true,
    baselineTerms: SAMPLE_BASELINE_TERMS,
    baseline_hash: baselineHash,
    baselineHash,
    intakeDocSha256,
    intakeFilename: '',
    report_hash: aggregate.report_hash,
    proposedRedlineHash,
    review_report: aggregate.review_report,
    finalText,
    redlineAccepted: false,
    created_at: SAMPLE_REVIEWED_AT,
    updated_at: SAMPLE_REVIEWED_AT,
    stamped: { bundle, stampedAt: SAMPLE_STAMPED_AT }
  };

  return {
    record,
    library,
    results,
    aggregate,
    signatureBytes,
    payloadBytes,
    identity
  };
}

async function main() {
  const fixture = await buildSampleReportFixture();
  const pdf = buildSimpleReportPdf(fixture.record);
  await writeFile(OUTPUT, pdf);
  const flags = fixture.record.review_report.flags;
  const pageCount = (new TextDecoder().decode(pdf).match(/\/Type \/Page\b/g) || []).length;
  console.log(`Wrote ${path.relative(ROOT, OUTPUT)} (${pdf.length} bytes, ${pageCount} pages)`);
  console.log(
    `Flags: ${flags.length} (${flags.filter((flag) => flag.severity === 'major').length} major, ` +
      `${flags.filter((flag) => flag.severity === 'minor').length} minor); ` +
      `escalation_required=${fixture.record.review_report.escalation_required}`
  );
  console.log(`Review report hash: ${fixture.record.report_hash}`);
  console.log(`Final stamp hash:   ${fixture.record.stamped.bundle.final_stamped_hash}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
