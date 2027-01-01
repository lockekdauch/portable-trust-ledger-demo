/**
 * Simple / Advanced UI mode helpers (v0.2 Step 4).
 *
 * Pure functions only: localStorage-backed mode persistence, tab visibility,
 * Simple-mode "compare against all 14 reference categories" aggregation, and
 * the Simple-mode default that redline suggestions are rejected.
 *
 * Simple mode does not weaken any Legal Diff guarantee: every aggregate report
 * still carries the required disclaimer, the 20-flag cap / TRUNCATED marker,
 * deterministic flag ordering, and the baseline_hash → review_report_hash →
 * final_stamped_hash chain.
 */
import {
  FINAL_STAMP_DISCLAIMER,
  LEGAL_REVIEW_DISCLAIMER,
  MAX_FLAGS,
  REFERENCE_VERSION,
  buildRedlineDraft,
  compareFlags,
  hashReviewReport,
  isFlagOnlyTemplate,
  sanitizeFlag
} from './legal-review.js';
import { AOC_FOOTER, AOC_HEADER, SATR_DISCLAIMER } from '../../modules/satr/report.mjs';

export const UI_MODE_STORAGE_KEY = 'ptl_mma_ui_mode';
export const UI_MODES = ['simple', 'advanced'];
export const DEFAULT_UI_MODE = 'simple';

export const SIMPLE_REVIEWS_KEY = 'ptl_simple_reviews_v1';
export const SIMPLE_REVIEW_FORMAT = 'ptl-simple-review-v1';
export const SIMPLE_REFERENCE_SCOPE = 'all_reference_categories';
export const SIMPLE_AGGREGATE_FORMAT = 'ptl-legal-review-all-v1';
export const SIMPLE_STAMPED_BADGE = 'Reviewed ✓ · Stamped ✓';
export const SIMPLE_UNSTAMPED_BADGE = 'Reviewed ✓ · Not stamped';

/** Simple mode never accepts redline suggestions into the Final Stamp. */
export const SIMPLE_REDLINE_ACCEPTED = false;

export const SIMPLE_TAB_ORDER = ['legal', 'bouts'];
export const ADVANCED_TAB_ORDER = ['simple', 'bouts', 'verify', 'why', 'pilot', 'legal', 'developer'];

/**
 * Advanced-only "Simulated Results" tab. It is rendered dynamically by app.js
 * so the static nav keeps its original seven tab buttons, and
 * visibleTabsForMode('advanced') / ADVANCED_TAB_ORDER stay unchanged.
 */
export const SIMULATED_RESULTS_TAB = 'sim';

const SIMPLE_TAB_LABELS = {
  legal: 'Review Contract',
  bouts: 'My Bouts'
};

const ADVANCED_TAB_LABELS = {
  simple: 'Create Contract',
  bouts: 'My Bouts',
  verify: 'Verify',
  why: 'Why PTL',
  pilot: 'Pilot Study',
  legal: 'Legal Diff',
  sim: 'Simulated Results',
  developer: 'Developer Tools'
};

/** Unknown values fall back to the safe default: Simple mode. */
export function normalizeUiMode(value) {
  return String(value ?? '').trim().toLowerCase() === 'advanced' ? 'advanced' : 'simple';
}

export function parseStoredUiMode(raw) {
  if (raw === null || raw === undefined) return DEFAULT_UI_MODE;
  let text = String(raw).trim();
  if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'"))) {
    text = text.slice(1, -1).trim();
  }
  return text.toLowerCase() === 'advanced' ? 'advanced' : 'simple';
}

export function readStoredUiMode(storage) {
  try {
    return parseStoredUiMode(storage?.getItem(UI_MODE_STORAGE_KEY));
  } catch {
    return DEFAULT_UI_MODE;
  }
}

export function writeStoredUiMode(storage, mode) {
  const normalized = normalizeUiMode(mode);
  try {
    storage?.setItem(UI_MODE_STORAGE_KEY, normalized);
  } catch {
    /* Storage can be unavailable (private mode/quota); the in-memory mode still applies. */
  }
  return normalized;
}

export function visibleTabsForMode(mode) {
  return normalizeUiMode(mode) === 'advanced' ? [...ADVANCED_TAB_ORDER] : [...SIMPLE_TAB_ORDER];
}

/**
 * Tabs actually rendered in the app. Advanced mode adds the dynamically
 * injected Simulated Results tab just before Developer Tools; Simple mode is
 * unchanged and never exposes it.
 */
export function appTabsForMode(mode) {
  const tabs = visibleTabsForMode(mode);
  if (normalizeUiMode(mode) !== 'advanced') return tabs;
  const developerIndex = tabs.indexOf('developer');
  tabs.splice(developerIndex === -1 ? tabs.length : developerIndex, 0, SIMULATED_RESULTS_TAB);
  return tabs;
}

export function tabLabelForMode(tab, mode) {
  const labels = normalizeUiMode(mode) === 'advanced' ? ADVANCED_TAB_LABELS : SIMPLE_TAB_LABELS;
  return labels[tab] || tab;
}

/**
 * Redline acceptance is always rejected in Simple mode, regardless of any
 * stale checkbox state. Advanced mode keeps the v0.2 toggle behaviour.
 */
export function redlineAcceptedForMode(mode, toggleValue) {
  return normalizeUiMode(mode) === 'advanced' && toggleValue === true;
}

/** The 14 categories with reference language (flag-only categories are excluded). */
export function simpleComparisonTemplates(library) {
  const templates = Array.isArray(library?.templates) ? library.templates : [];
  return templates.filter((template) => template && typeof template.id === 'string' && !isFlagOnlyTemplate(template));
}

function suppressedFromTruncated(flag) {
  const match = /^(\d+)\s+additional flags suppressed/i.exec(String(flag?.summary || ''));
  const count = match ? Number(match[1]) : 1;
  return Number.isFinite(count) && count > 0 ? count : 1;
}

/**
 * Combine the 14 per-category heuristic reports into one deterministic Simple
 * report. The aggregate keeps every reference's provenance on each flag,
 * de-duplicates flag IDs with a reference prefix, applies the global 20-flag
 * cap (appending TRUNCATED when anything is suppressed), and hashes the exact
 * combined report for the review_report_hash link in the stamp chain.
 *
 * @param {object} library - legal-templates.json contents
 * @param {Array<{reference_id?: string, review_report: object, report_hash?: string}>} results
 * @returns {Promise<{review_report: object, report_hash: string}>}
 */
export async function aggregateSimpleReviews(library, results = []) {
  const templates = simpleComparisonTemplates(library);
  if (!templates.length) throw new Error('Reference library has no comparable categories.');

  const byReference = new Map();
  for (const entry of Array.isArray(results) ? results : []) {
    const report = entry?.review_report || entry;
    const referenceId = String(entry?.reference_id || report?.reference_id || '').trim();
    if (!referenceId) continue;
    if (!byReference.has(referenceId)) {
      byReference.set(referenceId, {
        report,
        report_hash: typeof entry?.report_hash === 'string' && /^[0-9a-f]{64}$/.test(entry.report_hash) ? entry.report_hash : null
      });
    }
  }

  const rawFlags = [];
  const categories = [];
  let categorySuppressed = 0;

  for (const template of templates) {
    const found = byReference.get(template.id);
    if (!found || !found.report) {
      throw new Error(`Simple review is missing reference category "${template.id}".`);
    }
    const categoryFlags = Array.isArray(found.report.flags) ? found.report.flags : [];
    let suppressedHere = 0;
    let realHere = 0;

    for (const flag of categoryFlags) {
      if (!flag || typeof flag !== 'object') continue;
      if (flag.id === 'TRUNCATED') {
        suppressedHere += suppressedFromTruncated(flag);
        continue;
      }
      if (flag.id === 'ESCALATION_MULTI_MAJOR') continue;
      const normalized = sanitizeFlag({
        ...flag,
        id: `${template.id}:${flag.id}`,
        reference_id: template.id,
        reference_category: template.category
      });
      if (!normalized) continue;
      rawFlags.push(normalized);
      realHere += 1;
    }

    categorySuppressed += suppressedHere;
    categories.push({
      reference_id: template.id,
      reference_category: template.category,
      flag_count: realHere + suppressedHere,
      suppressed: suppressedHere,
      escalation_required: found.report.escalation_required === true,
      report_hash: found.report_hash || (await hashReviewReport(found.report))
    });
  }

  const majorCount = rawFlags.filter((flag) => flag.severity === 'major').length;
  if (majorCount >= 2) {
    rawFlags.push({
      id: 'ESCALATION_MULTI_MAJOR',
      severity: 'major',
      party_impact: 'mutual',
      clause_ref: 'General',
      contract_excerpt: '',
      reference_excerpt: '',
      summary: `${majorCount} major deviations from reference language detected across ${templates.length} categories; attorney review is recommended.`.slice(0, 200),
      asymmetry_flag: true,
      escalation_recommended: true
    });
  }

  rawFlags.sort(compareFlags);

  let flags;
  if (rawFlags.length <= MAX_FLAGS && categorySuppressed === 0) {
    flags = rawFlags;
  } else {
    const keepCount = Math.min(rawFlags.length, MAX_FLAGS - 1);
    const kept = rawFlags.slice(0, keepCount);
    const suppressed = categorySuppressed + Math.max(0, rawFlags.length - keepCount);
    kept.push({
      id: 'TRUNCATED',
      severity: 'minor',
      party_impact: 'mutual',
      clause_ref: 'General',
      contract_excerpt: '',
      reference_excerpt: '',
      summary: `${suppressed} additional flags suppressed; see full report`,
      asymmetry_flag: false,
      escalation_recommended: false
    });
    flags = kept;
  }

  const review_report = {
    format: SIMPLE_AGGREGATE_FORMAT,
    scope: SIMPLE_REFERENCE_SCOPE,
    reference_id: SIMPLE_REFERENCE_SCOPE,
    reference_version: library?.version || REFERENCE_VERSION,
    compared_reference_ids: templates.map((template) => template.id),
    categories,
    flags,
    redline_draft: buildRedlineDraft(flags),
    escalation_required: flags.some((flag) => flag.escalation_recommended),
    disclaimer: LEGAL_REVIEW_DISCLAIMER
  };

  // SATR is computed per category from the same contract text. Carry the
  // gated section into the aggregate report once (inactive => no new keys).
  const satrSource = (Array.isArray(results) ? results : []).find((entry) => {
    const report = entry?.review_report || entry;
    return report && Array.isArray(report.social_advertising) && report.social_advertising.length > 0;
  });
  if (satrSource) {
    const report = satrSource.review_report || satrSource;
    review_report.social_advertising = report.social_advertising;
    review_report.social_advertising_disclaimer =
      typeof report.social_advertising_disclaimer === 'string' && report.social_advertising_disclaimer
        ? report.social_advertising_disclaimer
        : SATR_DISCLAIMER;
    const financialSource = (Array.isArray(results) ? results : []).find((entry) => {
      const candidate = entry?.review_report || entry;
      return candidate && candidate.financial_impact && typeof candidate.financial_impact === 'object';
    });
    if (financialSource) {
      review_report.financial_impact = (financialSource.review_report || financialSource).financial_impact;
    }
  }

  const report_hash = await hashReviewReport(review_report);
  return { review_report, report_hash };
}

/* -------------------------------------------------------------------------- */
/* Simple review history (localStorage)                                        */
/* -------------------------------------------------------------------------- */

/**
 * Parse the additive `ptl_simple_reviews_v1` store. Malformed entries are
 * dropped; existing bouts in `ptl_mma_bouts_v1` are never touched.
 */
export function parseStoredSimpleReviews(raw) {
  if (raw === null || raw === undefined || raw === '') return [];
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    const list = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.reviews)
        ? parsed.reviews
        : [];
    return list
      .filter(
        (item) =>
          item &&
          typeof item === 'object' &&
          typeof item.id === 'string' &&
          item.id &&
          item.review_report &&
          typeof item.review_report === 'object' &&
          typeof item.report_hash === 'string'
      )
      .slice(0, 50);
  } catch {
    return [];
  }
}

export function serializeSimpleReviews(reviews) {
  return JSON.stringify({
    format: SIMPLE_REVIEW_FORMAT,
    reviews: Array.isArray(reviews) ? reviews : []
  });
}

/** Insert or replace one Simple review, newest first, capped at 50 entries. */
export function upsertSimpleReview(reviews, record) {
  if (!record || typeof record !== 'object' || typeof record.id !== 'string' || !record.id) {
    throw new Error('Simple review record requires an id.');
  }
  const list = Array.isArray(reviews) ? reviews.slice() : [];
  const index = list.findIndex((item) => item && item.id === record.id);
  const updatedAt = record.updated_at || new Date().toISOString();
  const copy = { ...record, updated_at: updatedAt };
  if (index >= 0) {
    copy.created_at = list[index].created_at || copy.created_at || updatedAt;
    list[index] = copy;
  } else {
    copy.created_at = copy.created_at || updatedAt;
    list.unshift(copy);
  }
  return list
    .filter((item) => item && typeof item === 'object')
    .sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')))
    .slice(0, 50);
}

export function simpleReviewTitle(text, filename) {
  const name = String(filename || '').trim();
  if (name) return name.slice(0, 120);
  const line =
    String(text || '')
      .split(/\r?\n/)
      .map((part) => part.trim())
      .find(Boolean) || 'Contract review';
  return line.length > 72 ? `${line.slice(0, 69)}…` : line;
}

export function simpleReviewBadge(record) {
  return record?.stamped?.bundle ? SIMPLE_STAMPED_BADGE : SIMPLE_UNSTAMPED_BADGE;
}

/* -------------------------------------------------------------------------- */
/* Minimal zero-dependency PDF report for Simple export bundles                */
/* -------------------------------------------------------------------------- */

const PDF_ASCII_MAP = {
  '\u2014': '-',
  '\u2013': '-',
  '\u00d7': 'x',
  '\u00f7': '/',
  '\u2192': '->',
  '\u2713': '[ok]',
  '\u201c': '"',
  '\u201d': '"',
  '\u2018': "'",
  '\u2019': "'",
  '\u00b7': '-',
  '\u2026': '...',
  '\u00a0': ' '
};

function pdfAscii(value) {
  return String(value ?? '')
    .split('')
    .map((char) => {
      if (PDF_ASCII_MAP[char]) return PDF_ASCII_MAP[char];
      const code = char.charCodeAt(0);
      return code >= 0x20 && code <= 0x7e ? char : '?';
    })
    .join('');
}

function pdfEscape(value) {
  return pdfAscii(value).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function wrapPdfText(text, width = 92) {
  const lines = [];
  for (const paragraph of pdfAscii(text).split(/\r?\n/)) {
    if (!paragraph.trim()) {
      lines.push('');
      continue;
    }
    let current = '';
    for (const word of paragraph.split(/\s+/)) {
      if (!word) continue;
      if (!current) {
        current = word;
      } else if (`${current} ${word}`.length <= width) {
        current = `${current} ${word}`;
      } else {
        lines.push(current);
        current = word;
      }
      while (current.length > width) {
        lines.push(current.slice(0, width));
        current = current.slice(width);
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

/**
 * Build a simple, valid PDF 1.4 report for a Simple-mode review (with Final
 * Stamp details when stamped). Pure function returning bytes; no dependencies.
 */
export function buildSimpleReportPdf(record = {}) {
  const report = record.review_report || {};
  const flags = Array.isArray(report.flags) ? report.flags : [];
  const bundle = record?.stamped?.bundle || record?.bundle || null;
  const major = flags.filter((flag) => flag.severity === 'major').length;
  const minor = flags.filter((flag) => flag.severity === 'minor').length;
  const truncated = flags.some((flag) => flag.id === 'TRUNCATED');
  const lines = [];
  const push = (text = '') => {
    for (const line of wrapPdfText(text)) lines.push(line);
  };

  push(AOC_HEADER);
  push('');
  push('Portable Trust Ledger - MMA');
  push('Contract Review Report (Simple mode)');
  if (record.sample === true) {
    push('SAMPLE REPORT - illustrative data only; not a real client contract and not legal advice.');
  }
  if (record.title) push(`Contract: ${record.title}`);
  push(`Generated: ${record.updated_at || record.created_at || new Date().toISOString()}`);
  push(`Reference baseline: All 14 reference categories (library v${report.reference_version || record.referenceVersion || ''})`);
  push(`Mode: deterministic heuristic (offline) - no external calls`);
  push('');
  push('REQUIRED DISCLAIMER');
  push(report.disclaimer || LEGAL_REVIEW_DISCLAIMER);
  push('');
  push('REVIEW METADATA');
  push(`Baseline SHA-256: ${record.baseline_hash || record.baselineHash || '-'}`);
  push(`Review report SHA-256: ${record.report_hash || '-'}`);
  push(`Intake contract SHA-256: ${record.intakeDocSha256 || record.id || '-'}`);
  push(
    `Flags: ${flags.length} (${major} major, ${minor} minor)${truncated ? ' - capped at 20 (TRUNCATED)' : ''}`
  );
  push(`Escalation required: ${report.escalation_required ? 'YES - consult licensed counsel before signing' : 'not triggered'}`);
  push('');
  push('FLAGS (sorted major -> minor, asymmetric first, fighter -> mutual -> promoter)');
  if (!flags.length) {
    push('No deviations from the 14 reference categories were flagged by the deterministic rules.');
  } else {
    flags.forEach((flag, index) => {
      const category = flag.reference_category ? ` [${flag.reference_category}]` : '';
      push(`${index + 1}. [${flag.severity || 'minor'}] ${flag.clause_ref || 'General'}${category}`);
      push(`   Party impact: ${flag.party_impact || 'mutual'}${flag.asymmetry_flag ? ' (asymmetric)' : ''}`);
      push(`   Summary: ${flag.summary || '-'}`);
      if (flag.contract_excerpt) push(`   Contract excerpt: ${flag.contract_excerpt}`);
      if (flag.reference_excerpt) push(`   Reference excerpt: ${flag.reference_excerpt}`);
    });
  }
  push('');
  if (report.escalation_required) {
    push('ESCALATION RECOMMENDED');
    for (const flag of flags) {
      if (flag.severity === 'major' || flag.escalation_recommended || flag.id === 'ESCALATION_MULTI_MAJOR') {
        push(`- ${flag.clause_ref || 'General'}: ${flag.summary || ''}`);
      }
    }
    push('This is reference guidance, not legal advice. Consult a licensed attorney before signing.');
    push('');
  }
  push('DRAFT REDLINE (text only; redline_accepted=false in Simple mode; not appended to final text)');
  push(report.redline_draft || 'No redline suggestions were generated for this comparison.');
  push('');
  const social = Array.isArray(report.social_advertising) ? report.social_advertising : [];
  if (social.length) {
    push('SOCIAL & ADVERTISING TERMS REVIEW (SATR)');
    push(report.social_advertising_disclaimer || SATR_DISCLAIMER);
    for (const row of social) {
      if (!row || typeof row !== 'object') continue;
      const grade = row.found === true ? row.grade || 'Negotiable' : 'N/A';
      push(`${row.term_id || '-'} ${row.term_name || '-'} [${grade}] - favors ${row.favors || '-'}; severity ${row.severity ?? '-'}`);
      if (row.found === true) {
        if (row.extracted_text) push(`   Extracted: ${row.extracted_text}`);
        if (row.note) push(`   Note: ${row.note}`);
        if (row.suggested_counter) push(`   Suggested counter: ${row.suggested_counter}`);
      }
    }
    push('');
  }
  const financial = report.financial_impact;
  if (financial && typeof financial === 'object') {
    const usd = (value) =>
      String(Math.round(Number(value) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    const currency = financial.currency || 'USD';
    const lowMultiple = financial.purse_multiple_low ?? 0;
    const highMultiple = financial.purse_multiple_high ?? 0;
    const multipleText =
      lowMultiple === highMultiple ? `${highMultiple}x` : `${lowMultiple}-${highMultiple}x`;
    push('EXTRACTION EXPOSURE (ILLUSTRATIVE, USD)');
    push(
      `Extraction exposure: $${usd(financial.exposure_low)}-$${usd(financial.exposure_high)} ${currency}; recoverable via suggested counters: $${usd(financial.recoverable_low)}-$${usd(financial.recoverable_high)} ${currency}.`
    );
    push(`Extraction multiple = exposure / purse: ${multipleText}.`);
    push(financial.disclaimer || 'Illustrative exposure model; not legal advice or a valuation. Assumptions in appendix.');
    if (financial.assumptions && typeof financial.assumptions === 'object') {
      const a = financial.assumptions;
      push(
        `Assumptions: events/yr ${a.events_per_year}; post rate $${a.post_rate_usd}; licence $${a.licence_value_per_year_usd}/yr; sponsor $${a.sponsor_category_value_per_year_usd}/yr; appearance $${a.appearance_fee_usd}; content $${a.content_rev_per_year_usd}/yr; purse $${a.purse_usd}; horizon ${a.horizon_low_years}-${a.horizon_high_years} yrs; withheld pay probability ${a.withheld_pay_probability}; recoverable ${a.recoverable_fraction_low}-${a.recoverable_fraction_high}.`
      );
    }
    push('');
  }
  push('FINAL STAMP');
  if (bundle) {
    push(`Final stamp SHA-256: ${bundle.final_stamped_hash || '-'}`);
    push(`Final text SHA-256: ${bundle.final_text_sha256 || '-'}`);
    push(`Review report SHA-256: ${bundle.review_report_hash || '-'}`);
    push(`Baseline SHA-256: ${bundle.baseline_hash || '-'}`);
    push(`Reference ID: ${bundle.reference_id || '-'}`);
    push(`redline_accepted: ${bundle.redline_accepted === true ? 'true' : 'false'}`);
    push('Ed25519 signature:');
    push(bundle.final_signature || '-');
    push(`Public key: ${bundle.public_key || '-'}`);
    push(`OTS reference: ${bundle.ots_ref || '-'}`);
    push(`Stamped at: ${bundle.stamped_at || '-'}`);
    push(FINAL_STAMP_DISCLAIMER);
  } else {
    push('Not stamped yet. Use Generate Final Stamp in Simple mode to sign and OTS-anchor the final text.');
  }
  push('');
  push(AOC_FOOTER);

  // The gated SATR appendix uses a slightly denser page only when present so
  // reports without SATR keep their previous layout byte-for-byte.
  const hasSatr = Array.isArray(report.social_advertising) && report.social_advertising.length > 0;
  const linesPerPage = hasSatr ? 62 : 52;
  const leading = hasSatr ? '10.5 TL' : '13 TL';
  const pages = [];
  for (let i = 0; i < Math.max(1, lines.length); i += linesPerPage) {
    pages.push(lines.slice(i, i + linesPerPage));
  }

  const objects = [];
  objects.push('<< /Type /Catalog /Pages 2 0 R >>');
  const pageObjNumbers = pages.map((_, index) => 4 + index * 2);
  objects.push(`<< /Type /Pages /Kids [${pageObjNumbers.map((n) => `${n} 0 R`).join(' ')}] /Count ${pages.length} >>`);
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  pages.forEach((pageLines, index) => {
    const contentObjNumber = 5 + index * 2;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentObjNumber} 0 R >>`
    );
    const stream = [
      'BT',
      '/F1 10 Tf',
      leading,
      '54 738 Td',
      ...pageLines.map((line, lineIndex) => `${lineIndex === 0 ? '' : 'T* '}(${pdfEscape(line)}) Tj`),
      'ET'
    ].join('\n');
    objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  });

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((body, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefOffset = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}
