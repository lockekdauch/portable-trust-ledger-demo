/**
 * SATR public surface (Node + browser ESM, zero dependencies).
 */
export {
  AOC_FOOTER,
  AOC_HEADER,
  SATR_DISCLAIMER,
  SATR_TERMS,
  getSatrTerms,
  loadSatrTerms,
  validateSatrTerms
} from './loader.mjs';
export {
  SATR_GRADES,
  SATR_MAX_EXTRACTED_TEXT,
  SATR_NOT_FOUND_NOTE,
  detectTerms,
  normalizeSatrText,
  splitSatrClauseWindows
} from './detect.mjs';
export { matchedActivationPhrases, shouldActivate } from './activation.mjs';
export { attachSocialAdvertising, buildSocialAdvertising } from './report.mjs';
export {
  FINANCIAL_DISCLAIMER,
  FINANCIAL_FACTORS,
  FINANCIAL_MODEL,
  UNQUANTIFIED_TERM_IDS,
  computeFinancialImpact,
  getFinancialModel,
  loadFinancialModel,
  validateFinancialModel
} from './financial.mjs';
