/**
 * Deterministic JSON (sorted keys, no whitespace) plus small encoding helpers.
 * The canonical form is what gets hashed and signed.
 */
export function canonicalJSON(value) {
  if (value === null) return 'null';

  const type = typeof value;
  if (type === 'number') {
    if (!Number.isFinite(value)) throw new Error('Non-finite numbers are not allowed');
    return JSON.stringify(value);
  }
  if (type === 'string' || type === 'boolean') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return '[' + value.map((item) => canonicalJSON(item)).join(',') + ']';
  }
  if (type === 'object') {
    const keys = Object.keys(value).sort();
    return '{' + keys.map((key) => JSON.stringify(key) + ':' + canonicalJSON(value[key])).join(',') + '}';
  }

  throw new Error(`Unsupported value in canonical JSON: ${type}`);
}

export function bytesToHex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function hexToBytes(hex) {
  const clean = String(hex).trim();
  if (clean.length % 2 !== 0 || /[^0-9a-f]/i.test(clean)) {
    throw new Error('Invalid hex string');
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesToBinary(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return binary;
}

export function bytesToB64url(bytes) {
  return btoa(bytesToBinary(bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function b64urlToBytes(value) {
  const clean = String(value).trim().replace(/-/g, '+').replace(/_/g, '/');
  const padded = clean + '='.repeat((4 - (clean.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

export function bytesToBase64(bytes) {
  return btoa(bytesToBinary(bytes));
}

export function base64ToBytes(value) {
  const binary = atob(String(value));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

export async function sha256Bytes(bytes) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
}

export async function sha256Hex(bytes) {
  return bytesToHex(await sha256Bytes(bytes));
}

export async function fingerprintHex(publicKeyBytes) {
  const digest = await sha256Bytes(publicKeyBytes);
  return bytesToHex(digest.subarray(0, 8));
}

/**
 * Accept a 32-byte Ed25519 public key as base64url or 64 hex characters and
 * return the canonical base64url form, or null when it cannot be parsed.
 */
export function normalizePublicKey(input) {
  const clean = String(input || '').trim().replace(/\s+/g, '');
  if (!clean) return '';

  let bytes;
  if (/^[0-9a-f]{64}$/i.test(clean)) {
    bytes = hexToBytes(clean);
  } else {
    try {
      bytes = b64urlToBytes(clean);
    } catch {
      return null;
    }
  }
  if (bytes.length !== 32) return null;
  return bytesToB64url(bytes);
}
