/**
 * SATR deterministic detection and grading.
 *
 * Pure functions over contract text and the validated `terms.json` library.
 * No randomness, clock, network, DOM, or storage.
 *
 * Grading order (same clause window):
 *   1. A `triggers` phrase matches => term is found.
 *   2. A `red_triggers` phrase also matches in that clause window => Red.
 *   3. Else a `standard_triggers` phrase matches => Standard.
 *   4. Else => Negotiable.
 *   5. No trigger match anywhere => found: false, grade: "N/A" (never infer).
 */
import { SATR_TERMS } from './loader.mjs';

export const SATR_GRADES = ['Red', 'Standard', 'Negotiable', 'N/A'];
export const SATR_MAX_EXTRACTED_TEXT = 500;
export const SATR_NOT_FOUND_NOTE = 'No matching trigger found; not graded.';

const HEADING_PATTERNS = [
  /^\s*(?:section|sec\.?)\s+([0-9]+(?:\.[0-9]+)*|[IVXLC]+)\s*[:.\-–—]?\s*(.*)$/i,
  /^\s*article\s+([0-9]+(?:\.[0-9]+)*|[IVXLC]+)\s*[:.\-–—]?\s*(.*)$/i,
  /^\s*clause\s+([0-9]+(?:\.[0-9]+)*|[IVXLC]+)\s*[:.\-–—]?\s*(.*)$/i,
  /^\s*§\s*([0-9]+(?:\.[0-9]+)*)\s*[:.\-–—]?\s*(.*)$/,
  /^\s*([0-9]+(?:\.[0-9]+)*)[.)]\s+(.*)$/
];

function collapseWhitespace(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

export function normalizeSatrText(value) {
  return collapseWhitespace(
    String(value ?? '')
      .replace(/\r\n?/g, '\n')
      .replace(/[’‘]/g, "'")
      .replace(/[“”]/g, '"')
      .replace(/licence/gi, 'license')
  ).toLowerCase();
}

function clipText(value, maxLength = SATR_MAX_EXTRACTED_TEXT) {
  const text = collapseWhitespace(value);
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength - 1).trimEnd()}…`;
}

/**
 * Find a phrase in normalized text. Phrases starting with a letter/digit must
 * start on a word boundary; trailing suffixes are allowed so stems such as
 * "assign" cover "assignment" and "tag" covers "tags" without matching inside
 * unrelated words such as "stage".
 */
function findPhraseIndex(normalizedText, needle, from = 0) {
  if (!needle) return -1;
  if (!/^[a-z0-9]/.test(needle)) {
    return normalizedText.indexOf(needle, from);
  }
  let index = normalizedText.indexOf(needle, from);
  while (index >= 0) {
    const previous = index > 0 ? normalizedText[index - 1] : ' ';
    if (!/[a-z0-9]/.test(previous)) return index;
    index = normalizedText.indexOf(needle, index + 1);
  }
  return -1;
}

function phraseMatches(normalizedText, normalizedPhrase) {
  return findPhraseIndex(normalizedText, normalizeSatrText(normalizedPhrase)) >= 0;
}

/**
 * Negated red-trigger words ("no credentials", "not be assigned",
 * "shall not remain") describe the opposite of the red flag. Library phrases
 * that already begin with a negation ("no limit", "no compensation",
 * "without notice") remain red by design.
 */
function isNegatedRedMatch(normalizedText, index, needle) {
  if (/^(?:no|not|without)\b/.test(needle)) return false;
  const before = normalizedText.slice(Math.max(0, index - 28), index);
  if (/\bnon-$/.test(before)) return true;
  return /\b(?:no|not|never|without)\s+(?:be\s+|any\s+|such\s+|prior\s+)?$/.test(before);
}

function matchedPhrases(normalizedText, phrases, { requireAffirmative = false } = {}) {
  return (Array.isArray(phrases) ? phrases : []).filter((phrase) => {
    const needle = normalizeSatrText(phrase);
    let index = findPhraseIndex(normalizedText, needle);
    while (index >= 0) {
      if (!requireAffirmative || !isNegatedRedMatch(normalizedText, index, needle)) return true;
      index = findPhraseIndex(normalizedText, needle, index + Math.max(1, needle.length));
    }
    return false;
  });
}

/** Largest numeric duration stated in a clause window, converted to days. */
function maxDurationDays(windowText) {
  const source = String(windowText ?? '');
  const values = [];
  for (const match of source.matchAll(
    /\b(\d+(?:\.\d+)?)\s*[- ]?\s*(days?|weeks?|months?|years?)\b/gi
  )) {
    const amount = Number(match[1]);
    if (!Number.isFinite(amount)) continue;
    const unit = match[2].toLowerCase();
    const days = unit.startsWith('day')
      ? amount
      : unit.startsWith('week')
        ? amount * 7
        : unit.startsWith('month')
          ? amount * 30
          : amount * 365;
    values.push(days);
  }
  return values.length ? Math.max(...values) : 0;
}

/**
 * Split contract text into clause windows. Numbered headings (Section/Article/
 * Clause/§/n.m) start new windows; otherwise blank-line paragraphs are used,
 * and a single paragraph is split into sentences. Red triggers only grade a
 * term when they occur in a window that also contains one of that term's
 * triggers.
 */
export function splitSatrClauseWindows(text) {
  const normalized = String(text ?? '').replace(/\r\n?/g, '\n');
  if (!normalized.trim()) return [];

  const clauses = [];
  let current = null;
  const flush = () => {
    if (!current) return;
    const body = collapseWhitespace([current.heading, ...current.lines].filter(Boolean).join(' '));
    if (body) clauses.push(body);
    current = null;
  };

  for (const line of normalized.split('\n')) {
    const heading = HEADING_PATTERNS.map((pattern) => line.match(pattern)).find(Boolean);
    if (heading) {
      flush();
      current = { heading: collapseWhitespace(line), lines: [] };
      continue;
    }
    if (current) {
      if (line.trim()) current.lines.push(line.trim());
    } else if (line.trim()) {
      current = { heading: line.trim(), lines: [] };
    }
  }
  flush();

  if (clauses.length > 1) return clauses;

  const paragraphs = normalized
    .split(/\n\s*\n+/)
    .map((part) => collapseWhitespace(part))
    .filter(Boolean);
  if (paragraphs.length > 1) return paragraphs;

  const only = paragraphs[0] || collapseWhitespace(normalized);
  if (!only) return [];
  const sentences = only
    .split(/(?<=[.!?])\s+/)
    .map((part) => part.trim())
    .filter(Boolean);
  return sentences.length > 1 ? sentences : [only];
}

function bestSentence(windowText, preferredPhrases, triggerPhrases) {
  const sentences = String(windowText)
    .split(/(?<=[.!?])\s+|\n+/)
    .map((part) => collapseWhitespace(part))
    .filter(Boolean);
  const byRelevance = (phrases) => {
    const matching = sentences.filter((sentence) => {
      const normalized = normalizeSatrText(sentence);
      return matchedPhrases(normalized, phrases).length > 0;
    });
    // Prefer the most substantive sentence over a bare heading such as "Likeness."
    return matching.sort((a, b) => b.length - a.length)[0] || '';
  };
  return (
    byRelevance(preferredPhrases) ||
    byRelevance(triggerPhrases) ||
    sentences.sort((a, b) => b.length - a.length)[0] ||
    String(windowText)
  );
}

function detectOneTerm(term, windows) {
  const triggers = Array.isArray(term.triggers) ? term.triggers : [];
  const redTriggers = Array.isArray(term.red_triggers) ? term.red_triggers : [];
  const standardTriggers = Array.isArray(term.standard_triggers) ? term.standard_triggers : [];
  const mitigableRed = new Set(
    (Array.isArray(term.mitigable_red_triggers) ? term.mitigable_red_triggers : []).map(
      normalizeSatrText
    )
  );
  const mitigationTriggers = Array.isArray(term.mitigation_triggers)
    ? term.mitigation_triggers
    : [];
  const mitigationMaxDays =
    typeof term.mitigation_max_days === 'number' && term.mitigation_max_days > 0
      ? term.mitigation_max_days
      : 0;

  const candidates = [];
  for (const windowText of windows) {
    const normalized = normalizeSatrText(windowText);
    const triggerMatches = matchedPhrases(normalized, triggers);
    if (!triggerMatches.length) continue;
    const rawRedMatches = matchedPhrases(normalized, redTriggers, { requireAffirmative: true });
    const mitigationMatches = matchedPhrases(normalized, mitigationTriggers);
    // Mitigation is categorical and scoped to this clause window:
    // - A soft red touchpoint (e.g. "worldwide") is downgraded only when all
    //   matched red phrases are mitigable and the same window has a scope
    //   marker or a duration at/below the library's duration cap.
    // - A term that requires an exclusivity duration (SM-06) is graded
    //   Negotiable when no duration is stated (an open-ended clause needs a
    //   cap and fee, so it is never presented as mitigation) or when a short
    //   duration at/below the cap is paired with a fee marker in the window.
    const allRedMitigable =
      rawRedMatches.length > 0 &&
      rawRedMatches.every((phrase) => mitigableRed.has(normalizeSatrText(phrase)));
    const durationDays = maxDurationDays(windowText);
    const durationCapped = durationDays > 0 && mitigationMaxDays > 0 && durationDays <= mitigationMaxDays;
    const durationUnspecified = term.red_requires_duration === true && durationDays === 0;
    let mitigated = false;
    if (allRedMitigable) {
      if (term.red_requires_duration === true) {
        mitigated = durationUnspecified || (durationCapped && mitigationMatches.length > 0);
      } else {
        mitigated = mitigationMatches.length > 0 || durationCapped;
      }
    }
    const redMatches = mitigated ? [] : rawRedMatches;
    const standardMatches = matchedPhrases(normalized, standardTriggers);
    candidates.push({
      windowText,
      triggerMatches,
      redMatches,
      standardMatches,
      mitigationMatches,
      mitigated
    });
  }

  if (!candidates.length) {
    return {
      term_id: term.id,
      term_name: term.name,
      found: false,
      extracted_text: '',
      grade: 'N/A',
      favors: term.favors,
      severity: term.severity,
      note: SATR_NOT_FOUND_NOTE,
      suggested_counter: term.counter
    };
  }

  const redCandidates = candidates.filter((candidate) => candidate.redMatches.length > 0);
  const standardCandidates = candidates.filter(
    (candidate) => !candidate.mitigated && candidate.standardMatches.length > 0
  );
  const grade = redCandidates.length
    ? 'Red'
    : standardCandidates.length
      ? 'Standard'
      : 'Negotiable';
  const chosen =
    redCandidates[0] ||
    standardCandidates[0] ||
    candidates.find((candidate) => candidate.mitigated) ||
    candidates[0];

  let note;
  if (grade === 'Red') {
    note = `Red-flag language matched: ${chosen.redMatches.join(', ')}.`;
  } else if (grade === 'Standard') {
    note = `Standard language matched: ${chosen.standardMatches.join(', ')}.`;
  } else if (chosen.mitigated) {
    if (term.red_requires_duration === true && maxDurationDays(chosen.windowText) === 0) {
      note =
        chosen.mitigationMatches.length > 0
          ? 'Duration not specified; fee present — require a cap.'
          : 'Duration not specified — require a cap and fee.';
    } else {
      note = `Mitigating scope/duration and fee markers found for ${chosen.triggerMatches.join(', ')}; graded Negotiable.`;
    }
  } else {
    note = `Trigger matched (${chosen.triggerMatches.join(', ')}); no standard markers found, default Negotiable.`;
  }

  const preferredPhrases = [...chosen.redMatches, ...chosen.standardMatches];
  const excerptSource = bestSentence(chosen.windowText, preferredPhrases, chosen.triggerMatches);

  return {
    term_id: term.id,
    term_name: term.name,
    found: true,
    extracted_text: clipText(excerptSource),
    grade,
    favors: term.favors,
    severity: term.severity,
    note,
    suggested_counter: term.counter
  };
}

/**
 * Detect and grade every SATR term against `contractText`.
 * Returns one row per term in library order (found false / N/A when absent).
 */
export function detectTerms(contractText, termsLibrary = SATR_TERMS) {
  const terms = Array.isArray(termsLibrary?.terms) ? termsLibrary.terms : [];
  const windows = splitSatrClauseWindows(contractText);
  return terms.map((term) => detectOneTerm(term, windows));
}
