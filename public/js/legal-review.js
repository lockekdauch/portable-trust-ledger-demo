/**
 * Legal Diff (v0.2) helpers: deterministic reference-language comparison,
 * deterministic flag ordering / capping, redline suggestions, legal lineage
 * sanitisation, hash-chain helpers, PII redaction for external mode, and
 * review-chain stage helpers.
 *
 * Pure functions only (no DOM, no storage access), so this module runs in the
 * browser and under `node --test` / the stateless server.
 *
 * IMPORTANT: nothing here is legal advice. Every report carries the required
 * structural-comparison disclaimer.
 */
import { canonicalJSON, bytesToHex, sha256Bytes } from './canonical.js';
import {
  AOC_FOOTER,
  AOC_HEADER,
  attachSocialAdvertising
} from '../../modules/satr/report.mjs';

export { AOC_FOOTER, AOC_HEADER };

/**
 * Display-only Architecture of Care chrome for rendered reports (UI and PDF).
 * The report object schema and canonical report hash are unchanged.
 */
export function reportDisplayChrome() {
  return { header: AOC_HEADER, footer: AOC_FOOTER };
}

const encoder = new TextEncoder();

export const LEGAL_REVIEW_FORMAT = 'ptl-legal-review-v1';
export const FINAL_STAMP_FORMAT = 'ptl-final-stamp-bundle-v1';
export const FINAL_STAMP_VERSION = 1;
export const REFERENCE_VERSION = '0.2.0';

export const LEGAL_REVIEW_DISCLAIMER =
  'This tool produces a structural comparison between a contract and reference language. It is not legal advice, not a compliance check, and not a substitute for licensed counsel. Athletic commission rules, union agreements, and jurisdiction-specific enforceability may apply and are outside the scope of this comparison. Consult a licensed attorney in the relevant jurisdiction before signing.';

export const FINAL_STAMP_DISCLAIMER =
  'This stamp confirms the existence and integrity of the reviewed documents. It does not constitute legal advice or validation of contract enforceability.';

export const FLAG_ONLY_MESSAGE =
  'This category cannot be compared against a reference. Consult licensed counsel.';

export const MAX_FLAGS = 20;
export const MAX_REDLINES = 5;
export const MAX_TEXT_EXCERPT = 500;
export const MAX_SUMMARY = 200;
export const MAX_BASELINE_BYTES = 50 * 1024;
export const MAX_LEGAL_TEXT_BYTES = 200 * 1024;
export const LEGAL_REVIEW_MODES = ['heuristic', 'external'];

export const REVIEW_STAGES = ['CLAUSE_REVIEWED', 'REDLINE_DRAFTED', 'FINAL_STAMPED'];

const HEX64 = /^[0-9a-f]{64}$/;
const SEVERITIES = ['minor', 'major'];
const PARTY_IMPACTS = ['fighter', 'promoter', 'mutual'];
const INTAKE_SOURCES = ['paste', 'text-file', 'pdf-text'];
const PARTY_IMPACT_RANK = { fighter: 0, mutual: 1, promoter: 2 };

function sha256Hex(text) {
  return sha256Bytes(encoder.encode(String(text))).then(bytesToHex);
}

function cleanText(value) {
  return String(value ?? '').replace(/\r\n?/g, '\n').trim();
}

function singleLine(value, maxLength = Infinity) {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

function excerpt(value, maxLength = MAX_TEXT_EXCERPT) {
  return singleLine(value, maxLength);
}

function summaryText(value) {
  return singleLine(value, MAX_SUMMARY);
}

function formatNumber(value) {
  if (!Number.isFinite(value)) return String(value);
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(2)));
}

function clip(value, max) {
  return singleLine(value, max);
}

/* -------------------------------------------------------------------------- */
/* Reference library helpers                                                   */
/* -------------------------------------------------------------------------- */

export function isFlagOnlyTemplate(template) {
  return Boolean(template) && (template.flag_only === true || template.reference_language === null);
}

export function findReferenceTemplate(libraryOrTemplates, referenceId) {
  const list = Array.isArray(libraryOrTemplates)
    ? libraryOrTemplates
    : Array.isArray(libraryOrTemplates?.templates)
      ? libraryOrTemplates.templates
      : [];
  const id = String(referenceId ?? '').trim();
  if (!id) return null;
  return list.find((item) => item && item.id === id) || null;
}

export function validateReferenceLibrary(library) {
  if (!library || typeof library !== 'object' || Array.isArray(library)) {
    return 'Reference library must be an object.';
  }
  if (!Array.isArray(library.templates) || library.templates.length === 0) {
    return 'Reference library has no templates.';
  }
  const seen = new Set();
  for (const template of library.templates) {
    if (!template || typeof template !== 'object') return 'Reference library contains an invalid template.';
    if (typeof template.id !== 'string' || !template.id) return 'A reference template is missing its id.';
    if (seen.has(template.id)) return `Duplicate reference template id "${template.id}".`;
    seen.add(template.id);
    if (!template.flag_only && (typeof template.reference_language !== 'string' || !template.reference_language.trim())) {
      return `Reference template "${template.id}" is missing reference language.`;
    }
  }
  return '';
}

/* -------------------------------------------------------------------------- */
/* Contract clause parsing                                                     */
/* -------------------------------------------------------------------------- */

const HEADING_PATTERNS = [
  { re: /^\s*(?:section|sec\.?)\s+([0-9]+(?:\.[0-9]+)*|[IVXLC]+)\s*[:.\-–—]?\s*(.*)$/i, prefix: 'Section' },
  { re: /^\s*article\s+([0-9]+(?:\.[0-9]+)*|[IVXLC]+)\s*[:.\-–—]?\s*(.*)$/i, prefix: 'Article' },
  { re: /^\s*clause\s+([0-9]+(?:\.[0-9]+)*|[IVXLC]+)\s*[:.\-–—]?\s*(.*)$/i, prefix: 'Clause' },
  { re: /^\s*§\s*([0-9]+(?:\.[0-9]+)*)\s*[:.\-–—]?\s*(.*)$/, prefix: 'Section' },
  { re: /^\s*([0-9]+(?:\.[0-9]+)*)[.)]\s+(.*)$/, prefix: 'Section' }
];

/**
 * Parse contract text into `{ ref, text }` clauses.
 * Recognises Section / Article / Clause / § / numbered headings. When no
 * heading is present, paragraph breaks become "Paragraph N" clauses.
 */
export function parseContractClauses(text) {
  const normalized = String(text ?? '').replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  const clauses = [];
  let preamble = [];
  let current = null;

  const flush = () => {
    if (!current) return;
    const body = singleLine(current.lines.join(' '));
    if (body || current.inline) {
      clauses.push({ ref: current.ref, text: singleLine(`${current.inline} ${current.lines.join(' ')}`) });
    }
    current = null;
  };

  for (const line of lines) {
    let heading = null;
    for (const pattern of HEADING_PATTERNS) {
      const match = line.match(pattern.re);
      if (match) {
        heading = { ref: `${pattern.prefix} ${String(match[1]).toUpperCase()}`, inline: match[2] || '' };
        break;
      }
    }
    if (heading) {
      flush();
      current = { ref: heading.ref, inline: heading.inline, lines: [] };
      continue;
    }
    if (current) {
      if (line.trim()) current.lines.push(line.trim());
    } else if (line.trim()) {
      preamble.push(line.trim());
    }
  }
  flush();

  if (clauses.length === 0) {
    const paragraphs = normalized
      .split(/\n\s*\n+/)
      .map((part) => singleLine(part))
      .filter(Boolean);
    if (paragraphs.length <= 1) {
      const only = singleLine(normalized);
      return only ? [{ ref: 'General', text: only }] : [];
    }
    return paragraphs.map((part, index) => ({ ref: `Paragraph ${index + 1}`, text: part }));
  }

  const preambleText = singleLine(preamble.join(' '));
  if (preambleText) clauses.unshift({ ref: 'Preamble', text: preambleText });
  return clauses;
}

/* -------------------------------------------------------------------------- */
/* Quantity extraction                                                         */
/* -------------------------------------------------------------------------- */

function parseMonths(value, unit) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  const u = String(unit || '').toLowerCase();
  if (u.startsWith('year')) return n * 12;
  if (u.startsWith('month')) return n;
  if (u.startsWith('week')) return (n * 7) / 30;
  if (u.startsWith('day')) return n / 30;
  return 0;
}

function parseDays(value, unit) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  const u = String(unit || '').toLowerCase();
  if (u.startsWith('year')) return n * 365;
  if (u.startsWith('month')) return n * 30;
  if (u.startsWith('week')) return n * 7;
  if (u.startsWith('day')) return n;
  return 0;
}

function durationsIn(text) {
  const out = [];
  for (const match of String(text ?? '').matchAll(/\b(\d+(?:\.\d+)?)\s*[- ]?\s*(months?|years?|days?|weeks?)\b/gi)) {
    out.push({ months: parseMonths(match[1], match[2]), raw: match[0] });
  }
  return out;
}

function maxMonthsIn(clausesOrText) {
  const text = Array.isArray(clausesOrText)
    ? clausesOrText.map((clause) => clause.text).join('\n')
    : String(clausesOrText ?? '');
  const months = durationsIn(text).map((item) => item.months);
  return months.length ? Math.max(...months) : 0;
}

function maxRadiusMiles(text) {
  const values = [];
  for (const match of String(text ?? '').matchAll(/\b(\d+(?:\.\d+)?)\s*miles?\b/gi)) {
    values.push(Number(match[1]));
  }
  return values.length ? Math.max(...values) : 0;
}

function guaranteedBoutsIn(text) {
  // Normalise parenthetical numerals used in legal drafting ("three (3) bouts").
  const value = String(text ?? '').replace(/\(\s*(\d+)\s*\)/g, ' $1 ');
  const explicit = [];
  for (const match of value.matchAll(
    /(?:not fewer than|no fewer than|at least|minimum of|minimum|guarantee[sd]?(?:\s+of)?|offering[^.\n]{0,40}?)\s*(\d+)\s+(?:professional\s+)?(?:mma\s+)?bouts?\b/gi
  )) {
    explicit.push(Number(match[1]));
  }
  if (explicit.length) return Math.min(...explicit);
  const mentions = [];
  for (const match of value.matchAll(/\b(\d+)\s+(?:guaranteed\s+|contracted\s+|professional\s+)?bouts?\b/gi)) {
    mentions.push(Number(match[1]));
  }
  return mentions.length ? Math.min(...mentions) : 0;
}

function minNoticeDays(text) {
  const days = [];
  for (const match of String(text ?? '').matchAll(
    /\b(\d+(?:\.\d+)?)\s*(days?|weeks?|months?|years?)\s*(?:prior\s+|advance\s+)?(?:written\s+)?notice\b/gi
  )) {
    days.push(parseDays(match[1], match[2]));
  }
  return days.length ? Math.min(...days) : 0;
}

function findClause(clauses, regex) {
  return (Array.isArray(clauses) ? clauses : []).find((clause) => regex.test(clause.text)) || null;
}

function joinClauses(clauses, regex) {
  return (Array.isArray(clauses) ? clauses : [])
    .filter((clause) => regex.test(clause.text))
    .map((clause) => clause.text)
    .join(' ');
}

/* -------------------------------------------------------------------------- */
/* Flags: construction, sorting, capping                                       */
/* -------------------------------------------------------------------------- */

export function sanitizeFlag(raw, defaultImpact = 'mutual') {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const severity = SEVERITIES.includes(raw.severity) ? raw.severity : 'minor';
  const partyImpact = PARTY_IMPACTS.includes(raw.party_impact) ? raw.party_impact : defaultImpact;
  const id = clip(raw.id, 80) || 'FLAG';
  const flag = {
    id,
    severity,
    party_impact: partyImpact,
    clause_ref: clip(raw.clause_ref, 80) || 'General',
    contract_excerpt: clip(raw.contract_excerpt, MAX_TEXT_EXCERPT),
    reference_excerpt: clip(raw.reference_excerpt, MAX_TEXT_EXCERPT),
    summary: clip(raw.summary, MAX_SUMMARY) || 'Deviation from reference language.',
    asymmetry_flag: raw.asymmetry_flag === true,
    escalation_recommended: raw.escalation_recommended === true || severity === 'major'
  };
  // Optional provenance for aggregated Simple-mode reviews (all 14 categories).
  if (typeof raw.reference_id === 'string' && raw.reference_id.trim()) {
    flag.reference_id = clip(raw.reference_id, 120);
  }
  if (typeof raw.reference_category === 'string' && raw.reference_category.trim()) {
    flag.reference_category = clip(raw.reference_category, 120);
  }
  return flag;
}

/**
 * Deterministic flag order:
 *   1. severity major before minor
 *   2. asymmetry_flag true before false
 *   3. party_impact fighter → mutual → promoter
 *   4. clause_ref lexicographic
 *   5. id lexicographic (final deterministic tie-break)
 */
export function compareFlags(a, b) {
  const severityRank = (flag) => (flag.severity === 'major' ? 0 : 1);
  const asymmetryRank = (flag) => (flag.asymmetry_flag ? 0 : 1);
  const impactRank = (flag) => PARTY_IMPACT_RANK[flag.party_impact] ?? 1;

  return (
    severityRank(a) - severityRank(b) ||
    asymmetryRank(a) - asymmetryRank(b) ||
    impactRank(a) - impactRank(b) ||
    (a.clause_ref < b.clause_ref ? -1 : a.clause_ref > b.clause_ref ? 1 : 0) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

/**
 * Normalise, de-duplicate, sort, cap and escalation-aggregate a flag list.
 * The returned array never exceeds MAX_FLAGS entries. When flags are
 * suppressed a TRUNCATED flag is appended as the final entry.
 */
export function finalizeFlags(rawFlags, template = null) {
  const defaultImpact = template?.asymmetry_defaults?.default_party_impact || 'mutual';
  const seen = new Set();
  const flags = [];

  for (const raw of Array.isArray(rawFlags) ? rawFlags : []) {
    const flag = sanitizeFlag(raw, defaultImpact);
    if (!flag) continue;
    if (seen.has(flag.id)) continue;
    seen.add(flag.id);
    flags.push(flag);
  }

  const majorCount = flags.filter((flag) => flag.severity === 'major').length;
  if (majorCount >= 2 && !seen.has('ESCALATION_MULTI_MAJOR')) {
    flags.push({
      id: 'ESCALATION_MULTI_MAJOR',
      severity: 'major',
      party_impact: 'mutual',
      clause_ref: 'General',
      contract_excerpt: '',
      reference_excerpt: '',
      summary: summaryText(`${majorCount} major deviations from reference language detected; attorney review is recommended.`),
      asymmetry_flag: true,
      escalation_recommended: true
    });
  }

  flags.sort(compareFlags);

  if (flags.length <= MAX_FLAGS) return flags;

  const keep = MAX_FLAGS - 1;
  const suppressed = flags.length - keep;
  const kept = flags.slice(0, keep);
  kept.push({
    id: 'TRUNCATED',
    severity: 'minor',
    party_impact: 'mutual',
    clause_ref: 'General',
    contract_excerpt: '',
    reference_excerpt: '',
    summary: summaryText(`${suppressed} additional flags suppressed; see full report`),
    asymmetry_flag: false,
    escalation_recommended: false
  });
  return kept;
}

export function buildRedlineDraft(flags) {
  const lines = [];
  for (const flag of flags) {
    if (lines.length >= MAX_REDLINES) break;
    if (flag.id === 'TRUNCATED' || flag.id === 'ESCALATION_MULTI_MAJOR') continue;
    const reference = flag.reference_excerpt || 'Consult licensed counsel before modifying this provision.';
    lines.push(
      `${lines.length + 1}. ${flag.clause_ref} — ${flag.summary} Proposed reference language: "${reference}"`
    );
  }
  return lines.length ? lines.join('\n') : null;
}

/* -------------------------------------------------------------------------- */
/* Heuristic comparison rules                                                  */
/* -------------------------------------------------------------------------- */

function makeFlag(template, { id, severity = 'major', partyImpact, clause = null, summary, asymmetry, referenceText }) {
  const impact = partyImpact || template?.asymmetry_defaults?.default_party_impact || 'mutual';
  return {
    id: `${String(template.id).toUpperCase()}_${id}`,
    severity,
    party_impact: impact,
    clause_ref: clause?.ref || 'General',
    contract_excerpt: clip(clause?.text || '', MAX_TEXT_EXCERPT),
    reference_excerpt: clip(referenceText ?? template.reference_language ?? '', MAX_TEXT_EXCERPT),
    summary: summaryText(summary),
    asymmetry_flag: asymmetry === undefined ? severity === 'major' : Boolean(asymmetry),
    escalation_recommended: severity === 'major'
  };
}

const RE_RADIUS_UNLIMITED =
  /\b(?:worldwide|world-wide|global|globally|anywhere|unlimited geographic|no geographic limit|without geographic limit|throughout the world|throughout the universe)\b/i;

function exportForRule(template) {
  return (spec) => makeFlag(template, spec);
}

const HEURISTIC_RULES = {
  ref_exclusivity_bout({ clauses, template, legalText }) {
    const flag = exportForRule(template);
    const flags = [];
    const scopeClause =
      findClause(clauses, /exclusiv|promot(?:er|ional)[^.]{0,60}rights/i) ||
      findClause(clauses, /\bterm\b|period|duration/i) ||
      clauses[0] ||
      null;
    const scopeText = scopeClause ? scopeClause.text : legalText;
    const months = maxMonthsIn(scopeText);
    if (months > 24) {
      flags.push(
        flag({
          id: 'TERM_EXCEEDS_24_MONTHS',
          clause: scopeClause,
          summary: `Exclusivity term of ${formatNumber(months)} months exceeds the 24-month reference maximum.`
        })
      );
    } else if (months === 0) {
      flags.push(
        flag({
          id: 'TERM_NOT_STATED',
          severity: 'minor',
          asymmetry: false,
          clause: scopeClause,
          summary: 'Exclusivity term length is not stated.'
        })
      );
    }

    const radius = maxRadiusMiles(scopeText);
    const unlimited = RE_RADIUS_UNLIMITED.test(scopeText);
    if (unlimited || radius > 500) {
      flags.push(
        flag({
          id: unlimited ? 'RADIUS_UNLIMITED' : 'RADIUS_EXCEEDS_500_MILES',
          clause: scopeClause,
          summary: unlimited
            ? 'Exclusivity is worldwide or has no geographic limit; the reference baseline is limited to 500 miles.'
            : `Exclusivity radius of ${formatNumber(radius)} miles exceeds the 500-mile reference maximum.`
        })
      );
    } else if (radius === 0) {
      flags.push(
        flag({
          id: 'RADIUS_NOT_STATED',
          severity: 'minor',
          asymmetry: false,
          clause: scopeClause,
          summary: 'Geographic radius for exclusivity is not stated.'
        })
      );
    }

    const guaranteed = guaranteedBoutsIn(legalText);
    if (guaranteed < 3) {
      flags.push(
        flag({
          id: guaranteed === 0 ? 'NO_GUARANTEED_BOUTS' : 'GUARANTEED_BOUTS_UNDER_3',
          clause: findClause(clauses, /bouts?\b/i) || scopeClause,
          summary:
            guaranteed === 0
              ? 'No guaranteed bout minimum is stated; the reference baseline is not fewer than 3 bouts during the term.'
              : `Guaranteed minimum of ${guaranteed} bout${guaranteed === 1 ? '' : 's'} is below the reference baseline of 3.`
        })
      );
    }

    if (/\b(?:boxing|kickboxing|muay thai|grappling|combat sports|all professional fighting|other combat sports)\b/i.test(scopeText)) {
      flags.push(
        flag({
          id: 'EXCLUSIVITY_EXTENDS_BEYOND_MMA',
          severity: 'minor',
          asymmetry: false,
          clause: scopeClause,
          summary: 'Exclusivity appears to extend beyond professional MMA without an approval carve-out.'
        })
      );
    }
    return flags;
  },

  ref_term_duration({ clauses, template, legalText }) {
    const flag = exportForRule(template);
    const flags = [];
    const scope =
      findClause(clauses, /\bterm\b|duration|expir|renew|effective period/i) || clauses[0] || null;
    const text = scope ? scope.text : legalText;
    const months = maxMonthsIn(text);
    if (months > 24) {
      flags.push(
        flag({
          id: 'TERM_EXCEEDS_24_MONTHS',
          clause: scope,
          summary: `Agreement term of ${formatNumber(months)} months exceeds the 24-month reference maximum.`
        })
      );
    }
    if (/\b(?:perpetual|in perpetuity|indefinite|open-ended|without (?:a )?(?:fixed )?expiration)\b/i.test(text)) {
      flags.push(
        flag({
          id: 'OPEN_ENDED_TERM',
          clause: scope,
          summary: 'The agreement has an open-ended or perpetual term instead of a fixed expiration date.'
        })
      );
    }
    const autoRenew = /\b(?:automatically|automatic)\s+(?:renew|extend)|(?:renew|extend)(?:s|ed)?\s+automatically\b/i.test(text);
    const hasConsent = /\b(?:fighter(?:'s)?\s+)?(?:prior\s+)?written consent\b|\bconsent\b/i.test(text);
    if (autoRenew && !hasConsent) {
      flags.push(
        flag({
          id: 'AUTOMATIC_EXTENSION_WITHOUT_CONSENT',
          clause: scope,
          summary: 'Automatic renewal or extension is stated without Fighter prior written consent.'
        })
      );
    }
    if (!months && !flags.length) {
      flags.push(
        flag({
          id: 'TERM_NOT_STATED',
          severity: 'minor',
          asymmetry: false,
          clause: scope,
          summary: 'A fixed agreement duration is not stated.'
        })
      );
    }
    return flags;
  },

  ref_purse_schedule({ clauses, template }) {
    const flag = exportForRule(template);
    const clause = findClause(clauses, /purse|payment|pay(?:able|ment)?|show money|win bonus|compensation|\bfee\b/i);
    if (!clause) {
      return [
        flag({
          id: 'MISSING_PAYMENT_SCHEDULE',
          clause: clauses[0] || null,
          summary: 'No purse or payment schedule terms were found in the contract.'
        })
      ];
    }
    const flags = [];
    const text = clauses.filter((c) => /purse|payment|pay(?:able|ment)?|show money|win bonus|compensation|\bfee\b/i.test(c.text)).map((c) => c.text).join(' ');
    const hasAmount = /\$\s?\d|\b\d[\d,]*(?:\.\d+)?\s*(?:USD|USDT|EUR|GBP)\b/i.test(text);
    if (!hasAmount) {
      flags.push(
        flag({
          id: 'MISSING_PAYMENT_SCHEDULE',
          clause,
          summary: 'No purse amount or payment schedule is stated.'
        })
      );
    } else if (!/\b(?:within|upon|after|before|at signing|at weigh-in|immediately|due|days?)\b/i.test(text)) {
      flags.push(
        flag({
          id: 'PAYMENT_TIMING_NOT_STATED',
          severity: 'minor',
          asymmetry: false,
          clause,
          summary: 'Payment timing or deadline after the bout is not stated.'
        })
      );
    }
    if (
      /\b(?:deduct|withhold|fine|penalt)/i.test(text) &&
      /\b(?:sole discretion|unlimited|any amount|without limit|as (?:promoter|it) (?:deems|determines))\b/i.test(text)
    ) {
      flags.push(
        flag({
          id: 'UNBOUNDED_DEDUCTIONS',
          clause,
          summary: 'Deductions, fines or withholdings are discretionary or unbounded.'
        })
      );
    }
    return flags;
  },

  ref_cancellation({ clauses, template, legalText }) {
    const flag = exportForRule(template);
    const clause = findClause(clauses, /cancel|replacement|withdraw|substitut/i);
    if (!clause) {
      return [
        flag({
          id: 'NO_CANCELLATION_TERMS',
          clause: clauses[0] || null,
          summary: 'No cancellation or replacement-opponent terms were found in the contract.'
        })
      ];
    }
    const flags = [];
    const text = joinClauses(clauses, /cancel|replacement|withdraw|substitut/i);
    const promoterCancel =
      /promoter[^.]{0,140}\b(?:may|can|reserves the right to)\s+cancel/i.test(text) ||
      /promoter[^.]{0,80}cancellation right/i.test(text);
    const fighterCancel = /fighter[^.]{0,140}\b(?:may|can|reserves the right to)\s+cancel/i.test(text);
    if (promoterCancel && !fighterCancel) {
      flags.push(
        flag({
          id: 'ONE_SIDED_CANCELLATION',
          clause,
          summary: 'Promoter has a cancellation right without a matching Fighter cancellation right.'
        })
      );
    }
    if (
      /\bforfeit\b|(?:no|without)\s+(?:purse|payment|compensation)|not be (?:paid|entitled to (?:any )?(?:purse|payment))/i.test(text)
    ) {
      flags.push(
        flag({
          id: 'CANCELLATION_FORFEITURE',
          clause,
          summary: 'Cancellation appears to cause forfeiture of purse or compensation.'
        })
      );
    }
    if (!/replacement|substitute/i.test(legalText)) {
      flags.push(
        flag({
          id: 'NO_REPLACEMENT_PROCEDURE',
          clause,
          summary: 'No replacement-opponent procedure is stated.'
        })
      );
    }
    return flags;
  },

  ref_medical_suspension({ clauses, template }) {
    const flag = exportForRule(template);
    const clause = findClause(clauses, /medical|suspension|physician|licensed doctor|injur/i);
    if (!clause) {
      return [
        flag({
          id: 'NO_MEDICAL_SUSPENSION_PROTECTION',
          clause: clauses[0] || null,
          summary: 'No medical suspension protection or rescheduling terms were found.'
        })
      ];
    }
    const flags = [];
    const text = joinClauses(clauses, /medical|suspension|physician|licensed doctor|injur/i);
    if (
      /suspension[^.]{0,140}(?:breach|forfeit|penalt|default)|(?:breach|forfeit|penalt|default)[^.]{0,140}suspension/i.test(text) ||
      /(?:breach|forfeit|penalt)[^.]{0,100}medically (?:suspended|unfit)/i.test(text)
    ) {
      flags.push(
        flag({
          id: 'MEDICAL_SUSPENSION_PENALTY',
          clause,
          summary: 'Medical suspension appears to be treated as a breach or penalty against the Fighter.'
        })
      );
    }
    if (!/\b(?:postpon\w*|reschedul\w*|without penalty|no penalty|not be deemed a breach|medically suspended)\b/i.test(text)) {
      flags.push(
        flag({
          id: 'NO_MEDICAL_SUSPENSION_PROTECTION',
          clause,
          summary: 'No postponement or rescheduling protection for a commission or physician suspension is stated.'
        })
      );
    }
    return flags;
  },

  ref_matchmaking({ clauses, template }) {
    const flag = exportForRule(template);
    const clause = findClause(clauses, /opponent|matchmak|bout offer|match(?:ing)? fighter/i);
    if (!clause) {
      return [
        flag({
          id: 'NO_OPPONENT_APPROVAL',
          clause: clauses[0] || null,
          summary: 'No matchmaking or opponent-approval terms were found.'
        })
      ];
    }
    const flags = [];
    const text = joinClauses(clauses, /opponent|matchmak|bout offer|match(?:ing)? fighter/i);
    const hasApproval = /fighter(?:'s)?\s+(?:prior\s+)?(?:written\s+)?(?:approval|consent)|(?:approval|consent)\s+of\s+(?:the\s+)?fighter|fighter[^.]{0,80}\b(?:approval|consent)\b/i.test(text);
    if (!hasApproval) {
      const unilateral = /unilateral|sole (?:and absolute )?discretion|without (?:fighter(?:'s)?\s+)?(?:approval|consent)/i.test(text);
      if (unilateral) {
        flags.push(
          flag({
            id: 'UNILATERAL_MATCHMAKING',
            clause,
            summary: 'Promoter appears to select opponents unilaterally without Fighter approval.'
          })
        );
      } else {
        flags.push(
          flag({
            id: 'NO_OPPONENT_APPROVAL',
            clause,
            summary: 'Fighter approval of opponents or material bout changes is not stated.'
          })
        );
      }
    }
    const noticeDays = minNoticeDays(text);
    if (noticeDays > 0 && noticeDays < 14) {
      flags.push(
        flag({
          id: 'SHORT_NOTICE_MATCHMAKING',
          clause,
          summary: `Opponent or date-change notice of ${formatNumber(noticeDays)} day(s) is shorter than the 14-day reference expectation.`
        })
      );
    } else if (noticeDays === 0) {
      flags.push(
        flag({
          id: 'NO_MINIMUM_NOTICE',
          severity: 'minor',
          asymmetry: false,
          clause,
          summary: 'No minimum notice period for bout offers or opponent changes is stated.'
        })
      );
    }
    return flags;
  },

  ref_weight_cut({ clauses, template }) {
    const flag = exportForRule(template);
    const clause = findClause(clauses, /weight|weigh-in|miss(?:ed)? weight|pound|\blbs?\b/i);
    if (!clause) {
      return [
        flag({
          id: 'MISSING_WEIGHT_TERMS',
          clause: clauses[0] || null,
          summary: 'No weight-cut or missed-weight penalty terms were found.'
        })
      ];
    }
    const flags = [];
    const text = joinClauses(clauses, /weight|weigh-in|miss(?:ed)? weight|pound|\blbs?\b/i);
    const percentages = [...text.matchAll(/(\d+(?:\.\d+)?)\s*%/g)].map((match) => Number(match[1]));
    const excessivePct = percentages.some((value) => value > 50);
    const forfeitsAll = /forfeit[^.]{0,100}(?:entire|all|full)[^.]{0,50}(?:purse|show money|compensation)|(?:entire|all|full)[^.]{0,50}(?:purse|show money)[^.]{0,50}forfeit/i.test(text);
    if (excessivePct || forfeitsAll) {
      flags.push(
        flag({
          id: 'WEIGHT_PENALTY_EXCESSIVE',
          clause,
          summary: excessivePct
            ? 'Missed-weight penalty exceeds 50% of purse; the reference calls for a proportionate penalty.'
            : 'Missed weight triggers forfeiture of the entire purse; the reference calls for a proportionate penalty.'
        })
      );
    }
    if (!/\b(?:physician|medical|medically|commission|unsafe|doctor)\b/i.test(text)) {
      flags.push(
        flag({
          id: 'NO_SAFETY_EXCEPTION',
          clause,
          summary: 'No medical safety exception for missed weight or weight-cutting is stated.'
        })
      );
    }
    return flags;
  },

  ref_termination_cause({ clauses, template }) {
    const flag = exportForRule(template);
    const clause =
      findClause(clauses, /terminat[^.]{0,100}(?:cause|breach)|material breach|cure period|opportunity to cure/i) ||
      findClause(clauses, /\bterminat/i);
    if (!clause) {
      return [
        flag({
          id: 'NO_TERMINATION_FOR_CAUSE_TERMS',
          clause: clauses[0] || null,
          summary: 'No termination-for-cause or cure terms were found.'
        })
      ];
    }
    const flags = [];
    const text = joinClauses(clauses, /\bterminat|material breach|cure/i);
    if (!/\b(?:cure|remedy|opportunity to (?:cure|remedy))\b/i.test(text)) {
      flags.push(
        flag({
          id: 'NO_CURE_PERIOD',
          clause,
          summary: 'No notice and cure period for a curable breach is stated.'
        })
      );
    }
    if (/\bimmediately terminat|terminat(?:e|ion) (?:is )?effective immediately|without (?:prior )?notice\b/i.test(text)) {
      flags.push(
        flag({
          id: 'IMMEDIATE_TERMINATION',
          clause,
          summary: 'Termination appears immediate or without notice, contrary to the reference cure process.'
        })
      );
    }
    if (!/\b(?:accrued|surviv|outstanding (?:payment|purse)|earned)\b/i.test(text)) {
      flags.push(
        flag({
          id: 'NO_SURVIVAL_OF_ACCRUED_PAYMENT',
          clause,
          summary: 'Survival of accrued purse or medical obligations after termination is not stated.'
        })
      );
    }
    return flags;
  },

  ref_termination_asymmetric({ clauses, template }) {
    const flag = exportForRule(template);
    const clause = findClause(clauses, /\bterminat/i);
    if (!clause) {
      return [
        flag({
          id: 'NO_TERMINATION_TERMS',
          clause: clauses[0] || null,
          summary: 'No termination terms were found in the contract.'
        })
      ];
    }
    const flags = [];
    const text = joinClauses(clauses, /\bterminat/i);
    const promoterTerm = /promoter[^.]{0,180}\b(?:may|can|reserves the right to)\s+terminat/i.test(text);
    const fighterTerm = /fighter[^.]{0,180}\b(?:may|can|reserves the right to)\s+terminat/i.test(text);
    if (promoterTerm && !fighterTerm) {
      flags.push(
        flag({
          id: 'ONE_SIDED_TERMINATION',
          clause,
          summary: 'Promoter has a termination right without a matching Fighter termination right.'
        })
      );
    }
    const promoterConvenience = /promoter[^.]{0,140}\b(?:without cause|for convenience|for any reason)\b/i.test(text);
    const fighterConvenience = /fighter[^.]{0,140}\b(?:without cause|for convenience|for any reason)\b/i.test(text);
    const compensation = /\bcompensation\b[^.]{0,100}(?:remaining term|termination|lost opportunities)|(?:remaining term|lost opportunities)[^.]{0,100}\bcompensation\b/i.test(text);
    if (promoterConvenience && !fighterConvenience && !compensation) {
      flags.push(
        flag({
          id: 'ASYMMETRIC_TERMINATION',
          clause,
          summary: 'Promoter may terminate without cause without equivalent Fighter rights or compensation.'
        })
      );
    }
    return flags;
  },

  ref_ppv_revenue({ clauses, template, legalText }) {
    const flag = exportForRule(template);
    const clause = findClause(clauses, /\b(?:ppv|pay[- ]per[- ]view|revenue|royalt|gate|broadcast|distribution|streaming)\b/i);
    if (!clause) {
      return [
        flag({
          id: 'NO_REVENUE_TERMS',
          clause: clauses[0] || null,
          summary: 'No PPV or revenue-share terms were found.'
        })
      ];
    }
    const flags = [];
    const text = joinClauses(clauses, /\b(?:ppv|pay[- ]per[- ]view|revenue|royalt|gate|broadcast|distribution|streaming)\b/i);
    if (!/(?:revenue|pool|proceeds)[^.]{0,120}(?:means|defined as|calculated as|consists of|equal to)|(?:gross|net)\s+(?:[\w-]+\s+){0,4}revenues?\b/i.test(text)) {
      flags.push(
        flag({
          id: 'NO_REVENUE_DEFINITION',
          clause,
          summary: 'The revenue pool or calculation period is not expressly defined.'
        })
      );
    }
    if (!/\b(?:audit|inspect|books and records|accounting)\b/i.test(legalText)) {
      flags.push(
        flag({
          id: 'NO_AUDIT_RIGHTS',
          clause,
          summary: 'No audit or inspection right for Fighter is stated.'
        })
      );
    }
    const hasDeduction = /\bdeduct/i.test(text);
    const boundedDeduction = /\b(?:itemized|reasonable|documented|approved|incurred)\b/i.test(text);
    const opaqueDeduction = /\bdeduct[^.]{0,100}(?:sole discretion|unlimited|any amount|without limit)\b/i.test(text);
    if (hasDeduction && (opaqueDeduction || !boundedDeduction)) {
      flags.push(
        flag({
          id: 'OPAQUE_DEDUCTIONS',
          clause,
          summary: 'Deductions from revenue appear open-ended, unexplained or discretionary.'
        })
      );
    }
    return flags;
  },

  ref_likeness_rights({ clauses, template }) {
    const flag = exportForRule(template);
    const clause = findClause(clauses, /likeness|image rights|publicity|portrait|photograph|video|name and likeness/i);
    if (!clause) {
      return [
        flag({
          id: 'NO_LIKENESS_TERMS',
          clause: clauses[0] || null,
          summary: 'No likeness or image-rights terms were found.'
        })
      ];
    }
    const flags = [];
    const text = joinClauses(clauses, /likeness|image|publicity|portrait|photograph|video/i);
    if (/\b(?:perpetual|in perpetuity|forever|indefinite)\b/i.test(text)) {
      flags.push(
        flag({
          id: 'LIKENESS_PERPETUAL',
          clause,
          summary: 'Likeness rights appear perpetual or indefinite.'
        })
      );
    }
    const hasConsent = /\b(?:fighter(?:'s)?\s+)?(?:prior\s+)?(?:written\s+)?(?:approval|consent)\b/i.test(text);
    if (/\b(?:worldwide|global|anywhere|universe|all territories|without geographic limit)\b/i.test(text) && !hasConsent) {
      flags.push(
        flag({
          id: 'LIKENESS_WORLDWIDE',
          clause,
          summary: 'Worldwide or unlimited likeness use is stated without Fighter approval.'
        })
      );
    }
    if (/\b(?:endorsement|merchandis|sponsor)/i.test(text) && !hasConsent) {
      flags.push(
        flag({
          id: 'UNRELATED_ENDORSEMENTS',
          clause,
          summary: 'Likeness rights appear to extend to endorsements or merchandise without Fighter approval.'
        })
      );
    }
    return flags;
  },

  ref_sponsorship_rights({ clauses, template }) {
    const flag = exportForRule(template);
    const clause = findClause(clauses, /\bsponsor|endorsement|apparel|\bbrand\b/i);
    if (!clause) {
      return [
        flag({
          id: 'NO_SPONSORSHIP_TERMS',
          clause: clauses[0] || null,
          summary: 'No sponsorship-rights terms were found.'
        })
      ];
    }
    const flags = [];
    const text = joinClauses(clauses, /\bsponsor|endorsement|apparel|\bbrand\b/i);
    if (!/\b(?:approval|consent|review)\b/i.test(text)) {
      flags.push(
        flag({
          id: 'NO_SPONSOR_APPROVAL',
          clause,
          summary: 'Sponsor placement or approval by Fighter is not stated.'
        })
      );
    }
    if (!/\b(?:conflict\w*|compet\w*|exclusive|personal sponsor)\b/i.test(text)) {
      flags.push(
        flag({
          id: 'SPONSOR_CONFLICT',
          clause,
          summary: 'No exclusion or process for conflicting personal sponsors is stated.'
        })
      );
    }
    return flags;
  },

  ref_champions_clause({ clauses, template }) {
    const flag = exportForRule(template);
    const clause = findClause(clauses, /\bchampion(?:'s)?\b/i);
    if (!clause) {
      return [
        flag({
          id: 'NO_CHAMPIONS_CLAUSE',
          severity: 'minor',
          asymmetry: false,
          clause: clauses[0] || null,
          summary: "No champion's clause was found; this category may not apply."
        })
      ];
    }
    const text = joinClauses(clauses, /\bchampion(?:'s)?\b/i);
    if (
      /\b(?:perpetual|indefinite|unlimited|open-ended|in perpetuity)\b/i.test(text) ||
      /champion[^.]{0,120}automatically[^.]{0,80}(?:extend|renew)[^.]{0,80}(?:until|without limit|indefinitely)/i.test(text)
    ) {
      return [
        flag({
          id: 'CHAMPION_EXTENSION_UNLIMITED',
          clause,
          summary: "Champion's clause extension appears unlimited or open-ended."
        })
      ];
    }
    if (!/\b(?:trigger|upon winning|wins (?:the|a) (?:title|championship)|extension[^.]{0,60}(?:months?|bouts?)|maximum)\b/i.test(text)) {
      return [
        flag({
          id: 'CHAMPION_EXTENSION_VAGUE',
          clause,
          summary: "Champion's clause trigger, maximum extension or compensation is not clearly stated."
        })
      ];
    }
    return [];
  },

  ref_assignment_transfer({ clauses, template }) {
    const flag = exportForRule(template);
    const clause = findClause(clauses, /\b(?:assign(?:ment)?|transfer|successor|affiliate|sublicense)\b/i);
    if (!clause) {
      return [
        flag({
          id: 'NO_ASSIGNMENT_TERMS',
          clause: clauses[0] || null,
          summary: 'No assignment or transfer terms were found.'
        })
      ];
    }
    const text = joinClauses(clauses, /\b(?:assign(?:ment)?|transfer|successor|affiliate|sublicense)\b/i);
    // A mutual clause ("Neither Party may assign ... without the written consent
    // of the other Party") is not unilateral. Check each sentence on its own so
    // a separate unilateral grant in another sentence is still flagged.
    const withoutConsent = text.split(/(?<=[.!?])\s+/).some((sentence) => {
      if (!/\bassign(?:ment)?\b/i.test(sentence)) return false;
      const saysWithoutConsent =
        /assign(?:ment)?[^.]{0,100}without (?:the )?(?:fighter(?:'s)? )?(?:prior )?(?:written )?consent/i.test(sentence) ||
        /without (?:the )?(?:fighter(?:'s)? )?(?:prior )?(?:written )?consent[^.]{0,80}assign/i.test(sentence);
      if (!saysWithoutConsent) return false;
      return !(/\bneither party\b/i.test(sentence) && /\bother party\b/i.test(sentence));
    });
    const soleDiscretion = /promoter[^.]{0,140}\b(?:may|can)\s+(?:freely\s+)?assign[^.]{0,80}(?:sole discretion|to any (?:third party|affiliate)|without restriction)/i.test(text);
    if (withoutConsent || soleDiscretion) {
      return [
        flag({
          id: 'UNILATERAL_ASSIGNMENT',
          clause,
          summary: "Promoter appears able to assign the agreement without Fighter's consent."
        })
      ];
    }
    const hasConsent = /\b(?:fighter(?:'s)?\s+)?(?:prior\s+)?(?:written\s+)?(?:consent|approval)\b/i.test(text);
    if (!hasConsent) {
      return [
        flag({
          id: 'NO_CONSENT_REQUIRED',
          clause,
          summary: "Assignment is not conditioned on the other party's written consent."
        })
      ];
    }
    return [];
  }
};

/* -------------------------------------------------------------------------- */
/* Review report                                                               */
/* -------------------------------------------------------------------------- */

/**
 * Build the deterministic `review_report` object. No timestamps, randomness
 * or network access; the same inputs always produce the same report.
 */
export function buildReviewReport({
  baselineTerms = '',
  legalText = '',
  template = null,
  referenceId = null,
  referenceVersion = REFERENCE_VERSION
} = {}) {
  const report = {
    reference_id: template?.id || referenceId || null,
    reference_version: referenceVersion || REFERENCE_VERSION,
    flags: [],
    redline_draft: null,
    escalation_required: false,
    disclaimer: LEGAL_REVIEW_DISCLAIMER
  };
  const text = String(legalText ?? '');

  if (!template) return attachSocialAdvertising(report, text);

  if (isFlagOnlyTemplate(template)) {
    report.reference_id = template.id;
    report.flags = [
      {
        id: 'FLAG_ONLY_CONSULT_COUNSEL',
        severity: 'minor',
        party_impact: 'mutual',
        clause_ref: 'General',
        contract_excerpt: '',
        reference_excerpt: '',
        summary: summaryText(template.flag_only_message || FLAG_ONLY_MESSAGE),
        asymmetry_flag: false,
        escalation_recommended: false
      }
    ];
    return attachSocialAdvertising(report, text);
  }

  const clauses = parseContractClauses(text);
  const rule = HEURISTIC_RULES[template.id];
  const rawFlags = rule
    ? rule({ clauses, template, legalText: text, baselineTerms: String(baselineTerms ?? '') })
    : [];

  report.flags = finalizeFlags(rawFlags, template);
  report.escalation_required = report.flags.some((flag) => flag.escalation_recommended);
  report.redline_draft = buildRedlineDraft(report.flags);
  return attachSocialAdvertising(report, text);
}

export async function hashReviewReport(report) {
  return sha256Hex(canonicalJSON(report));
}

export async function runLegalReview(options = {}) {
  const review_report = buildReviewReport(options);
  const report_hash = await hashReviewReport(review_report);
  return { review_report, report_hash };
}

/* -------------------------------------------------------------------------- */
/* Hash chain, final stamp, legal lineage                                      */
/* -------------------------------------------------------------------------- */

export async function computeBaselineHash(baselineTerms) {
  return sha256Hex(String(baselineTerms ?? ''));
}

export async function computeProposedRedlineHash(redlineDraft) {
  return sha256Hex(String(redlineDraft ?? ''));
}

/**
 * Final stamp hash binds the final contract text, review report, baseline,
 * reference, signature, OTS reference and redline acceptance decision.
 */
export async function computeFinalStampedHash({
  finalTextSha256 = '',
  finalSignature = null,
  otsRef = null,
  reviewReportHash = '',
  baselineHash = '',
  referenceId = null,
  redlineAccepted = false
} = {}) {
  return sha256Hex(
    canonicalJSON({
      baseline_hash: String(baselineHash || ''),
      final_signature: finalSignature ? String(finalSignature) : null,
      final_text_sha256: String(finalTextSha256 || ''),
      ots_ref: otsRef ? String(otsRef) : null,
      redline_accepted: redlineAccepted === true,
      reference_id: referenceId ? String(referenceId) : null,
      review_report_hash: String(reviewReportHash || '')
    })
  );
}

export function buildFinalStampBundle({
  boutId = '',
  finalTextSha256 = '',
  finalSignature = null,
  otsRef = null,
  reviewReportHash = '',
  baselineHash = '',
  referenceId = null,
  referenceVersion = REFERENCE_VERSION,
  redlineAccepted = false,
  finalStampedHash = null,
  stampedAt = null,
  publicKey = null,
  publicKeyJwk = null
} = {}) {
  return {
    format: FINAL_STAMP_FORMAT,
    version: FINAL_STAMP_VERSION,
    bout_id: String(boutId || ''),
    final_text_sha256: String(finalTextSha256 || '').trim().toLowerCase(),
    final_signature: finalSignature || null,
    ots_ref: otsRef || null,
    review_report_hash: String(reviewReportHash || '').trim().toLowerCase(),
    baseline_hash: String(baselineHash || '').trim().toLowerCase(),
    reference_id: referenceId || null,
    reference_version: referenceVersion || REFERENCE_VERSION,
    redline_accepted: redlineAccepted === true,
    final_stamped_hash: finalStampedHash || null,
    stamped_at: stampedAt || new Date().toISOString(),
    public_key: publicKey || null,
    public_key_jwk: publicKeyJwk || null,
    disclaimer: FINAL_STAMP_DISCLAIMER
  };
}

function hexOrNull(value) {
  const clean = String(value ?? '').trim().toLowerCase();
  return HEX64.test(clean) ? clean : null;
}

function hexOrEmpty(value) {
  return hexOrNull(value) || '';
}

function isoOrNull(value) {
  if (typeof value !== 'string' || !value.trim() || Number.isNaN(Date.parse(value))) return null;
  return value.trim();
}

const KNOWN_LINEAGE_KEYS = [
  'baseline_hash',
  'baseline_ots_ref',
  'intake_doc_sha256',
  'intake_filename',
  'intake_source',
  'review_report_hash',
  'reference_id',
  'reference_version',
  'flags',
  'proposed_redline_hash',
  'redline_accepted',
  'final_stamped_hash',
  'final_ots_ref',
  'final_signature',
  'stamped_at'
];

/**
 * Defensive sanitiser for an optional bout `legal_lineage` object.
 * Returns null when absent/unusable so v0.1 records stay unchanged.
 */
export function sanitizeLegalLineage(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (!KNOWN_LINEAGE_KEYS.some((key) => Object.prototype.hasOwnProperty.call(raw, key))) return null;

  const flags = (Array.isArray(raw.flags) ? raw.flags : [])
    .map((flag) => sanitizeFlag(flag))
    .filter(Boolean)
    .slice(0, MAX_FLAGS);

  return {
    baseline_hash: hexOrEmpty(raw.baseline_hash),
    baseline_ots_ref: raw.baseline_ots_ref ? singleLine(raw.baseline_ots_ref, 300) : null,
    intake_doc_sha256: hexOrEmpty(raw.intake_doc_sha256),
    intake_filename: raw.intake_filename ? singleLine(raw.intake_filename, 255) : null,
    intake_source: INTAKE_SOURCES.includes(raw.intake_source) ? raw.intake_source : 'paste',
    review_report_hash: hexOrEmpty(raw.review_report_hash),
    reference_id: raw.reference_id ? singleLine(raw.reference_id, 120) : null,
    reference_version: singleLine(raw.reference_version, 32) || REFERENCE_VERSION,
    flags,
    proposed_redline_hash: hexOrNull(raw.proposed_redline_hash),
    redline_accepted: raw.redline_accepted === true,
    final_stamped_hash: hexOrNull(raw.final_stamped_hash),
    final_ots_ref: raw.final_ots_ref ? singleLine(raw.final_ots_ref, 300) : null,
    final_signature: raw.final_signature ? singleLine(raw.final_signature, 512) : null,
    stamped_at: isoOrNull(raw.stamped_at)
  };
}

export function buildLegalLineage({
  baselineHash = '',
  baselineOtsRef = null,
  intakeDocSha256 = '',
  intakeFilename = null,
  intakeSource = 'paste',
  reviewReportHash = '',
  referenceId = null,
  referenceVersion = REFERENCE_VERSION,
  flags = [],
  proposedRedlineHash = null,
  redlineAccepted = false,
  finalStampedHash = null,
  finalOtsRef = null,
  finalSignature = null,
  stampedAt = null
} = {}) {
  return sanitizeLegalLineage({
    baseline_hash: baselineHash,
    baseline_ots_ref: baselineOtsRef,
    intake_doc_sha256: intakeDocSha256,
    intake_filename: intakeFilename,
    intake_source: intakeSource,
    review_report_hash: reviewReportHash,
    reference_id: referenceId,
    reference_version: referenceVersion,
    flags,
    proposed_redline_hash: proposedRedlineHash,
    redline_accepted: redlineAccepted,
    final_stamped_hash: finalStampedHash,
    final_ots_ref: finalOtsRef,
    final_signature: finalSignature,
    stamped_at: stampedAt
  });
}

/* -------------------------------------------------------------------------- */
/* Review-chain stage helpers (ptl.review-chains.v1 is extended, not replaced) */
/* -------------------------------------------------------------------------- */

export function normalizeReviewChain(chain) {
  return Array.isArray(chain)
    ? chain.filter((entry) => entry && typeof entry === 'object' && !Array.isArray(entry))
    : [];
}

export function isReviewStageEntry(entry) {
  return Boolean(entry) && typeof entry === 'object' && REVIEW_STAGES.includes(entry.stage);
}

/**
 * Append one legal-review stage entry to an existing review chain. Existing
 * entries (including v0.1 signed review notes) are preserved in order.
 */
export function appendReviewStage(chain, { stage, at, hash } = {}) {
  if (!REVIEW_STAGES.includes(stage)) throw new Error(`Unknown review stage "${stage}".`);
  const entry = {
    stage,
    at: typeof at === 'string' && at ? at : new Date().toISOString(),
    hash: String(hash ?? '').trim().toLowerCase()
  };
  return [...normalizeReviewChain(chain), entry];
}

export function reviewChainStageStatus(chain) {
  const stages = new Set(
    normalizeReviewChain(chain)
      .filter(isReviewStageEntry)
      .map((entry) => entry.stage)
  );
  return {
    CLAUSE_REVIEWED: stages.has('CLAUSE_REVIEWED'),
    REDLINE_DRAFTED: stages.has('REDLINE_DRAFTED'),
    FINAL_STAMPED: stages.has('FINAL_STAMPED')
  };
}

/* -------------------------------------------------------------------------- */
/* PII redaction for external mode (local token map only)                      */
/* -------------------------------------------------------------------------- */

const PII_STOPWORDS = new Set([
  'this', 'that', 'the', 'these', 'those', 'section', 'article', 'clause', 'paragraph',
  'exhibit', 'schedule', 'agreement', 'contract', 'promoter', 'fighter', 'party', 'parties',
  'whereas', 'notwithstanding', 'in', 'if', 'any', 'all', 'no', 'each', 'such', 'for',
  'upon', 'before', 'after', 'during', 'within', 'without', 'subject', 'except', 'as',
  'at', 'by', 'to', 'from', 'with', 'and', 'or', 'but', 'however', 'where', 'when',
  'while', 'not', 'it', 'its', 'they', 'their', 'there', 'here', 'now', 'therefore',
  'furthermore', 'moreover', 'additionally', 'finally', 'effective', 'dated', 'signed',
  'between', 'among', 'regarding', 'concerning', 'governing', 'law', 'venue', 'arbitration',
  'medical', 'weight', 'term', 'duration', 'exclusivity', 'cancellation', 'payment',
  'payments', 'purse', 'sponsorship', 'likeness', 'assignment', 'transfer', 'termination',
  'liability', 'waiver', 'champion', 'champions', 'force', 'majeure', 'monday', 'tuesday',
  'wednesday', 'thursday', 'friday', 'saturday', 'sunday', 'january', 'february', 'march',
  'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december',
  'reference', 'baseline', 'comparison', 'official', 'exclusive', 'confidential'
]);

const DATE_PATTERNS = [
  /\b\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?\b/g,
  /\b(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\s+\d{1,2}(?:,\s*\d{4})?\b/g,
  /\b\d{1,2}\s+(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{4}\b/g,
  /\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/g
];

const AMOUNT_PATTERNS = [
  /\$\s?\d[\d,]*(?:\.\d+)?/g,
  /\b\d[\d,]*(?:\.\d+)?\s*(?:USD|USDT|EUR|GBP)\b/gi
];

const PHONE_PATTERN = /(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]?\d{3}[\s.-]?\d{4}\b/g;
const LOCATION_PATTERN = /\b(in|at|near|within)\s+([A-Z][A-Za-z'’.-]*(?:\s+[A-Z][A-Za-z'’.-]*)*(?:,\s*[A-Z][A-Za-z'’.-]*(?:\s+[A-Z][A-Za-z'’.-]*)*)?)/g;
const PROPER_NOUN_PATTERN = /\b([A-Z][A-Za-z'’.-]*)(?:\s+([A-Z][A-Za-z'’.-]*))+\b/g;

function alphaSuffix(index) {
  let n = index;
  let out = '';
  while (n > 0) {
    n -= 1;
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26);
  }
  return out || 'A';
}

function replaceWithTokens(text, regex, prefix, makeToken, tokenMap, reverse, filter) {
  return text.replace(regex, (...args) => {
    const match = args[0];
    const offset = args[args.length - 2];
    const input = args[args.length - 1];
    if (filter && !filter({ match, offset, input, groups: args.slice(1, -2) })) return match;
    const key = `${prefix}:${match}`;
    let token = reverse.get(key);
    if (!token) {
      const count = Object.keys(tokenMap).filter((item) => item.startsWith(`[${prefix}_`)).length + 1;
      token = makeToken(count);
      // Extremely unlikely collision guard.
      while (tokenMap[token] !== undefined) token = makeToken(count + Object.keys(tokenMap).length + 1);
      tokenMap[token] = match;
      reverse.set(key, token);
    }
    return token;
  });
}

/**
 * Redact likely personal / identifying data before an optional external LLM
 * call. Returns the redacted text plus a LOCAL token map; callers must never
 * send or log the token map. Heuristic mode does not need this pass.
 */
export function redactPii(input) {
  const tokenMap = {};
  const reverse = new Map();
  let text = String(input ?? '');

  text = replaceWithTokens(text, PHONE_PATTERN, 'PHONE', (n) => `[PHONE_${n}]`, tokenMap, reverse);

  for (const pattern of DATE_PATTERNS) {
    text = replaceWithTokens(text, pattern, 'DATE', (n) => `[DATE_${n}]`, tokenMap, reverse);
  }

  for (const pattern of AMOUNT_PATTERNS) {
    text = replaceWithTokens(text, pattern, 'AMOUNT', (n) => `[AMOUNT_${n}]`, tokenMap, reverse);
  }

  text = text.replace(LOCATION_PATTERN, (match, preposition, location) => {
    const firstWord = location.split(/[\s,]/)[0] || '';
    if (PII_STOPWORDS.has(firstWord.toLowerCase())) return match;
    const key = `LOCATION:${location}`;
    let token = reverse.get(key);
    if (!token) {
      const count = Object.keys(tokenMap).filter((item) => item.startsWith('[LOCATION_')).length + 1;
      token = `[LOCATION_${count}]`;
      tokenMap[token] = location;
      reverse.set(key, token);
    }
    return `${preposition} ${token}`;
  });

  text = replaceWithTokens(
    text,
    PROPER_NOUN_PATTERN,
    'PARTY',
    (n) => `[PARTY_${alphaSuffix(n)}]`,
    tokenMap,
    reverse,
    ({ match }) => {
      const firstWord = match.split(/\s+/)[0] || '';
      if (PII_STOPWORDS.has(firstWord.toLowerCase())) return false;
      // Skip sequences that are only uppercase acronyms/initialisms.
      const words = match.split(/\s+/);
      if (words.every((word) => /^[A-Z0-9.&'-]+$/.test(word) && !/[a-z]/.test(word))) return false;
      return true;
    }
  );

  return { redactedText: text, tokenMap };
}

/** Replace redaction tokens in an LLM response using the local token map. */
export function detokenizePii(value, tokenMap) {
  if (!tokenMap || typeof tokenMap !== 'object') return value;
  const tokens = Object.keys(tokenMap).sort((a, b) => b.length - a.length);
  if (tokens.length === 0) return value;

  const walk = (item) => {
    if (typeof item === 'string') {
      let out = item;
      for (const token of tokens) out = out.split(token).join(String(tokenMap[token]));
      return out;
    }
    if (Array.isArray(item)) return item.map(walk);
    if (item && typeof item === 'object') {
      const out = {};
      for (const [key, val] of Object.entries(item)) out[key] = walk(val);
      return out;
    }
    return item;
  };
  return walk(value);
}

/* -------------------------------------------------------------------------- */
/* External response validation                                                */
/* -------------------------------------------------------------------------- */

/**
 * Validate/normalise a parsed external LLM review payload. Returns null when
 * the shape is unusable (caller falls back to heuristic mode).
 */
export function normalizeExternalReview(
  payload,
  { template, referenceId = null, referenceVersion = REFERENCE_VERSION, legalText = '' } = {}
) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const rawFlags = Array.isArray(payload.flags) ? payload.flags : null;
  if (!rawFlags) return null;
  if (rawFlags.length > MAX_FLAGS) return null;

  const defaultImpact = template?.asymmetry_defaults?.default_party_impact || 'mutual';
  const flags = [];
  for (const [index, raw] of rawFlags.entries()) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    if (raw.severity !== undefined && !SEVERITIES.includes(raw.severity)) return null;
    if (raw.party_impact !== undefined && !PARTY_IMPACTS.includes(raw.party_impact)) return null;
    const flag = sanitizeFlag(
      {
        ...raw,
        id: raw.id || `${template?.id || referenceId || 'EXTERNAL'}_FLAG_${index + 1}`
      },
      defaultImpact
    );
    if (!flag) return null;
    flags.push(flag);
  }

  const finalized = finalizeFlags(flags, template);
  const escalation_required = finalized.some((flag) => flag.escalation_recommended);
  const redline = typeof payload.redline_draft === 'string' && payload.redline_draft.trim()
    ? payload.redline_draft.trim().slice(0, 20_000)
    : null;

  return attachSocialAdvertising(
    {
      reference_id: template?.id || referenceId || null,
      reference_version: referenceVersion || REFERENCE_VERSION,
      flags: finalized,
      redline_draft: redline,
      escalation_required,
      disclaimer: LEGAL_REVIEW_DISCLAIMER
    },
    legalText
  );
}
