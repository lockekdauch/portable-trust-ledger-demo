/**
 * USDT multi-sig escrow helpers (2-of-3), pilot-capped at 100 USDT.
 *
 * Pure functions only (no DOM), so they also run under `node --test` and can be
 * imported by the server for validation. This is a simulation: no wallets, no
 * tokens and no on-chain calls are involved anywhere in this module.
 */
import { canonicalJSON, sha256Bytes, bytesToHex } from './canonical.js';

export const ESCROW_FORMAT = 'ptl-usdt-escrow-v1';
export const ESCROW_SETTLEMENT_FORMAT = 'ptl-escrow-settlement-v1';
export const ESCROW_SIGNOFF_TYPE = 'escrow-signoff';
export const ESCROW_SIMULATION_LABEL = 'SIMULATION · No real funds';
export const MAX_ESCROW_USDT = 100;
export const ESCROW_THRESHOLD = 2;
export const ESCROW_NETWORKS = ['Polygon', 'Arbitrum', 'Ethereum', 'Tron'];
export const ESCROW_SIGNER_ROLES = ['party_a', 'party_b', 'arbiter'];
export const ESCROW_SIGNER_LABELS = {
  party_a: 'Party A',
  party_b: 'Party B',
  arbiter: 'Arbiter'
};
export const ESCROW_SIGNOFF_ACTIONS = ['FUND', 'RELEASE', 'REFUND'];
export const ESCROW_SETTLEMENT_ACTIONS = ['RELEASE', 'REFUND'];
export const ESCROW_STATUSES = ['AWAITING_DEPOSIT', 'FUNDED', 'RELEASED', 'REFUNDED'];
export const ESCROW_STATUS_LABELS = {
  AWAITING_DEPOSIT: 'AWAITING_DEPOSIT',
  FUNDED: 'FUNDED',
  RELEASED: 'RELEASED',
  REFUNDED: 'REFUNDED'
};

const HEX64 = /^[0-9a-f]{64}$/;
const encoder = new TextEncoder();

/** Parse an amount, or null when it is not a usable number. */
export function normalizeEscrowAmount(value) {
  if (value === null || value === undefined || value === '') return null;
  const amount = Number(value);
  if (!Number.isFinite(amount)) return null;
  return Math.round(amount * 100) / 100;
}

/** Empty string when the amount is allowed, otherwise a readable reason. */
export function validateEscrowAmount(value) {
  if (value === null || value === undefined || value === '') return 'Enter the escrow amount in USDT.';
  const amount = Number(value);
  if (!Number.isFinite(amount)) return 'Escrow amount must be a number.';
  if (amount <= 0) return 'Escrow amount must be greater than 0 USDT.';
  if (amount > MAX_ESCROW_USDT) {
    return `Escrow amount exceeds the ${MAX_ESCROW_USDT} USDT pilot cap (max ${MAX_ESCROW_USDT} USDT per escrow contract).`;
  }
  if (Math.round(amount * 100) !== Number((amount * 100).toFixed(6))) {
    return 'Escrow amount can have at most 2 decimal places.';
  }
  return '';
}

export function isEscrowRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value) && value.format === ESCROW_FORMAT;
}

export function isEscrowSettlement(value) {
  return (
    Boolean(value) &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    value.format === ESCROW_SETTLEMENT_FORMAT
  );
}

export function signerForRole(escrow, role) {
  return (escrow?.signers || []).find((signer) => signer && signer.role === role) || null;
}

/** The canonical escrow terms. Its hash becomes the escrow ID. */
export function escrowTermsPayload({
  contractDigest,
  amountUsdt,
  network,
  partyAAddress,
  partyBAddress,
  arbiterAddress
}) {
  return {
    amount_usdt: normalizeEscrowAmount(amountUsdt),
    arbiter_address: String(arbiterAddress || '').trim(),
    contract_digest: String(contractDigest || '').trim().toLowerCase(),
    network,
    party_a_address: String(partyAAddress || '').trim(),
    party_b_address: String(partyBAddress || '').trim(),
    threshold: ESCROW_THRESHOLD
  };
}

export async function escrowIdHex(terms) {
  return bytesToHex(await sha256Bytes(encoder.encode(canonicalJSON(terms))));
}

/**
 * Build the simulation escrow record that is embedded in the public bundle.
 * `contractDigest` binds it to the exact agreement that was signed.
 */
export async function buildEscrowRecord({
  contractDigest,
  amountUsdt,
  network,
  partyAAddress,
  partyBAddress,
  arbiterAddress,
  createdAt
}) {
  const amountError = validateEscrowAmount(amountUsdt);
  if (amountError) throw new Error(amountError);
  if (!HEX64.test(String(contractDigest || '').trim().toLowerCase())) {
    throw new Error('Escrow must be bound to a 64-character contract SHA-256 digest.');
  }
  if (!ESCROW_NETWORKS.includes(network)) throw new Error('Choose a supported escrow network.');

  const partyA = String(partyAAddress || '').trim();
  const partyB = String(partyBAddress || '').trim();
  const arbiter = String(arbiterAddress || '').trim();
  if (!partyA) throw new Error('Enter the Party A (depositor) address.');
  if (!partyB) throw new Error('Enter the Party B (payee) address.');
  if (!arbiter) throw new Error('Enter the neutral Arbiter address.');

  const terms = escrowTermsPayload({
    contractDigest,
    amountUsdt,
    network,
    partyAAddress: partyA,
    partyBAddress: partyB,
    arbiterAddress: arbiter
  });
  const escrowId = await escrowIdHex(terms);

  return {
    format: ESCROW_FORMAT,
    escrow_version: 1,
    simulation: true,
    label: ESCROW_SIMULATION_LABEL,
    escrow_id: escrowId,
    contract_digest: terms.contract_digest,
    amount_usdt: terms.amount_usdt,
    network,
    threshold: ESCROW_THRESHOLD,
    signers: [
      { role: 'party_a', label: ESCROW_SIGNER_LABELS.party_a, address: partyA },
      { role: 'party_b', label: ESCROW_SIGNER_LABELS.party_b, address: partyB },
      { role: 'arbiter', label: ESCROW_SIGNER_LABELS.arbiter, address: arbiter }
    ],
    status: 'AWAITING_DEPOSIT',
    action: '',
    signoffs: [],
    funded_at: '',
    settled_at: '',
    settlement_receipt: null,
    created_at: createdAt || new Date().toISOString()
  };
}

/** Empty string when the escrow record is well formed, otherwise a reason. */
export function validateEscrowRecord(escrow, expectedContractDigest = '') {
  if (!isEscrowRecord(escrow)) return 'Not a USDT escrow record.';
  if (escrow.simulation !== true) return 'Escrow record must be labelled as a simulation.';
  if (typeof escrow.escrow_id !== 'string' || !HEX64.test(escrow.escrow_id.trim().toLowerCase())) {
    return 'Escrow ID must be 64 hex characters.';
  }
  if (typeof escrow.contract_digest !== 'string' || !HEX64.test(escrow.contract_digest.trim().toLowerCase())) {
    return 'Escrow contract_digest must be 64 hex characters.';
  }
  if (
    expectedContractDigest &&
    escrow.contract_digest.trim().toLowerCase() !== String(expectedContractDigest).trim().toLowerCase()
  ) {
    return 'Escrow is bound to a different contract digest.';
  }

  const amountError = validateEscrowAmount(escrow.amount_usdt);
  if (amountError) return amountError;
  if (!ESCROW_NETWORKS.includes(escrow.network)) return 'Escrow network is not supported by this demo.';
  if (escrow.threshold !== ESCROW_THRESHOLD) return 'Escrow threshold must be 2 of 3.';
  if (!Array.isArray(escrow.signers) || escrow.signers.length !== 3) {
    return 'Escrow must list exactly three signers.';
  }

  const roles = escrow.signers.map((signer) => signer?.role);
  for (const role of ESCROW_SIGNER_ROLES) {
    if (!roles.includes(role)) return `Escrow is missing the ${ESCROW_SIGNER_LABELS[role]} signer.`;
  }
  for (const signer of escrow.signers) {
    if (typeof signer.address !== 'string' || !signer.address.trim()) {
      return `Escrow ${ESCROW_SIGNER_LABELS[signer.role] || 'signer'} address is empty.`;
    }
  }

  if (!ESCROW_STATUSES.includes(escrow.status)) return 'Escrow status is not recognised.';
  if (escrow.signoffs !== undefined && !Array.isArray(escrow.signoffs)) return 'Escrow signoffs must be a list.';
  return '';
}

/** Canonical payload that a simulated signer signs with Ed25519. */
export function escrowSignoffPayload({ escrow, role, action, timestamp, publicKey }) {
  return {
    action,
    alg: 'Ed25519',
    contract_digest: escrow.contract_digest,
    escrow_id: escrow.escrow_id,
    public_key: publicKey,
    role,
    signer_address: signerForRole(escrow, role)?.address || '',
    timestamp,
    type: ESCROW_SIGNOFF_TYPE
  };
}

export function countSignatures(escrow, action) {
  const roles = new Set();
  for (const signoff of escrow?.signoffs || []) {
    if (signoff?.action === action && ESCROW_SIGNER_ROLES.includes(signoff.role)) roles.add(signoff.role);
  }
  return roles.size;
}

export function hasThreshold(escrow, action) {
  return countSignatures(escrow, action) >= ESCROW_THRESHOLD;
}

/** Roles that have already signed, with the action each one signed. */
export function signoffsByRole(escrow) {
  const map = {};
  for (const signoff of escrow?.signoffs || []) {
    if (signoff?.role && ESCROW_SIGNER_ROLES.includes(signoff.role)) {
      map[signoff.role] = { action: signoff.action, timestamp: signoff.timestamp };
    }
  }
  return map;
}

/**
 * Add one simulated sign-off. FUND is a Party A action and moves the escrow to
 * FUNDED. RELEASE/REFUND need two different signer roles; once the second
 * matching signature arrives the escrow settles and a settlement receipt is
 * generated. Returns a new record; the input is not mutated.
 */
export async function recordEscrowSignoff(escrow, { role, action, publicKey, signature, timestamp }) {
  const recordError = validateEscrowRecord(escrow);
  if (recordError) throw new Error(recordError);
  if (!ESCROW_SIGNER_ROLES.includes(role)) throw new Error('Choose one of the three escrow signers.');
  if (!ESCROW_SIGNOFF_ACTIONS.includes(action)) throw new Error('Escrow action must be FUND, RELEASE or REFUND.');
  if (typeof publicKey !== 'string' || !publicKey.trim()) throw new Error('Escrow sign-off is missing a public key.');
  if (typeof signature !== 'string' || !signature.trim()) throw new Error('Escrow sign-off is missing a signature.');
  if (typeof timestamp !== 'string' || Number.isNaN(Date.parse(timestamp))) {
    throw new Error('Escrow sign-off timestamp is invalid.');
  }
  if (escrow.status === 'RELEASED' || escrow.status === 'REFUNDED') {
    throw new Error('This escrow is already settled.');
  }

  if (action === 'FUND') {
    if (escrow.status !== 'AWAITING_DEPOSIT') throw new Error('Only an awaiting-deposit escrow can be marked funded.');
    if (role !== 'party_a') throw new Error('Only Party A (the depositor) can mark the escrow funded.');
  } else if (escrow.status !== 'FUNDED') {
    throw new Error('Mark the escrow funded before approving a release or refund.');
  }

  const existingFund = (escrow.signoffs || []).find((signoff) => signoff && signoff.role === role && signoff.action === 'FUND');
  const existingSettlement = (escrow.signoffs || []).find(
    (signoff) => signoff && signoff.role === role && signoff.action !== 'FUND'
  );
  if (existingSettlement) {
    throw new Error(
      `${ESCROW_SIGNER_LABELS[role]} already signed ${existingSettlement.action}. Each signer can sign once per escrow.`
    );
  }
  if (action === 'FUND' && existingFund) {
    throw new Error(`${ESCROW_SIGNER_LABELS[role]} already marked the escrow funded.`);
  }

  const updated = JSON.parse(JSON.stringify(escrow));
  updated.signoffs = [...(updated.signoffs || []), { role, action, public_key: publicKey, signature, timestamp }];

  if (action === 'FUND') {
    updated.status = 'FUNDED';
    updated.funded_at = timestamp;
    return updated;
  }

  if (hasThreshold(updated, action)) {
    updated.status = action === 'RELEASE' ? 'RELEASED' : 'REFUNDED';
    updated.action = action;
    updated.settled_at = timestamp;
    updated.settlement_receipt = await buildEscrowSettlement(updated, action, timestamp);
  }

  return updated;
}

/** The final settlement receipt (canonical hash + 2-of-3 sign-offs). */
export async function buildEscrowSettlement(escrow, action, settledAt) {
  if (!ESCROW_SETTLEMENT_ACTIONS.includes(action)) {
    throw new Error('A settlement action must be RELEASE or REFUND.');
  }

  const status = action === 'RELEASE' ? 'RELEASED' : 'REFUNDED';
  const signoffs = (escrow.signoffs || [])
    .filter((signoff) => signoff && signoff.action === action)
    .map((signoff) => ({ ...signoff }));

  const payload = {
    action,
    amount_usdt: normalizeEscrowAmount(escrow.amount_usdt),
    contract_digest: escrow.contract_digest,
    escrow_id: escrow.escrow_id,
    network: escrow.network,
    settlement_version: 1,
    signers: JSON.parse(JSON.stringify(escrow.signers || [])),
    signoffs,
    simulation: true,
    settled_at: settledAt,
    status,
    threshold: ESCROW_THRESHOLD
  };

  const digest = bytesToHex(await sha256Bytes(encoder.encode(canonicalJSON(payload))));

  return {
    format: ESCROW_SETTLEMENT_FORMAT,
    ...payload,
    digest_sha256: digest,
    created_at: new Date().toISOString(),
    ots_status: 'none',
    ots_base64: '',
    ots_receipt: null
  };
}
