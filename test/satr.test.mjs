import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  SATR_GRADES,
  SATR_TERMS,
  detectTerms,
  loadSatrTerms,
  matchedActivationPhrases,
  normalizeSatrText,
  shouldActivate,
  splitSatrClauseWindows,
  validateSatrTerms
} from '../modules/satr/index.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const termsRaw = await readFile(path.join(ROOT, 'modules/satr/terms.json'), 'utf8');
const termsJson = JSON.parse(termsRaw);
const EXPECTED_ROW_KEYS = [
  'term_id',
  'term_name',
  'found',
  'extracted_text',
  'grade',
  'favors',
  'severity',
  'note',
  'suggested_counter'
];

const ACTIVE_CONTRACT = [
  '1. Posting. Fighter shall post three promotional posts on Instagram per event within 48 hours with Fighter approval.',
  "2. Likeness. Fighter grants Promoter a limited license to use Fighter's name, likeness, and biographical information for the promotion of events under this Agreement. This license does not extend to merchandise without separate written consent.",
  '3. Social. Promoter may require Fighter to post on social media as directed by the Promoter.',
  '4. Content. Promoter owns all right, title and interest in all work product, including fighter-generated content.',
  '5. Accounts. Fighter shall share account credentials and password with Promoter and Promoter may post on behalf of Fighter.',
  '6. Data. Promoter has full access to raw data and account login.',
  '7. Exclusivity. Fighter grants Promoter exclusive rights for 24 months within 500 miles, and Fighter shall not promote any competing event for 30 days.'
].join('\n\n');

// Contains a SATR term trigger ("purse") but no activation.any_of phrase, so
// the AND gate keeps SATR off.
const INACTIVE_CONTRACT =
  'Section 1. The term of this Agreement is 60 months and the Promoter shall pay a purse of $25,000 within 30 days after the bout.';

const NO_TRIGGER_TEXT = 'Section 1. The parties agree to the bout date and venue.';

function rowFor(termId, text) {
  const row = detectTerms(text).find((item) => item.term_id === termId);
  assert.ok(row, `SATR row ${termId} exists`);
  return row;
}

/* -------------------------------------------------------------------------- */
/* Terms loader and validation                                                 */
/* -------------------------------------------------------------------------- */

test('SATR terms.json validates with 12 unique terms, activation rules, required fields and standard markers', () => {
  assert.equal(SATR_TERMS.module, 'satr');
  assert.equal(SATR_TERMS.version, '0.1.0');
  assert.equal(SATR_TERMS.name, 'Social & Advertising Terms Review');
  assert.equal(validateSatrTerms(termsJson), '');
  assert.equal(validateSatrTerms(SATR_TERMS), '');
  assert.equal(SATR_TERMS.terms.length, 12);
  assert.deepEqual(
    SATR_TERMS.terms.map((term) => term.id),
    ['SM-01', 'SM-02', 'SM-03', 'SM-04', 'SM-05', 'SM-06', 'SM-07', 'SM-08', 'SM-09', 'SM-10', 'SM-11', 'SM-12']
  );
  assert.deepEqual(SATR_TERMS.activation.any_of, [
    'posting obligation',
    'image licence',
    'likeness',
    'sponsor conflict',
    'account access',
    'social media'
  ]);
  assert.equal(SATR_TERMS.activation.min_terms_found, 1);

  const ids = new Set();
  for (const term of SATR_TERMS.terms) {
    assert.equal(ids.has(term.id), false, `duplicate ${term.id}`);
    ids.add(term.id);
    for (const field of [
      'id',
      'name',
      'plain_language',
      'standard',
      'negotiable',
      'red_flag',
      'favors',
      'counter'
    ]) {
      assert.equal(typeof term[field], 'string');
      assert.ok(term[field].length > 0, `${term.id}.${field}`);
    }
    assert.ok(Number.isInteger(term.severity) && term.severity >= 1 && term.severity <= 3);
    for (const field of ['triggers', 'red_triggers', 'standard_triggers']) {
      assert.ok(Array.isArray(term[field]) && term[field].length > 0, `${term.id}.${field}`);
      assert.ok(term[field].every((phrase) => typeof phrase === 'string' && phrase.length > 0));
    }
  }

  // Validation rejects duplicate ids, missing fields and malformed JSON.
  const duplicate = { ...termsJson, terms: [...termsJson.terms, { ...termsJson.terms[0] }] };
  assert.match(validateSatrTerms(duplicate), /Duplicate SATR term id "SM-01"/);
  const missingTriggers = {
    ...termsJson,
    terms: termsJson.terms.map((term, index) =>
      index === 0 ? { ...term, triggers: [] } : term
    )
  };
  assert.match(validateSatrTerms(missingTriggers), /triggers/);
  const missingField = {
    ...termsJson,
    terms: termsJson.terms.map((term, index) =>
      index === 0 ? { ...term, counter: '' } : term
    )
  };
  assert.match(validateSatrTerms(missingField), /counter/);
  assert.match(validateSatrTerms({ ...termsJson, activation: { any_of: [], min_terms_found: 1 } }), /any_of/);
  assert.match(validateSatrTerms({ ...termsJson, activation: { any_of: ['likeness'], min_terms_found: 0 } }), /min_terms_found/);
  assert.equal(validateSatrTerms(null), 'SATR library must be an object.');
  assert.throws(() => loadSatrTerms('{not json'), /not valid JSON/);
  assert.throws(() => loadSatrTerms({ ...termsJson, terms: [] }), /Invalid SATR terms\.json/);
});

/* -------------------------------------------------------------------------- */
/* Activation                                                                  */
/* -------------------------------------------------------------------------- */

test('SATR activates only when an activation phrase and enough detected terms both match', () => {
  const activeRows = detectTerms(ACTIVE_CONTRACT);
  assert.deepEqual(matchedActivationPhrases(ACTIVE_CONTRACT), ['likeness', 'social media']);
  assert.equal(shouldActivate(ACTIVE_CONTRACT, activeRows), true);

  // Basis-spelling normalisation: "image licence" and "image license" both work.
  assert.deepEqual(
    matchedActivationPhrases('Promoter receives an image licence for the bout.'),
    ['image licence']
  );

  // A term trigger without any activation phrase stays off.
  const inactiveRows = detectTerms(INACTIVE_CONTRACT);
  assert.ok(inactiveRows.some((row) => row.found), 'purse term is detected');
  assert.equal(matchedActivationPhrases(INACTIVE_CONTRACT).length, 0);
  assert.equal(shouldActivate(INACTIVE_CONTRACT, inactiveRows), false);

  // An activation phrase with fewer than min_terms_found detected terms stays off.
  assert.equal(shouldActivate('social media', []), false);
  assert.equal(shouldActivate('social media', [{ found: false, grade: 'N/A' }]), false);
  assert.equal(shouldActivate('social media', [{ found: true, grade: 'Standard' }]), true);
  assert.equal(shouldActivate(NO_TRIGGER_TEXT, detectTerms(NO_TRIGGER_TEXT)), false);
});

/* -------------------------------------------------------------------------- */
/* Detection and grading                                                       */
/* -------------------------------------------------------------------------- */

test('detectTerms returns one row per term and never infers absent terms', () => {
  const rows = detectTerms(NO_TRIGGER_TEXT);
  assert.equal(rows.length, 12);
  for (const [index, row] of rows.entries()) {
    const term = SATR_TERMS.terms[index];
    assert.deepEqual(Object.keys(row), EXPECTED_ROW_KEYS);
    assert.equal(row.term_id, term.id);
    assert.equal(row.term_name, term.name);
    assert.equal(row.found, false);
    assert.equal(row.grade, 'N/A');
    assert.equal(row.extracted_text, '');
    assert.equal(row.favors, term.favors);
    assert.equal(row.severity, term.severity);
    assert.equal(row.suggested_counter, term.counter);
    assert.match(row.note, /No matching trigger/);
    assert.equal(SATR_GRADES.includes(row.grade), true);
  }
  assert.equal(detectTerms('').every((row) => row.found === false && row.grade === 'N/A'), true);
  assert.deepEqual(
    detectTerms(NO_TRIGGER_TEXT).map((row) => [row.term_id, row.grade]),
    SATR_TERMS.terms.map((term) => [term.id, 'N/A'])
  );
});

test('red triggers in the same clause window grade Red with a deterministic excerpt and note', () => {
  const rows = Object.fromEntries(detectTerms(ACTIVE_CONTRACT).map((row) => [row.term_id, row]));

  assert.equal(rows['SM-01'].found, true);
  assert.equal(rows['SM-01'].grade, 'Red');
  assert.match(rows['SM-01'].extracted_text, /post on social media as directed/i);
  assert.match(rows['SM-01'].note, /as directed/);

  assert.equal(rows['SM-03'].grade, 'Standard');
  assert.match(rows['SM-03'].extracted_text, /limited license/i);

  assert.equal(rows['SM-04'].grade, 'Red');
  assert.match(rows['SM-04'].extracted_text, /fighter-generated content/i);
  assert.match(rows['SM-04'].note, /all right, title|including fighter-generated/);

  assert.equal(rows['SM-06'].grade, 'Red');
  assert.match(rows['SM-06'].note, /any competing/);

  assert.equal(rows['SM-08'].grade, 'Red');
  assert.match(rows['SM-08'].extracted_text, /credentials/i);
  assert.match(rows['SM-08'].note, /credentials|password|post on behalf/);

  assert.equal(rows['SM-12'].grade, 'Red');
  assert.match(rows['SM-12'].note, /full access|raw data|login/);

  // A red trigger in another clause window must not poison this term.
  const windowed = [
    'Section 1. Fighter shall post three promotional posts on Instagram per event within 48 hours with Fighter approval.',
    'Section 2. The Promoter may reschedule bouts as directed by the commission.'
  ].join('\n\n');
  assert.equal(rowFor('SM-01', windowed).grade, 'Standard');
  assert.equal(rowFor('SM-01', windowed).note.includes('as directed'), false);
  assert.ok(splitSatrClauseWindows(windowed).length >= 2);
});

test('standard and negotiable grading uses terms.json semantic markers and Red takes precedence', () => {
  const imageStandard =
    "Fighter grants Promoter a limited license to use Fighter's name, likeness, and biographical information for the promotion of events under this Agreement. This license does not extend to merchandise, video games, or use after the term without separate written consent.";
  const imageNegotiable =
    "Fighter grants Promoter the right to use Fighter's likeness in connection with the bout.";
  const imageRedWins =
    "Fighter grants Promoter a limited license, worldwide, to use Fighter's likeness.";

  assert.equal(rowFor('SM-03', imageStandard).grade, 'Standard');
  assert.equal(rowFor('SM-03', imageStandard).note.includes('limited license'), true);
  assert.equal(rowFor('SM-03', imageNegotiable).grade, 'Negotiable');
  assert.equal(rowFor('SM-03', imageRedWins).grade, 'Red');

  assert.equal(
    rowFor(
      'SM-01',
      'Section 1. Fighter shall post 3 promotional posts per event on Instagram within 48 hours with Fighter approval.'
    ).grade,
    'Standard'
  );
  assert.equal(rowFor('SM-01', 'Section 1. Fighter may post on social media about the bout.').grade, 'Negotiable');
  assert.equal(
    rowFor(
      'SM-02',
      'Section 2. Fighter shall post two promotional posts; there is no additional compensation for these posts.'
    ).grade,
    'Red'
  );
  assert.equal(
    rowFor(
      'SM-02',
      'Section 2. Fighter shall post two promotional posts per event; Promoter shall pay a flat fee of $500 per post.'
    ).grade,
    'Standard'
  );
  assert.equal(
    rowFor(
      'SM-08',
      "Promoter has no access to Fighter's account and no credentials; Promoter may repost with Fighter approval."
    ).grade,
    'Standard'
  );
  assert.equal(
    rowFor('SM-12', 'Promoter receives aggregate metrics on request and no raw data.').grade,
    'Standard'
  );
  assert.equal(
    rowFor('SM-10', 'Section 10. The license ends on termination; Fighter may remove its posts and existing sponsors are honored.').grade,
    'Standard'
  );
  assert.equal(
    rowFor('SM-10', 'Section 10. The license shall survive termination and the perpetual rights shall remain.').grade,
    'Red'
  );
  assert.equal(
    rowFor('SM-11', 'Section 11. Promoter tag is required and the post may include one sponsor tag alongside the Promoter tag.').grade,
    'Standard'
  );
  assert.equal(
    rowFor('SM-11', 'Section 11. Posts shall not include any other sponsor tag; fighter sponsor tag is prohibited.').grade,
    'Red'
  );

  // Negation-sensitive red words in negated form do not create a Red grade.
  const negated = rowFor(
    'SM-08',
    'No credentials will be shared and Promoter has no login access; Promoter may tag only.'
  );
  assert.equal(negated.grade, 'Standard');
  assert.equal(normalizeSatrText('Image Licence'), 'image license');
});

test('SM-03 mitigator is categorical, clause-scoped and cannot fire from an unrelated window', () => {
  // Red touchpoint + same-window scope/duration mitigation => Negotiable.
  const mitigated = rowFor(
    'SM-03',
    "Section 3. Fighter grants Promoter a non-exclusive, worldwide licence for 6 months, non-sublicensable, to use Fighter's likeness."
  );
  assert.equal(mitigated.grade, 'Negotiable');

  // A categorical duration cap alone (<= 365 days) mitigates a lone worldwide
  // touchpoint even without an additional scope marker.
  assert.equal(
    rowFor(
      'SM-03',
      "Section 3. Fighter grants Promoter a worldwide licence for 6 months to use Fighter's likeness."
    ).grade,
    'Negotiable'
  );

  // Red trigger + no mitigation => stays Red.
  assert.equal(
    rowFor('SM-03', "Section 3. Fighter grants Promoter worldwide rights to use Fighter's likeness.")
      .grade,
    'Red'
  );

  // Mitigation in an unrelated clause window => stays Red.
  const unrelated = [
    'Section 1. This Agreement is non-exclusive and non-sublicensable.',
    "Section 2. Fighter grants Promoter worldwide rights to use Fighter's likeness."
  ].join('\n\n');
  assert.equal(rowFor('SM-03', unrelated).grade, 'Red');

  // A non-mitigable red touchpoint (perpetual/sublicensable) stays Red even
  // when scope markers are present in the same window.
  const mixed = rowFor(
    'SM-03',
    "Section 3. Fighter grants Promoter a non-exclusive, worldwide, perpetual, sublicensable licence to use Fighter's likeness."
  );
  assert.equal(mixed.grade, 'Red');
  assert.match(mixed.note, /perpetual|sublicensable/);
});

test('SM-06 mitigator requires a short stated duration plus fee in the same window, not a literal phrase', () => {
  // Short duration (<= 60 days) + reciprocal fee in the same window => Negotiable.
  assert.equal(
    rowFor(
      'SM-06',
      'Section 5. Fighter shall not promote any competing event for 30 days after the Event, and Promoter shall pay a $1,500 reciprocal fee.'
    ).grade,
    'Negotiable'
  );

  // Short duration without a fee => stays Red.
  assert.equal(
    rowFor(
      'SM-06',
      'Section 5. Fighter shall not promote any competing event for 30 days after the Event.'
    ).grade,
    'Red'
  );

  // Fee in an unrelated clause window => stays Red.
  const unrelated = [
    'Section 1. Promoter shall pay a $1,500 reciprocal fee for the Event.',
    'Section 2. Fighter shall not promote any competing event during the Term and for 30 days thereafter.'
  ].join('\n\n');
  assert.equal(rowFor('SM-06', unrelated).grade, 'Red');

  // Fee present but long duration exceeds the 60-day cap => stays Red.
  assert.equal(
    rowFor(
      'SM-06',
      'Section 5. Fighter shall not promote any competing event for 12 months thereafter, with a $1,500 reciprocal fee.'
    ).grade,
    'Red'
  );

  // No duration stated (vague) => Negotiable rather than Red (SIM-E behavior),
  // and the note asks for a cap and fee instead of reading like a mitigation.
  const openEnded = rowFor(
    'SM-06',
    'Section 5. Fighter shall not promote any competing event during the Term.'
  );
  assert.equal(openEnded.grade, 'Negotiable');
  assert.equal(openEnded.note, 'Duration not specified — require a cap and fee.');
  assert.equal(openEnded.note.includes('Mitigat'), false);

  const openEndedFee = rowFor(
    'SM-06',
    'Section 5. Fighter shall not promote any competing event during the Term, with a $1,500 reciprocal fee.'
  );
  assert.equal(openEndedFee.grade, 'Negotiable');
  assert.equal(openEndedFee.note, 'Duration not specified; fee present — require a cap.');
});

test('a single weak exclusivity trigger does not activate SATR (SIM-E equivalent)', () => {
  const weakContract = [
    'AMATEUR BOUT AGREEMENT — Fighter: E. Amateur',
    '1. No purse. Amateur ruleset.',
    '2. Bout: 3 x 3-minute rounds, 145 lb.',
    '3. Fighter shall make weight at the official weigh-in.',
    '4. Promotion shall provide medical coverage on fight night.',
    '5. Fighter shall not promote any competing event during the Term.'
  ].join('\n');
  const rows = detectTerms(weakContract);
  assert.equal(rows.find((row) => row.term_id === 'SM-06').found, true);
  assert.deepEqual(matchedActivationPhrases(weakContract), []);
  assert.equal(shouldActivate(weakContract, rows), false);
});
