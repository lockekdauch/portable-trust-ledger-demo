import test from 'node:test';
import assert from 'node:assert/strict';

import { canonicalJSON } from '../public/js/canonical.js';
import {
  ESCROW_FORMAT,
  ESCROW_SETTLEMENT_FORMAT,
  ESCROW_SIMULATION_LABEL,
  MAX_ESCROW_USDT,
  buildEscrowRecord,
  buildEscrowSettlement,
  countSignatures,
  escrowIdHex,
  escrowSignoffPayload,
  escrowTermsPayload,
  hasThreshold,
  isEscrowRecord,
  normalizeEscrowAmount,
  recordEscrowSignoff,
  validateEscrowAmount,
  validateEscrowRecord
} from '../public/js/escrow.js';

const CONTRACT = 'aa'.repeat(32);
const OTHER_CONTRACT = 'bb'.repeat(32);
const SIG = 'A'.repeat(86);

function signoff(role, action, timestamp = '2026-12-22T12:00:00.000Z') {
  return {
    role,
    action,
    publicKey: 'public-key-placeholder',
    signature: SIG,
    timestamp
  };
}

async function newEscrow(overrides = {}) {
  return buildEscrowRecord({
    contractDigest: CONTRACT,
    amountUsdt: 100,
    network: 'Polygon',
    partyAAddress: '0xA11CE',
    partyBAddress: '0xB0B',
    arbiterAddress: '0xA4B17E2',
    createdAt: '2026-12-22T12:00:00.000Z',
    ...overrides
  });
}

test('escrow amount accepts 100 and rejects 100.01, 0 and non-numbers', () => {
  assert.equal(validateEscrowAmount(100), '');
  assert.equal(validateEscrowAmount('100'), '');
  assert.equal(validateEscrowAmount(0.01), '');
  assert.equal(validateEscrowAmount(1), '');
  assert.equal(validateEscrowAmount(MAX_ESCROW_USDT), '');
  assert.match(validateEscrowAmount(100.01), /pilot cap/);
  assert.match(validateEscrowAmount(101), /pilot cap/);
  assert.match(validateEscrowAmount(0), /greater than 0/);
  assert.match(validateEscrowAmount(-5), /greater than 0/);
  assert.match(validateEscrowAmount(''), /Enter the escrow amount/);
  assert.match(validateEscrowAmount('abc'), /must be a number/);
  assert.match(validateEscrowAmount(1.005), /2 decimal places/);

  assert.equal(normalizeEscrowAmount('100.00'), 100);
  assert.equal(normalizeEscrowAmount(12.345), 12.35);
  assert.equal(normalizeEscrowAmount(''), null);
});

test('escrow record is bound to the contract digest and derives a stable escrow ID', async () => {
  const escrow = await newEscrow();
  assert.equal(isEscrowRecord(escrow), true);
  assert.equal(escrow.format, ESCROW_FORMAT);
  assert.equal(escrow.simulation, true);
  assert.equal(escrow.label, ESCROW_SIMULATION_LABEL);
  assert.equal(escrow.contract_digest, CONTRACT);
  assert.equal(escrow.amount_usdt, 100);
  assert.equal(escrow.threshold, 2);
  assert.equal(escrow.status, 'AWAITING_DEPOSIT');
  assert.match(escrow.escrow_id, /^[0-9a-f]{64}$/);
  assert.equal(escrow.signers.length, 3);
  assert.deepEqual(
    escrow.signers.map((signer) => signer.role),
    ['party_a', 'party_b', 'arbiter']
  );
  assert.equal(validateEscrowRecord(escrow), '');
  assert.equal(validateEscrowRecord(escrow, CONTRACT), '');
  assert.match(validateEscrowRecord(escrow, OTHER_CONTRACT), /different contract digest/);

  const terms = escrowTermsPayload({
    contractDigest: CONTRACT,
    amountUsdt: 100,
    network: 'Polygon',
    partyAAddress: '0xA11CE',
    partyBAddress: '0xB0B',
    arbiterAddress: '0xA4B17E2'
  });
  assert.equal(escrow.escrow_id, await escrowIdHex(terms));
  assert.equal(canonicalJSON(terms).includes('0xA11CE'), true);

  const again = await newEscrow();
  assert.equal(again.escrow_id, escrow.escrow_id, 'same terms must derive the same escrow ID');
  const changedAmount = await newEscrow({ amountUsdt: 99.99 });
  const changedNetwork = await newEscrow({ network: 'Tron' });
  const changedArbiter = await newEscrow({ arbiterAddress: '0xOTHER' });
  assert.notEqual(changedAmount.escrow_id, escrow.escrow_id);
  assert.notEqual(changedNetwork.escrow_id, escrow.escrow_id);
  assert.notEqual(changedArbiter.escrow_id, escrow.escrow_id);
});

test('validateEscrowRecord rejects cap violations, missing signers and bad thresholds', async () => {
  const escrow = await newEscrow();
  assert.match(validateEscrowRecord({ ...escrow, amount_usdt: 100.01 }), /pilot cap/);
  assert.match(validateEscrowRecord({ ...escrow, amount_usdt: 0 }), /greater than 0/);
  assert.match(validateEscrowRecord({ ...escrow, contract_digest: 'abc' }), /contract_digest/);
  assert.match(validateEscrowRecord({ ...escrow, escrow_id: 'abc' }), /Escrow ID/);
  assert.match(validateEscrowRecord({ ...escrow, threshold: 3 }), /2 of 3/);
  assert.match(validateEscrowRecord({ ...escrow, status: 'LOST' }), /status/);
  assert.match(validateEscrowRecord({ ...escrow, signers: escrow.signers.slice(0, 2) }), /exactly three/);
  assert.match(
    validateEscrowRecord({
      ...escrow,
      signers: escrow.signers.map((signer) => (signer.role === 'arbiter' ? { ...signer, address: '  ' } : signer))
    }),
    /Arbiter address/
  );
  assert.match(validateEscrowRecord({ ...escrow, simulation: false }), /simulation/);
});

test('escrow stays unfunded until Party A marks it funded', async () => {
  const escrow = await newEscrow();
  await assert.rejects(
    () => recordEscrowSignoff(escrow, signoff('party_a', 'RELEASE')),
    /Mark the escrow funded/
  );
  await assert.rejects(() => recordEscrowSignoff(escrow, signoff('party_b', 'FUND')), /Only Party A/);

  const funded = await recordEscrowSignoff(escrow, signoff('party_a', 'FUND'));
  assert.equal(funded.status, 'FUNDED');
  assert.equal(funded.funded_at, '2026-12-22T12:00:00.000Z');
  assert.equal(funded.signoffs.length, 1);
  assert.equal(escrow.status, 'AWAITING_DEPOSIT', 'input record must not be mutated');
  await assert.rejects(() => recordEscrowSignoff(funded, signoff('party_a', 'FUND')), /awaiting-deposit/);
});

test('one release signature is not enough; the second matching signature settles 2-of-3', async () => {
  const escrow = await newEscrow();
  const funded = await recordEscrowSignoff(escrow, signoff('party_a', 'FUND'));

  const one = await recordEscrowSignoff(funded, signoff('party_a', 'RELEASE'));
  assert.equal(one.status, 'FUNDED', '1-of-3 must not release');
  assert.equal(countSignatures(one, 'RELEASE'), 1);
  assert.equal(hasThreshold(one, 'RELEASE'), false);
  assert.equal(one.settlement_receipt, null);

  await assert.rejects(() => recordEscrowSignoff(one, signoff('party_a', 'RELEASE')), /already signed/);
  await assert.rejects(() => recordEscrowSignoff(one, signoff('party_a', 'REFUND')), /already signed/);

  const two = await recordEscrowSignoff(one, signoff('party_b', 'RELEASE', '2026-12-22T13:00:00.000Z'));
  assert.equal(two.status, 'RELEASED');
  assert.equal(two.action, 'RELEASE');
  assert.equal(countSignatures(two, 'RELEASE'), 2);
  assert.equal(hasThreshold(two, 'RELEASE'), true);
  assert.equal(two.settled_at, '2026-12-22T13:00:00.000Z');
  assert.equal(two.settlement_receipt.format, ESCROW_SETTLEMENT_FORMAT);
  assert.equal(two.settlement_receipt.action, 'RELEASE');
  assert.equal(two.settlement_receipt.status, 'RELEASED');
  assert.equal(two.settlement_receipt.amount_usdt, 100);
  assert.equal(two.settlement_receipt.contract_digest, CONTRACT);
  assert.equal(two.settlement_receipt.signoffs.length, 2);
  assert.match(two.settlement_receipt.digest_sha256, /^[0-9a-f]{64}$/);
  await assert.rejects(() => recordEscrowSignoff(two, signoff('arbiter', 'RELEASE')), /already settled/);
});

test('refund path settles after two matching refund signatures', async () => {
  const escrow = await newEscrow();
  const funded = await recordEscrowSignoff(escrow, signoff('party_a', 'FUND'));
  const one = await recordEscrowSignoff(funded, signoff('arbiter', 'REFUND'));
  assert.equal(one.status, 'FUNDED');
  assert.equal(one.settlement_receipt, null);

  const two = await recordEscrowSignoff(one, signoff('party_b', 'REFUND'));
  assert.equal(two.status, 'REFUNDED');
  assert.equal(two.action, 'REFUND');
  assert.equal(two.settlement_receipt.status, 'REFUNDED');
  assert.equal(two.settlement_receipt.action, 'REFUND');
  assert.equal(two.settlement_receipt.signoffs.length, 2);
});

test('release and refund signatures do not combine into a threshold', async () => {
  const escrow = await newEscrow();
  const funded = await recordEscrowSignoff(escrow, signoff('party_a', 'FUND'));
  const release = await recordEscrowSignoff(funded, signoff('party_a', 'RELEASE'));
  const refund = await recordEscrowSignoff(release, signoff('party_b', 'REFUND'));

  assert.equal(refund.status, 'FUNDED');
  assert.equal(countSignatures(refund, 'RELEASE'), 1);
  assert.equal(countSignatures(refund, 'REFUND'), 1);
  assert.equal(refund.settlement_receipt, null);

  const released = await recordEscrowSignoff(refund, signoff('arbiter', 'RELEASE'));
  assert.equal(released.status, 'RELEASED');
  assert.equal(countSignatures(released, 'RELEASE'), 2);
  assert.equal(countSignatures(released, 'REFUND'), 1);
});

test('settlement digest changes when the signed settlement changes', async () => {
  const escrow = await newEscrow();
  const funded = await recordEscrowSignoff(escrow, signoff('party_a', 'FUND'));
  const first = await recordEscrowSignoff(funded, signoff('party_a', 'RELEASE'));
  const second = await recordEscrowSignoff(first, signoff('party_b', 'RELEASE'));

  const settlement = second.settlement_receipt;
  const other = await buildEscrowSettlement(
    { ...second, signoffs: [...second.signoffs, signoff('arbiter', 'REFUND')] },
    'RELEASE',
    second.settled_at
  );
  assert.equal(settlement.digest_sha256, other.digest_sha256, 'extra non-matching sign-offs are excluded');

  const changed = await buildEscrowSettlement(
    { ...second, amount_usdt: 99 },
    'RELEASE',
    second.settled_at
  );
  assert.notEqual(changed.digest_sha256, settlement.digest_sha256);
});

test('sign-off payload binds role, action, escrow and contract', async () => {
  const escrow = await newEscrow();
  const payload = escrowSignoffPayload({
    escrow,
    role: 'party_b',
    action: 'RELEASE',
    timestamp: '2026-12-22T12:00:00.000Z',
    publicKey: 'pk'
  });
  assert.equal(payload.type, 'escrow-signoff');
  assert.equal(payload.alg, 'Ed25519');
  assert.equal(payload.contract_digest, CONTRACT);
  assert.equal(payload.escrow_id, escrow.escrow_id);
  assert.equal(payload.role, 'party_b');
  assert.equal(payload.action, 'RELEASE');
  assert.equal(payload.signer_address, '0xB0B');
  assert.equal(payload.timestamp, '2026-12-22T12:00:00.000Z');
});
