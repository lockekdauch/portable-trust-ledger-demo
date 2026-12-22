import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

import {
  DEFAULT_IPFS_GATEWAY,
  PINATA_PIN_URL,
  createMockStore,
  fetchBundleFromIpfs,
  isMockCid,
  isRealCid,
  makeMockCid,
  normalizeCidInput,
  pinBundle,
  prepareBundleForPin
} from '../lib/ipfs.mjs';

const CID_V0 = 'QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG';
const CID_V1 = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi';

function sampleBundle(overrides = {}) {
  return {
    bundle_version: 1,
    alg: 'Ed25519',
    type: 'contract',
    counterparty_pubkey: '',
    public_key: 'A'.repeat(43),
    statement: 'Pin this signed statement',
    timestamp: '2026-12-22T08:30:00.000Z',
    digest_sha256: createHash('sha256').update('ipfs test bundle').digest('hex'),
    signature: 'B'.repeat(86),
    key_mode: 'persistent',
    created_at: '2026-12-22T08:30:00.000Z',
    ...overrides
  };
}

function jsonResponse(status, payload) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (typeof payload === 'string' ? payload : JSON.stringify(payload))
  };
}

test('mock CID is deterministic, derived from the digest, and clearly not a real CID', () => {
  const digest = createHash('sha256').update('mock cid').digest('hex');
  const other = createHash('sha256').update('mock cid 2').digest('hex');

  const cid = makeMockCid(digest);
  assert.match(cid, /^ptlmock[a-z2-7]{52}$/);
  assert.equal(cid.length, 59);
  assert.equal(isMockCid(cid), true);
  assert.equal(isRealCid(cid), false);
  assert.equal(makeMockCid(digest), cid);
  assert.equal(makeMockCid(digest.toUpperCase()), cid);
  assert.notEqual(makeMockCid(other), cid);
  assert.throws(() => makeMockCid('not-a-digest'), /64 hex/);
  assert.throws(() => makeMockCid(''), /64 hex/);
});

test('CID input normalization accepts bare CIDs, ipfs:// URIs, and gateway links', () => {
  for (const cid of [CID_V0, CID_V1]) {
    assert.equal(isRealCid(cid), true);
    assert.equal(isRealCid(cid.toUpperCase()), false);
    assert.equal(normalizeCidInput(cid), cid);
    assert.equal(normalizeCidInput(`  ${cid}\n`), cid);
    assert.equal(normalizeCidInput(`ipfs://${cid}`), cid);
    assert.equal(normalizeCidInput(`ipfs://${cid}/some/path`), cid);
    assert.equal(normalizeCidInput(`https://ipfs.io/ipfs/${cid}`), cid);
    assert.equal(normalizeCidInput(`https://gateway.pinata.cloud/ipfs/${cid}?filename=bundle.json`), cid);
  }

  const mockCid = makeMockCid('ab'.repeat(32));
  assert.equal(normalizeCidInput(mockCid), mockCid);
  assert.equal(normalizeCidInput(`ipfs://${mockCid}`), mockCid);

  assert.equal(normalizeCidInput(''), null);
  assert.equal(normalizeCidInput('not-a-cid'), null);
  assert.equal(normalizeCidInput(`https://example.com/${CID_V0}`), null);
  assert.equal(normalizeCidInput(`https://example.com/ipfs/${CID_V0}/../../etc/passwd`), CID_V0);
  assert.equal(normalizeCidInput('ptlmock../../secret'), null);
  assert.equal(normalizeCidInput(`${CID_V0}0`), null);
});

test('prepareBundleForPin strips IPFS metadata and rejects private key material', () => {
  const bundle = sampleBundle({ ipfs_cid: 'old-cid', ipfs_mock: true });
  const prepared = prepareBundleForPin(bundle);
  assert.equal('ipfs_cid' in prepared, false);
  assert.equal('ipfs_mock' in prepared, false);
  assert.equal(prepared.digest_sha256, bundle.digest_sha256);
  assert.equal('ipfs_cid' in bundle, true, 'the caller object is not mutated');

  const rejects = [
    [null, /signed bundle JSON object/],
    [[], /signed bundle JSON object/],
    [sampleBundle({ private_key: 'secret' }), /private key material \(field "private_key"\)/],
    [sampleBundle({ secretSeed: 'secret' }), /private key material/],
    [sampleBundle({ jwk: { kty: 'OKP', d: 'private' } }), /private key material \(field "jwk"\)/],
    [sampleBundle({ nested: { seed_phrase: 'words' } }), /private key material \(field "nested.seed_phrase"\)/],
    [sampleBundle({ signature: '' }), /missing required field "signature"/],
    [sampleBundle({ alg: 'RSA' }), /Only Ed25519/],
    [sampleBundle({ type: 'invoice' }), /type must be "contract" or "review"/],
    [sampleBundle({ digest_sha256: 'abc' }), /64 hex/]
  ];

  for (const [input, pattern] of rejects) {
    assert.throws(
      () => prepareBundleForPin(input),
      (err) => err.status === 400 && pattern.test(err.message)
    );
  }
});

test('pinBundle without PINATA_JWT returns a deterministic mock CID and fills the mock store', async () => {
  const bundle = sampleBundle({ ipfs_cid: 'stale', ipfs_mock: true });
  const store = createMockStore();
  let fetchCalled = false;

  const result = await pinBundle(bundle, {
    jwt: '',
    mockStore: store,
    fetchImpl: async () => {
      fetchCalled = true;
      throw new Error('fetch must not be called without a JWT');
    }
  });

  assert.equal(fetchCalled, false);
  assert.equal(result.mock, true);
  assert.equal(result.gateway_url, null);
  assert.equal(result.cid, makeMockCid(bundle.digest_sha256));
  assert.match(result.reason, /PINATA_JWT is not configured/);
  assert.equal(store.has(result.cid), true);
  assert.equal(store.get(result.cid).ipfs_cid, undefined);
  assert.equal(store.get(result.cid).ipfs_mock, undefined);
  assert.equal(store.get(result.cid).signature, bundle.signature);

  const again = await pinBundle(bundle, { jwt: undefined, mockStore: store });
  assert.equal(again.cid, result.cid);
});

test('pinBundle uploads the signed bundle to Pinata when PINATA_JWT is set', async () => {
  const bundle = sampleBundle({ ipfs_cid: 'stale-cid' });
  const store = createMockStore();
  const calls = [];

  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    return jsonResponse(200, { IpfsHash: CID_V1, PinSize: 321, Timestamp: '2026-12-22T09:00:00.000Z' });
  };

  const result = await pinBundle(bundle, { jwt: 'test-jwt', mockStore: store, fetchImpl });

  assert.deepEqual(result, {
    cid: CID_V1,
    gateway_url: `${DEFAULT_IPFS_GATEWAY}${CID_V1}`,
    mock: false
  });
  assert.equal(store.size, 0);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, PINATA_PIN_URL);
  assert.equal(calls[0].options.method, 'POST');
  assert.equal(calls[0].options.headers.Authorization, 'Bearer test-jwt');
  assert.equal(calls[0].options.redirect, 'error');

  const body = JSON.parse(calls[0].options.body);
  assert.equal(body.pinataContent.digest_sha256, bundle.digest_sha256);
  assert.equal(body.pinataContent.signature, bundle.signature);
  assert.equal('ipfs_cid' in body.pinataContent, false);
  assert.match(body.pinataMetadata.name, /^ptl-contract-[0-9a-f]{12}\.json$/);
});

test('pinBundle falls back to a local mock CID when Pinata rejects or is unreachable', async () => {
  const bundle = sampleBundle();
  const expected = makeMockCid(bundle.digest_sha256);

  const scenarios = [
    [async () => jsonResponse(401, { error: { reason: 'bad jwt' } }), /bad jwt/],
    [async () => jsonResponse(500, 'upstream exploded'), /HTTP 500/],
    [async () => jsonResponse(200, { IpfsHash: 'not-a-cid' }), /valid IPFS CID/],
    [async () => { throw new Error('offline'); }, /offline/]
  ];

  for (const [fetchImpl, reasonPattern] of scenarios) {
    const store = createMockStore();
    const result = await pinBundle(bundle, { jwt: 'test-jwt', mockStore: store, fetchImpl });
    assert.equal(result.mock, true);
    assert.equal(result.gateway_url, null);
    assert.equal(result.cid, expected);
    assert.match(result.reason, reasonPattern);
    assert.equal(store.has(expected), true);
  }
});

test('pinBundle rejects malformed bundles before calling Pinata', async () => {
  let fetchCalled = false;
  const fetchImpl = async () => {
    fetchCalled = true;
    return jsonResponse(200, { IpfsHash: CID_V1 });
  };

  await assert.rejects(
    pinBundle(sampleBundle({ private_key: 'nope' }), { jwt: 'test-jwt', fetchImpl }),
    (err) => err.status === 400 && /private key material/.test(err.message)
  );
  await assert.rejects(pinBundle(null, { jwt: 'test-jwt', fetchImpl }), (err) => err.status === 400);
  assert.equal(fetchCalled, false);
});

test('fetchBundleFromIpfs serves mock CIDs from the local mock store', async () => {
  const bundle = sampleBundle({ ipfs_cid: 'stale' });
  const store = createMockStore();
  const cid = makeMockCid(bundle.digest_sha256);

  const missing = await fetchBundleFromIpfs(cid, { mockStore: store });
  assert.equal(missing.ok, false);
  assert.equal(missing.status, 404);
  assert.match(missing.error, /local mock store/);

  await pinBundle(bundle, { jwt: '', mockStore: store });

  const found = await fetchBundleFromIpfs(cid, { mockStore: store });
  assert.equal(found.ok, true);
  assert.equal(found.cid, cid);
  assert.equal(found.mock, true);
  assert.equal(found.gateway_url, null);
  assert.equal(found.source, 'local mock store');
  assert.equal(found.bundle.digest_sha256, bundle.digest_sha256);
  assert.equal(found.bundle.signature, bundle.signature);
  assert.equal('ipfs_cid' in found.bundle, false);

  const viaUri = await fetchBundleFromIpfs(`ipfs://${cid}`, { mockStore: store });
  assert.equal(viaUri.ok, true);
  assert.equal(viaUri.cid, cid);

  const invalid = await fetchBundleFromIpfs('nonsense', { mockStore: store });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.status, 400);
});

test('fetchBundleFromIpfs reads real CIDs from public gateways with fallback', async () => {
  const bundle = sampleBundle();
  const calls = [];

  const fetchImpl = async (url) => {
    calls.push(url);
    if (calls.length === 1) return jsonResponse(503, 'try another gateway');
    return jsonResponse(200, bundle);
  };

  const result = await fetchBundleFromIpfs(CID_V1, {
    fetchImpl,
    gateways: ['https://one.example/ipfs/', 'https://two.example/ipfs']
  });

  assert.equal(result.ok, true);
  assert.equal(result.cid, CID_V1);
  assert.equal(result.mock, false);
  assert.equal(result.source, 'two.example');
  assert.equal(result.gateway_url, `https://two.example/ipfs/${CID_V1}`);
  assert.deepEqual(result.bundle, bundle);
  assert.deepEqual(calls, [
    `https://one.example/ipfs/${CID_V1}`,
    `https://two.example/ipfs/${CID_V1}`
  ]);
});

test('fetchBundleFromIpfs reports gateway failures and ignores non-bundle responses', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url.includes('one.example')) return jsonResponse(200, '<html>Not found</html>');
    if (url.includes('two.example')) return jsonResponse(200, { message: 'not a bundle' });
    throw new Error('gateway offline');
  };

  const result = await fetchBundleFromIpfs(CID_V0, {
    fetchImpl,
    gateways: ['https://one.example/ipfs/', 'https://two.example/ipfs/', 'https://three.example/ipfs/']
  });

  assert.equal(result.ok, false);
  assert.equal(result.status, 502);
  assert.match(result.error, /Could not fetch/);
  assert.match(result.error, /one\.example: gateway did not return JSON/);
  assert.match(result.error, /two\.example: gateway response is not a signed bundle/);
  assert.match(result.error, /three\.example: gateway offline/);
  assert.equal(calls.length, 3);
});

test('mock store is bounded and only accepts mock CIDs', () => {
  const store = createMockStore(2);
  const cidA = makeMockCid('aa'.repeat(32));
  const cidB = makeMockCid('bb'.repeat(32));
  const cidC = makeMockCid('cc'.repeat(32));

  assert.throws(() => store.save(CID_V0, { a: 1 }), /Only mock CIDs/);
  store.save(cidA, { n: 1 });
  store.save(cidB, { n: 2 });
  store.save(cidC, { n: 3 });

  assert.equal(store.size, 2);
  assert.equal(store.has(cidA), false);
  assert.deepEqual(store.get(cidB), { n: 2 });
  assert.deepEqual(store.get(cidC), { n: 3 });
});
