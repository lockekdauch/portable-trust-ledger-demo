/**
 * SATR report integration helpers.
 *
 * `buildSocialAdvertising(contractText)` returns null when SATR is inactive
 * (so no keys are added), otherwise the deterministic rows. When active,
 * `attachSocialAdvertising` also appends the illustrative `financial_impact`
 * block and its disclaimer; when inactive the report is returned unchanged.
 */
import { AOC_FOOTER, AOC_HEADER, SATR_DISCLAIMER, getSatrTerms } from './loader.mjs';
import { detectTerms } from './detect.mjs';
import { shouldActivate } from './activation.mjs';
import { FINANCIAL_DISCLAIMER, computeFinancialImpact } from './financial.mjs';

export { AOC_FOOTER, AOC_HEADER, SATR_DISCLAIMER, FINANCIAL_DISCLAIMER };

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
 * `social_advertising` (one row per term), `social_advertising_disclaimer`,
 * and `financial_impact` (with its own illustrative-model disclaimer) after
 * the existing fields. Existing fields are never mutated.
 */
export function attachSocialAdvertising(reviewReport, contractText, context = {}) {
  const section = buildSocialAdvertising(contractText);
  if (!section) return reviewReport;
  return {
    ...reviewReport,
    social_advertising: section.rows,
    social_advertising_disclaimer: section.disclaimer,
    financial_impact: computeFinancialImpact(section.rows, context)
  };
}
