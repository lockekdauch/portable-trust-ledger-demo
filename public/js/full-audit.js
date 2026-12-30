/**
 * Full Audit (default-disabled scaffold).
 *
 * Pure ES module reusable in the browser and under `node --test` / the
 * stateless server. No DOM, no storage, no filesystem, no network, no clock.
 * The same input always produces the same canonical report and
 * `full_audit_hash`.
 *
 * The module itself is a deterministic building block. Exposure is gated in
 * `server.mjs`: `POST /api/full-audit` is disabled unless the server sets
 * `FULL_AUDIT_ENABLED=true`. The audit is a structural comparison, not legal
 * advice or a compliance check; every report and per-document review carries
 * the exact structural-comparison disclaimer.
 */
import { canonicalJSON, sha256Hex } from './canonical.js';
import {
  LEGAL_REVIEW_DISCLAIMER,
  REFERENCE_VERSION,
  hashReviewReport,
  parseContractClauses,
  runLegalReview
} from './legal-review.js';
import { aggregateSimpleReviews, simpleComparisonTemplates } from './ui-mode.js';

const encoder = new TextEncoder();

export const FULL_AUDIT_FORMAT = 'ptl-full-audit-v1';
export const FULL_AUDIT_VERSION = 1;
export const FULL_AUDIT_STATUS = 'scaffold-disabled-by-default';
export const FULL_AUDIT_SCOPE = 'full_audit';
export const FULL_AUDIT_DISCLAIMER = LEGAL_REVIEW_DISCLAIMER;
export const FULL_AUDIT_ROLES = ['bout', 'addendum', 'release', 'roster'];

export const MAX_FULL_AUDIT_DOCUMENTS = 12;
export const MAX_FULL_AUDIT_DOCUMENT_BYTES = 200 * 1024;
export const MAX_FULL_AUDIT_TOTAL_BYTES = 1024 * 1024;

export const CROSS_CHECK_IDS = [
  'CROSS_EXCLUSIVITY_CONFLICT',
  'CROSS_PURSE_DRIFT',
  'CROSS_ASSIGNMENT_CHAIN',
  'CROSS_LIKENESS_OVERREACH'
];

const MAX_EVIDENCE_EXCERPT = 260;
const MAX_SUMMARY_LENGTH = 200;
const MAX_ID_LENGTH = 80;
const MAX_LABEL_LENGTH = 200;

const REGION_PATTERN =
  /\b(united states(?: of america)?|u\.s\.a?\.?|usa|canada|mexico|brazil|europe|united kingdom|u\.k\.?|uk|asia|japan|australia|new zealand|nevada|california|texas|new york|florida|new jersey|pennsylvania|illinois|las vegas)\b/gi;

/* -------------------------------------------------------------------------- */
/* Validation and small deterministic helpers                                  */
/* -------------------------------------------------------------------------- */

function statusError(message, status) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function normalizeWhitespace(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function clip(value, maxLength = MAX_EVIDENCE_EXCERPT) {
  const text = normalizeWhitespace(value);
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength - 1).trimEnd()}…`;
}

function sentencesOf(text) {
  return String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .split(/\n+|(?<=[.!?])\s+/)
    .map((sentence) => normalizeWhitespace(sentence))
    .filter(Boolean);
}

function uniqueNumbers(values) {
  return [...new Set(values.filter((value) => Number.isFinite(value)))].sort((a, b) => a - b);
}

function uniqueStrings(values) {
  return [...new Set(values.filter((value) => typeof value === 'string' && value.length > 0))];
}

function sameNumberList(a, b) {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function sameMoneyList(a, b) {
  return a.length === b.length && a.every((value, index) => value.key === b[index].key);
}

function extractMonths(text) {
  const values = [];
  // Normalise legal parenthetical numerals ("one (1) year" / "three (3) months").
  const source = String(text ?? '').replace(/\(\s*(\d+(?:\.\d+)?)\s*\)/g, ' $1 ');
  for (const match of source.matchAll(/\b(\d+(?:\.\d+)?)\s*[- ]?\s*(months?|years?)\b/gi)) {
    const amount = Number(match[1]);
    if (!Number.isFinite(amount)) continue;
    values.push(/^year/i.test(match[2]) ? amount * 12 : amount);
  }
  return uniqueNumbers(values);
}

function extractPercents(text) {
  const values = [];
  for (const match of String(text ?? '').matchAll(/(\d+(?:\.\d+)?)\s*%/g)) {
    const amount = Number(match[1]);
    if (Number.isFinite(amount)) values.push(amount);
  }
  return uniqueNumbers(values);
}

function extractMoney(text) {
  const found = new Map();
  const source = String(text ?? '');
  const add = (raw, currency) => {
    const amount = Number(String(raw).replace(/,/g, ''));
    if (!Number.isFinite(amount)) return;
    const code = currency.toUpperCase();
    found.set(`${code}:${amount}`, { amount, currency: code, key: `${code}:${amount}` });
  };
  for (const match of source.matchAll(/\$\s*([0-9][0-9,]*(?:\.[0-9]+)?)/g)) add(match[1], 'USD');
  for (const match of source.matchAll(/\b(USDT|USD|EUR|GBP)\s*([0-9][0-9,]*(?:\.[0-9]+)?)/gi)) add(match[2], match[1]);
  for (const match of source.matchAll(/\b([0-9][0-9,]*(?:\.[0-9]+)?)\s*(USDT|USD|EUR|GBP)\b/gi)) {
    add(match[1], match[2]);
  }
  return [...found.values()].sort((a, b) =>
    a.currency < b.currency ? -1 : a.currency > b.currency ? 1 : a.amount - b.amount
  );
}

function extractPurseAmounts(sentences) {
  const combined = sentences.join(' ');
  const found = new Map(extractMoney(combined).map((item) => [item.key, item]));
  // Fall back to bare amounts that directly follow purse language ("purse of
  // 10,000", "win bonus is 2,500") without a currency symbol.
  for (const match of combined.matchAll(
    /\b(?:purse|show money|show pay|win bonus|fight fee|fighter(?:'s)? fee|compensation)\b[^.$0-9%]{0,24}?\b(?:of|is|are|equals?|totals?|:|amounting to)?\s*(?:(USDT|USD|EUR|GBP)\s*)?([0-9][0-9,]*(?:\.[0-9]+)?)(?!\s*%|\d)/gi
  )) {
    const amount = Number(match[2].replace(/,/g, ''));
    if (!Number.isFinite(amount)) continue;
    const currency = (match[1] || 'USD').toUpperCase();
    const key = `${currency}:${amount}`;
    if (!found.has(key)) found.set(key, { amount, currency, key });
  }
  return [...found.values()].sort((a, b) =>
    a.currency < b.currency ? -1 : a.currency > b.currency ? 1 : a.amount - b.amount
  );
}

function extractRegions(text) {
  const regions = [];
  for (const match of String(text ?? '').matchAll(REGION_PATTERN)) {
    let region = normalizeWhitespace(match[0]).toLowerCase().replace(/\.$/, '');
    if (region === 'usa' || region === 'u.s' || region === 'u.s.a' || region === 'us') region = 'united states';
    if (region === 'uk' || region === 'u.k') region = 'united kingdom';
    regions.push(region);
  }
  return uniqueStrings(regions);
}

function normalizeRole(role) {
  return typeof role === 'string' ? role.trim().toLowerCase() : '';
}

/**
 * Validate and normalise the request documents. Throws an Error with a
 * `.status` (400 for malformed payloads, 413 for exceeded limits) so both the
 * server and direct callers get the same deterministic guard rails.
 */
export function validateFullAuditDocuments(documents, limits = {}) {
  const maxDocuments = Number.isInteger(limits.maxDocuments) ? limits.maxDocuments : MAX_FULL_AUDIT_DOCUMENTS;
  const maxDocumentBytes = Number.isInteger(limits.maxDocumentBytes)
    ? limits.maxDocumentBytes
    : MAX_FULL_AUDIT_DOCUMENT_BYTES;
  const maxTotalBytes = Number.isInteger(limits.maxTotalBytes) ? limits.maxTotalBytes : MAX_FULL_AUDIT_TOTAL_BYTES;

  if (!Array.isArray(documents)) throw statusError('documents must be an array.', 400);
  if (documents.length === 0) throw statusError('documents must contain at least one document.', 400);
  if (documents.length > maxDocuments) {
    throw statusError(`documents exceeds the ${maxDocuments}-document limit.`, 413);
  }

  const seenIds = new Set();
  const normalized = [];
  let totalBytes = 0;

  for (let index = 0; index < documents.length; index += 1) {
    const raw = documents[index];
    const where = `documents[${index}]`;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw statusError(`${where} must be an object.`, 400);
    }

    const id = typeof raw.id === 'string' ? raw.id.trim() : '';
    if (!id) throw statusError(`${where}.id must be a non-empty string.`, 400);
    if (id.length > MAX_ID_LENGTH) throw statusError(`${where}.id exceeds ${MAX_ID_LENGTH} characters.`, 400);
    if (seenIds.has(id)) throw statusError(`${where}.id "${id}" is duplicated.`, 400);
    seenIds.add(id);

    const suppliedLabel = typeof raw.label === 'string' ? raw.label.trim() : '';
    const label = suppliedLabel || id;
    if (label.length > MAX_LABEL_LENGTH) {
      throw statusError(`${where}.label exceeds ${MAX_LABEL_LENGTH} characters.`, 400);
    }

    const role = normalizeRole(raw.role);
    if (!FULL_AUDIT_ROLES.includes(role)) {
      throw statusError(`${where}.role must be one of: ${FULL_AUDIT_ROLES.join(', ')}.`, 400);
    }

    if (typeof raw.text !== 'string') throw statusError(`${where}.text must be a string.`, 400);
    const bytes = encoder.encode(raw.text).length;
    if (bytes > maxDocumentBytes) {
      throw statusError(`${where}.text exceeds the ${maxDocumentBytes}-byte limit.`, 413);
    }
    totalBytes += bytes;
    if (totalBytes > maxTotalBytes) {
      throw statusError(`documents total size exceeds the ${maxTotalBytes}-byte limit.`, 413);
    }

    normalized.push({ id, label, role, text: raw.text });
  }

  return normalized;
}

/* -------------------------------------------------------------------------- */
/* Per-document review (existing deterministic heuristic engine)               */
/* -------------------------------------------------------------------------- */

function resolveLibrary(options = {}, fallbackLibrary = null) {
  const direct = options && typeof options === 'object' ? options.library || fallbackLibrary : fallbackLibrary;
  if (Array.isArray(direct)) {
    return { version: REFERENCE_VERSION, templates: direct, disclaimer: LEGAL_REVIEW_DISCLAIMER };
  }
  if (direct && typeof direct === 'object' && Array.isArray(direct.templates)) return direct;
  const templates = options && typeof options === 'object' && Array.isArray(options.templates) ? options.templates : null;
  if (templates) {
    return {
      version: typeof options.referenceVersion === 'string' && options.referenceVersion ? options.referenceVersion : REFERENCE_VERSION,
      templates,
      disclaimer: LEGAL_REVIEW_DISCLAIMER
    };
  }
  return null;
}

async function reviewDocument(document, library) {
  const comparable = library ? simpleComparisonTemplates(library) : [];
  if (!comparable.length) {
    // No reference library supplied: still run the existing deterministic
    // entry point per document so the report shape and hashing stay stable.
    const { review_report, report_hash } = await runLegalReview({
      baselineTerms: '',
      legalText: document.text,
      template: null,
      referenceId: null,
      referenceVersion: library?.version || REFERENCE_VERSION
    });
    return { review_report, review_report_hash: report_hash };
  }

  const results = [];
  for (const template of comparable) {
    const { review_report } = await runLegalReview({
      baselineTerms: '',
      legalText: document.text,
      template,
      referenceId: template.id,
      referenceVersion: library.version || REFERENCE_VERSION
    });
    results.push({ reference_id: template.id, review_report });
  }
  const { review_report, report_hash } = await aggregateSimpleReviews(library, results);
  return { review_report, review_report_hash: report_hash };
}

function flagsSummary(flags) {
  const list = Array.isArray(flags) ? flags : [];
  return {
    total: list.length,
    major: list.filter((flag) => flag.severity === 'major').length,
    minor: list.filter((flag) => flag.severity === 'minor').length,
    truncated: list.some((flag) => flag.id === 'TRUNCATED')
  };
}

/* -------------------------------------------------------------------------- */
/* Cross-document check helpers                                                */
/* -------------------------------------------------------------------------- */

function collectEvidence(entries, clauseRegex, sentenceRegex = clauseRegex) {
  const evidence = [];
  for (const entry of entries) {
    const clauses = entry.clauses.filter((clause) => clauseRegex.test(clause.text));
    for (const clause of clauses) {
      const matching = sentencesOf(clause.text).filter((item) => sentenceRegex.test(item));
      // Prefer the most substantive matching sentence over a bare heading.
      const sentence = matching.sort((a, b) => b.length - a.length)[0];
      if (sentence || clause.text) {
        evidence.push({
          document_id: entry.doc.id,
          clause_ref: clause.ref,
          excerpt: clip(sentence || clause.text)
        });
        break;
      }
    }
  }
  return evidence;
}

function makeFinding(id, { summary, documentIds, evidence, details }) {
  const uniqueEvidence = [];
  const seen = new Set();
  for (const item of evidence) {
    if (!item) continue;
    const key = `${item.document_id}|${item.clause_ref}|${item.excerpt}`;
    if (seen.has(key)) continue;
    seen.add(key);
    uniqueEvidence.push(item);
  }
  return {
    id,
    severity: 'major',
    party_impact: 'fighter',
    clause_ref: 'Cross-document',
    document_ids: uniqueStrings(documentIds),
    summary: clip(summary, MAX_SUMMARY_LENGTH),
    evidence: uniqueEvidence,
    details,
    escalation_recommended: true
  };
}

/* -------------------------------------------------------------------------- */
/* 1. CROSS_EXCLUSIVITY_CONFLICT                                               */
/* -------------------------------------------------------------------------- */

const EXCLUSIVITY_CLAUSE_RE =
  /\b(?:exclusiv\w*|promotional rights?|territorial rights?|territor(?:y|ies)|geographic(?:al)? (?:radius|limit|area|scope)|non[- ]?compete)\b/i;

function exclusivityProfile(entry) {
  const exclusivityClauses = entry.clauses.filter((clause) => EXCLUSIVITY_CLAUSE_RE.test(clause.text));
  const termClauses = entry.clauses.filter((clause) => /\b(?:term|duration)\b/i.test(clause.text));
  const directText = exclusivityClauses.map((clause) => clause.text).join(' ');
  const directSentences = exclusivityClauses.flatMap((clause) => sentencesOf(clause.text));
  const termText = termClauses.map((clause) => clause.text).join(' ');

  const directMonths = uniqueNumbers(directSentences.flatMap((sentence) => extractMonths(sentence)));
  const months = directMonths.length ? directMonths : extractMonths(termText);
  if (!exclusivityClauses.length && !months.length) return null;

  // Ignore the bare clause heading ("Exclusivity.") when classifying polarity.
  const grantSentences = directSentences
    .filter((sentence) => !/^(?:section\s+\d+\s+)?exclusiv(?:e|ity)[\s.:;-]*$/i.test(sentence))
    .map((sentence) =>
      sentence.replace(/^(?:section\s+\d+\s+)?exclusiv(?:e|ity)\b[\s.:;-]*/i, '')
    )
    .filter(Boolean);
  const grantText = grantSentences.join(' ');
  const nonExclusivePattern = /\bnon[\s-]?exclusive\b|\bnot\s+(?:be\s+)?exclusive\b|\bno\s+exclusivity\b/i;
  const nonExclusive = nonExclusivePattern.test(grantText);
  const exclusive = /\bexclusiv(?:e|ity)\b/i.test(grantText.replace(new RegExp(nonExclusivePattern.source, 'gi'), ' '));
  const polarity = nonExclusive && exclusive ? 'mixed' : nonExclusive ? 'non-exclusive' : exclusive ? 'exclusive' : null;

  const scopeText = directText || termText;
  const unlimited =
    /\b(?:worldwide|global(?:ly)?|anywhere|universe|all territories|all countries|any country|throughout (?:the )?world|entire world|in any territory|without (?:a )?(?:geographic|territorial) limit|no (?:geographic|territorial) limit|unlimited (?:geographic|territorial)?(?: radius| territory| reach)?)\b/i.test(
      scopeText
    );
  const radius = uniqueNumbers(
    [...scopeText.matchAll(/\b(\d+(?:\.\d+)?)\s*miles?\b/gi)].map((match) => Number(match[1]))
  );
  const regions = extractRegions(scopeText);
  const territoryKey = unlimited
    ? 'worldwide'
    : radius.length
      ? `radius:${radius.join(',')}`
      : regions.length
        ? `regions:${regions.join(',')}`
        : null;

  return {
    polarity,
    months,
    territory: { unlimited, radius, regions, key: territoryKey },
    clauses: exclusivityClauses
  };
}

function detectExclusivity(entries) {
  const profiles = entries.map((entry) => ({ entry, profile: exclusivityProfile(entry) }));
  const pairs = [];

  for (let i = 0; i < profiles.length; i += 1) {
    for (let j = i + 1; j < profiles.length; j += 1) {
      const a = profiles[i];
      const b = profiles[j];
      if (!a.profile || !b.profile) continue;
      const differences = [];

      if (a.profile.polarity && b.profile.polarity && a.profile.polarity !== b.profile.polarity) {
        differences.push({
          aspect: 'exclusivity',
          values: [
            { document_id: a.entry.doc.id, value: a.profile.polarity },
            { document_id: b.entry.doc.id, value: b.profile.polarity }
          ]
        });
      }
      if (
        a.profile.months.length &&
        b.profile.months.length &&
        !sameNumberList(a.profile.months, b.profile.months)
      ) {
        differences.push({
          aspect: 'term_months',
          values: [
            { document_id: a.entry.doc.id, value: a.profile.months },
            { document_id: b.entry.doc.id, value: b.profile.months }
          ]
        });
      }
      if (a.profile.territory.key && b.profile.territory.key && a.profile.territory.key !== b.profile.territory.key) {
        differences.push({
          aspect: 'territory',
          values: [
            { document_id: a.entry.doc.id, value: a.profile.territory.key },
            { document_id: b.entry.doc.id, value: b.profile.territory.key }
          ]
        });
      }
      if (!differences.length) continue;

      pairs.push({
        document_ids: [a.entry.doc.id, b.entry.doc.id],
        differences
      });
    }
  }

  if (!pairs.length) return [];

  const documentIds = uniqueStrings(pairs.flatMap((pair) => pair.document_ids));
  const aspects = uniqueStrings(pairs.flatMap((pair) => pair.differences.map((difference) => difference.aspect)));
  const evidence = collectEvidence(
    entries.filter((entry) => documentIds.includes(entry.doc.id)),
    EXCLUSIVITY_CLAUSE_RE,
    /exclusiv|promotional rights?|territorial|territor(?:y|ies)|geographic|non[- ]?compete/i
  );

  return [
    makeFinding('CROSS_EXCLUSIVITY_CONFLICT', {
      summary: `Conflicting exclusivity terms across documents (${aspects.join(', ')}).`,
      documentIds,
      evidence,
      details: { pairs }
    })
  ];
}

/* -------------------------------------------------------------------------- */
/* 2. CROSS_PURSE_DRIFT                                                        */
/* -------------------------------------------------------------------------- */

const PURSE_CLAUSE_RE =
  /\b(?:purse|show money|show pay|win bonus|fight fee|fighter(?:'s)? fee|compensation|deduct\w*|withhold\w*|fines?|penalt\w*|escrow|holdback|hold back|held in trust|trust account)\b/i;

function purseProfile(entry) {
  const clauses = entry.clauses.filter((clause) => PURSE_CLAUSE_RE.test(clause.text));
  if (!clauses.length) return null;

  const allSentences = clauses.flatMap((clause) => sentencesOf(clause.text));
  const escrowSentences = allSentences.filter((sentence) =>
    /\b(?:escrow|holdback|hold back|held in trust|trust account)\b/i.test(sentence)
  );
  const deductionSentences = allSentences.filter((sentence) =>
    /\b(?:deduct\w*|withhold\w*|fines?|penalt\w*|charge[- ]?back|offset|set[- ]?off)\b/i.test(sentence)
  );
  const purseSentences = allSentences.filter((sentence) =>
    /\b(?:purse|show money|show pay|win bonus|fight fee|fighter(?:'s)? fee|compensation|pay(?:s|able|ment)?|paid)\b/i.test(
      sentence
    )
  );

  const escrowAmounts = extractMoney(escrowSentences.join(' '));
  const escrowAmountKeys = new Set(escrowAmounts.map((item) => item.key));
  const purseAmounts = extractPurseAmounts(purseSentences).filter((item) => !escrowAmountKeys.has(item.key));
  const escrowPercents = extractPercents(escrowSentences.join(' '));

  const escrowMentioned = escrowSentences.length > 0;
  const escrowProhibited = escrowSentences.some((sentence) =>
    /\b(?:no\s+escrow|without\s+(?:an?\s+)?escrow|no\s+holdback|without\s+(?:a\s+)?holdback|not\s+(?:be\s+)?held\s+in\s+trust|escrow\s+(?:is|shall\s+be)\s+(?:not|released|discontinued|eliminated)|(?:shall|will)\s+not\s+(?:hold|withhold|retain)[^.]{0,50}\bescrow\b)\b/i.test(
      sentence
    )
  );
  const escrowKey = !escrowMentioned
    ? null
    : escrowProhibited
      ? 'prohibited'
      : escrowPercents.length || escrowAmounts.length
        ? `terms:${canonicalJSON({ amounts: escrowAmounts.map((item) => item.key), percents: escrowPercents })}`
        : 'unspecified';

  const deductionMentioned = deductionSentences.length > 0;
  const deductionProhibited = deductionSentences.some((sentence) =>
    /\b(?:no\s+(?:deductions?|fines?|withholdings?|offsets?)|without\s+(?:any\s+)?(?:deductions?|withholdings?|fines?)|(?:shall|will|may)\s+not\s+(?:deduct|withhold|fine|penali[sz]e|offset))\b/i.test(
      sentence
    )
  );
  const deductionText = deductionSentences.join(' ');
  const deductionUnbounded =
    deductionMentioned &&
    !deductionProhibited &&
    /\b(?:unlimited|any\s+amount|without\s+limit|sole\s+(?:and\s+absolute\s+)?discretion|at\s+(?:the\s+)?(?:promoter(?:'s)?|its)\s+(?:sole\s+)?discretion|as\s+(?:the\s+)?promoter\s+(?:deems|determines|wishes|sees\s+fit)|discretionary|for\s+any\s+reason|at\s+will)\b/i.test(
      deductionText
    );
  const deductionBounded =
    deductionMentioned &&
    !deductionUnbounded &&
    /\b(?:not\s+to\s+exceed|up\s+to|maximum\s+of|capped\s+at|cap\s+of|no\s+more\s+than|(?:capped|limited)\s+(?:at|to)|itemi[sz]ed|documented|reasonable|pre[- ]?approved|approved\s+in\s+writing|prior\s+written\s+(?:approval|consent)|incurred|receipts?)\b|\b\d+(?:\.\d+)?\s*%/i.test(
      deductionText
    );
  const deductionPercents = extractPercents(deductionText);

  return {
    clauses,
    purseAmounts,
    deductions: {
      mentioned: deductionMentioned,
      prohibited: deductionProhibited,
      unbounded: deductionUnbounded,
      bounded: deductionBounded,
      percents: deductionPercents
    },
    escrow: {
      mentioned: escrowMentioned,
      prohibited: escrowProhibited,
      percents: escrowPercents,
      amounts: escrowAmounts,
      key: escrowKey
    }
  };
}

function detectPurse(entries) {
  const profiles = entries.map((entry) => ({ entry, profile: purseProfile(entry) }));
  const pairs = [];

  for (let i = 0; i < profiles.length; i += 1) {
    for (let j = i + 1; j < profiles.length; j += 1) {
      const a = profiles[i];
      const b = profiles[j];
      if (!a.profile || !b.profile) continue;
      const differences = [];

      if (
        a.profile.purseAmounts.length &&
        b.profile.purseAmounts.length &&
        !sameMoneyList(a.profile.purseAmounts, b.profile.purseAmounts)
      ) {
        differences.push({
          aspect: 'purse_amount',
          values: [
            { document_id: a.entry.doc.id, value: a.profile.purseAmounts.map((item) => item.key) },
            { document_id: b.entry.doc.id, value: b.profile.purseAmounts.map((item) => item.key) }
          ]
        });
      }

      const ad = a.profile.deductions;
      const bd = b.profile.deductions;
      const deductionConflict =
        (ad.unbounded && bd.bounded && !bd.unbounded) ||
        (bd.unbounded && ad.bounded && !ad.unbounded) ||
        (ad.prohibited && bd.mentioned && !bd.prohibited) ||
        (bd.prohibited && ad.mentioned && !ad.prohibited) ||
        (ad.mentioned &&
          bd.mentioned &&
          ad.percents.length &&
          bd.percents.length &&
          !sameNumberList(ad.percents, bd.percents));
      if (deductionConflict) {
        differences.push({
          aspect: 'deductions',
          values: [
            { document_id: a.entry.doc.id, value: ad },
            { document_id: b.entry.doc.id, value: bd }
          ]
        });
      }

      if (a.profile.escrow.mentioned && b.profile.escrow.mentioned && a.profile.escrow.key !== b.profile.escrow.key) {
        differences.push({
          aspect: 'escrow',
          values: [
            { document_id: a.entry.doc.id, value: a.profile.escrow.key },
            { document_id: b.entry.doc.id, value: b.profile.escrow.key }
          ]
        });
      }

      if (!differences.length) continue;
      pairs.push({ document_ids: [a.entry.doc.id, b.entry.doc.id], differences });
    }
  }

  if (!pairs.length) return [];

  const documentIds = uniqueStrings(pairs.flatMap((pair) => pair.document_ids));
  const aspects = uniqueStrings(pairs.flatMap((pair) => pair.differences.map((difference) => difference.aspect)));
  const evidence = collectEvidence(
    entries.filter((entry) => documentIds.includes(entry.doc.id)),
    PURSE_CLAUSE_RE,
    /purse|show money|show pay|win bonus|compensation|deduct|withhold|fine|penalt|escrow|holdback|held in trust/i
  );

  return [
    makeFinding('CROSS_PURSE_DRIFT', {
      summary: `Conflicting purse, deduction, or escrow terms across documents (${aspects.join(', ')}).`,
      documentIds,
      evidence,
      details: { pairs }
    })
  ];
}

/* -------------------------------------------------------------------------- */
/* 3. CROSS_ASSIGNMENT_CHAIN                                                   */
/* -------------------------------------------------------------------------- */

const ASSIGNMENT_CLAUSE_RE =
  /\b(?:assign(?:ment|ed|s|able|ing)?|novat\w*|sublicen[cs]\w*|transfer(?:s|red|ring)?)\b/i;
const ASSIGNMENT_HEADING_RE = /^(?:section\s+\d+\s+)?(?:assignment|transfer|novation)\b/i;
const AGREEMENT_ASSIGNMENT_CONTEXT_RE =
  /\b(?:assign\w*|transfer\w*)\s+(?:this\s+|the\s+)?(?:agreement|contract)\b|\b(?:assign\w*|transfer\w*)\s+(?:all\s+|any\s+)?(?:of\s+)?(?:its\s+|the\s+)?(?:rights?|obligations?)\s+(?:here)?under\s+(?:this\s+)?(?:agreement|contract)\b|\b(?:rights?|obligations?)\s+(?:here)?under\s+(?:this\s+)?(?:agreement|contract)\b|\bsuccessors?\s+and\s+assigns?\b/i;
const IP_ASSIGNMENT_RE =
  /\bassign(?:s|ed|ing)?\b[^.]{0,110}\b(?:likeness|image|portrait|intellectual property|\bIP\b|copyright|trademark|merchandis\w*|merch|biographical)\b/i;

function isAgreementAssignment(clause, sentence) {
  // "Likeness. The Fighter assigns ... name, likeness and IP" is an IP
  // assignment, not an assignment/transfer of the agreement itself.
  if (IP_ASSIGNMENT_RE.test(sentence) && !AGREEMENT_ASSIGNMENT_CONTEXT_RE.test(sentence)) {
    return ASSIGNMENT_HEADING_RE.test(clause.text) && /\b(?:agreement|contract)\b/i.test(sentence);
  }
  return true;
}

function assignmentProfile(entry) {
  const clauses = entry.clauses.filter((clause) => ASSIGNMENT_CLAUSE_RE.test(clause.text));
  if (!clauses.length) return null;

  let present = false;
  let allowsWithoutConsent = false;
  let requiresConsent = false;
  let prohibits = false;
  const sentences = [];

  for (const clause of clauses) {
    for (const sentence of sentencesOf(clause.text)) {
      if (!ASSIGNMENT_CLAUSE_RE.test(sentence)) continue;
      if (!isAgreementAssignment(clause, sentence)) continue;
      present = true;
      sentences.push(sentence);

      const hasConsent = /\b(?:consent|approval)\b/i.test(sentence);
      const negative =
        /\b(?:neither\s+(?:party|fighter|promoter)|may\s+not|shall\s+not|can\s?not|cannot|will\s+not|is\s+not\s+permitted|are\s+not\s+permitted|not\s+be\s+(?:assigned|transferred)|non[- ]?assignable|no\s+(?:party|assignment))\b/i.test(
          sentence
        ) ||
        /\b(?:assign(?:ment)?|transfer)\b[^.]{0,70}\b(?:prohibited|forbidden|void)\b/i.test(sentence);
      const explicitWithout =
        /\bwithout\s+(?:the\s+)?(?:fighter(?:'s)?\s+|other\s+party(?:'s)?\s+|prior\s+|written\s+)*(?:consent|approval)\b/i.test(
          sentence
        ) || /\bwithout\s+(?:restriction|limitation)\b/i.test(sentence);
      const positivePermission =
        /\b(?:may|can|reserves?\s+the\s+right\s+to|is\s+entitled\s+to|shall\s+be\s+entitled\s+to|is\s+permitted\s+to|has\s+the\s+right\s+to)\b[^.]{0,110}\b(?:assign|transfer|sublicense|novate)\b/i.test(
          sentence
        ) ||
        /\b(?:may\s+be\s+assigned|are\s+assignable|is\s+assignable|assignable\s+by|freely\s+assignable|assignable\s+without)\b/i.test(sentence) ||
        /\b(?:assign(?:ment)?|transfer)\b[^.]{0,90}\b(?:permitted|allowed)\b/i.test(sentence);

      if (negative) {
        prohibits = true;
        if (hasConsent || explicitWithout) requiresConsent = true;
        continue;
      }
      if (explicitWithout) {
        allowsWithoutConsent = true;
        continue;
      }
      if (hasConsent) {
        requiresConsent = true;
        continue;
      }
      if (positivePermission) allowsWithoutConsent = true;
    }
  }

  if (!present) return null;
  return { clauses, sentences, allowsWithoutConsent, requiresConsent, prohibits };
}

function lacksConsentProtection(profile) {
  if (!profile) return false;
  return profile.allowsWithoutConsent || (!profile.requiresConsent && !profile.prohibits);
}

function detectAssignment(entries) {
  const profiles = entries.map((entry) => ({ entry, profile: assignmentProfile(entry) }));
  const pairs = [];

  for (let i = 0; i < profiles.length; i += 1) {
    for (let j = i + 1; j < profiles.length; j += 1) {
      const a = profiles[i];
      const b = profiles[j];
      if (!a.profile && !b.profile) continue;

      const aLacks = lacksConsentProtection(a.profile);
      const bLacks = lacksConsentProtection(b.profile);
      if (!aLacks && !bLacks) continue;

      const issues = [];
      if (aLacks) {
        issues.push(
          b.profile && b.profile.requiresConsent
            ? 'consent_mismatch'
            : b.profile
              ? 'missing_matching_consent'
              : 'missing_consent_in_other_document'
        );
      }
      if (bLacks) {
        issues.push(
          a.profile && a.profile.requiresConsent
            ? 'consent_mismatch'
            : a.profile
              ? 'missing_matching_consent'
              : 'missing_consent_in_other_document'
        );
      }
      pairs.push({
        document_ids: [a.entry.doc.id, b.entry.doc.id],
        issues: uniqueStrings(issues)
      });
    }
  }

  if (!pairs.length) return [];

  const documentIds = uniqueStrings(pairs.flatMap((pair) => pair.document_ids));
  const evidence = collectEvidence(
    entries.filter((entry) => documentIds.includes(entry.doc.id)),
    ASSIGNMENT_CLAUSE_RE,
    ASSIGNMENT_CLAUSE_RE
  );

  return [
    makeFinding('CROSS_ASSIGNMENT_CHAIN', {
      summary: `Assignment/transfer clause in ${documentIds.join(', ')} lacks matching consent protection across documents.`,
      documentIds,
      evidence,
      details: { pairs }
    })
  ];
}

/* -------------------------------------------------------------------------- */
/* 4. CROSS_LIKENESS_OVERREACH                                                 */
/* -------------------------------------------------------------------------- */

const LIKENESS_CLAUSE_RE =
  /\b(?:likeness|image rights?|publicity rights?|right of publicity|portrait|photograph\w*|name and likeness|biographical (?:information|material)|merchandis\w*|merch|endorsement\w*|sponsorship rights?|intellectual property|IP rights?|IP|trademark\w*|copyright\w*|brand rights?)\b/i;

function likenessProfile(entry) {
  const clauses = entry.clauses.filter((clause) => LIKENESS_CLAUSE_RE.test(clause.text));
  if (!clauses.length) return null;

  const sentences = clauses.flatMap((clause) => sentencesOf(clause.text));
  const text = sentences.join(' ') || clauses.map((clause) => clause.text).join(' ');
  const carveout = /\b(?:shall not (?:include|use|apply|grant)|does not (?:include|grant)|excluded|excluding|fighter retains|retains? all (?:rights|likeness)|no (?:merchandis\w*|endorsement\w*|likeness rights))\b/i.test(
    text
  );
  const consent = /\b(?:prior\s+)?(?:written\s+)?(?:consent|approval)\b/i.test(text);
  const promoOnly =
    /\b(?:promotion(?:al)? (?:purposes?|materials?|use)|to promote (?:the )?(?:bout|event|fight)|event (?:broadcast|footage)|live (?:broadcast|event)|bout (?:footage|broadcast)|editorial use|news coverage)\b/i.test(
      text
    );
  const months = extractMonths(text);
  const worldwide =
    /\b(?:worldwide|global(?:ly)?|anywhere|universe|all territories|all countries|any country|throughout (?:the )?world|entire world|in any territory|without (?:a )?(?:geographic|territorial) limit|no (?:geographic|territorial) limit)\b/i.test(
      text
    );
  const radius = uniqueNumbers([...text.matchAll(/\b(\d+(?:\.\d+)?)\s*miles?\b/gi)].map((match) => Number(match[1])));
  const territoryKey = worldwide ? 'worldwide' : radius.length ? `radius:${radius.join(',')}` : null;

  const grantText = sentences
    .filter(
      (sentence) =>
        !/\b(?:shall not|does not|will not|no\s+(?:rights?|merchandis\w*|endorsement\w*|likeness)|fighter retains|retains? all)\b/i.test(
          sentence
        )
    )
    .map((sentence) => sentence.replace(/,?\s*(?:excluding|except(?:\s+for)?|but not)\b[^.]*/gi, ''))
    .join(' ');
  const perpetual = /\b(?:perpetual|in perpetuity|forever|indefinite|indefinitely|without (?:a )?(?:time|duration|expiration) limit|no (?:time|duration|expiration) limit|no expiration)\b/i.test(
    grantText
  );
  const worldwideGrant =
    /\b(?:worldwide|global(?:ly)?|anywhere|universe|all territories|all countries|any country|throughout (?:the )?world|entire world|in any territory)\b/i.test(
      grantText
    ) ||
    (worldwide && !carveout);
  const allMedia = /\b(?:all media|any(?: and all)? media|all formats|now known or hereafter devised|existing or future media|all platforms|unlimited media|all forms? of (?:media|exploitation)|media now known)\b/i.test(
    grantText
  );
  const merchEndorsement = /\b(?:merchandis\w*|merch|endorsement\w*|sponsorship\w*|trademark\w*|copyright\w*|intellectual property|IP|all\s+ip\b|brand rights?)\b/i.test(
    grantText
  );
  const unrestricted = /\b(?:without restriction|without limitation|unlimited (?:use|rights?|exploitation)|sole (?:and absolute )?discretion|royalty[- ]free|irrevocable|freely assignable|sub-?licens\w*|sublicens\w*|assign(?:able)?\s+to\s+any|(?:owns?|shall\s+own)\s+all\s+(?:right|rights)|any\s+(?:commercial\s+)?purpose(?:s)?|any\s+and\s+all\s+purposes|all purposes|all right, title and interest)\b/i.test(
    grantText
  );

  const broad = {
    perpetual,
    worldwide: worldwideGrant,
    all_media: allMedia,
    merch_endorsement: merchEndorsement,
    unrestricted
  };
  const broadReasons = Object.entries(broad)
    .filter(([, enabled]) => enabled)
    .map(([key]) => key);
  const hasLimits = consent || promoOnly || carveout || months.length > 0 || (Boolean(territoryKey) && !worldwide);
  const overreach =
    broadReasons.length > 0 &&
    (!hasLimits || (perpetual && !carveout) || (!consent && (worldwideGrant || merchEndorsement)));

  return {
    clauses,
    sentences,
    consent,
    promoOnly,
    carveout,
    months,
    territoryKey,
    worldwide: worldwideGrant,
    broadReasons,
    hasLimits,
    overreach
  };
}

function detectLikeness(entries) {
  const profiles = entries.map((entry) => ({ entry, profile: likenessProfile(entry) }));
  const pairs = [];

  for (let i = 0; i < profiles.length; i += 1) {
    for (let j = i + 1; j < profiles.length; j += 1) {
      const a = profiles[i];
      const b = profiles[j];
      if (!a.profile && !b.profile) continue;
      const aHasBroad = Boolean(a.profile && a.profile.broadReasons.length);
      const bHasBroad = Boolean(b.profile && b.profile.broadReasons.length);
      if (!aHasBroad && !bHasBroad) continue;

      const reasons = [];
      if (a.profile?.overreach) reasons.push('broad_rights_without_scope_alignment');
      if (b.profile?.overreach) reasons.push('broad_rights_without_scope_alignment');

      if (a.profile && b.profile) {
        if (a.profile.months.length && b.profile.months.length && !sameNumberList(a.profile.months, b.profile.months)) {
          reasons.push('scope_mismatch');
        }
        if (a.profile.territoryKey && b.profile.territoryKey && a.profile.territoryKey !== b.profile.territoryKey) {
          reasons.push('scope_mismatch');
        }
        if (a.profile.consent !== b.profile.consent && (aHasBroad || bHasBroad)) reasons.push('scope_mismatch');
        if ((a.profile.promoOnly && !b.profile.promoOnly) || (b.profile.promoOnly && !a.profile.promoOnly)) {
          reasons.push('scope_mismatch');
        }
      } else if (aHasBroad || bHasBroad) {
        // One document grants broad rights while the other is silent on
        // likeness/merchandising/IP scope or consent.
        reasons.push('silent_document_without_scope_alignment');
      }

      const uniqueReasons = uniqueStrings(reasons);
      if (!uniqueReasons.length) continue;
      pairs.push({ document_ids: [a.entry.doc.id, b.entry.doc.id], issues: uniqueReasons });
    }
  }

  if (!pairs.length) return [];

  const documentIds = uniqueStrings(pairs.flatMap((pair) => pair.document_ids));
  const evidence = collectEvidence(
    entries.filter((entry) => documentIds.includes(entry.doc.id)),
    LIKENESS_CLAUSE_RE,
    LIKENESS_CLAUSE_RE
  );

  return [
    makeFinding('CROSS_LIKENESS_OVERREACH', {
      summary: `Broad likeness, merchandising, or IP rights in ${documentIds.join(', ')} lack matching scope alignment across documents.`,
      documentIds,
      evidence,
      details: { pairs }
    })
  ];
}

/* -------------------------------------------------------------------------- */
/* Party balance + canonical hash                                              */
/* -------------------------------------------------------------------------- */

function computePartyBalance(documentReports, crossChecks) {
  const allFlags = [
    ...documentReports.flatMap((report) => (Array.isArray(report.review_report.flags) ? report.review_report.flags : [])),
    ...crossChecks
  ];
  return {
    fighter_adverse_count: allFlags.filter((flag) => flag.party_impact === 'fighter').length,
    promoter_adverse_count: allFlags.filter((flag) => flag.party_impact === 'promoter').length,
    mutual_flags: allFlags.filter((flag) => flag.party_impact !== 'fighter' && flag.party_impact !== 'promoter')
      .length,
    escalation_required:
      documentReports.some((report) => report.review_report.escalation_required === true) ||
      crossChecks.some((check) => check.escalation_recommended === true)
  };
}

/* -------------------------------------------------------------------------- */
/* Public entry point                                                          */
/* -------------------------------------------------------------------------- */

/**
 * Run the deterministic Full Audit over a set of documents.
 *
 * @param {object} input
 * @param {Array<{id: string, label: string, role: 'bout'|'addendum'|'release'|'roster', text: string}>} input.documents
 * @param {object} [input.options] - optional `{ library }` (legal-templates.json contents)
 * @param {object} [input.library] - convenience alias for `options.library`
 * @returns {Promise<object>} canonical report with `party_balance`, `full_audit_hash`,
 *   `disclaimer`, and `status: 'scaffold-disabled-by-default'`.
 */
export async function runFullAudit({ documents, options = {}, library = null } = {}) {
  const normalized = validateFullAuditDocuments(documents);
  const resolvedLibrary = resolveLibrary(options || {}, library);

  const documentReports = [];
  for (const document of normalized) {
    const { review_report, review_report_hash } = await reviewDocument(document, resolvedLibrary);
    const review_flags = Array.isArray(review_report.flags) ? review_report.flags : [];
    const text_sha256 = await sha256Hex(encoder.encode(document.text));
    documentReports.push({
      id: document.id,
      label: document.label,
      role: document.role,
      text_sha256,
      flags: review_flags,
      review_report,
      review_report_hash,
      flags_summary: flagsSummary(review_flags)
    });
  }

  const entries = normalized.map((document) => ({
    doc: document,
    clauses: parseContractClauses(document.text)
  }));

  const cross_document_checks = [
    ...detectExclusivity(entries),
    ...detectPurse(entries),
    ...detectAssignment(entries),
    ...detectLikeness(entries)
  ];

  const party_balance = computePartyBalance(documentReports, cross_document_checks);

  const reportCore = {
    format: FULL_AUDIT_FORMAT,
    version: FULL_AUDIT_VERSION,
    status: FULL_AUDIT_STATUS,
    scope: FULL_AUDIT_SCOPE,
    disclaimer: FULL_AUDIT_DISCLAIMER,
    reference_version: resolvedLibrary?.version || REFERENCE_VERSION,
    documents: documentReports,
    cross_document_checks,
    party_balance,
    summary: {
      document_count: documentReports.length,
      per_document_flags: documentReports.reduce((sum, report) => sum + report.flags_summary.total, 0),
      cross_document_issues: cross_document_checks.length
    }
  };

  const full_audit_hash = await sha256Hex(encoder.encode(canonicalJSON(reportCore)));
  return { ...reportCore, full_audit_hash };
}
