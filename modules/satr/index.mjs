/**
 * SATR public surface (Node + browser ESM, zero dependencies).
 */
export {
  SATR_TERMS,
  SATR_DISCLAIMER,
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
