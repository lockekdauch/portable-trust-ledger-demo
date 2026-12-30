/**
 * Simulated Results helpers (v0.2).
 *
 * Pure/browser-safe constants and verification helpers shared by the build
 * script (`scripts/generate-sim-evidence.mjs`), the app UI, and the tests.
 * No DOM access and no Node built-ins, so this module runs in the browser and
 * under `node --test`.
 *
 * The simulation artefacts describe fictional fighters, managers, and
 * promoters. Their hashes, signatures, and receipts are real and verifiable,
 * but the underlying scenarios are modeled projections — never measured data.
 */
import { b64urlToBytes, canonicalJSON, sha256Hex } from './canonical.js';
import {
  computeBaselineHash,
  computeFinalStampedHash,
  hashReviewReport,
  runLegalReview
} from './legal-review.js';
import {
  aggregateSimpleReviews,
  simpleComparisonTemplates
} from './ui-mode.js';
import { verifySignature } from './identity.js';

export const SIM_DISCLAIMER =
  'SIMULATED PROJECTION — NOT MEASURED DATA. Fictional fighters, managers, and promoters. Cryptographic hashes, signatures, and receipts are real and verifiable; underlying scenarios are modeled from documented MMA contract failure patterns.';

export const SIM_MANIFEST_FORMAT = 'ptl-sim-evidence-manifest-v1';
export const SIM_CASE_FORMAT = 'ptl-sim-evidence-case-v1';
export const SIM_EVIDENCE_DIR = '/sim-evidence/';
export const SIM_MANIFEST_FILE = 'manifest.json';
export const SIM_MANIFEST_URL = `${SIM_EVIDENCE_DIR}${SIM_MANIFEST_FILE}`;

/** Deterministic demo-only signing key (clearly not a user identity). */
export const SIM_DEMO_KEY_TAG = 'sim-demo-key';
export const SIM_DEMO_KEY_DERIVATION = 'ptl-mma-sim-demo-key-v1';
export const SIM_DEMO_KEY_NOTE =
  'Deterministic demo-only Ed25519 key for simulated evidence. It is not a secret, not a user identity, and must never be used for real contracts.';

/** Wording that must never appear in the Simulated Results surface. */
export const SIM_PROHIBITED_PHRASES = [
  'downloadable contract',
  'signable agreement',
  'fill in and sign',
  'standard contract',
  'compliant with',
  'buy now',
  'checkout'
];

export function simCaseFileUrl(fileName) {
  return `${SIM_EVIDENCE_DIR}${String(fileName || '').replace(/^\/+/, '')}`;
}

export function truncateHash(hash, head = 10, tail = 6) {
  const clean = String(hash || '');
  if (!clean) return '—';
  if (clean.length <= head + tail + 1) return clean;
  return `${clean.slice(0, head)}…${clean.slice(-tail)}`;
}

const encoder = new TextEncoder();

/**
 * Run the real 14-category deterministic heuristic engine on illustrative
 * clause text. Shared by the generator and tests so re-running the engine
 * reproduces the stored `review_report_hash` exactly.
 */
export async function runSimCaseReview(library, { legalText, baselineTerms }) {
  const templates = simpleComparisonTemplates(library);
  if (!templates.length) throw new Error('Simulated review requires the reference library.');
  const results = [];
  for (const template of templates) {
    const result = await runLegalReview({
      baselineTerms,
      legalText,
      template,
      referenceId: template.id,
      referenceVersion: library.version
    });
    results.push({ reference_id: template.id, ...result });
  }
  return aggregateSimpleReviews(library, results);
}

export function simFlagsSummary(reviewReport) {
  const flags = Array.isArray(reviewReport?.flags) ? reviewReport.flags : [];
  return {
    total: flags.length,
    major: flags.filter((flag) => flag.severity === 'major').length,
    minor: flags.filter((flag) => flag.severity === 'minor').length,
    escalation_required: reviewReport?.escalation_required === true
  };
}

export function simFlagCountLabel(reviewReport) {
  const summary = simFlagsSummary(reviewReport);
  return `${summary.total} flag${summary.total === 1 ? '' : 's'} (${summary.major} major)`;
}

/**
 * Verify a simulated case bundle end-to-end using the same canonical JSON,
 * SHA-256, Ed25519, and hash-chain primitives the app uses:
 *   baseline_hash → review_report_hash → final_stamped_hash
 * plus the raw signed public proof bundle and its mock-labelled OTS receipt.
 */
export async function verifySimCaseEvidence(caseData) {
  const checks = {
    simulated_label: false,
    baseline_hash: false,
    review_report_hash: false,
    final_stamped_hash: false,
    final_signature: false,
    chain_links: false,
    proof_bundle_digest: false,
    proof_bundle_signature: false,
    mock_ots_labelled: false
  };

  if (!caseData || typeof caseData !== 'object') return { ok: false, checks };

  checks.simulated_label =
    caseData.simulated === true && caseData.disclaimer === SIM_DISCLAIMER;

  const baseline = caseData.baseline_summary || {};
  if (typeof baseline.terms === 'string') {
    const expectedHash = await computeBaselineHash(baseline.terms);
    const expectedCanonical = canonicalJSON({ baseline_terms: baseline.terms });
    checks.baseline_hash =
      baseline.baseline_hash === expectedHash && baseline.canonical_json === expectedCanonical;
  }

  if (caseData.review_report) {
    checks.review_report_hash =
      (await hashReviewReport(caseData.review_report)) === caseData.review_report_hash;
  }

  const stamp = caseData.final_stamp || {};
  if (stamp.final_stamped_hash) {
    const expectedFinal = await computeFinalStampedHash({
      finalTextSha256: stamp.final_text_sha256,
      finalSignature: stamp.final_signature,
      otsRef: stamp.ots_ref,
      reviewReportHash: stamp.review_report_hash,
      baselineHash: stamp.baseline_hash,
      referenceId: stamp.reference_id,
      redlineAccepted: stamp.redline_accepted === true
    });
    checks.final_stamped_hash = expectedFinal === stamp.final_stamped_hash;
  }

  if (stamp.signed_payload && stamp.final_signature && stamp.public_key) {
    try {
      const payloadBytes = encoder.encode(canonicalJSON(stamp.signed_payload));
      const signature = b64urlToBytes(stamp.final_signature);
      checks.final_signature = await verifySignature(payloadBytes, signature, stamp.public_key);
    } catch {
      checks.final_signature = false;
    }
  }

  const bundle = caseData.public_proof_bundle || {};
  const bundlePayload = {
    alg: bundle.alg,
    counterparty_pubkey: typeof bundle.counterparty_pubkey === 'string' ? bundle.counterparty_pubkey : '',
    public_key: bundle.public_key,
    statement: bundle.statement,
    timestamp: bundle.timestamp,
    type: bundle.type
  };
  let bundleCanonical = '';
  let bundleDigest = '';
  if (bundle.statement) {
    bundleCanonical = canonicalJSON(bundlePayload);
    bundleDigest = await sha256Hex(encoder.encode(bundleCanonical));
    checks.proof_bundle_digest = bundleDigest === bundle.digest_sha256;
    try {
      checks.proof_bundle_signature = await verifySignature(
        encoder.encode(bundleCanonical),
        b64urlToBytes(bundle.signature),
        bundle.public_key
      );
    } catch {
      checks.proof_bundle_signature = false;
    }
  }

  checks.chain_links =
    Boolean(stamp.final_stamped_hash) &&
    stamp.baseline_hash === baseline.baseline_hash &&
    stamp.review_report_hash === caseData.review_report_hash &&
    bundle.public_key === stamp.public_key &&
    bundle.final_stamped_hash === stamp.final_stamped_hash &&
    bundle.timestamp === stamp.stamped_at &&
    bundle.key_tag === SIM_DEMO_KEY_TAG;

  const stampReceipt = stamp.ots_receipt || {};
  const bundleReceipt = bundle.ots_receipt || {};
  checks.mock_ots_labelled =
    stampReceipt.format === 'ptl-mock-ots-v1' &&
    stampReceipt.mock === true &&
    stampReceipt.digest_sha256 === stamp.final_text_sha256 &&
    bundleReceipt.format === 'ptl-mock-ots-v1' &&
    bundleReceipt.mock === true &&
    bundleReceipt.digest_sha256 === bundleDigest;

  return { ok: Object.values(checks).every(Boolean), checks };
}
