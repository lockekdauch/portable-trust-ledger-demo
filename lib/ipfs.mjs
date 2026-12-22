import { createHash } from 'node:crypto';

/**
 * IPFS pinning helpers: Pinata upload when PINATA_JWT is configured, and a
 * deterministic local mock fallback (in-memory) otherwise or when offline.
 */

export const PINATA_PIN_URL = 'https://api.pinata.cloud/pinning/pinJSONToIPFS';
export const DEFAULT_IPFS_GATEWAY = 'https://gateway.pinata.cloud/ipfs/';
export const IPFS_GATEWAYS = [
  'https://ipfs.io/ipfs/',
  'https://gateway.pinata.cloud/ipfs/',
  'https://dweb.link/ipfs/'
];

const MOCK_PREFIX = 'ptlmock';
const MOCK_CID_RE = /^ptlmock[a-z2-7]{52}$/;
const CID_V0_RE = /^Qm[1-9A-HJ-NP-Za-km-z]{44}$/;
const CID_V1_RE = /^b[a-z2-7]{20,110}$/;
const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567';
const FORBIDDEN_FIELD_RE = /private|secret|seed|mnemonic|passphrase|password|jwk/i;
const IPFS_METADATA_FIELDS = ['ipfs_cid', 'ipfs_mock'];
const REQUIRED_STRING_FIELDS = [
  'alg',
  'type',
  'statement',
  'timestamp',
  'public_key',
  'signature',
  'digest_sha256'
];
const MAX_BUNDLE_BYTES = 2 * 1024 * 1024;
const MAX_GATEWAY_BYTES = 2 * 1024 * 1024;

function base32Encode(buffer) {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    value &= (1 << bits) - 1;
  }
  if (bits > 0) output += BASE32[(value << (5 - bits)) & 31];
  return output;
}

/**
 * Derive a deterministic, clearly non-IPFS mock CID from a bundle's SHA-256.
 * Format: "ptlmock" + 52 lowercase base32 characters.
 */
export function makeMockCid(digestHex) {
  const hex = String(digestHex ?? '').trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(hex)) {
    throw new Error('digest_sha256 must be 64 hex characters');
  }
  const hash = createHash('sha256').update(`ptl-ipfs-mock-v1:${hex}`).digest();
  return MOCK_PREFIX + base32Encode(hash);
}

export function isMockCid(value) {
  return MOCK_CID_RE.test(String(value ?? ''));
}

export function isRealCid(value) {
  const cid = String(value ?? '');
  return CID_V0_RE.test(cid) || CID_V1_RE.test(cid);
}

/**
 * Accept a bare CID, an ipfs:// URI, or a gateway link ending in /ipfs/<cid>.
 * Returns the normalized CID, or null when the input is not a supported CID.
 */
export function normalizeCidInput(raw) {
  let value = String(raw ?? '').trim();
  if (!value) return null;

  if (/^ipfs:\/\//i.test(value)) {
    value = value.slice('ipfs://'.length).split(/[/?#]/)[0];
  } else if (/^https?:\/\//i.test(value)) {
    const match = value.match(/\/ipfs\/([^/?#]+)/i);
    if (!match) return null;
    try {
      value = decodeURIComponent(match[1]);
    } catch {
      return null;
    }
  } else {
    value = value.split(/[/?#]/)[0];
  }

  return isMockCid(value) || isRealCid(value) ? value : null;
}

function badRequest(message) {
  return Object.assign(new Error(message), { status: 400 });
}

function findForbiddenField(value, path = '', depth = 0) {
  if (!value || typeof value !== 'object' || depth > 4) return null;
  for (const [key, child] of Object.entries(value)) {
    const here = path ? `${path}.${key}` : key;
    if (FORBIDDEN_FIELD_RE.test(key)) return here;
    const nested = findForbiddenField(child, here, depth + 1);
    if (nested) return nested;
  }
  return null;
}

/**
 * Validate the signed bundle sent for pinning and return a copy with IPFS
 * metadata removed, so the pinned JSON is exactly the signed bundle.
 * Private key / secret material is rejected outright.
 */
export function prepareBundleForPin(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw badRequest('Request body must be a signed bundle JSON object');
  }

  const forbidden = findForbiddenField(input);
  if (forbidden) {
    throw badRequest(`Bundle must not include private key material (field "${forbidden}")`);
  }

  for (const field of REQUIRED_STRING_FIELDS) {
    if (typeof input[field] !== 'string' || !input[field].trim()) {
      throw badRequest(`Bundle is missing required field "${field}"`);
    }
  }
  if (input.alg !== 'Ed25519') {
    throw badRequest('Only Ed25519 bundles can be pinned');
  }
  if (input.type !== 'contract' && input.type !== 'review') {
    throw badRequest('Bundle type must be "contract" or "review"');
  }
  if (!/^[0-9a-f]{64}$/i.test(input.digest_sha256.trim())) {
    throw badRequest('Bundle digest_sha256 must be 64 hex characters');
  }

  const bundle = {};
  for (const [key, value] of Object.entries(input)) {
    if (!IPFS_METADATA_FIELDS.includes(key)) bundle[key] = value;
  }

  if (Buffer.byteLength(JSON.stringify(bundle)) > MAX_BUNDLE_BYTES) {
    throw badRequest('Bundle is too large to pin');
  }

  return bundle;
}

/**
 * In-memory store for local mock pins (CID -> pinned bundle JSON).
 * Cleared whenever the server restarts.
 */
export function createMockStore(limit = 200) {
  const entries = new Map();
  return {
    save(cid, bundle) {
      if (!isMockCid(cid)) throw new Error('Only mock CIDs can be stored in the mock store');
      entries.delete(cid);
      entries.set(cid, JSON.stringify(bundle));
      while (entries.size > limit) entries.delete(entries.keys().next().value);
    },
    get(cid) {
      const text = entries.get(cid);
      return text === undefined ? null : JSON.parse(text);
    },
    has(cid) {
      return entries.has(cid);
    },
    get size() {
      return entries.size;
    }
  };
}

/**
 * Pin the signed bundle to Pinata when a JWT is available. On a missing JWT,
 * network failure, or API error, fall back to a deterministic mock CID and
 * keep the bundle in the local mock store so this demo can still fetch it.
 */
export async function pinBundle(input, options = {}) {
  const bundle = prepareBundleForPin(input);
  const digest = bundle.digest_sha256.trim().toLowerCase();
  const jwt = String(options.jwt ?? '').trim();
  const mockStore = options.mockStore || null;

  const mockFallback = (reason) => {
    const cid = makeMockCid(digest);
    if (mockStore) mockStore.save(cid, bundle);
    return { cid, gateway_url: null, mock: true, reason };
  };

  if (!jwt) return mockFallback('PINATA_JWT is not configured');

  const fetchImpl = options.fetchImpl || fetch;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const gatewayBase = options.gatewayBase || DEFAULT_IPFS_GATEWAY;

  try {
    const res = await fetchImpl(PINATA_PIN_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${jwt}`,
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify({
        pinataContent: bundle,
        pinataMetadata: { name: `ptl-${bundle.type}-${digest.slice(0, 12)}.json` }
      }),
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'error'
    });

    let data = null;
    let text = '';
    try {
      text = await res.text();
      data = JSON.parse(text);
    } catch {
      /* handled by the checks below */
    }

    if (!res.ok) {
      const detail = data?.error?.details || data?.error?.reason || data?.error || data?.message;
      const message = typeof detail === 'string' && detail.trim() ? detail.trim() : `HTTP ${res.status}`;
      throw new Error(`Pinata rejected the upload (${message.slice(0, 200)})`);
    }

    const cid = typeof data?.IpfsHash === 'string' ? data.IpfsHash.trim() : '';
    if (!isRealCid(cid)) throw new Error('Pinata response did not include a valid IPFS CID');

    return {
      cid,
      gateway_url: `${gatewayBase}${cid}`,
      mock: false
    };
  } catch (err) {
    return mockFallback(`Pinata request failed: ${err?.message || String(err)}`);
  }
}

/**
 * Fetch a bundle by CID: mock CIDs come from the local mock store, real CIDs
 * from the public IPFS gateways in order until one returns a signed bundle.
 */
export async function fetchBundleFromIpfs(rawCid, options = {}) {
  const cid = normalizeCidInput(rawCid);
  if (!cid) {
    return {
      ok: false,
      status: 400,
      error: 'Enter a valid IPFS CID (Qm…, bafy…, a local ptlmock… CID, ipfs:// URI, or gateway link).'
    };
  }

  if (isMockCid(cid)) {
    const bundle = options.mockStore?.get(cid) ?? null;
    if (!bundle) {
      return {
        ok: false,
        status: 404,
        error:
          'This mock CID is not in the local mock store. Mock pins are kept in server memory only and are cleared when the server restarts; re-pin the bundle to recreate it.'
      };
    }
    return { ok: true, status: 200, cid, mock: true, gateway_url: null, source: 'local mock store', bundle };
  }

  const fetchImpl = options.fetchImpl || fetch;
  const gateways = options.gateways || IPFS_GATEWAYS;
  const timeoutMs = options.timeoutMs ?? 8_000;
  const failures = [];

  for (const gateway of gateways) {
    const base = gateway.endsWith('/') ? gateway : `${gateway}/`;
    const url = `${base}${cid}`;
    let host = gateway;
    try {
      host = new URL(base).host;
    } catch {
      /* keep the raw value for the error message */
    }

    try {
      const res = await fetchImpl(url, {
        headers: { Accept: 'application/json', 'User-Agent': 'PortableTrustLedger/1.0 (+local demo)' },
        signal: AbortSignal.timeout(timeoutMs),
        redirect: 'follow'
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      if (text.length > MAX_GATEWAY_BYTES) throw new Error('response is too large');

      let bundle;
      try {
        bundle = JSON.parse(text);
      } catch {
        throw new Error('gateway did not return JSON');
      }
      if (
        !bundle ||
        typeof bundle !== 'object' ||
        Array.isArray(bundle) ||
        typeof bundle.signature !== 'string' ||
        typeof bundle.digest_sha256 !== 'string'
      ) {
        throw new Error('gateway response is not a signed bundle');
      }

      return { ok: true, status: 200, cid, mock: false, gateway_url: url, source: host, bundle };
    } catch (err) {
      failures.push(`${host}: ${err?.message || String(err)}`);
    }
  }

  return {
    ok: false,
    status: 502,
    error: `Could not fetch ${cid} from a public IPFS gateway (${failures.join('; ')}).`
  };
}
