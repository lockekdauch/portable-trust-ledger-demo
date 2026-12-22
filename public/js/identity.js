import { bytesToB64url, b64urlToBytes } from './canonical.js';

const STORAGE_KEY = 'ptl.identity.v1';

export function loadStoredIdentity() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const record = JSON.parse(raw);
    if (!record || typeof record !== 'object') return null;
    if (!record.privateKeyJwk || !record.publicKeyJwk) return null;
    if (typeof record.publicKey !== 'string') return null;
    if (b64urlToBytes(record.publicKey).length !== 32) return null;
    return record;
  } catch {
    return null;
  }
}

export async function generatePersistentIdentity() {
  const pair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  const publicKeyJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const privateKeyJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  const rawPublic = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));

  const record = {
    version: 1,
    createdAt: new Date().toISOString(),
    publicKey: bytesToB64url(rawPublic),
    publicKeyJwk,
    privateKeyJwk
  };

  localStorage.setItem(STORAGE_KEY, JSON.stringify(record));
  return record;
}

export function forgetIdentity() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* storage can be unavailable in private modes */
  }
}

export async function signWithStoredIdentity(record, bytes) {
  const key = await crypto.subtle.importKey(
    'jwk',
    record.privateKeyJwk,
    { name: 'Ed25519' },
    false,
    ['sign']
  );
  return new Uint8Array(await crypto.subtle.sign({ name: 'Ed25519' }, key, bytes));
}

export async function verifySignature(bytes, signature, publicKeyB64url) {
  const raw = b64urlToBytes(publicKeyB64url);
  if (raw.length !== 32) throw new Error('Ed25519 public key must be 32 bytes');
  if (signature.length !== 64) throw new Error('Ed25519 signature must be 64 bytes');

  const key = await crypto.subtle.importKey('raw', raw, { name: 'Ed25519' }, false, ['verify']);
  return crypto.subtle.verify({ name: 'Ed25519' }, key, signature, bytes);
}

/**
 * Generate a non-extractable Ed25519 pair, hand it to the callback, then drop
 * every reference to the private key. Non-extractable keys cannot be exported,
 * and after the callback the only reference is cleared.
 *
 * The callback receives { publicKey, sign(bytes), verify(signature, bytes) }.
 */
export async function withEphemeralKey(callback) {
  const { privateKey: initialPrivate, publicKey } = await crypto.subtle.generateKey(
    { name: 'Ed25519' },
    false,
    ['sign', 'verify']
  );

  let privateKey = initialPrivate;
  const rawPublic = new Uint8Array(await crypto.subtle.exportKey('raw', publicKey));

  const context = {
    publicKey: bytesToB64url(rawPublic),
    sign: async (bytes) =>
      new Uint8Array(await crypto.subtle.sign({ name: 'Ed25519' }, privateKey, bytes)),
    verify: async (signature, bytes) =>
      crypto.subtle.verify({ name: 'Ed25519' }, publicKey, signature, bytes)
  };

  try {
    return await callback(context);
  } finally {
    privateKey = null;
    context.sign = null;
    context.verify = null;
  }
}
