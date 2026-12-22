import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

import {
  canonicalJSON,
  bytesToB64url,
  b64urlToBytes,
  bytesToHex,
  normalizePublicKey
} from '../public/js/canonical.js';
import {
  generatePersistentIdentity,
  loadStoredIdentity,
  signWithStoredIdentity,
  verifySignature,
  withEphemeralKey
} from '../public/js/identity.js';
import { buildOts, parseOts, verifyOts } from '../lib/ots.mjs';

class MemoryStorage {
  constructor() {
    this.map = new Map();
  }
  getItem(key) {
    return this.map.has(key) ? this.map.get(key) : null;
  }
  setItem(key, value) {
    this.map.set(String(key), String(value));
  }
  removeItem(key) {
    this.map.delete(key);
  }
  clear() {
    this.map.clear();
  }
}

globalThis.localStorage = new MemoryStorage();

function varuint(value) {
  const out = [];
  let n = value;
  while (n > 0x7f) {
    out.push((n & 0x7f) | 0x80);
    n = Math.floor(n / 128);
  }
  out.push(n);
  return Buffer.from(out);
}

const PENDING_TAG = Buffer.from('83dfe30d2ef90c8e', 'hex');
const BITCOIN_TAG = Buffer.from('0588960d73d71901', 'hex');

function attestation(tag, payload) {
  return Buffer.concat([Buffer.from([0x00]), tag, varuint(payload.length), payload]);
}

function pendingAttestation(uri) {
  const bytes = Buffer.from(uri, 'utf8');
  return attestation(PENDING_TAG, Buffer.concat([varuint(bytes.length), bytes]));
}

function bitcoinAttestation(height) {
  return attestation(BITCOIN_TAG, varuint(height));
}

test('canonical JSON sorts keys recursively and removes whitespace', () => {
  const value = { b: 2, a: 1, nested: { z: true, y: null, list: [3, { d: 4, c: 5 }] } };
  assert.equal(
    canonicalJSON(value),
    '{"a":1,"b":2,"nested":{"list":[3,{"c":5,"d":4}],"y":null,"z":true}}'
  );
});

test('base64url helpers round-trip arbitrary bytes', () => {
  const bytes = new Uint8Array(256);
  for (let i = 0; i < 256; i += 1) bytes[i] = i;
  const encoded = bytesToB64url(bytes);
  assert.equal(/^[A-Za-z0-9_-]+$/.test(encoded), true);
  assert.deepEqual(b64urlToBytes(encoded), bytes);
});

test('public keys normalize from hex and base64url', () => {
  const bytes = new Uint8Array(32).fill(7);
  const b64 = bytesToB64url(bytes);
  const hex = bytesToHex(bytes);
  assert.equal(normalizePublicKey(b64), b64);
  assert.equal(normalizePublicKey(hex), b64);
  assert.equal(normalizePublicKey('not-a-key'), null);
});

test('persistent Ed25519 identity signs and verifies', async () => {
  const record = await generatePersistentIdentity();
  const loaded = loadStoredIdentity();
  assert.ok(loaded);
  assert.equal(loaded.publicKey, record.publicKey);

  const bytes = new TextEncoder().encode(canonicalJSON({ hello: 'world' }));
  const signature = await signWithStoredIdentity(loaded, bytes);
  assert.equal(signature.length, 64);
  assert.equal(await verifySignature(bytes, signature, loaded.publicKey), true);

  const tampered = new TextEncoder().encode(canonicalJSON({ hello: 'world!' }));
  assert.equal(await verifySignature(tampered, signature, loaded.publicKey), false);
});

test('one-time key signs, verifies, and drops its private reference', async () => {
  const bytes = new TextEncoder().encode('one-time payload');
  let captured;
  let context;

  await withEphemeralKey(async (key) => {
    context = key;
    const signature = await key.sign(bytes);
    assert.equal(await key.verify(signature, bytes), true);
    captured = { publicKey: key.publicKey, signature };
  });

  assert.equal(await verifySignature(bytes, captured.signature, captured.publicKey), true);
  assert.equal(context.sign, null);
  assert.equal(context.verify, null);
});

test('OpenTimestamps proof parses a single pending branch', async () => {
  const digest = createHash('sha256').update('hello').digest();
  const timestamp = Buffer.concat([
    Buffer.from([0xf0, 0x01, 0x41]), // append "A"
    Buffer.from([0x08]), // sha256
    pendingAttestation('https://calendar.example')
  ]);

  const ots = buildOts(digest, timestamp);
  assert.equal(
    ots.subarray(0, 31).toString('hex'),
    '004f70656e54696d657374616d7073000050726f6f6600bf89e2e884e89294'
  );

  const parsed = parseOts(ots);
  assert.equal(parsed.digest.toString('hex'), digest.toString('hex'));
  assert.equal(parsed.attestations.length, 1);
  assert.equal(parsed.attestations[0].kind, 'pending');
  assert.equal(parsed.attestations[0].calendar, 'https://calendar.example');

  const expectedMessage = createHash('sha256')
    .update(Buffer.concat([digest, Buffer.from('A')]))
    .digest('hex');
  assert.equal(parsed.attestations[0].message, expectedMessage);

  const checked = await verifyOts(digest.toString('hex'), ots.toString('base64'));
  assert.equal(checked.status, 'pending');
  assert.equal(checked.digest_match, true);

  const wrong = await verifyOts('00'.repeat(32), ots.toString('base64'));
  assert.equal(wrong.status, 'invalid');
});

test('OpenTimestamps proof handles multi-branch trees and long varints', async () => {
  const digest = createHash('sha256').update('branches').digest();
  const calendarA = 'https://a.example';
  const calendarB = 'https://' + 'b'.repeat(160) + '.example';

  const timestamp = Buffer.concat([
    Buffer.from([0xff]),
    pendingAttestation(calendarA),
    Buffer.from([0x08]),
    pendingAttestation(calendarB)
  ]);

  const parsed = parseOts(buildOts(digest, timestamp));
  assert.equal(parsed.attestations.length, 2);
  assert.equal(parsed.attestations[0].calendar, calendarA);
  assert.equal(parsed.attestations[1].calendar, calendarB);
});

test('OpenTimestamps block height attestation parses', () => {
  const digest = Buffer.alloc(32, 3);
  const parsed = parseOts(buildOts(digest, bitcoinAttestation(800000)));
  assert.equal(parsed.attestations.length, 1);
  assert.equal(parsed.attestations[0].kind, 'bitcoin');
  assert.equal(parsed.attestations[0].height, 800000);
});

test('invalid .ots files are rejected', () => {
  assert.throws(() => parseOts(Buffer.alloc(40, 0x41)), /bad magic/);

  const digest = Buffer.alloc(32, 1);
  const ots = buildOts(digest, pendingAttestation('https://a.example'));
  assert.throws(() => parseOts(Buffer.concat([ots, Buffer.from([0x00])])), /Trailing data/);
});
