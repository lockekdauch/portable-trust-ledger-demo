import test from 'node:test';
import assert from 'node:assert/strict';

import { canonicalJSON, bytesToB64url } from '../public/js/canonical.js';
import { withEphemeralKey } from '../public/js/identity.js';
import {
  buildSimpleRecord,
  makePublicBundle,
  partyHashHex,
  randomSaltHex,
  simpleRecordDigestHex
} from '../public/js/simple.js';
import {
  MMA_CURRENCIES,
  MMA_DEFAULTS,
  MMA_PRESET,
  compileMmaContractTerms,
  formatMmaMoney
} from '../public/js/mma.js';

const encoder = new TextEncoder();

function sampleInput(overrides = {}) {
  return {
    eventName: 'Iron Fist Championship 12',
    fightDate: '2027-03-14',
    location: 'Las Vegas, Nevada, USA',
    weightClass: '155 lb Lightweight',
    weighInAllowance: '+1 lb non-title',
    rounds: '3',
    roundMinutes: '5',
    titleBout: false,
    showMoney: '25000',
    winBonus: '12500.5',
    currency: 'USD',
    preFightMedicals: 'Pre-fight medical exam, bloodwork, eye exam, and brain imaging (MRI/MRA).\nClearance by the commission physician before weigh-in.',
    missedWeightPenaltyPct: '20',
    cancellationClause: 'If a fighter withdraws, the promoter may cancel the bout or offer a replacement opponent.\nShow money is forfeited absent documented medical cause or force majeure.',
    ruleset: 'Unified Rules of MMA',
    jurisdiction: 'Nevada State Athletic Commission',
    ...overrides
  };
}

const EXPECTED_TERMS = `MMA FIGHT CONTRACT

1. Event
Event name: Iron Fist Championship 12
Fight date: 2027-03-14
Location: Las Vegas, Nevada, USA

2. Fighters
Fighter A: Party A (creator, identified by creator_party_hash)
Fighter B: Party B (counterparty, identified by counterparty_party_hash)

3. Weight class and weigh-in
Weight class: 155 lb Lightweight
Weigh-in allowance: +1 lb non-title

4. Bout format
Bout format: 3 x 5 min rounds

5. Purse and win bonus
Show money: $25,000.00 USD
Win bonus: $12,500.50 USD
Currency: USD

6. Medical, safety, and cancellation
Pre-fight medicals:
Pre-fight medical exam, bloodwork, eye exam, and brain imaging (MRI/MRA).
Clearance by the commission physician before weigh-in.

Missed weight penalty: 20% of show money.

Cancellation / replacement:
If a fighter withdraws, the promoter may cancel the bout or offer a replacement opponent.
Show money is forfeited absent documented medical cause or force majeure.

7. Ruleset and jurisdiction
Ruleset: Unified Rules of MMA
Jurisdiction: Nevada State Athletic Commission`;

test('MMA preset constants expose the expected currencies and defaults', () => {
  assert.equal(MMA_PRESET, 'mma-fight-contract');
  assert.deepEqual(MMA_CURRENCIES, ['USD', 'USDT', 'EUR', 'GBP']);
  assert.equal(MMA_DEFAULTS.weightClass, '155 lb Lightweight');
  assert.equal(MMA_DEFAULTS.roundMinutes, '5');
  assert.equal(MMA_DEFAULTS.ruleset, 'Unified Rules of MMA');
});

test('compileMmaContractTerms compiles every fight field into exact deterministic terms', () => {
  const terms = compileMmaContractTerms(sampleInput());
  assert.equal(terms, EXPECTED_TERMS);
  assert.equal(compileMmaContractTerms(sampleInput()), terms);
});

test('compilation is deterministic across whitespace, CRLF and numeric input forms', () => {
  const base = compileMmaContractTerms(sampleInput());
  const messy = compileMmaContractTerms(
    sampleInput({
      eventName: '  Iron   Fist Championship 12  ',
      location: '\tLas Vegas,   Nevada, USA ',
      weightClass: ' 155 lb   Lightweight ',
      weighInAllowance: ' +1 lb   non-title ',
      rounds: 3,
      roundMinutes: 5,
      showMoney: 25000,
      winBonus: '12,500.50',
      missedWeightPenaltyPct: 20,
      preFightMedicals:
        '  Pre-fight medical exam, bloodwork, eye exam, and brain imaging (MRI/MRA).  \r\n  Clearance by the commission physician before weigh-in.  \r\n',
      cancellationClause:
        ' If a fighter withdraws, the promoter may cancel the bout or offer a replacement opponent. \r\n Show money is forfeited absent documented medical cause or force majeure. '
    })
  );
  assert.equal(messy, base);

  // Changing any compiled field changes the text.
  const changed = compileMmaContractTerms(sampleInput({ winBonus: '12500.51' }));
  assert.notEqual(changed, base);
  assert.match(changed, /Win bonus: \$12,500\.51 USD/);
});

test('title bouts and currency formatting compile predictably', () => {
  const title = compileMmaContractTerms(
    sampleInput({
      rounds: '5',
      roundMinutes: '5',
      titleBout: true
    })
  );
  assert.match(title, /^Bout format: 5 x 5 min title rounds$/m);

  const usdt = compileMmaContractTerms(
    sampleInput({
      showMoney: '100000',
      winBonus: '0',
      currency: 'usdt',
      missedWeightPenaltyPct: '12.50'
    })
  );
  assert.match(usdt, /^Show money: 100,000\.00 USDT$/m);
  assert.match(usdt, /^Win bonus: 0\.00 USDT$/m);
  assert.match(usdt, /^Currency: USDT$/m);
  assert.match(usdt, /^Missed weight penalty: 12\.5% of show money\.$/m);

  assert.equal(formatMmaMoney('1234.5', 'USD', 'Show money'), '$1,234.50 USD');
  assert.equal(formatMmaMoney('1234.5', 'USDT', 'Show money'), '1,234.50 USDT');
  assert.equal(formatMmaMoney('1234.5', 'EUR', 'Show money'), '€1,234.50 EUR');
  assert.equal(formatMmaMoney('1234.5', 'GBP', 'Show money'), '£1,234.50 GBP');
});

test('compileMmaContractTerms rejects missing or malformed fight fields', () => {
  const cases = [
    [{ eventName: '  ' }, /Event name is required/],
    [{ fightDate: '' }, /Fight date must be a valid date/],
    [{ fightDate: '14/03/2027' }, /Fight date must be a valid date/],
    [{ fightDate: '2027-02-30' }, /Fight date must be a valid date/],
    [{ location: '' }, /Location is required/],
    [{ weightClass: ' ' }, /Weight class is required/],
    [{ weighInAllowance: '' }, /Weigh-in allowance is required/],
    [{ rounds: '0' }, /Rounds must be a whole number/],
    [{ rounds: '13' }, /Rounds must be a whole number/],
    [{ rounds: '3.5' }, /Rounds must be a whole number/],
    [{ roundMinutes: '61' }, /Minutes per round must be a whole number/],
    [{ roundMinutes: '' }, /Minutes per round must be a whole number/],
    [{ showMoney: '' }, /Show money must be a non-negative amount/],
    [{ showMoney: '-1' }, /Show money must be a non-negative amount/],
    [{ showMoney: '10.123' }, /Show money must be a non-negative amount/],
    [{ winBonus: 'abc' }, /Win bonus must be a non-negative amount/],
    [{ currency: 'BTC' }, /Currency must be one of/],
    [{ preFightMedicals: ' ' }, /Pre-fight medicals is required/],
    [{ missedWeightPenaltyPct: '101' }, /Missed weight penalty must be a number between 0 and 100/],
    [{ missedWeightPenaltyPct: '-1' }, /Missed weight penalty must be a number between 0 and 100/],
    [{ cancellationClause: '' }, /Cancellation \/ replacement clause is required/],
    [{ ruleset: '' }, /Ruleset is required/],
    [{ jurisdiction: '  ' }, /Jurisdiction is required/]
  ];

  for (const [override, pattern] of cases) {
    assert.throws(() => compileMmaContractTerms(sampleInput(override)), pattern, JSON.stringify(override));
  }
});

test('MMA terms feed the unchanged Simple Contract record, digest and public bundle', async () => {
  const fighterA = 'Alex Silva';
  const fighterB = 'Jordan Lee';
  const saltA = randomSaltHex();
  const saltB = randomSaltHex();
  const hashA = await partyHashHex(fighterA, saltA);
  const hashB = await partyHashHex(fighterB, saltB);

  const terms = compileMmaContractTerms(sampleInput());
  assert.equal(terms.includes(fighterA), false);
  assert.equal(terms.includes(fighterB), false);

  let signature;
  let publicKey;
  let record;
  await withEphemeralKey(async (key) => {
    publicKey = key.publicKey;
    record = buildSimpleRecord({
      creatorPartyHash: hashA,
      counterpartyPartyHash: hashB,
      terms,
      note: '',
      timestamp: '2027-01-10T12:00:00.000Z',
      publicKey
    });
    const bytes = encoder.encode(canonicalJSON(record));
    signature = bytesToB64url(await key.sign(bytes));
    assert.equal(await key.verify(new Uint8Array(Buffer.from(signature, 'base64url')), bytes), true);
  });

  // The canonical record shape is unchanged by the preset.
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
  assert.equal(record.type, 'simple-contract');
  assert.equal(record.terms, terms);

  const digest = await simpleRecordDigestHex(record);
  const bundle = makePublicBundle({
    record,
    digestSha256: digest,
    signature,
    createdAt: '2027-01-10T12:00:01.000Z'
  });

  const sameInput = buildSimpleRecord({
    creatorPartyHash: hashA,
    counterpartyPartyHash: hashB,
    terms: compileMmaContractTerms(sampleInput({ eventName: '  Iron   Fist Championship 12 ' })),
    note: '',
    timestamp: '2027-01-10T12:00:00.000Z',
    publicKey
  });
  assert.equal(await simpleRecordDigestHex(sameInput), digest);

  const changedInput = buildSimpleRecord({
    creatorPartyHash: hashA,
    counterpartyPartyHash: hashB,
    terms: compileMmaContractTerms(sampleInput({ missedWeightPenaltyPct: '30' })),
    note: '',
    timestamp: '2027-01-10T12:00:00.000Z',
    publicKey
  });
  assert.notEqual(await simpleRecordDigestHex(changedInput), digest);

  const bundleText = JSON.stringify(bundle);
  assert.equal(bundleText.includes(fighterA), false, 'public bundle leaked Fighter A name');
  assert.equal(bundleText.includes(fighterB), false, 'public bundle leaked Fighter B name');
  assert.equal(bundleText.includes(saltA), false, 'public bundle leaked Fighter A salt');
  assert.equal(bundleText.includes(saltB), false, 'public bundle leaked Fighter B salt');
  assert.equal(bundle.terms, terms);
  assert.equal(bundle.creator_party_hash, hashA);
  assert.equal(bundle.counterparty_party_hash, hashB);
});
