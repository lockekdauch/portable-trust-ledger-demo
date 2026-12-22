/**
 * Human-mode helpers: salted party hashes, the simple-contract canonical
 * record, public proof bundles, private receipts, and chained review notes.
 *
 * Pure functions only (no DOM), so they also run under `node --test`.
 */
import { canonicalJSON, bytesToHex, sha256Bytes } from './canonical.js';

export const SIMPLE_BUNDLE_FORMAT = 'ptl-simple-contract-v1';
export const PRIVATE_RECEIPT_FORMAT = 'ptl-private-receipt-v1';
export const CONTRACT_REVIEW_FORMAT = 'ptl-contract-review-v1';
export const SIMPLE_CONTRACT_TYPE = 'simple-contract';
export const CONTRACT_REVIEW_TYPE = 'contract-review';
export const SALT_BYTES = 16;
export const REVIEW_STATUSES = ['Neutral', 'Fulfilled', 'Disputed'];

const encoder = new TextEncoder();
const HEX64 = /^[0-9a-f]{64}$/;
const HEX32 = /^[0-9a-f]{32}$/;

/** 16 random bytes as 32 lowercase hex characters. */
export function randomSaltHex(byteLength = SALT_BYTES) {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

export async function sha256Hex(text) {
  return bytesToHex(await sha256Bytes(encoder.encode(String(text))));
}

/** Salted party hash: SHA-256(real name + ":" + salt), as lowercase hex. */
export async function partyHashHex(name, saltHex) {
  return sha256Hex(`${name}:${saltHex}`);
}

export function isValidSaltHex(value) {
  return HEX32.test(String(value ?? '').trim().toLowerCase());
}

export function isSimpleBundle(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value) && value.format === SIMPLE_BUNDLE_FORMAT;
}

export function isPrivateReceipt(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value) && value.format === PRIVATE_RECEIPT_FORMAT;
}

export function isContractReview(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value) && value.format === CONTRACT_REVIEW_FORMAT;
}

/**
 * The exact record that is canonicalised, hashed with SHA-256 and signed with
 * Ed25519 for a simple contract. Real names and salts are never part of it.
 */
export function buildSimpleRecord({ creatorPartyHash, counterpartyPartyHash, terms, timestamp, note, publicKey }) {
  return {
    alg: 'Ed25519',
    counterparty_party_hash: counterpartyPartyHash,
    creator_party_hash: creatorPartyHash,
    note: typeof note === 'string' ? note : '',
    public_key: publicKey,
    terms,
    timestamp,
    type: SIMPLE_CONTRACT_TYPE
  };
}

/** Rebuild the canonical record from a public bundle (ignores extra fields). */
export function simpleRecordFromBundle(bundle) {
  const text = (value) => (typeof value === 'string' ? value : '');
  const hex = (value) => text(value).trim().toLowerCase();
  return buildSimpleRecord({
    creatorPartyHash: hex(bundle?.creator_party_hash),
    counterpartyPartyHash: hex(bundle?.counterparty_party_hash),
    terms: text(bundle?.terms),
    timestamp: text(bundle?.timestamp),
    note: text(bundle?.note),
    publicKey: text(bundle?.public_key)
  });
}

export async function simpleRecordDigestHex(record) {
  return sha256Hex(canonicalJSON(record));
}

/** Empty string when the bundle shape is valid, otherwise a readable reason. */
export function validateSimpleBundle(bundle) {
  if (!isSimpleBundle(bundle)) return 'Not a Simple Contract public proof bundle.';
  if (bundle.alg !== 'Ed25519') return 'Unsupported algorithm — expected Ed25519.';
  if (bundle.type !== SIMPLE_CONTRACT_TYPE) return 'Bundle type must be "simple-contract".';
  if (typeof bundle.terms !== 'string' || !bundle.terms.trim()) return 'Bundle is missing the contract terms.';
  if (typeof bundle.timestamp !== 'string' || !bundle.timestamp.trim() || Number.isNaN(Date.parse(bundle.timestamp))) {
    return 'Bundle timestamp is missing or not a valid date.';
  }
  if (typeof bundle.creator_party_hash !== 'string' || !HEX64.test(bundle.creator_party_hash.trim().toLowerCase())) {
    return 'Bundle creator_party_hash must be 64 hex characters.';
  }
  if (
    typeof bundle.counterparty_party_hash !== 'string' ||
    !HEX64.test(bundle.counterparty_party_hash.trim().toLowerCase())
  ) {
    return 'Bundle counterparty_party_hash must be 64 hex characters.';
  }
  if (typeof bundle.digest_sha256 !== 'string' || !HEX64.test(bundle.digest_sha256.trim().toLowerCase())) {
    return 'Bundle digest_sha256 must be 64 hex characters.';
  }
  if (bundle.note !== undefined && typeof bundle.note !== 'string') return 'Bundle note must be text.';
  if (typeof bundle.public_key !== 'string' || !bundle.public_key.trim()) return 'Bundle is missing the public key.';
  if (typeof bundle.signature !== 'string' || !bundle.signature.trim()) return 'Bundle is missing the signature.';
  return '';
}

/** The shareable Public Proof Bundle — no real names, no salts. */
export function makePublicBundle({ record, digestSha256, signature, createdAt }) {
  return {
    format: SIMPLE_BUNDLE_FORMAT,
    bundle_version: 1,
    alg: record.alg,
    type: record.type,
    creator_party_hash: record.creator_party_hash,
    counterparty_party_hash: record.counterparty_party_hash,
    terms: record.terms,
    note: record.note,
    timestamp: record.timestamp,
    public_key: record.public_key,
    digest_sha256: digestSha256,
    signature,
    key_mode: 'ephemeral',
    created_at: createdAt || new Date().toISOString()
  };
}

/**
 * The private receipt: real names + salts so a party can prove "this hash is
 * mine" later, plus an embedded copy of the public bundle it belongs to.
 */
export function makePrivateReceipt({ me, counterparty, publicBundle, createdAt }) {
  return {
    format: PRIVATE_RECEIPT_FORMAT,
    created_at: createdAt || new Date().toISOString(),
    warning: 'PRIVATE: contains real names and salts. Do not share this file; share the Public Proof Bundle instead.',
    contract_digest_sha256: publicBundle.digest_sha256,
    me: { role: 'creator', name: me.name, salt: me.salt, party_hash: me.partyHash },
    counterparty: { name: counterparty.name, salt: counterparty.salt, party_hash: counterparty.partyHash },
    public_bundle: publicBundle
  };
}

/** Canonical record of a chained review / status note for a contract. */
export function buildContractReviewPayload({
  contractDigest,
  previousReviewDigest,
  status,
  note,
  timestamp,
  publicKey
}) {
  return {
    alg: 'Ed25519',
    contract_digest_sha256: contractDigest,
    note: typeof note === 'string' ? note : '',
    previous_review_sha256: previousReviewDigest || '',
    public_key: publicKey,
    status,
    timestamp,
    type: CONTRACT_REVIEW_TYPE
  };
}

export function makeContractReviewRecord({ payload, signature, reviewSha256, createdAt }) {
  return {
    format: CONTRACT_REVIEW_FORMAT,
    review_version: 1,
    ...payload,
    review_sha256: reviewSha256,
    signature,
    key_mode: 'ephemeral',
    created_at: createdAt || new Date().toISOString()
  };
}
