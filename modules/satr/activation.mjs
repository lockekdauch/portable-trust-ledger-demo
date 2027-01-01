/**
 * SATR activation gate.
 *
 * Run only when the agreement text matches at least one activation.any_of
 * phrase AND at least activation.min_terms_found terms are detected. When
 * false the report omits the SATR section entirely.
 */
import { SATR_TERMS } from './loader.mjs';
import { normalizeSatrText } from './detect.mjs';

function activationPhraseMatches(normalizedText, phrase) {
  const needle = normalizeSatrText(phrase);
  if (!needle) return false;
  return normalizedText.includes(needle);
}

/** Activation phrases found in contractText (deduplicated, library order). */
export function matchedActivationPhrases(contractText, termsLibrary = SATR_TERMS) {
  const normalized = normalizeSatrText(contractText);
  const phrases = Array.isArray(termsLibrary?.activation?.any_of)
    ? termsLibrary.activation.any_of
    : [];
  return phrases.filter((phrase) => activationPhraseMatches(normalized, phrase));
}

/**
 * True only when an activation phrase matches and at least min_terms_found
 * detected terms have found === true.
 */
export function shouldActivate(contractText, detected, termsLibrary = SATR_TERMS) {
  const activation = termsLibrary?.activation || {};
  const minTerms = Number.isInteger(activation.min_terms_found)
    ? activation.min_terms_found
    : 1;
  const matchedPhrases = matchedActivationPhrases(contractText, termsLibrary);
  if (!matchedPhrases.length) return false;
  const foundCount = Array.isArray(detected)
    ? detected.filter((row) => row && row.found === true).length
    : 0;
  return foundCount >= minTerms;
}
