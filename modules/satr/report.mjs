/**
 * SATR report integration helpers.
 *
 * `buildSocialAdvertising(contractText)` returns null when SATR is inactive
 * (so no keys are added), otherwise the deterministic rows. The disclaimer
 * is kept beside the section because the existing `disclaimer` field stays
 * the exact structural-comparison disclaimer.
 */
import { SATR_DISCLAIMER, getSatrTerms } from './loader.mjs';
import { detectTerms } from './detect.mjs';
import { shouldActivate } from './activation.mjs';

export { SATR_DISCLAIMER };

/**
 * Detect, grade and gate SATR. Returns null when inactive, else
 * `{ rows, disclaimer }`.
 */
export function buildSocialAdvertising(contractText) {
  const library = getSatrTerms();
  const rows = detectTerms(contractText, library);
  if (!shouldActivate(contractText, rows, library)) return null;
  return { rows, disclaimer: SATR_DISCLAIMER };
}

/**
 * Return the report unchanged when SATR is inactive. When active, append
 * `social_advertising` (one row per term) and `social_advertising_disclaimer`
 * after the existing fields. Existing fields are never mutated.
 */
export function attachSocialAdvertising(reviewReport, contractText) {
  const section = buildSocialAdvertising(contractText);
  if (!section) return reviewReport;
  return {
    ...reviewReport,
    social_advertising: section.rows,
    social_advertising_disclaimer: section.disclaimer
  };
}
