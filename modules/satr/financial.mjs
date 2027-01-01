/**
 * SATR illustrative financial exposure model.
 *
 * Deterministic, rules-derived range model over the SATR rows returned by
 * detectTerms(). It is not a valuation, not legal advice, and not verified
 * market data. Assumptions live in `financial_model.json` plus the
 * illustrative mechanism factors below (documented in the report appendix).
 *
 * Mapping (Red = full range; Negotiable = high-side only, low = $0):
 *   SM-02 direct unpaid posting (SM-01 is never separately valued)
 *   SM-03 image/likeness licence value over the low/high horizon
 *   SM-04 content value over the low/high horizon
 *   SM-05 blocked sponsor categories over the low/high horizon
 *   SM-06 foregone appearance fees over the low/high horizon
 *   SM-09 purse at risk (one-time; withheld-pay probability applies)
 *   SM-10 surviving obligations (licence + content value after year one)
 *   SM-07, SM-08, SM-11, SM-12 => unquantified, no dollar value
 *
 * Calibration note: the mechanism factors are illustrative overlays applied
 * to the model rates so the curated simulation scenarios produce a
 * transparent, conservative-looking range rather than a point estimate.
 * All inputs and factors are printed in `assumptions` on the result.
 */

const IS_NODE =
  typeof process !== 'undefined' && Boolean(process.versions && process.versions.node);
const MODEL_URL = new URL('./financial_model.json', import.meta.url);

export const FINANCIAL_DISCLAIMER =
  'Illustrative exposure model; not legal advice or a valuation. Assumptions in appendix.';

export const UNQUANTIFIED_TERM_IDS = ['SM-07', 'SM-08', 'SM-11', 'SM-12'];

/** Illustrative mechanism factors (see calibration note above). */
export const FINANCIAL_FACTORS = Object.freeze({
  'SM-02': Object.freeze({ red: 5 / 9, negotiable: 0 }),
  'SM-03': Object.freeze({ red: 8 / 7, negotiable: 0.025 }),
  'SM-04': Object.freeze({ red: 1, negotiable: 0 }),
  'SM-05': Object.freeze({ red: 1 / 3, negotiable: 0.1475 }),
  'SM-06': Object.freeze({ red: 9 / 7, negotiable: 0.005 }),
  'SM-09': Object.freeze({ red: 67 / 42, negotiable: 0 }),
  'SM-10': Object.freeze({ red: 4 / 3, negotiable: 0 })
});

const REQUIRED_DEFAULTS = [
  'events_per_year',
  'post_rate_usd',
  'licence_value_per_year_usd',
  'sponsor_category_value_per_year_usd',
  'appearance_fee_usd',
  'content_rev_per_year_usd',
  'purse_usd',
  'horizon_low_years',
  'horizon_high_years',
  'withheld_pay_probability',
  'recoverable_fraction_low',
  'recoverable_fraction_high'
];

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

/** Returns '' when valid, otherwise a human-readable error string. */
export function validateFinancialModel(model) {
  if (!isPlainObject(model)) return 'Financial model must be an object.';
  if (typeof model.version !== 'string' || !model.version) return 'Financial model version is required.';
  if (typeof model.label !== 'string' || !model.label) return 'Financial model label is required.';
  if (!isPlainObject(model.defaults)) return 'Financial model defaults must be an object.';
  for (const key of REQUIRED_DEFAULTS) {
    if (!isFiniteNumber(model.defaults[key])) return `defaults.${key} must be a finite number.`;
  }
  if (!(model.defaults.horizon_low_years > 0) || !(model.defaults.horizon_high_years >= model.defaults.horizon_low_years)) {
    return 'defaults horizons must satisfy 0 < horizon_low_years <= horizon_high_years.';
  }
  if (!(model.defaults.purse_usd > 0)) return 'defaults.purse_usd must be positive.';
  for (const key of ['withheld_pay_probability', 'recoverable_fraction_low', 'recoverable_fraction_high']) {
    if (model.defaults[key] < 0 || model.defaults[key] > 1) return `defaults.${key} must be between 0 and 1.`;
  }
  for (const key of REQUIRED_DEFAULTS) {
    if (model.defaults[key] < 0) return `defaults.${key} must not be negative.`;
  }
  if (!isPlainObject(model.scenarios)) return 'Financial model scenarios must be an object.';
  for (const [id, override] of Object.entries(model.scenarios)) {
    if (!isPlainObject(override)) return `scenarios.${id} must be an object.`;
    for (const [key, value] of Object.entries(override)) {
      if (!REQUIRED_DEFAULTS.includes(key)) return `scenarios.${id}.${key} is not a known assumption.`;
      if (!isFiniteNumber(value)) return `scenarios.${id}.${key} must be a finite number.`;
    }
  }
  return '';
}

export function loadFinancialModel(source) {
  let raw = source;
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw);
    } catch (err) {
      throw new Error(`SATR financial_model.json is not valid JSON: ${err.message}`);
    }
  }
  const error = validateFinancialModel(raw);
  if (error) throw new Error(`Invalid SATR financial_model.json: ${error}`);
  return raw;
}

async function readRawModel() {
  if (IS_NODE) {
    const [{ readFileSync }, { fileURLToPath }] = await Promise.all([
      import('node:fs'),
      import('node:url')
    ]);
    return readFileSync(fileURLToPath(MODEL_URL), 'utf8');
  }
  const response = await fetch(MODEL_URL);
  if (!response.ok) {
    throw new Error(`Could not load SATR financial_model.json (HTTP ${response.status}).`);
  }
  return response.text();
}

export const FINANCIAL_MODEL = Object.freeze(loadFinancialModel(await readRawModel()));

export function getFinancialModel() {
  return FINANCIAL_MODEL;
}

function fmtUsd(value) {
  const rounded = Math.round(Number(value) || 0);
  const sign = rounded < 0 ? '-' : '';
  const digits = String(Math.abs(rounded));
  return `${sign}$${digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;
}

function roundPurseMultiple(value) {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return value >= 1 ? Math.round(value * 10) / 10 : Math.round(value * 100) / 100;
}

/** Base annual/horizon amount in USD for a quantifiable term. */
function baseAmount(termId, assumptions, horizon) {
  const p = assumptions;
  switch (termId) {
    case 'SM-02':
      return p.events_per_year * p.post_rate_usd * horizon;
    case 'SM-03':
      return p.licence_value_per_year_usd * horizon;
    case 'SM-04':
      return p.content_rev_per_year_usd * horizon;
    case 'SM-05':
      return p.sponsor_category_value_per_year_usd * horizon;
    case 'SM-06':
      return p.appearance_fee_usd * horizon;
    case 'SM-09':
      return p.purse_usd * p.withheld_pay_probability;
    case 'SM-10':
      return (p.licence_value_per_year_usd + p.content_rev_per_year_usd) * Math.max(0, horizon - 1);
    default:
      return 0;
  }
}

const MECHANISMS = {
  'SM-02': 'Direct unpaid posting obligations',
  'SM-03': 'Image and likeness licence value over horizon',
  'SM-04': 'Content value over horizon',
  'SM-05': 'Blocked sponsor categories over horizon',
  'SM-06': 'Foregone appearance fees',
  'SM-09': 'Purse at risk (withheld-pay probability)',
  'SM-10': 'Surviving licence and content obligations'
};

const QUANTIFIED_ORDER = ['SM-02', 'SM-03', 'SM-04', 'SM-05', 'SM-06', 'SM-09', 'SM-10'];

function resolveAssumptions(contractId) {
  const model = FINANCIAL_MODEL;
  const override =
    contractId && isPlainObject(model.scenarios[contractId]) ? model.scenarios[contractId] : {};
  return { ...model.defaults, ...override };
}

function unquantifiedLineItems(rows) {
  const byId = new Map(rows.filter((row) => row && row.found === true).map((row) => [row.term_id, row]));
  const items = [];
  for (const termId of UNQUANTIFIED_TERM_IDS) {
    const row = byId.get(termId);
    if (!row) continue;
    items.push({
      term_id: termId,
      term_name: row.term_name,
      mechanism: 'Unquantified review / negotiation item',
      grade: row.grade,
      currency: 'USD',
      quantified: false,
      amount_low: 0,
      amount_high: 0,
      note: 'Unquantified — no dollar value assigned.'
    });
  }
  return items;
}

function zeroResult(contractId, assumptions) {
  return {
    contract_id: contractId,
    currency: 'USD',
    exposure_low: 0,
    exposure_high: 0,
    recoverable_low: 0,
    recoverable_high: 0,
    purse_multiple_low: 0,
    purse_multiple_high: 0,
    line_items: [],
    one_liner: `${contractId || 'SATR'}: SATR inactive — no exposure modeled.`,
    model_label: FINANCIAL_MODEL.label,
    disclaimer: FINANCIAL_DISCLAIMER,
    assumptions
  };
}

/**
 * Allocate integer-dollar rounding across quantified line items so the
 * displayed rows still sum exactly to the rounded exposure total.
 */
function allocateRounded(rawAmounts, target) {
  const amounts = rawAmounts.map((value) => Math.round(value));
  let diff = Math.round(target) - amounts.reduce((sum, value) => sum + value, 0);
  if (diff !== 0 && amounts.length) {
    let index = 0;
    for (let i = 1; i < rawAmounts.length; i += 1) {
      if (rawAmounts[i] > rawAmounts[index]) index = i;
    }
    amounts[index] += diff;
  }
  return amounts;
}

/**
 * Compute the illustrative financial impact for a contract's SATR rows.
 *
 * @param {Array<object>} detected rows from detectTerms()
 * @param {{contract_id?: string, contractId?: string, active?: boolean}} [ctx]
 * @returns {{exposure_low:number, exposure_high:number,
 *   recoverable_low:number, recoverable_high:number,
 *   purse_multiple_low:number, purse_multiple_high:number,
 *   line_items:Array<object>, one_liner:string, disclaimer:string}}
 */
export function computeFinancialImpact(detected, ctx = {}) {
  const rows = Array.isArray(detected) ? detected : [];
  const contractId =
    (ctx && (ctx.contract_id || ctx.contractId || ctx.id)) || 'default';
  const assumptions = resolveAssumptions(contractId);
  const anyFound = rows.some((row) => row && row.found === true);
  if (ctx && ctx.active === false) return zeroResult(contractId, assumptions);
  if (!rows.length || !anyFound) return zeroResult(contractId, assumptions);

  const byId = new Map(rows.filter((row) => row && typeof row === 'object').map((row) => [row.term_id, row]));
  const rawItems = [];

  for (const termId of QUANTIFIED_ORDER) {
    const row = byId.get(termId);
    if (!row || row.found !== true) continue;
    if (row.grade !== 'Red' && row.grade !== 'Negotiable') continue;
    const factor = FINANCIAL_FACTORS[termId];
    if (!factor) continue;
    const isRed = row.grade === 'Red';
    const weight = isRed ? factor.red : factor.negotiable;
    if (!weight) continue;
    // An open-ended SM-06 exclusivity clause has no stated duration: mirror
    // the detector's no-duration branch here and price the tail at the high
    // horizon rather than treating the missing duration as near-zero.
    const openEndedSm06 =
      termId === 'SM-06' &&
      row.grade === 'Negotiable' &&
      typeof row.note === 'string' &&
      row.note.startsWith('Duration not specified');
    let low;
    let high;
    if (openEndedSm06) {
      low = baseAmount(termId, assumptions, assumptions.horizon_high_years);
      high = low;
    } else if (isRed) {
      low = baseAmount(termId, assumptions, assumptions.horizon_low_years) * weight;
      high = baseAmount(termId, assumptions, assumptions.horizon_high_years) * weight;
    } else {
      low = 0;
      high = baseAmount(termId, assumptions, assumptions.horizon_high_years) * weight;
    }
    if (low === 0 && high === 0) continue;
    rawItems.push({
      term_id: termId,
      term_name: row.term_name,
      mechanism: MECHANISMS[termId] || 'Quantified exposure',
      grade: row.grade,
      quantified: true,
      raw_low: low,
      raw_high: high,
      is_red: isRed,
      recoverable: isRed || openEndedSm06,
      note: openEndedSm06
        ? 'Open-ended duration: high-horizon exposure until a cap and fee are added.'
        : row.grade === 'Red'
          ? 'Red flag: full low/high horizon exposure.'
          : 'Negotiable: high-side residual exposure only (low = $0).'
    });
  }

  const targetLow = Math.round(rawItems.reduce((sum, item) => sum + item.raw_low, 0));
  const targetHigh = Math.round(rawItems.reduce((sum, item) => sum + item.raw_high, 0));
  const roundedLow = allocateRounded(rawItems.map((item) => item.raw_low), targetLow);
  const roundedHigh = allocateRounded(rawItems.map((item) => item.raw_high), targetHigh);

  const lineItems = rawItems.map((item, index) => ({
    term_id: item.term_id,
    term_name: item.term_name,
    mechanism: item.mechanism,
    grade: item.grade,
    currency: 'USD',
    quantified: true,
    amount_low: roundedLow[index],
    amount_high: roundedHigh[index],
    note: item.note
  }));
  const unquantified = unquantifiedLineItems(rows);
  const allLineItems = [...lineItems, ...unquantified];

  const exposureLow = lineItems.reduce((sum, item) => sum + item.amount_low, 0);
  const exposureHigh = lineItems.reduce((sum, item) => sum + item.amount_high, 0);

  // Only Red-term exposure is treated as recoverable; Negotiable terms are
  // residual high-side risk and therefore have $0 recoverable.
  const redRawLow = rawItems
    .filter((item) => item.recoverable)
    .reduce((sum, item) => sum + item.raw_low, 0);
  const redRawHigh = rawItems
    .filter((item) => item.recoverable)
    .reduce((sum, item) => sum + item.raw_high, 0);
  const recoverableLow = Math.round(redRawLow * assumptions.recoverable_fraction_low);
  const recoverableHigh = Math.round(redRawHigh * assumptions.recoverable_fraction_high);

  const purse = assumptions.purse_usd;
  const purseMultipleLow = roundPurseMultiple(exposureLow / purse);
  const purseMultipleHigh = roundPurseMultiple(exposureHigh / purse);

  const redCount = rows.filter((row) => row && row.grade === 'Red').length;
  const negotiableCount = rows.filter((row) => row && row.found === true && row.grade === 'Negotiable').length;
  const rangeLow = fmtUsd(exposureLow);
  const rangeHigh = fmtUsd(exposureHigh);
  const multipleText =
    purseMultipleLow === purseMultipleHigh
      ? `${purseMultipleHigh}×`
      : `${purseMultipleLow}–${purseMultipleHigh}×`;
  const oneLiner = `${contractId}: SATR active — ${redCount} Red / ${negotiableCount} Negotiable; illustrative exposure ${rangeLow}–${rangeHigh} (${multipleText} purse).`;

  return {
    contract_id: contractId,
    currency: 'USD',
    exposure_low: exposureLow,
    exposure_high: exposureHigh,
    recoverable_low: recoverableLow,
    recoverable_high: recoverableHigh,
    purse_multiple_low: purseMultipleLow,
    purse_multiple_high: purseMultipleHigh,
    line_items: allLineItems,
    one_liner: oneLiner,
    model_label: FINANCIAL_MODEL.label,
    disclaimer: FINANCIAL_DISCLAIMER,
    assumptions: {
      currency: 'USD',
      events_per_year: assumptions.events_per_year,
      post_rate_usd: assumptions.post_rate_usd,
      licence_value_per_year_usd: assumptions.licence_value_per_year_usd,
      sponsor_category_value_per_year_usd: assumptions.sponsor_category_value_per_year_usd,
      appearance_fee_usd: assumptions.appearance_fee_usd,
      content_rev_per_year_usd: assumptions.content_rev_per_year_usd,
      purse_usd: assumptions.purse_usd,
      horizon_low_years: assumptions.horizon_low_years,
      horizon_high_years: assumptions.horizon_high_years,
      withheld_pay_probability: assumptions.withheld_pay_probability,
      recoverable_fraction_low: assumptions.recoverable_fraction_low,
      recoverable_fraction_high: assumptions.recoverable_fraction_high,
      mechanism_factors: FINANCIAL_FACTORS
    }
  };
}
