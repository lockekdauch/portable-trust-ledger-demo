/**
 * SATR loader/validator.
 *
 * Loads `terms.json` once at module evaluation:
 * - Node: read from disk with `node:fs` (dynamic import keeps this module
 *   importable in the browser).
 * - Browser: fetch the adjacent file (served read-only at
 *   `/modules/satr/terms.json`).
 *
 * The validated library is exported as `SATR_TERMS`; `validateSatrTerms`
 * is also exported for tests and load-time validation.
 */

const IS_NODE =
  typeof process !== 'undefined' && Boolean(process.versions && process.versions.node);
const TERMS_URL = new URL('./terms.json', import.meta.url);

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function validatePhraseList(value, label) {
  if (!Array.isArray(value) || value.length === 0) return `${label} must be a non-empty array.`;
  for (const [index, phrase] of value.entries()) {
    if (!isNonEmptyString(phrase)) return `${label}[${index}] must be a non-empty string.`;
  }
  return '';
}

/**
 * Validate the SATR term library. Returns '' when valid, otherwise a
 * human-readable error string (same convention as validateReferenceLibrary).
 */
export function validateSatrTerms(library) {
  if (!isPlainObject(library)) return 'SATR library must be an object.';
  if (library.module !== 'satr') return 'SATR library module must be "satr".';
  if (!isNonEmptyString(library.version)) return 'SATR library version is required.';
  if (!isNonEmptyString(library.name)) return 'SATR library name is required.';

  const activation = library.activation;
  if (!isPlainObject(activation)) return 'SATR activation must be an object.';
  const activationError = validatePhraseList(activation.any_of, 'activation.any_of');
  if (activationError) return activationError;
  if (!Number.isInteger(activation.min_terms_found) || activation.min_terms_found < 1) {
    return 'activation.min_terms_found must be a positive integer.';
  }

  if (!Array.isArray(library.terms) || library.terms.length === 0) {
    return 'SATR library has no terms.';
  }

  const seen = new Set();
  for (const [index, term] of library.terms.entries()) {
    const label = `terms[${index}]`;
    if (!isPlainObject(term)) return `${label} must be an object.`;
    if (!isNonEmptyString(term.id)) return `${label}.id is required.`;
    if (seen.has(term.id)) return `Duplicate SATR term id "${term.id}".`;
    seen.add(term.id);
    for (const field of [
      'name',
      'plain_language',
      'standard',
      'negotiable',
      'red_flag',
      'favors',
      'counter'
    ]) {
      if (!isNonEmptyString(term[field])) return `${label}.${field} is required.`;
    }
    if (!Number.isInteger(term.severity) || term.severity < 1 || term.severity > 3) {
      return `${label}.severity must be an integer from 1 to 3.`;
    }
    for (const field of ['triggers', 'red_triggers']) {
      const error = validatePhraseList(term[field], `${label}.${field}`);
      if (error) return error;
    }
    if (term.standard_triggers !== undefined) {
      const error = validatePhraseList(term.standard_triggers, `${label}.standard_triggers`);
      if (error) return error;
    }
    for (const field of ['mitigable_red_triggers', 'mitigation_triggers']) {
      if (term[field] !== undefined) {
        const error = validatePhraseList(term[field], `${label}.${field}`);
        if (error) return error;
      }
    }
    if (term.mitigation_max_days !== undefined) {
      if (typeof term.mitigation_max_days !== 'number' || !(term.mitigation_max_days > 0)) {
        return `${label}.mitigation_max_days must be a positive number.`;
      }
    }
    if (term.red_requires_duration !== undefined && typeof term.red_requires_duration !== 'boolean') {
      return `${label}.red_requires_duration must be a boolean.`;
    }
  }
  return '';
}

/**
 * Load and validate a SATR library from a raw JSON string or an object.
 * Throws when validation fails.
 */
export function loadSatrTerms(source) {
  let raw = source;
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw);
    } catch (err) {
      throw new Error(`SATR terms.json is not valid JSON: ${err.message}`);
    }
  }
  const error = validateSatrTerms(raw);
  if (error) throw new Error(`Invalid SATR terms.json: ${error}`);
  return raw;
}

async function readRawTerms() {
  if (IS_NODE) {
    const [{ readFileSync }, { fileURLToPath }] = await Promise.all([
      import('node:fs'),
      import('node:url')
    ]);
    return readFileSync(fileURLToPath(TERMS_URL), 'utf8');
  }
  const response = await fetch(TERMS_URL);
  if (!response.ok) {
    throw new Error(`Could not load SATR terms.json (HTTP ${response.status}).`);
  }
  return response.text();
}

export const SATR_TERMS = Object.freeze(loadSatrTerms(await readRawTerms()));

export function getSatrTerms() {
  return SATR_TERMS;
}

export const SATR_DISCLAIMER = 'Screening aid only — not legal advice.';

export const AOC_HEADER =
  'This review applies the Architecture of Care to the whole agreement. AOC holds that extraction — shifting risk onto the party least able to carry it, or hiding asymmetry in clauses that outlast the deal — lowers coherence. PTL is the evidence layer: it makes those terms visible, grades them, and suggests counter-positions. Screening aid, not legal advice.';

export const AOC_FOOTER =
  'PTL is an Architecture of Care tool. It reviews whole contracts for extraction and produces a timestamped evidence record. Self-reported or model-derived findings are illustrative; not legal advice.';
