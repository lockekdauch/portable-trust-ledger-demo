import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

import { canonicalJSON, bytesToB64url, bytesToHex } from '../public/js/canonical.js';
import { verifySignature, withEphemeralKey } from '../public/js/identity.js';
import {
  CONTRACT_REVIEW_FORMAT,
  CONTRACT_REVIEW_TYPE,
  PRIVATE_RECEIPT_FORMAT,
  SALT_BYTES,
  SIMPLE_BUNDLE_FORMAT,
  buildContractReviewPayload,
  buildSimpleRecord,
  isContractReview,
  isPrivateReceipt,
  isSimpleBundle,
  isValidSaltHex,
  makeContractReviewRecord,
  makePrivateReceipt,
  makePublicBundle,
  partyHashHex,
  randomSaltHex,
  sha256Hex,
  simpleRecordDigestHex,
  simpleRecordFromBundle,
  validateSimpleBundle
} from '../public/js/simple.js';

const nodeSha256 = (text) => createHash('sha256').update(text, 'utf8').digest('hex');
const encoder = new TextEncoder();

test('random salt is 16 bytes of lowercase hex and differs each time', () => {
  const a = randomSaltHex();
  const b = randomSaltHex();
  assert.match(a, /^[0-9a-f]{32}$/);
  assert.equal(a.length, SALT_BYTES * 2);
  assert.notEqual(a, b);
  assert.equal(isValidSaltHex(a), true);
  assert.equal(isValidSaltHex(a.toUpperCase()), true);
  assert.equal(isValidSaltHex('abc'), false);
  assert.equal(isValidSaltHex('zz'.repeat(16)), false);
});

test('party hash is SHA-256(name + ":" + salt) and depends on the salt', async () => {
  const salt = randomSaltHex();
  const hash = await partyHashHex('Alice Rivera', salt);
  assert.equal(hash, nodeSha256(`Alice Rivera:${salt}`));
  assert.match(hash, /^[0-9a-f]{64}$/);
  assert.notEqual(await partyHashHex('Alice Rivera', randomSaltHex()), hash);
  assert.notEqual(await partyHashHex('Alicia Rivera', salt), hash);
  assert.equal((await partyHashHex('Alice Rivera', salt)).includes('Alice'), false);
});

test('simple contract record hashes salted party hashes, terms, timestamp and note', async () => {
  const record = buildSimpleRecord({
    creatorPartyHash: 'aa'.repeat(32),
    counterpartyPartyHash: 'bb'.repeat(32),
    terms: 'Deliver the logo files by Friday and pay $500 on delivery.',
    timestamp: '2026-12-22T12:00:00.000Z',
    note: 'paid on delivery',
    publicKey: bytesToB64url(new Uint8Array(32).fill(5))
  });

  assert.deepEqual(Object.keys(record).sort(), [
    'alg',
    'counterparty_party_hash',
    'creator_party_hash',
    'note',
    'public_key',
    'terms',
    'timestamp',
    'type'
  ]);
  const canonical = canonicalJSON(record);
  assert.equal(await simpleRecordDigestHex(record), nodeSha256(canonical));
  assert.equal(JSON.parse(canonical).type, 'simple-contract');
  assert.equal(JSON.parse(canonical).alg, 'Ed25519');

  const otherTerms = { ...record, terms: record.terms + ' ' };
  assert.notEqual(await simpleRecordDigestHex(otherTerms), await simpleRecordDigestHex(record));

  const noNote = buildSimpleRecord({
    creatorPartyHash: 'aa'.repeat(32),
    counterpartyPartyHash: 'bb'.repeat(32),
    terms: record.terms,
    timestamp: record.timestamp,
    publicKey: record.public_key
  });
  assert.equal(noNote.note, '');
});

test('public bundle exposes only salted hashes, terms and proof — never names or salts', async () => {
  const aliceName = 'Alice Rivera';
  const bobName = 'Bob Chen';
  const aliceSalt = randomSaltHex();
  const bobSalt = randomSaltHex();
  const aliceHash = await partyHashHex(aliceName, aliceSalt);
  const bobHash = await partyHashHex(bobName, bobSalt);

  let publicKey;
  let signature;
  await withEphemeralKey(async (key) => {
    publicKey = key.publicKey;
    const record = buildSimpleRecord({
      creatorPartyHash: aliceHash,
      counterpartyPartyHash: bobHash,
      terms: 'Deliver 3 illustrations by 1 March for $900.',
      timestamp: '2026-12-22T12:00:00.000Z',
      note: '',
      publicKey
    });
    const bytes = encoder.encode(canonicalJSON(record));
    signature = bytesToB64url(await key.sign(bytes));
    assert.equal(await key.verify(new Uint8Array(Buffer.from(signature, 'base64url')), bytes), true);
  });

  const record = buildSimpleRecord({
    creatorPartyHash: aliceHash,
    counterpartyPartyHash: bobHash,
    terms: 'Deliver 3 illustrations by 1 March for $900.',
    timestamp: '2026-12-22T12:00:00.000Z',
    note: '',
    publicKey
  });
  const digest = await simpleRecordDigestHex(record);
  const bundle = makePublicBundle({ record, digestSha256: digest, signature, createdAt: '2026-12-22T12:00:01.000Z' });
  const receipt = makePrivateReceipt({
    me: { name: aliceName, salt: aliceSalt, partyHash: aliceHash },
    counterparty: { name: bobName, salt: bobSalt, partyHash: bobHash },
    publicBundle: bundle,
    createdAt: '2026-12-22T12:00:01.000Z'
  });

  assert.equal(isSimpleBundle(bundle), true);
  assert.equal(isSimpleBundle(receipt), false, 'a private receipt is not a public bundle');
  assert.equal(isPrivateReceipt(receipt), true);
  assert.equal(validateSimpleBundle(bundle), '');
  assert.equal(bundle.format, SIMPLE_BUNDLE_FORMAT);
  assert.equal(receipt.format, PRIVATE_RECEIPT_FORMAT);
  assert.equal(bundle.digest_sha256, digest);
  assert.equal(bundle.creator_party_hash, aliceHash);
  assert.equal(bundle.counterparty_party_hash, bobHash);
  assert.deepEqual(simpleRecordFromBundle(bundle), record);

  const bundleText = JSON.stringify(bundle);
  for (const secret of [aliceName, bobName, aliceSalt, bobSalt, 'Alice', 'Bob']) {
    assert.equal(bundleText.includes(secret), false, `public bundle leaked ${secret}`);
  }

  assert.equal(receipt.me.name, aliceName);
  assert.equal(receipt.me.salt, aliceSalt);
  assert.equal(receipt.me.party_hash, aliceHash);
  assert.equal(receipt.counterparty.name, bobName);
  assert.equal(receipt.counterparty.salt, bobSalt);
  assert.deepEqual(receipt.public_bundle, bundle);
  assert.equal(receipt.contract_digest_sha256, digest);

  // The embedded bundle still verifies on its own.
  const bytes = encoder.encode(canonicalJSON(simpleRecordFromBundle(bundle)));
  assert.equal(await simpleRecordDigestHex(simpleRecordFromBundle(bundle)), bundle.digest_sha256);
  assert.equal(await verifySignature(bytes, new Uint8Array(Buffer.from(bundle.signature, 'base64url')), bundle.public_key), true);
});

test('validateSimpleBundle reports tampered or malformed fields', () => {
  const valid = {
    format: SIMPLE_BUNDLE_FORMAT,
    alg: 'Ed25519',
    type: 'simple-contract',
    creator_party_hash: 'aa'.repeat(32),
    counterparty_party_hash: 'bb'.repeat(32),
    terms: 'Do the thing.',
    note: '',
    timestamp: '2026-12-22T12:00:00.000Z',
    public_key: 'x'.repeat(43),
    digest_sha256: 'cc'.repeat(32),
    signature: 'y'.repeat(86)
  };
  assert.equal(validateSimpleBundle(valid), '');
  assert.match(validateSimpleBundle({ ...valid, format: 'other' }), /Not a Simple Contract/);
  assert.match(validateSimpleBundle({ ...valid, alg: 'RSA' }), /Unsupported algorithm/);
  assert.match(validateSimpleBundle({ ...valid, terms: '  ' }), /terms/);
  assert.match(validateSimpleBundle({ ...valid, timestamp: 'not-a-date' }), /timestamp/);
  assert.match(validateSimpleBundle({ ...valid, creator_party_hash: 'abc' }), /creator_party_hash/);
  assert.match(validateSimpleBundle({ ...valid, counterparty_party_hash: 'Alice' }), /counterparty_party_hash/);
  assert.match(validateSimpleBundle({ ...valid, digest_sha256: 'abc' }), /digest_sha256/);
  assert.match(validateSimpleBundle({ ...valid, note: 7 }), /note/);
  assert.match(validateSimpleBundle({ ...valid, public_key: '' }), /public key/);
  assert.match(validateSimpleBundle({ ...valid, signature: '' }), /signature/);
});

test('review payload references the contract digest and chains to the previous review', async () => {
  const contractDigest = await sha256Hex('contract record');
  const publicKey = bytesToB64url(new Uint8Array(32).fill(9));

  const first = buildContractReviewPayload({
    contractDigest,
    previousReviewDigest: '',
    status: 'Neutral',
    note: 'Work started.',
    timestamp: '2026-12-22T12:00:00.000Z',
    publicKey
  });
  assert.equal(first.type, CONTRACT_REVIEW_TYPE);
  assert.equal(first.contract_digest_sha256, contractDigest);
  assert.equal(first.previous_review_sha256, '');
  assert.equal(first.status, 'Neutral');
  const firstSha = await sha256Hex(canonicalJSON(first));

  const second = buildContractReviewPayload({
    contractDigest,
    previousReviewDigest: firstSha,
    status: 'Fulfilled',
    note: 'Paid in full.',
    timestamp: '2026-12-23T09:00:00.000Z',
    publicKey
  });
  const secondSha = await sha256Hex(canonicalJSON(second));
  assert.equal(second.contract_digest_sha256, contractDigest);
  assert.equal(second.previous_review_sha256, firstSha);
  assert.notEqual(secondSha, firstSha);
  assert.notEqual(secondSha, await sha256Hex(canonicalJSON({ ...second, previous_review_sha256: '' })));

  // A review for another contract does not chain to this one.
  const otherContract = buildContractReviewPayload({
    contractDigest: await sha256Hex('other contract'),
    previousReviewDigest: firstSha,
    status: 'Fulfilled',
    note: 'Paid in full.',
    timestamp: '2026-12-23T09:00:00.000Z',
    publicKey
  });
  assert.notEqual(await sha256Hex(canonicalJSON(otherContract)), secondSha);

  let signature;
  await withEphemeralKey(async (key) => {
    const payload = buildContractReviewPayload({
      contractDigest,
      previousReviewDigest: firstSha,
      status: 'Disputed',
      note: 'Two files were missing.',
      timestamp: '2026-12-24T10:00:00.000Z',
      publicKey: key.publicKey
    });
    const bytes = encoder.encode(canonicalJSON(payload));
    signature = bytesToB64url(await key.sign(bytes));
    const record = makeContractReviewRecord({
      payload,
      signature,
      reviewSha256: bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))),
      createdAt: '2026-12-24T10:00:01.000Z'
    });
    assert.equal(isContractReview(record), true);
    assert.equal(record.format, CONTRACT_REVIEW_FORMAT);
    assert.equal(record.status, 'Disputed');
    assert.equal(record.contract_digest_sha256, contractDigest);
    assert.equal(record.previous_review_sha256, firstSha);
    assert.equal(record.review_sha256, await sha256Hex(canonicalJSON(payload)));
    assert.equal(
      await verifySignature(bytes, new Uint8Array(Buffer.from(record.signature, 'base64url')), record.public_key),
      true
    );
    assert.equal(isContractReview({ ...record, status: 'Fulfilled' }), true);
    assert.equal(isPrivateReceipt(record), false);
  });
});
