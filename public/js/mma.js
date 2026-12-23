/**
 * MMA Fight Contract preset for Human Mode.
 *
 * Pure functions only (no DOM), so they also run under `node --test`.
 * The compiler turns the structured fight fields into one deterministic
 * plain-text Contract Terms string. That exact string is what gets hashed and
 * signed by the existing Simple Contract flow — the record, party hash,
 * signature and OpenTimestamps formats are unchanged.
 *
 * Fighter real names are intentionally NOT part of the compiled terms: they go
 * through the existing salted party-hash inputs so they stay out of the
 * Public Proof Bundle.
 */

export const MMA_PRESET = 'mma-fight-contract';
export const MMA_CURRENCIES = ['USD', 'USDT', 'EUR', 'GBP'];

export const MMA_DEFAULTS = Object.freeze({
  weightClass: '155 lb Lightweight',
  weighInAllowance: '+1 lb non-title',
  rounds: '3',
  roundMinutes: '5',
  currency: 'USD',
  missedWeightPenaltyPct: '20',
  preFightMedicals:
    'Pre-fight medical examination, bloodwork, eye exam, and brain imaging (MRI/MRA) completed and cleared by the commission physician before weigh-in.',
  cancellationClause:
    'If a fighter withdraws, is medically unfit, or fails to make weight, the promoter may cancel the bout or offer a replacement opponent acceptable to the commission. A fighter who withdraws without documented medical cause or force majeure forfeits show money.',
  ruleset: 'Unified Rules of MMA'
});

const CURRENCY_SYMBOLS = Object.freeze({ USD: '$', EUR: '€', GBP: '£' });
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DECIMAL_RE = /^\d{1,12}(?:\.\d{1,2})?$/;
const PERCENT_RE = /^\d{1,3}(?:\.\d{1,2})?$/;
const INTEGER_RE = /^\d+$/;

const isBlank = (value) => value === undefined || value === null || String(value).trim() === '';

/** Collapse whitespace in single-line fields so the compiled text is stable. */
function singleLine(value, label) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (!text) throw new Error(`${label} is required.`);
  return text;
}

/** Normalise line endings, trim each line, drop blank lines, keep paragraphs. */
function multiLine(value, label) {
  const text = String(value ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, '').trim())
    .filter((line) => line.length > 0)
    .join('\n');
  if (!text) throw new Error(`${label} is required.`);
  return text;
}

function parseInteger(value, label, min, max) {
  const raw = isBlank(value) ? '' : String(value).trim();
  if (!INTEGER_RE.test(raw)) {
    throw new Error(`${label} must be a whole number between ${min} and ${max}.`);
  }
  const number = Number(raw);
  if (!Number.isSafeInteger(number) || number < min || number > max) {
    throw new Error(`${label} must be a whole number between ${min} and ${max}.`);
  }
  return number;
}

function normalizeCurrency(value) {
  const currency = String(value ?? '').trim().toUpperCase();
  if (!MMA_CURRENCIES.includes(currency)) {
    throw new Error(`Currency must be one of ${MMA_CURRENCIES.join(', ')}.`);
  }
  return currency;
}

/** Non-negative decimal with at most 2 decimals, formatted with commas. */
function formatAmount(value, label) {
  const raw = typeof value === 'number' ? (Number.isFinite(value) ? String(value) : '') : String(value ?? '').trim().replace(/,/g, '');
  if (!DECIMAL_RE.test(raw)) {
    throw new Error(`${label} must be a non-negative amount with at most 2 decimal places.`);
  }
  const [wholeRaw, fracRaw = ''] = raw.split('.');
  const whole = wholeRaw.replace(/^0+(?=\d)/, '');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const cents = (fracRaw + '00').slice(0, 2);
  return `${grouped}.${cents}`;
}

export function formatMmaMoney(value, currency, label = 'Amount') {
  const cur = normalizeCurrency(currency);
  const amount = formatAmount(value, label);
  const symbol = CURRENCY_SYMBOLS[cur];
  return symbol ? `${symbol}${amount} ${cur}` : `${amount} ${cur}`;
}

function formatPercent(value, label) {
  const raw = isBlank(value) ? '' : String(value).trim();
  if (!PERCENT_RE.test(raw)) {
    throw new Error(`${label} must be a number between 0 and 100 with at most 2 decimal places.`);
  }
  const number = Number(raw);
  if (!Number.isFinite(number) || number < 0 || number > 100) {
    throw new Error(`${label} must be a number between 0 and 100 with at most 2 decimal places.`);
  }
  return String(Number(number.toFixed(2)));
}

function normalizeIsoDate(value, label) {
  const text = String(value ?? '').trim();
  const match = ISO_DATE_RE.exec(text);
  if (!match) throw new Error(`${label} must be a valid date (YYYY-MM-DD).`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw new Error(`${label} must be a valid date (YYYY-MM-DD).`);
  }
  return text;
}

/**
 * Compile MMA fight fields into the exact Contract Terms text.
 *
 * Output depends only on the normalised field values: fixed section order,
 * LF line endings, trimmed single-line values, and canonical money/percent
 * formatting. Throws an Error with a readable message when a field is invalid.
 */
export function compileMmaContractTerms(input = {}) {
  const eventName = singleLine(input.eventName, 'Event name');
  const fightDate = normalizeIsoDate(input.fightDate, 'Fight date');
  const location = singleLine(input.location, 'Location');

  const weightClass = singleLine(input.weightClass, 'Weight class');
  const weighInAllowance = singleLine(input.weighInAllowance, 'Weigh-in allowance');

  const rounds = parseInteger(input.rounds, 'Rounds', 1, 12);
  const roundMinutes = parseInteger(input.roundMinutes, 'Minutes per round', 1, 60);
  const titleBout = Boolean(input.titleBout);
  const boutFormat = `${rounds} x ${roundMinutes} min ${titleBout ? 'title rounds' : 'rounds'}`;

  const currency = normalizeCurrency(input.currency);
  const showMoney = formatMmaMoney(input.showMoney, currency, 'Show money');
  const winBonus = formatMmaMoney(input.winBonus, currency, 'Win bonus');

  const preFightMedicals = multiLine(input.preFightMedicals, 'Pre-fight medicals');
  const penalty = formatPercent(input.missedWeightPenaltyPct, 'Missed weight penalty');
  const cancellationClause = multiLine(input.cancellationClause, 'Cancellation / replacement clause');

  const ruleset = singleLine(input.ruleset, 'Ruleset');
  const jurisdiction = singleLine(input.jurisdiction, 'Jurisdiction');

  return [
    'MMA FIGHT CONTRACT',
    '',
    '1. Event',
    `Event name: ${eventName}`,
    `Fight date: ${fightDate}`,
    `Location: ${location}`,
    '',
    '2. Fighters',
    'Fighter A: Party A (creator, identified by creator_party_hash)',
    'Fighter B: Party B (counterparty, identified by counterparty_party_hash)',
    '',
    '3. Weight class and weigh-in',
    `Weight class: ${weightClass}`,
    `Weigh-in allowance: ${weighInAllowance}`,
    '',
    '4. Bout format',
    `Bout format: ${boutFormat}`,
    '',
    '5. Purse and win bonus',
    `Show money: ${showMoney}`,
    `Win bonus: ${winBonus}`,
    `Currency: ${currency}`,
    '',
    '6. Medical, safety, and cancellation',
    'Pre-fight medicals:',
    preFightMedicals,
    '',
    `Missed weight penalty: ${penalty}% of show money.`,
    '',
    'Cancellation / replacement:',
    cancellationClause,
    '',
    '7. Ruleset and jurisdiction',
    `Ruleset: ${ruleset}`,
    `Jurisdiction: ${jurisdiction}`
  ].join('\n');
}
