/**
 * Shared simulation report builder.
 *
 * Reuses the existing 14-category Legal Diff report format
 * (`ptl-legal-review-all-v1`) and appends only the additive SATR simulation
 * blocks: `contract_id`, `module_active`, `satr`, `satr_section`, and the
 * gated `financial_impact` plus its illustrative-model disclaimer. No new
 * report format or tab is introduced.
 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import {
  LEGAL_REVIEW_DISCLAIMER,
  hashReviewReport,
  runLegalReview
} from '../public/js/legal-review.js';
import {
  aggregateSimpleReviews,
  simpleComparisonTemplates
} from '../public/js/ui-mode.js';
import { FINANCIAL_DISCLAIMER } from './satr/financial.mjs';
import { shouldActivate } from './satr/activation.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let libraryPromise = null;

function loadLibrary() {
  if (!libraryPromise) {
    libraryPromise = readFile(path.join(ROOT, 'public', 'js', 'legal-templates.json'), 'utf8').then(
      (raw) => JSON.parse(raw)
    );
  }
  return libraryPromise;
}

function zeroFinancialImpact(contractId) {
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
    disclaimer: FINANCIAL_DISCLAIMER
  };
}

/**
 * Build a deterministic simulation report in the existing aggregate Legal
 * Diff format plus additive SATR / simulation fields.
 *
 * @param {{contract_id: string, contract_text: string,
 *   satr?: {detected?: Array<object>}|null,
 *   financial_impact?: object|null,
 *   baseline_terms?: string}} input
 * @returns {Promise<object>}
 */
export async function buildReport({
  contract_id,
  contract_text,
  satr = null,
  financial_impact = null,
  baseline_terms = 'SATR simulation — illustrative contract text; audit record only.'
} = {}) {
  const library = await loadLibrary();
  const templates = simpleComparisonTemplates(library);
  const results = [];
  for (const template of templates) {
    const result = await runLegalReview({
      baselineTerms: baseline_terms,
      legalText: contract_text,
      template,
      referenceId: template.id,
      referenceVersion: library.version
    });
    results.push({ reference_id: template.id, ...result });
  }
  const aggregate = await aggregateSimpleReviews(library, results);
  const detected = Array.isArray(satr?.detected) ? satr.detected : [];
  const active = Boolean(satr) && shouldActivate(contract_text, detected);
  const reviewReport = aggregate.review_report;

  const report = {
    ...reviewReport,
    contract_id,
    contract_text,
    module_active: active,
    satr: active
      ? {
          module: 'satr',
          red_count: detected.filter((row) => row && row.grade === 'Red').length,
          negotiable_count: detected.filter(
            (row) => row && row.found === true && row.grade === 'Negotiable'
          ).length,
          grades: Object.fromEntries(
            detected
              .filter((row) => row && row.found === true)
              .map((row) => [row.term_id, row.grade])
          ),
          detected
        }
      : null,
    satr_section: active ? reviewReport.social_advertising ?? null : null,
    disclaimer: reviewReport.disclaimer || LEGAL_REVIEW_DISCLAIMER
  };

  // Match the live report path: inactive SATR reports omit financial_impact
  // and its disclaimer entirely; the keys are added only when SATR activates.
  if (active) {
    report.financial_impact =
      financial_impact || reviewReport.financial_impact || zeroFinancialImpact(contract_id);
    report.financial_disclaimer = FINANCIAL_DISCLAIMER;
  }

  // `report_hash` follows the existing canonical-JSON SHA-256 pipeline
  // (`hashReviewReport`): SHA-256 over canonicalJSON(report) with the
  // `report_hash` field omitted. It covers contract_id, contract_text,
  // module_active, satr, satr_section, active financial_impact/disclaimer,
  // and disclaimers.
  const report_hash = await hashReviewReport(report);
  return { ...report, report_hash };
}
