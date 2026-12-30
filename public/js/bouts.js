/**
 * My Bouts (Contract Dashboard) helpers.
 *
 * Everything here is pure and browser-agnostic so it can be unit tested with
 * `node --test`. The dashboard stores only an array of these records under a
 * namespaced localStorage key; nothing is ever sent to the server.
 */
import { sanitizeLegalLineage } from './legal-review.js';

export const BOUTS_STORAGE_KEY = 'ptl_mma_bouts_v1';
export const BOUTS_EXPORT_FORMAT = 'ptl-mma-bouts-dashboard';
export const BOUTS_EXPORT_VERSION = 1;
export const BOUT_STATUSES = ['DRAFTED', 'ANCHORED', 'WEIGH-IN', 'SETTLED', 'CANCELLED'];

const DIGEST_RE = /^[0-9a-f]{64}$/;
const singleLine = (value, maxLength) =>
  String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);

export function isValidBoutStatus(status) {
  return BOUT_STATUSES.includes(String(status || '').trim().toUpperCase());
}

export function normalizeBoutStatus(status, fallback = 'DRAFTED') {
  const upper = String(status || '').trim().toUpperCase();
  return BOUT_STATUSES.includes(upper) ? upper : fallback;
}

function cloneJson(value) {
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return value;
  }
}

function sanitizeProof(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (raw.kind === 'real' && typeof raw.base64 === 'string' && raw.base64) {
    return { kind: 'real', base64: raw.base64 };
  }
  if (raw.kind === 'mock' && raw.receipt && typeof raw.receipt === 'object' && !Array.isArray(raw.receipt)) {
    return { kind: 'mock', receipt: cloneJson(raw.receipt) };
  }
  return null;
}

/** Validate and clone one stored/imported record. Returns null if unusable. */
export function sanitizeBoutRecord(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const bundle = raw.publicBundle;
  if (!bundle || typeof bundle !== 'object' || Array.isArray(bundle)) return null;
  const digest = String(bundle.digest_sha256 || raw.digest_sha256 || '')
    .trim()
    .toLowerCase();
  if (!DIGEST_RE.test(digest)) return null;

  const now = new Date().toISOString();
  const record = {
    id: digest,
    eventName: singleLine(raw.eventName, 160) || 'Untitled Bout',
    date: singleLine(raw.date, 60) || singleLine(bundle.timestamp, 60),
    weightClass: singleLine(raw.weightClass, 80) || '—',
    digest_sha256: digest,
    status: normalizeBoutStatus(raw.status, 'DRAFTED'),
    isMma: raw.isMma === true,
    createdAt: typeof raw.createdAt === 'string' && raw.createdAt ? raw.createdAt : now,
    updatedAt: typeof raw.updatedAt === 'string' && raw.updatedAt ? raw.updatedAt : now,
    publicBundle: cloneJson(bundle),
    privateReceipt:
      raw.privateReceipt && typeof raw.privateReceipt === 'object' && !Array.isArray(raw.privateReceipt)
        ? cloneJson(raw.privateReceipt)
        : null,
    proof: sanitizeProof(raw.proof)
  };

  // v0.2 additive field: absent on v0.1 records, preserved defensively when present.
  const legalLineage = sanitizeLegalLineage(raw.legal_lineage);
  if (legalLineage) record.legal_lineage = legalLineage;
  return record;
}

export function createBoutRecord({
  bundle,
  privateReceipt = null,
  eventName = '',
  date = '',
  weightClass = '',
  isMma = false,
  proof = null,
  status = 'ANCHORED',
  legalLineage = null,
  now = new Date().toISOString()
} = {}) {
  if (!bundle || typeof bundle !== 'object') {
    throw new Error('A contract bundle is required to save a bout.');
  }
  const digest = String(bundle.digest_sha256 || '').trim().toLowerCase();
  if (!DIGEST_RE.test(digest)) {
    throw new Error('The contract bundle has no valid SHA-256 digest.');
  }
  const record = sanitizeBoutRecord({
    eventName,
    date: date || bundle.timestamp || '',
    weightClass,
    digest_sha256: digest,
    status,
    isMma,
    createdAt: now,
    updatedAt: now,
    publicBundle: bundle,
    privateReceipt,
    proof,
    legal_lineage: legalLineage || undefined
  });
  if (!record) throw new Error('Could not build a bout record from this contract.');
  return record;
}

export function parseStoredBouts(raw) {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map(sanitizeBoutRecord).filter(Boolean);
  } catch {
    return [];
  }
}

/** Add a new bout or update an existing one by digest, preserving its workflow status. */
export function upsertBout(bouts, record) {
  const list = Array.isArray(bouts) ? bouts.slice() : [];
  const clean = sanitizeBoutRecord(record);
  if (!clean) throw new Error('Invalid bout record.');

  const index = list.findIndex(
    (item) => item.id === clean.id || item.digest_sha256 === clean.digest_sha256
  );
  if (index === -1) {
    return { bouts: [clean, ...list], created: true };
  }

  const previous = list[index];
  const next = {
    ...clean,
    createdAt: previous.createdAt || clean.createdAt,
    status: previous.status || clean.status,
    updatedAt: clean.updatedAt
  };
  // Re-saving a contract from Create Contract must not wipe existing v0.2 lineage.
  const lineage = clean.legal_lineage || previous.legal_lineage;
  if (lineage) next.legal_lineage = lineage;
  else delete next.legal_lineage;
  list[index] = next;
  return { bouts: list, created: false };
}

export function updateBoutStatus(bouts, id, status) {
  const nextStatus = normalizeBoutStatus(status, '');
  if (!nextStatus) throw new Error(`Unknown bout status "${status}".`);
  const now = new Date().toISOString();
  return (Array.isArray(bouts) ? bouts : []).map((item) =>
    item.id === id || item.digest_sha256 === id
      ? { ...item, status: nextStatus, updatedAt: now }
      : item
  );
}

export function deleteBout(bouts, id) {
  return (Array.isArray(bouts) ? bouts : []).filter(
    (item) => item.id !== id && item.digest_sha256 !== id
  );
}

export function mergeBouts(existing, incoming) {
  const merged = Array.isArray(existing) ? existing.map(sanitizeBoutRecord).filter(Boolean) : [];
  for (const raw of Array.isArray(incoming) ? incoming : []) {
    const record = sanitizeBoutRecord(raw);
    if (!record) continue;
    const index = merged.findIndex(
      (item) => item.id === record.id || item.digest_sha256 === record.digest_sha256
    );
    if (index === -1) {
      merged.push(record);
      continue;
    }
    const previous = merged[index];
    // Restoring a backup intentionally reflects the imported record's status.
    const next = {
      ...record,
      createdAt: previous.createdAt || record.createdAt,
      updatedAt: new Date().toISOString()
    };
    const lineage = record.legal_lineage || previous.legal_lineage;
    if (lineage) next.legal_lineage = lineage;
    else delete next.legal_lineage;
    merged[index] = next;
  }
  return merged;
}

export function summarizeBouts(bouts) {
  const list = Array.isArray(bouts) ? bouts : [];
  return {
    total: list.length,
    anchored: list.filter((item) => item.status === 'ANCHORED').length,
    settled: list.filter((item) => item.status === 'SETTLED').length
  };
}

export function exportDashboardJson(bouts, exportedAt = new Date().toISOString()) {
  const records = (Array.isArray(bouts) ? bouts : []).map(sanitizeBoutRecord).filter(Boolean);
  return JSON.stringify(
    {
      format: BOUTS_EXPORT_FORMAT,
      version: BOUTS_EXPORT_VERSION,
      exported_at: exportedAt,
      bouts: records
    },
    null,
    2
  );
}

export function parseDashboardImport(text) {
  let parsed;
  try {
    parsed = JSON.parse(String(text ?? ''));
  } catch {
    throw new Error('Dashboard file is not valid JSON.');
  }

  let records;
  if (Array.isArray(parsed)) {
    records = parsed;
  } else if (
    parsed &&
    typeof parsed === 'object' &&
    parsed.format === BOUTS_EXPORT_FORMAT &&
    Array.isArray(parsed.bouts)
  ) {
    records = parsed.bouts;
  } else {
    throw new Error('Not a PTL My Bouts dashboard export.');
  }

  const bouts = records.map(sanitizeBoutRecord).filter(Boolean);
  if (records.length > 0 && bouts.length === 0) {
    throw new Error('No valid bout records found in that dashboard file.');
  }
  return bouts;
}
