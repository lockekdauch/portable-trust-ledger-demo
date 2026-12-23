import {
  canonicalJSON,
  bytesToB64url,
  b64urlToBytes,
  bytesToHex,
  bytesToBase64,
  base64ToBytes,
  sha256Bytes,
  fingerprintHex,
  normalizePublicKey
} from './canonical.js';
import {
  loadStoredIdentity,
  generatePersistentIdentity,
  forgetIdentity,
  signWithStoredIdentity,
  verifySignature,
  withEphemeralKey
} from './identity.js';
import {
  publishDigest,
  verifyOtsProof,
  makeMockReceipt,
  downloadFile
} from './ots.js';
import {
  pinBundleToIpfs,
  fetchBundleByCid,
  isMockCid,
  stripIpfsMetadata
} from './ipfs.js';
import {
  SALT_BYTES,
  REVIEW_STATUSES,
  buildContractReviewPayload,
  buildSimpleRecord,
  isPrivateReceipt,
  isSimpleBundle,
  isValidSaltHex,
  makeContractReviewRecord,
  makePrivateReceipt,
  makePublicBundle,
  partyHashHex,
  randomSaltHex,
  simpleRecordDigestHex,
  simpleRecordFromBundle,
  validateSimpleBundle
} from './simple.js';
import { MMA_PRESET, compileMmaContractTerms } from './mma.js';
import {
  ESCROW_NETWORKS,
  ESCROW_SIGNER_LABELS,
  ESCROW_SIGNER_ROLES,
  ESCROW_SIMULATION_LABEL,
  ESCROW_STATUS_LABELS,
  ESCROW_THRESHOLD,
  MAX_ESCROW_USDT,
  buildEscrowRecord,
  countSignatures,
  escrowSignoffPayload,
  hasThreshold,
  isEscrowRecord,
  recordEscrowSignoff,
  signerForRole,
  signoffsByRole,
  validateEscrowAmount,
  validateEscrowRecord
} from './escrow.js';

const $ = (id) => document.getElementById(id);
const encoder = new TextEncoder();
const REVIEW_CHAINS_KEY = 'ptl.review-chains.v1';

const state = {
  identity: null,
  bundle: null,
  proof: null,
  pin: null,
  simple: null,
  lastReview: null,
  verify: {
    bundle: null,
    proof: null,
    bundleName: '',
    proofName: '',
    ipfs: null,
    contract: null,
    contractSource: '',
    contractName: '',
    contractSnapshot: '',
    contractKey: '',
    contractCheck: null,
    privateReceipt: null
  }
};

let toastTimer = null;

function toast(message, isError = false) {
  const el = $('toast');
  el.textContent = message;
  el.className = 'toast show' + (isError ? ' error' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.className = 'toast';
  }, 4200);
}

function setChip(el, status, text) {
  el.className = `chip chip-${status}`;
  el.textContent = text;
}

function fmtDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' });
}

function fmtFingerprint(hex) {
  return hex.replace(/(.{4})/g, '$1 ').trim();
}

async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall back below */
  }

  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.append(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

function toLocalInputValue(date) {
  const pad = (number) => String(number).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function bundleBaseName(bundle) {
  const stamp = String(bundle.timestamp || '')
    .replace(/[:.]/g, '-')
    .replace('T', '_')
    .slice(0, 19);
  return `ptl-${bundle.type}-${stamp}-${bundle.digest_sha256.slice(0, 12)}`;
}

/* Tabs ------------------------------------------------------------------ */

const tabButtons = Array.from(document.querySelectorAll('[role="tab"]'));
const panels = {
  simple: $('panel-simple'),
  identity: $('panel-identity'),
  create: $('panel-create'),
  verify: $('panel-verify'),
  why: $('panel-why')
};

function selectTab(name, focus = false) {
  for (const button of tabButtons) {
    const selected = button.dataset.tab === name;
    button.setAttribute('aria-selected', String(selected));
    button.tabIndex = selected ? 0 : -1;
    if (selected && focus) button.focus();
  }
  for (const [key, panel] of Object.entries(panels)) {
    panel.hidden = key !== name;
  }
}

tabButtons.forEach((button, index) => {
  button.addEventListener('click', () => selectTab(button.dataset.tab));
  button.addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    let next = index;
    if (event.key === 'ArrowLeft') next = (index - 1 + tabButtons.length) % tabButtons.length;
    if (event.key === 'ArrowRight') next = (index + 1) % tabButtons.length;
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = tabButtons.length - 1;
    selectTab(tabButtons[next].dataset.tab, true);
  });
});

/* Identity -------------------------------------------------------------- */

async function refreshIdentity() {
  state.identity = loadStoredIdentity();
  const hasKey = Boolean(state.identity);

  setChip($('identity-status'), hasKey ? 'verified' : 'none', hasKey ? 'Active' : 'No key');
  $('identity-empty').hidden = hasKey;
  $('identity-details').hidden = !hasKey;

  const persistent = document.querySelector('input[name="keymode"][value="persistent"]');
  const ephemeral = document.querySelector('input[name="keymode"][value="ephemeral"]');
  persistent.disabled = !hasKey;
  $('persistent-hint').textContent = hasKey ? '' : '(generate a key first)';
  if (!hasKey) ephemeral.checked = true;
  else if (!document.querySelector('input[name="keymode"]:checked')) persistent.checked = true;

  if (!hasKey) {
    $('pubkey-display').value = '';
    $('fingerprint').textContent = '—';
    $('created-at').textContent = '—';
    return;
  }

  $('pubkey-display').value = state.identity.publicKey;
  $('created-at').textContent = fmtDate(state.identity.createdAt);
  try {
    const fingerprint = await fingerprintHex(b64urlToBytes(state.identity.publicKey));
    $('fingerprint').textContent = fmtFingerprint(fingerprint);
  } catch {
    $('fingerprint').textContent = '—';
  }
}

$('btn-generate').addEventListener('click', async () => {
  const button = $('btn-generate');
  const original = button.textContent;
  button.disabled = true;
  button.textContent = 'Generating…';
  try {
    if (!globalThis.crypto?.subtle) {
      throw new Error('Web Crypto is not available. Use a current version of Chrome, Edge, Firefox, or Safari.');
    }
    await generatePersistentIdentity();
    await refreshIdentity();
    document.querySelector('input[name="keymode"][value="persistent"]').checked = true;
    toast('Ed25519 key pair generated');
  } catch (err) {
    toast(err.message || 'Could not generate a key', true);
  } finally {
    button.disabled = false;
    button.textContent = original;
  }
});

$('btn-copy-pub').addEventListener('click', async () => {
  if (!state.identity) return;
  if (await copyText(state.identity.publicKey)) toast('Public key copied');
  else toast('Could not access the clipboard — select the key and copy it manually', true);
});

$('btn-forget').addEventListener('click', async () => {
  const confirmed = window.confirm(
    'Forget the active private key? It will be removed from this browser and cannot be recovered. Existing signed bundles remain verifiable.'
  );
  if (!confirmed) return;
  forgetIdentity();
  await refreshIdentity();
  toast('Key removed from this browser');
});

$('btn-ephemeral').addEventListener('click', async () => {
  const button = $('btn-ephemeral');
  const original = button.textContent;
  button.disabled = true;
  button.textContent = 'Generating…';
  setChip($('ephemeral-status'), 'pending', 'Working');

  try {
    if (!globalThis.crypto?.subtle) {
      throw new Error('Web Crypto is not available. Use a current version of Chrome, Edge, Firefox, or Safari.');
    }

    let result = null;
    await withEphemeralKey(async (key) => {
      const payload = canonicalJSON({
        alg: 'Ed25519',
        purpose: 'one-time-verification-self-test',
        statement: 'Portable Trust Ledger one-time key self-test',
        timestamp: new Date().toISOString()
      });
      const bytes = encoder.encode(payload);
      const signature = await key.sign(bytes);
      const valid = await key.verify(signature, bytes);
      result = { publicKey: key.publicKey, signature: bytesToB64url(signature), valid };
    });

    $('ephemeral-pub').textContent = result.publicKey;
    $('ephemeral-sig').textContent = result.signature;
    $('ephemeral-ok').textContent = result.valid ? 'Valid signature ✓' : 'Signature did not verify';
    $('ephemeral-ok').className = result.valid ? 'ok-text' : 'bad-text';
    $('ephemeral-wiped').textContent =
      'Private key wiped: the non-extractable key reference was dropped immediately after signing.';
    $('ephemeral-result').hidden = false;
    setChip($('ephemeral-status'), result.valid ? 'verified' : 'invalid', result.valid ? 'Verified · wiped' : 'Failed');
    toast(result.valid ? 'One-time key verified and wiped' : 'One-time key self-test failed', !result.valid);
  } catch (err) {
    setChip($('ephemeral-status'), 'invalid', 'Failed');
    toast(err.message || 'One-time key test failed', true);
  } finally {
    button.disabled = false;
    button.textContent = original;
  }
});

/* Simple Contract (Human Mode) ------------------------------------------- */

const SIMPLE_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const PRESET_COPY = {
  standard: {
    yourLabel: 'Your real name',
    counterpartyLabel: "Counterparty's real name",
    yourPlaceholder: 'e.g. Alice Rivera',
    counterpartyPlaceholder: 'e.g. Bob Chen'
  },
  mma: {
    yourLabel: 'Fighter A real name (you)',
    counterpartyLabel: 'Fighter B real name (opponent)',
    yourPlaceholder: 'e.g. Alex Silva',
    counterpartyPlaceholder: 'e.g. Jordan Lee'
  }
};

function isMmaPreset() {
  return $('simple-preset').value === MMA_PRESET;
}

function readMmaForm() {
  return {
    eventName: $('mma-event-name').value,
    fightDate: $('mma-fight-date').value,
    location: $('mma-location').value,
    weightClass: $('mma-weight-class').value,
    weighInAllowance: $('mma-weigh-in-allowance').value,
    rounds: $('mma-rounds').value,
    roundMinutes: $('mma-round-minutes').value,
    titleBout: $('mma-title-bout').checked,
    showMoney: $('mma-show-money').value,
    winBonus: $('mma-win-bonus').value,
    currency: $('mma-currency').value,
    preFightMedicals: $('mma-medicals').value,
    missedWeightPenaltyPct: $('mma-weight-penalty').value,
    cancellationClause: $('mma-cancellation').value,
    ruleset: $('mma-ruleset').value,
    jurisdiction: $('mma-jurisdiction').value
  };
}

function updateMmaPreview() {
  if (!isMmaPreset()) return;
  const preview = $('simple-terms-preview');
  const error = $('mma-preview-error');
  try {
    preview.value = compileMmaContractTerms(readMmaForm());
    error.hidden = true;
    error.textContent = '';
  } catch (err) {
    preview.value = '';
    error.hidden = false;
    error.textContent = err.message;
  }
}

function applySimplePreset() {
  const mma = isMmaPreset();
  const copy = mma ? PRESET_COPY.mma : PRESET_COPY.standard;

  $('simple-terms-field').hidden = mma;
  $('simple-mma-fields').hidden = !mma;
  $('simple-terms-preview-field').hidden = !mma;
  $('mma-preview-error').hidden = true;
  $('mma-preview-error').textContent = '';

  $('simple-your-name-label').textContent = copy.yourLabel;
  $('simple-counterparty-name-label').textContent = copy.counterpartyLabel;
  $('simple-your-name').placeholder = copy.yourPlaceholder;
  $('simple-counterparty-name').placeholder = copy.counterpartyPlaceholder;

  if (mma) updateMmaPreview();
}

$('simple-preset').addEventListener('change', applySimplePreset);
for (const field of $('simple-mma-fields').querySelectorAll('input, select, textarea')) {
  field.addEventListener('input', updateMmaPreview);
  field.addEventListener('change', updateMmaPreview);
}
applySimplePreset();

$('escrow-enabled').addEventListener('change', () => {
  $('escrow-fields').hidden = !$('escrow-enabled').checked;
});

function readEscrowForm() {
  if (!$('escrow-enabled').checked) return null;

  const amountRaw = $('escrow-amount').value.trim();
  const amountError = validateEscrowAmount(amountRaw);
  if (amountError) throw new Error(amountError);

  const network = $('escrow-network').value;
  if (!ESCROW_NETWORKS.includes(network)) throw new Error('Choose a supported escrow network.');

  const partyAAddress = $('escrow-party-a').value.trim();
  const partyBAddress = $('escrow-party-b').value.trim();
  const arbiterAddress = $('escrow-arbiter').value.trim();
  if (!partyAAddress) throw new Error('Enter the Party A (depositor) address.');
  if (!partyBAddress) throw new Error('Enter the Party B (payee) address.');
  if (!arbiterAddress) throw new Error('Enter the neutral Arbiter address.');

  return { amount: Number(amountRaw), network, partyAAddress, partyBAddress, arbiterAddress };
}

/** Server-side cap check. The local check already passed; network errors are tolerated. */
async function validateEscrowAmountOnServer(amount) {
  let response;
  try {
    response = await fetch('/api/escrow/validate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount_usdt: amount })
    });
  } catch {
    return;
  }
  if (response.ok) return;
  const data = await response.json().catch(() => ({}));
  throw new Error(data.error || `Escrow validation failed (HTTP ${response.status}).`);
}

function simpleBaseName(bundle) {
  const stamp = String(bundle.timestamp || '')
    .replace(/[:.]/g, '-')
    .replace('T', '_')
    .slice(0, 19);
  return `ptl-simple-${stamp}-${bundle.digest_sha256.slice(0, 12)}`;
}

function renderSimpleReceipt() {
  const simple = state.simple;
  if (!simple) {
    $('simple-result').hidden = true;
    return;
  }

  const { bundle } = simple;
  $('receipt-terms').textContent = bundle.terms;
  $('receipt-digest').textContent = bundle.digest_sha256;
  $('receipt-hash-you').textContent = bundle.creator_party_hash;
  $('receipt-hash-they').textContent = bundle.counterparty_party_hash;
  $('receipt-timestamp').textContent = fmtDate(bundle.timestamp);
  $('receipt-note-row').hidden = !bundle.note;
  $('receipt-note').textContent = bundle.note || '—';
  $('receipt-signature').textContent = bundle.signature;

  renderSimpleEscrow();
  $('simple-result').hidden = false;
  $('simple-result').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function renderSimpleProof() {
  const simple = state.simple;
  const chip = $('simple-status');
  const detail = $('simple-ots-detail');
  const list = $('simple-attestations');
  list.replaceChildren();

  if (!simple || !simple.proof) {
    setChip(chip, 'pending', 'Timestamping…');
    detail.textContent = 'Submitting the contract SHA-256 to public OpenTimestamps calendars…';
    return;
  }

  const proof = simple.proof;
  if (proof.kind === 'real') {
    setChip(chip, 'pending', 'Pending · OpenTimestamps');
    detail.textContent = `Real OpenTimestamps proof received from ${proof.calendar}. It stays PENDING until the calendar anchors it in Bitcoin (usually minutes to hours). That .ots file is downloaded with the Public Proof Bundle.`;
  } else {
    const offline = Boolean(simple.offlineReason);
    setChip(chip, 'mock', offline ? 'Mock · offline' : 'Mock · no calendar');
    detail.textContent = offline
      ? `${simple.offlineReason}. The Ed25519 signature and SHA-256 hash are still valid; the Public Proof Bundle ships with a clearly labelled mock receipt instead of an .ots proof. Try again later for a real timestamp.`
      : 'No OpenTimestamps calendar accepted the digest. The Ed25519 signature and SHA-256 hash are still valid, but there is no external timestamp. The Public Proof Bundle ships with a clearly labelled mock receipt instead of an .ots proof. Try again later.';
  }

  for (const attempt of simple.attempts || []) {
    const item = document.createElement('li');
    const outcome = attempt.ok
      ? `accepted · ${attempt.ms} ms`
      : `failed${attempt.error ? ' · ' + attempt.error : ''}`;
    item.textContent = `${attempt.calendar} — ${outcome}`;
    list.append(item);
  }
}

function fmtUsdt(amount) {
  return `${Number(amount).toFixed(2)} USDT`;
}

function escrowStatusVisual(status) {
  if (status === 'AWAITING_DEPOSIT') return { chip: 'pending', text: ESCROW_STATUS_LABELS[status] };
  if (status === 'FUNDED') return { chip: 'mock', text: ESCROW_STATUS_LABELS[status] };
  if (status === 'RELEASED' || status === 'REFUNDED') return { chip: 'verified', text: ESCROW_STATUS_LABELS[status] };
  return { chip: 'unknown', text: ESCROW_STATUS_LABELS[status] || String(status || '—') };
}

function renderSignerList(list, escrow) {
  list.replaceChildren();
  const signed = signoffsByRole(escrow);
  for (const signer of escrow.signers || []) {
    const item = document.createElement('li');

    const role = document.createElement('span');
    role.className = 'signer-role';
    role.textContent = signer.label || ESCROW_SIGNER_LABELS[signer.role] || signer.role;

    const address = document.createElement('span');
    address.className = 'signer-address';
    address.textContent = signer.address || '—';

    const badges = document.createElement('span');
    badges.className = 'signer-badges';
    const signoff = signed[signer.role];
    const badge = document.createElement('span');
    if (signoff) {
      badge.className = 'signer-badge signed';
      badge.textContent = `✓ ${signoff.action}`;
      if (signer.role === 'party_a' && signoff.action !== 'FUND') {
        // Party A also funded the escrow; show that as a separate badge.
        const fundBadge = document.createElement('span');
        fundBadge.className = 'signer-badge signed';
        fundBadge.textContent = '✓ FUND';
        badges.append(fundBadge);
      }
    } else {
      badge.className = 'signer-badge pending';
      badge.textContent = escrow.status === 'AWAITING_DEPOSIT' ? 'Awaiting deposit' : 'Not signed';
    }
    badges.append(badge);
    item.append(role, address, badges);
    list.append(item);
  }
}

function renderSimpleEscrow() {
  const escrow = state.simple?.bundle?.escrow;
  const block = $('simple-escrow');
  if (!isEscrowRecord(escrow)) {
    block.hidden = true;
    return;
  }

  block.hidden = false;
  const status = escrowStatusVisual(escrow.status);
  setChip($('simple-escrow-status'), status.chip, status.text);
  $('simple-escrow-amount').textContent = `${fmtUsdt(escrow.amount_usdt)} (pilot cap ${MAX_ESCROW_USDT} USDT)`;
  $('simple-escrow-network').textContent = `${escrow.network} (display only)`;
  $('simple-escrow-id').textContent = escrow.escrow_id;
  $('simple-escrow-threshold').textContent = `${escrow.threshold} of 3 signatures`;
  $('simple-escrow-contract').textContent = escrow.contract_digest;
  $('simple-escrow-count').textContent =
    `RELEASE ${countSignatures(escrow, 'RELEASE')}/2 · REFUND ${countSignatures(escrow, 'REFUND')}/2`;

  renderSignerList($('simple-escrow-signers'), escrow);
  if (escrow.status === 'AWAITING_DEPOSIT') $('escrow-signer').value = 'party_a';

  const settled = escrow.status === 'RELEASED' || escrow.status === 'REFUNDED';
  $('btn-escrow-fund').disabled = escrow.status !== 'AWAITING_DEPOSIT';
  $('btn-escrow-release').disabled = escrow.status !== 'FUNDED';
  $('btn-escrow-refund').disabled = escrow.status !== 'FUNDED';
  $('escrow-signer').disabled = settled;

  if (settled) {
    $('simple-escrow-hint').textContent =
      `Settled: ${escrow.action === 'RELEASE' ? 'released to Party B' : 'refunded to Party A'} after ${escrow.threshold} matching signatures. This is a simulation — no real USDT moved.`;
  } else if (escrow.status === 'AWAITING_DEPOSIT') {
    $('simple-escrow-hint').textContent =
      'Party A (depositor) marks the escrow funded. Then Release (to Party B) or Refund (to Party A) needs two of the three signers.';
  } else {
    $('simple-escrow-hint').textContent =
      'Funded (simulation). Approve Release or Approve Refund as two different signers; the second matching signature settles the escrow.';
  }

  const settlement = escrow.settlement_receipt;
  $('simple-escrow-settlement').hidden = !settlement;
  if (!settlement) return;

  const settlementStatus = escrowStatusVisual(settlement.status);
  setChip($('simple-settlement-status'), settlementStatus.chip, settlementStatus.text);
  $('simple-settlement-action').textContent =
    settlement.action === 'RELEASE' ? 'RELEASE — to Party B' : 'REFUND — to Party A';
  $('simple-settlement-digest').textContent = settlement.digest_sha256;
  $('simple-settlement-time').textContent = fmtDate(settlement.settled_at);

  const otsChip = $('escrow-ots-status');
  if (settlement.ots_status === 'pending' && settlement.ots_base64) {
    setChip(otsChip, 'pending', 'Pending · OpenTimestamps');
    $('escrow-ots-detail').textContent =
      'Real OpenTimestamps proof attached for the settlement SHA-256. It stays PENDING until a calendar anchors it in Bitcoin. It downloads with the settlement receipt as .json + .ots.';
  } else if (settlement.ots_status === 'mock' && settlement.ots_receipt) {
    setChip(otsChip, 'mock', 'Mock receipt');
    $('escrow-ots-detail').textContent =
      'No OpenTimestamps calendar accepted the settlement digest. The Ed25519 sign-offs and canonical hash are still valid; a clearly labelled mock receipt downloads instead of .ots. Try again later for a real timestamp.';
  } else {
    setChip(otsChip, 'none', 'No proof');
    $('escrow-ots-detail').textContent =
      'Timestamp the settlement receipt to send its SHA-256 to public OpenTimestamps calendars.';
  }

  $('btn-escrow-timestamp').disabled = false;
  $('btn-escrow-timestamp').textContent =
    settlement.ots_status === 'none' ? 'Timestamp settlement (OpenTimestamps)' : 'Re-timestamp settlement (OpenTimestamps)';
  $('btn-download-settlement').disabled = false;
}

async function runEscrowSignoff(action) {
  const simple = state.simple;
  const escrow = simple?.bundle?.escrow;
  if (!isEscrowRecord(escrow)) return;

  const role = $('escrow-signer').value;
  if (!ESCROW_SIGNER_ROLES.includes(role)) {
    toast('Choose one of the three escrow signers.', true);
    return;
  }

  const timestamp = new Date().toISOString();
  try {
    let signoff;
    await withEphemeralKey(async (key) => {
      const payload = escrowSignoffPayload({ escrow, role, action, timestamp, publicKey: key.publicKey });
      const bytes = encoder.encode(canonicalJSON(payload));
      const sig = await key.sign(bytes);
      if (!(await key.verify(sig, bytes))) {
        throw new Error('The one-time escrow signing key failed self-verification.');
      }
      signoff = {
        role,
        action,
        publicKey: key.publicKey,
        signature: bytesToB64url(sig),
        timestamp
      };
    });

    const updated = await recordEscrowSignoff(escrow, signoff);
    if (state.simple !== simple) return;

    simple.bundle.escrow = updated;
    if (simple.privateReceipt?.public_bundle) simple.privateReceipt.public_bundle.escrow = updated;
    renderSimpleEscrow();

    const roleLabel = ESCROW_SIGNER_LABELS[role];
    if (updated.status === 'RELEASED' || updated.status === 'REFUNDED') {
      toast(`${action} approved by ${roleLabel} — 2 of 3 reached. Escrow ${updated.status} (simulation).`);
      return;
    }
    if (action === 'FUND') {
      toast(`Escrow marked FUNDED by ${roleLabel} (simulation)`);
      return;
    }

    const count = countSignatures(updated, action);
    toast(`${action} signed by ${roleLabel} (${count} of ${ESCROW_THRESHOLD}). One more signer needed.`);
    const settlementSigned = new Set(
      (updated.signoffs || []).filter((item) => item && item.action !== 'FUND').map((item) => item.role)
    );
    const next = ESCROW_SIGNER_ROLES.find((candidate) => !settlementSigned.has(candidate));
    if (next) $('escrow-signer').value = next;
  } catch (err) {
    toast(err.message || 'Could not add the escrow sign-off', true);
  }
}

$('btn-escrow-fund').addEventListener('click', () => runEscrowSignoff('FUND'));
$('btn-escrow-release').addEventListener('click', () => runEscrowSignoff('RELEASE'));
$('btn-escrow-refund').addEventListener('click', () => runEscrowSignoff('REFUND'));

$('btn-escrow-timestamp').addEventListener('click', async () => {
  const simple = state.simple;
  const settlement = simple?.bundle?.escrow?.settlement_receipt;
  if (!settlement) return;

  const button = $('btn-escrow-timestamp');
  button.disabled = true;
  button.textContent = 'Timestamping…';
  setChip($('escrow-ots-status'), 'pending', 'Submitting…');
  $('escrow-ots-detail').textContent = 'Submitting the settlement SHA-256 to public OpenTimestamps calendars…';

  try {
    const result = await publishDigest(settlement.digest_sha256);
    if (state.simple !== simple) return;
    const attempts = Array.isArray(result.attempts) ? result.attempts : [];
    if (result.status === 'stamped' && result.ots_base64) {
      settlement.ots_status = 'pending';
      settlement.ots_base64 = result.ots_base64;
      settlement.ots_receipt = null;
      toast('Settlement submitted to OpenTimestamps — real .ots proof attached (pending)');
    } else {
      settlement.ots_status = 'mock';
      settlement.ots_base64 = '';
      settlement.ots_receipt = makeMockReceipt(
        settlement.digest_sha256,
        attempts,
        'No calendar accepted the digest'
      );
      toast('No calendar accepted the settlement digest — labelled mock receipt attached', true);
    }
  } catch (err) {
    if (state.simple !== simple) return;
    settlement.ots_status = 'mock';
    settlement.ots_base64 = '';
    settlement.ots_receipt = makeMockReceipt(settlement.digest_sha256, [], err.message);
    toast('Stamping unavailable — labelled mock settlement receipt attached', true);
  } finally {
    button.disabled = false;
    renderSimpleEscrow();
  }
});

$('btn-download-settlement').addEventListener('click', () => {
  const settlement = state.simple?.bundle?.escrow?.settlement_receipt;
  if (!settlement) return;

  const base = `ptl-escrow-settlement-${settlement.escrow_id.slice(0, 12)}-${settlement.digest_sha256.slice(0, 12)}`;
  downloadFile(`${base}.json`, JSON.stringify(settlement, null, 2) + '\n', 'application/json');

  if (settlement.ots_status === 'pending' && settlement.ots_base64) {
    downloadFile(`${base}.ots`, base64ToBytes(settlement.ots_base64), 'application/vnd.opentimestamps.v1');
    toast('Escrow settlement receipt downloaded (.json + .ots)');
  } else if (settlement.ots_status === 'mock' && settlement.ots_receipt) {
    downloadFile(
      `${base}.mock.ots.json`,
      JSON.stringify(settlement.ots_receipt, null, 2) + '\n',
      'application/json'
    );
    toast('Escrow settlement receipt downloaded (.json + labelled mock receipt)', true);
  } else {
    toast('Escrow settlement receipt downloaded (JSON only — not timestamped yet)', true);
  }
});

$('simple-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = $('btn-get-receipt');
  const original = button.textContent;
  button.disabled = true;
  button.textContent = 'Hashing & timestamping…';

  try {
    if (!globalThis.crypto?.subtle) {
      throw new Error('Web Crypto is not available. Use a current version of Chrome, Edge, Firefox, or Safari.');
    }

    const mmaPreset = isMmaPreset();
    const yourName = $('simple-your-name').value.trim();
    const otherName = $('simple-counterparty-name').value.trim();
    if (!yourName) throw new Error(mmaPreset ? "Enter Fighter A's real name." : 'Enter your real name.');
    if (!otherName) {
      throw new Error(mmaPreset ? "Enter Fighter B's real name." : "Enter the counterparty's real name.");
    }

    const terms = mmaPreset
      ? compileMmaContractTerms(readMmaForm())
      : $('simple-terms').value.trim();
    if (!terms) throw new Error('Write the contract terms.');

    const dateValue = $('simple-date').value.trim();
    let timestamp;
    if (dateValue) {
      if (!SIMPLE_DATE_RE.test(dateValue)) throw new Error('The date is not a valid calendar date.');
      const when = new Date(`${dateValue}T12:00:00.000Z`);
      if (Number.isNaN(when.getTime())) throw new Error('The date is not a valid calendar date.');
      timestamp = when.toISOString();
    } else {
      timestamp = new Date().toISOString();
    }
    const note = $('simple-note').value.trim();
    const escrowInput = readEscrowForm();
    if (escrowInput) await validateEscrowAmountOnServer(escrowInput.amount);

    // A fresh random 16-byte salt for each party; names + salts never enter
    // the public bundle.
    const yourSalt = randomSaltHex(SALT_BYTES);
    const otherSalt = randomSaltHex(SALT_BYTES);
    const yourHash = await partyHashHex(yourName, yourSalt);
    const otherHash = await partyHashHex(otherName, otherSalt);

    // Automatic Ed25519 signature with a one-off, non-extractable key.
    let record;
    let signature;
    await withEphemeralKey(async (key) => {
      record = buildSimpleRecord({
        creatorPartyHash: yourHash,
        counterpartyPartyHash: otherHash,
        terms,
        note,
        timestamp,
        publicKey: key.publicKey
      });
      const bytes = encoder.encode(canonicalJSON(record));
      const sig = await key.sign(bytes);
      if (!(await key.verify(sig, bytes))) throw new Error('The one-time signing key failed self-verification.');
      signature = bytesToB64url(sig);
    });

    const digest = await simpleRecordDigestHex(record);
    const createdAt = new Date().toISOString();
    const publicBundle = makePublicBundle({ record, digestSha256: digest, signature, createdAt });
    if (escrowInput) {
      // Bind the escrow to the contract SHA-256; sign-offs are simulated locally.
      publicBundle.escrow = await buildEscrowRecord({
        contractDigest: digest,
        amountUsdt: escrowInput.amount,
        network: escrowInput.network,
        partyAAddress: escrowInput.partyAAddress,
        partyBAddress: escrowInput.partyBAddress,
        arbiterAddress: escrowInput.arbiterAddress,
        createdAt
      });
    }
    const privateReceipt = makePrivateReceipt({
      me: { name: yourName, salt: yourSalt, partyHash: yourHash },
      counterparty: { name: otherName, salt: otherSalt, partyHash: otherHash },
      publicBundle,
      createdAt
    });

    // Show the receipt immediately; the proof arrives after the calendars answer.
    const simple = { bundle: publicBundle, privateReceipt, proof: null, digest, attempts: [], offlineReason: '' };
    state.simple = simple;
    renderSimpleReceipt();
    renderSimpleProof();
    $('btn-download-public').disabled = true;
    $('btn-download-private').disabled = true;

    try {
      const result = await publishDigest(digest);
      simple.attempts = Array.isArray(result.attempts) ? result.attempts : [];
      if (result.status === 'stamped' && result.ots_base64) {
        simple.proof = { kind: 'real', base64: result.ots_base64, calendar: result.calendar, attempts: simple.attempts };
      } else {
        simple.proof = {
          kind: 'mock',
          receipt: makeMockReceipt(digest, simple.attempts, 'No calendar accepted the digest'),
          attempts: simple.attempts
        };
      }
    } catch (err) {
      simple.offlineReason = err.message || 'offline';
      simple.attempts = [];
      simple.proof = { kind: 'mock', receipt: makeMockReceipt(digest, [], err.message), attempts: [] };
    }

    if (state.simple !== simple) return;
    renderSimpleProof();
    $('btn-download-public').disabled = false;
    $('btn-download-private').disabled = false;

    if (simple.proof.kind === 'real') toast('Chain receipt created — real OpenTimestamps proof received (pending)');
    else toast('Chain receipt created — no calendar reachable, mock receipt attached', true);
  } catch (err) {
    toast(err.message || 'Could not create the chain receipt', true);
  } finally {
    button.disabled = false;
    button.textContent = original;
  }
});

$('btn-download-public').addEventListener('click', () => {
  const simple = state.simple;
  if (!simple?.proof) return;
  const base = simpleBaseName(simple.bundle);

  downloadFile(`${base}.json`, JSON.stringify(simple.bundle, null, 2) + '\n', 'application/json');
  if (simple.proof.kind === 'real') {
    downloadFile(`${base}.ots`, base64ToBytes(simple.proof.base64), 'application/vnd.opentimestamps.v1');
    toast('Public Proof Bundle downloaded (.json + .ots)');
  } else {
    downloadFile(`${base}.mock.ots.json`, JSON.stringify(simple.proof.receipt, null, 2) + '\n', 'application/json');
    toast('Public Proof Bundle downloaded (.json + clearly labelled mock receipt)', true);
  }
});

$('btn-download-private').addEventListener('click', () => {
  const simple = state.simple;
  if (!simple) return;
  const base = simpleBaseName(simple.bundle).replace(/^ptl-simple-/, 'ptl-private-');
  downloadFile(`${base}.json`, JSON.stringify(simple.privateReceipt, null, 2) + '\n', 'application/json');
  toast('Private receipt downloaded — keep it secret (it contains real names and salts)');
});

/* Create ---------------------------------------------------------------- */

$('timestamp').value = toLocalInputValue(new Date());

$('btn-now').addEventListener('click', () => {
  $('timestamp').value = toLocalInputValue(new Date());
});

function buildPayload({ type, counterparty, statement, timestamp, publicKey }) {
  return {
    alg: 'Ed25519',
    counterparty_pubkey: counterparty,
    public_key: publicKey,
    statement,
    timestamp,
    type
  };
}

async function renderSignedBundle(bundle, canonical) {
  state.bundle = bundle;
  state.proof = null;

  $('create-result').hidden = false;
  $('r-digest').textContent = bundle.digest_sha256;
  $('r-signature').textContent = bundle.signature;
  $('r-keymode').textContent = bundle.key_mode === 'ephemeral' ? 'One-time use (wiped)' : 'Active key';
  $('r-public').textContent = bundle.public_key;
  $('canonical-preview').textContent = canonical;

  setChip($('stamp-status'), 'none', 'Not stamped');
  $('publish-note').textContent =
    'Publishing sends only the SHA-256 digest to public OpenTimestamps calendars. The statement stays private.';
  $('attempts').hidden = true;
  $('attempts').replaceChildren();
  $('btn-download-ots').disabled = true;
  $('btn-download-ots').textContent = 'Download .ots proof';
  $('btn-publish').disabled = false;
  resetPinUi();

  try {
    const fingerprint = await fingerprintHex(b64urlToBytes(bundle.public_key));
    $('r-fingerprint').textContent = fmtFingerprint(fingerprint);
  } catch {
    $('r-fingerprint').textContent = '—';
  }

  $('create-result').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

$('create-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = $('btn-sign');
  const original = button.textContent;
  button.disabled = true;
  button.textContent = 'Signing…';

  try {
    if (!globalThis.crypto?.subtle) {
      throw new Error('Web Crypto is not available. Use a current version of Chrome, Edge, Firefox, or Safari.');
    }

    const statement = $('statement').value.trim();
    if (!statement) throw new Error('Write a statement before signing.');

    const timestampValue = $('timestamp').value;
    if (!timestampValue) throw new Error('Choose a timestamp.');
    const when = new Date(timestampValue);
    if (Number.isNaN(when.getTime())) throw new Error('The timestamp is not a valid date.');

    const counterpartyInput = $('counterparty').value.trim();
    const counterparty = normalizePublicKey(counterpartyInput);
    if (counterpartyInput && !counterparty) {
      throw new Error('Counterparty key must be a 32-byte Ed25519 key encoded as base64url or 64 hex characters.');
    }

    const mode = document.querySelector('input[name="keymode"]:checked')?.value || 'persistent';
    if (mode === 'persistent' && !state.identity) {
      throw new Error('No active key. Generate one in the Identity tab or choose a one-time key.');
    }

    const type = $('type').value === 'review' ? 'review' : 'contract';
    const timestamp = when.toISOString();
    let publicKey;
    let signature;

    if (mode === 'ephemeral') {
      await withEphemeralKey(async (key) => {
        publicKey = key.publicKey;
        const payload = buildPayload({ type, counterparty, statement, timestamp, publicKey });
        const bytes = encoder.encode(canonicalJSON(payload));
        signature = await key.sign(bytes);
        if (!(await key.verify(signature, bytes))) {
          throw new Error('The one-time key failed self-verification.');
        }
      });
    } else {
      publicKey = state.identity.publicKey;
      const payload = buildPayload({ type, counterparty, statement, timestamp, publicKey });
      const bytes = encoder.encode(canonicalJSON(payload));
      signature = await signWithStoredIdentity(state.identity, bytes);
    }

    const payload = buildPayload({ type, counterparty, statement, timestamp, publicKey });
    const canonical = canonicalJSON(payload);
    const digest = bytesToHex(await sha256Bytes(encoder.encode(canonical)));

    const bundle = {
      bundle_version: 1,
      alg: payload.alg,
      type: payload.type,
      counterparty_pubkey: payload.counterparty_pubkey,
      public_key: payload.public_key,
      statement: payload.statement,
      timestamp: payload.timestamp,
      digest_sha256: digest,
      signature: bytesToB64url(signature),
      key_mode: mode,
      created_at: new Date().toISOString()
    };

    await renderSignedBundle(bundle, canonical);
    toast(mode === 'ephemeral' ? 'Signed with a one-time key — private key wiped' : 'Bundle signed locally');
  } catch (err) {
    toast(err.message || 'Could not sign the bundle', true);
  } finally {
    button.disabled = false;
    button.textContent = original;
  }
});

function renderAttempts(attempts) {
  const container = $('attempts');
  container.replaceChildren();

  if (!Array.isArray(attempts) || !attempts.length) {
    container.hidden = true;
    return;
  }

  container.hidden = false;

  const title = document.createElement('p');
  title.className = 'attempts-title';
  title.textContent = 'Calendar attempts';

  const list = document.createElement('ul');
  for (const attempt of attempts) {
    const item = document.createElement('li');

    const name = document.createElement('span');
    name.className = 'mono break';
    name.textContent = attempt.calendar;

    const outcome = document.createElement('span');
    outcome.className = attempt.ok ? 'attempt-ok' : 'attempt-fail';
    outcome.textContent = attempt.ok
      ? `accepted · ${attempt.ms} ms`
      : `failed${attempt.error ? ' · ' + attempt.error : ''}`;

    item.append(name, outcome);
    list.append(item);
  }

  container.append(title, list);
}

$('btn-publish').addEventListener('click', async () => {
  if (!state.bundle) return;

  const button = $('btn-publish');
  const original = button.textContent;
  const digest = state.bundle.digest_sha256;

  button.disabled = true;
  button.textContent = 'Publishing…';
  setChip($('stamp-status'), 'pending', 'Submitting');
  $('publish-note').textContent = 'Submitting the digest to OpenTimestamps calendars…';
  $('attempts').hidden = true;
  $('attempts').replaceChildren();

  try {
    const result = await publishDigest(digest);
    const attempts = Array.isArray(result.attempts) ? result.attempts : [];

    if (result.status === 'stamped' && result.ots_base64) {
      state.proof = { kind: 'real', base64: result.ots_base64, calendar: result.calendar, attempts };
      setChip($('stamp-status'), 'pending', 'PENDING · real .ots');
      $('publish-note').textContent = `Real OpenTimestamps proof received from ${result.calendar}. It stays pending until the calendar anchors it in Bitcoin (usually minutes to hours).`;
      $('btn-download-ots').disabled = false;
      $('btn-download-ots').textContent = 'Download .ots proof';
      toast('Real .ots proof received');
    } else {
      state.proof = {
        kind: 'mock',
        receipt: makeMockReceipt(digest, attempts, 'No calendar accepted the digest'),
        attempts
      };
      setChip($('stamp-status'), 'mock', 'MOCK · no calendar');
      $('publish-note').textContent =
        'No calendar accepted the digest. The signature and hash are still valid, but there is no external timestamp. Download the clearly labeled mock receipt, or try again later.';
      $('btn-download-ots').disabled = false;
      $('btn-download-ots').textContent = 'Download mock receipt';
      toast('Calendars unavailable — mock receipt created', true);
    }

    renderAttempts(attempts);
  } catch (err) {
    state.proof = {
      kind: 'mock',
      receipt: makeMockReceipt(digest, [], err.message),
      attempts: []
    };
    setChip($('stamp-status'), 'mock', 'MOCK · offline');
    $('publish-note').textContent = `Could not reach the stamping service (${err.message}). The signature and hash are still valid; download the mock receipt and retry later.`;
    $('btn-download-ots').disabled = false;
    $('btn-download-ots').textContent = 'Download mock receipt';
    renderAttempts([]);
    toast('Stamping unavailable — mock receipt created', true);
  } finally {
    button.disabled = false;
    button.textContent = original;
  }
});

$('btn-download-bundle').addEventListener('click', () => {
  if (!state.bundle) return;
  applyPinMetadata();
  downloadFile(
    `${bundleBaseName(state.bundle)}.json`,
    JSON.stringify(state.bundle, null, 2) + '\n',
    'application/json'
  );
  toast('Bundle downloaded');
});

$('btn-copy-bundle').addEventListener('click', async () => {
  if (!state.bundle) return;
  applyPinMetadata();
  if (await copyText(JSON.stringify(state.bundle, null, 2))) toast('Bundle JSON copied');
  else toast('Could not access the clipboard', true);
});

$('btn-download-ots').addEventListener('click', () => {
  if (!state.bundle || !state.proof) return;

  if (state.proof.kind === 'real') {
    downloadFile(
      `${bundleBaseName(state.bundle)}.ots`,
      base64ToBytes(state.proof.base64),
      'application/vnd.opentimestamps.v1'
    );
    toast('.ots proof downloaded');
  } else {
    downloadFile(
      `${bundleBaseName(state.bundle)}.mock.ots.json`,
      JSON.stringify(state.proof.receipt, null, 2) + '\n',
      'application/json'
    );
    toast('Mock receipt downloaded');
  }
});

/* IPFS pinning ----------------------------------------------------------- */

function applyPinMetadata() {
  const bundle = state.bundle;
  if (!bundle) return;

  const pin = state.pin;
  const include = Boolean(pin) && $('pin-include').checked;
  if (include) {
    bundle.ipfs_cid = pin.cid;
    if (pin.mock) bundle.ipfs_mock = true;
    else delete bundle.ipfs_mock;
  } else {
    delete bundle.ipfs_cid;
    delete bundle.ipfs_mock;
  }
}

function resetPinUi() {
  state.pin = null;
  setChip($('pin-status'), 'none', 'Not pinned');
  $('pin-detail').textContent =
    'Pin the signed bundle to IPFS so a verifier can fetch it by CID. Only the signed bundle — never a private key or the active key — is sent to the pinning service.';
  $('pin-meta').hidden = true;
  $('pin-cid').textContent = '—';
  $('pin-gateway').replaceChildren();
  $('pin-include-row').hidden = true;
  $('pin-include').checked = true;
  $('btn-pin').disabled = false;
  $('btn-pin').textContent = 'Pin to IPFS';
  applyPinMetadata();
}

function renderPin() {
  const pin = state.pin;
  if (!pin) {
    resetPinUi();
    return;
  }

  $('pin-meta').hidden = false;
  $('pin-cid').textContent = pin.cid;
  const gateway = $('pin-gateway');
  gateway.replaceChildren();

  if (pin.mock) {
    setChip($('pin-status'), 'mock', 'MOCK · local');
    $('pin-detail').textContent =
      `No IPFS upload happened (${pin.reason || 'Pinata unavailable'}). A deterministic mock CID was derived from this bundle's SHA-256 and kept in the local server's in-memory mock store. The Verify tab can fetch it there until the server restarts; it is not resolvable on public IPFS gateways. The signature and hash are unaffected.`;
    gateway.textContent = 'None — mock CID, stored locally only';
  } else {
    setChip($('pin-status'), 'verified', 'Pinned · IPFS');
    $('pin-detail').textContent =
      'Pinned through Pinata. The pinned JSON is the signed bundle without IPFS metadata. If the box below is checked, the downloaded bundle records the CID; the signed canonical payload is unchanged.';
    if (pin.gateway_url && /^https:\/\//.test(pin.gateway_url)) {
      const link = document.createElement('a');
      link.href = pin.gateway_url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = pin.gateway_url;
      link.className = 'break';
      gateway.append(link);
    } else {
      gateway.textContent = pin.gateway_url || '—';
    }
  }

  $('pin-include-row').hidden = false;
  $('pin-include').checked = true;
  applyPinMetadata();
}

$('btn-pin').addEventListener('click', async () => {
  if (!state.bundle) return;

  const target = state.bundle;
  const button = $('btn-pin');

  button.disabled = true;
  button.textContent = 'Pinning…';
  setChip($('pin-status'), 'pending', 'Pinning');
  $('pin-detail').textContent = 'Sending the signed bundle (without IPFS metadata) to the pinning service…';

  try {
    const result = await pinBundleToIpfs(stripIpfsMetadata(target));
    if (state.bundle !== target) return; // the bundle was re-signed while pinning

    state.pin = result;
    renderPin();
    if (result.mock) toast('Mock CID created — bundle was not uploaded to IPFS', true);
    else toast('Bundle pinned to IPFS');
  } catch (err) {
    if (state.bundle !== target) return;
    setChip($('pin-status'), 'unknown', 'Pin unavailable');
    $('pin-detail').textContent = `Could not reach the local pinning service (${err.message}). Nothing was uploaded; you can still download the signed bundle and try again.`;
    toast(err.message || 'Could not pin the bundle', true);
  } finally {
    if (state.bundle === target) {
      button.disabled = false;
      button.textContent = 'Pin to IPFS';
    }
  }
});

$('pin-include').addEventListener('change', () => {
  applyPinMetadata();
});

/* Verify ---------------------------------------------------------------- */

function showVerifyError(message) {
  $('verify-result').hidden = false;
  $('v-error').hidden = false;
  $('v-error').textContent = message;
  setChip($('bundle-verdict'), 'invalid', 'Invalid bundle');

  for (const id of [
    'v-signature',
    'v-digest',
    'v-type',
    'v-timestamp',
    'v-signer',
    'v-counterparty',
    'v-keymode',
    'v-ipfs',
    'v-statement',
    'v-canonical'
  ]) {
    $(id).textContent = '—';
  }
  $('v-signature').className = '';
  $('v-digest').className = 'mono break';

  setChip($('v-ots-status'), 'none', 'No proof');
  $('v-ots-detail').textContent = 'Verification stopped before the timestamp check.';
  $('v-attestations').replaceChildren();
}

function renderAttestations(attestations, list) {
  list.replaceChildren();

  for (const attestation of attestations) {
    const item = document.createElement('li');

    if (attestation.kind === 'pending') {
      item.textContent = `Pending calendar: ${attestation.calendar}`;
    } else if (attestation.kind === 'bitcoin') {
      if (attestation.error) {
        item.textContent = `Bitcoin block ${attestation.height}: header lookup failed — ${attestation.error}`;
      } else if (attestation.matches) {
        item.textContent = `Bitcoin block ${attestation.height} · ${fmtDate(attestation.blockTime)} · merkle root matches · ${attestation.blockHash}`;
        item.className = 'ok-text';
      } else {
        item.textContent = `Bitcoin block ${attestation.height}: merkle root does NOT match`;
        item.className = 'bad-text';
      }
    } else {
      item.textContent = `${attestation.kind} attestation — not checked by this demo`;
    }

    list.append(item);
  }
}

function renderMockAttempts(attempts, list) {
  if (!Array.isArray(attempts) || !attempts.length) return;

  for (const attempt of attempts) {
    const item = document.createElement('li');
    const outcome = attempt.ok ? 'accepted' : `failed${attempt.error ? ' — ' + attempt.error : ''}`;
    item.textContent = `${attempt.calendar}: ${outcome}`;
    list.append(item);
  }
}

const VERIFY_OTS_UI = {
  emptyDetail: 'Signature and hash were checked locally. Add a .ots proof to check external anchoring.',
  chip: () => $('v-ots-status'),
  detail: () => $('v-ots-detail'),
  list: () => $('v-attestations')
};

const REVIEW_OTS_UI = {
  emptyDetail:
    'No OpenTimestamps proof or mock receipt was loaded with this contract. The signature and SHA-256 hash are still checked locally.',
  chip: () => $('review-ots-status'),
  detail: () => $('review-ots-detail'),
  list: () => $('review-ots-attestations')
};

async function renderOts(digest, ui = VERIFY_OTS_UI, isCurrent = () => true) {
  const chip = ui.chip();
  const detail = ui.detail();
  const list = ui.list();
  list.replaceChildren();

  const proof = state.verify.proof;

  if (!proof) {
    setChip(chip, 'none', 'No proof');
    detail.textContent = ui.emptyDetail;
    return;
  }

  if (proof.kind === 'mock') {
    const receipt = proof.receipt || {};
    const matches = String(receipt.digest_sha256 || '').toLowerCase() === digest;
    if (!matches) {
      setChip(chip, 'invalid', 'Mock mismatch');
      detail.textContent = 'This mock receipt belongs to a different digest.';
      return;
    }

    setChip(chip, 'mock', 'Mock receipt');
    detail.textContent =
      'Not an OpenTimestamps proof. No calendar accepted the digest, so there is no external timestamp. The signature and hash are still valid.' +
      (receipt.reason ? ` Reason: ${receipt.reason}.` : '');
    renderMockAttempts(receipt.calendar_attempts, list);
    return;
  }

  setChip(chip, 'pending', 'Checking…');
  detail.textContent = 'Checking the OpenTimestamps proof and Bitcoin anchor…';

  try {
    const result = await verifyOtsProof(digest, proof.base64);
    if (!isCurrent()) return;
    const labels = {
      verified: 'Verified · Bitcoin',
      pending: 'Pending · real .ots',
      invalid: 'Proof invalid',
      unknown: 'Unavailable'
    };

    setChip(chip, result.status || 'unknown', labels[result.status] || result.status || 'Unknown');

    if (result.error) {
      detail.textContent = result.error;
    } else if (result.status === 'verified') {
      detail.textContent = 'The proof commits to this digest and its Bitcoin merkle root matches the block header.';
    } else if (result.status === 'pending') {
      detail.textContent =
        'Real calendar proof, not yet anchored in a Bitcoin block. Pending is normal for fresh stamps; re-check later with an upgraded proof.';
    } else {
      detail.textContent = 'The proof could not be verified.';
    }

    renderAttestations(result.attestations || [], list);
  } catch (err) {
    if (!isCurrent()) return;
    setChip(chip, 'unknown', 'Unavailable');
    detail.textContent = err.message || 'Could not check the OpenTimestamps proof.';
  }
}

let verifyInFlight = false;
let verifyQueued = false;

/**
 * Clear any previous verification display so an older verdict or proof status
 * can never be mistaken for the result of the files that were just loaded.
 * Loaded state (bundle, contract, proof) is kept.
 */
function invalidateDisplayedResults() {
  $('verify-result').hidden = true;
  $('v-error').hidden = true;
  $('v-error').textContent = '';
  setChip($('bundle-verdict'), 'none', '—');
  setChip($('v-ots-status'), 'none', 'No proof');
  $('v-ots-detail').textContent = VERIFY_OTS_UI.emptyDetail;
  $('v-attestations').replaceChildren();
  if (state.verify.contract) resetContractReviewUi();
}

async function runVerification() {
  if (verifyInFlight) {
    verifyQueued = true;
    return;
  }
  verifyInFlight = true;

  invalidateDisplayedResults();

  const button = $('btn-verify');
  const original = button.textContent;
  button.disabled = true;
  button.textContent = 'Verifying…';

  try {
    let bundle = state.verify.bundle;
    const pasted = $('verify-json').value.trim();

    if (pasted) {
      let parsed;
      try {
        parsed = JSON.parse(pasted);
      } catch {
        showVerifyError('The pasted text is not valid JSON.');
        return;
      }

      if (isSimpleBundle(parsed) || isPrivateReceipt(parsed)) {
        const unchanged = pasted === state.verify.contractSnapshot;
        setContractState(parsed, unchanged ? state.verify.contractName : '', pasted);
        updateVerifyFiles();
        await runContractReview();
        return;
      }

      // A raw signed bundle was pasted: drop any contract review state.
      if (state.verify.contract) {
        clearContractState();
        resetContractReviewUi();
        updateVerifyFiles();
      }
      bundle = parsed;
    }

    if (!bundle && state.verify.contract) {
      await runContractReview();
      return;
    }

    if (!bundle || typeof bundle !== 'object' || Array.isArray(bundle)) {
      showVerifyError('Load a signed bundle or contract receipt first: paste its JSON or drop the .json file.');
      return;
    }

    const required = ['type', 'statement', 'timestamp', 'public_key', 'signature', 'digest_sha256', 'alg'];
    const missing = required.filter((key) => typeof bundle[key] !== 'string' || !bundle[key]);
    if (missing.length) {
      showVerifyError(`Bundle is missing required field(s): ${missing.join(', ')}.`);
      return;
    }

    if (bundle.alg !== 'Ed25519') {
      showVerifyError(`Unsupported algorithm "${bundle.alg}". This demo verifies Ed25519 only.`);
      return;
    }

    if (bundle.type !== 'contract' && bundle.type !== 'review') {
      showVerifyError('Bundle type must be "contract" or "review".');
      return;
    }

    const payload = {
      alg: bundle.alg,
      counterparty_pubkey: typeof bundle.counterparty_pubkey === 'string' ? bundle.counterparty_pubkey : '',
      public_key: bundle.public_key,
      statement: bundle.statement,
      timestamp: bundle.timestamp,
      type: bundle.type
    };

    const canonical = canonicalJSON(payload);
    const bytes = encoder.encode(canonical);
    const digest = bytesToHex(await sha256Bytes(bytes));
    const digestOk = digest === bundle.digest_sha256.trim().toLowerCase();

    let signatureOk = false;
    let signatureError = '';
    try {
      const signature = b64urlToBytes(bundle.signature);
      signatureOk = await verifySignature(bytes, signature, bundle.public_key);
    } catch (err) {
      signatureError = err.message;
    }

    $('verify-result').hidden = false;
    $('v-error').hidden = true;
    $('v-error').textContent = '';
    $('v-statement').textContent = bundle.statement;
    $('v-canonical').textContent = canonical;
    $('v-type').textContent = bundle.type;
    $('v-timestamp').textContent = fmtDate(bundle.timestamp);
    $('v-keymode').textContent =
      bundle.key_mode === 'ephemeral' ? 'One-time use' : bundle.key_mode === 'persistent' ? 'Persistent' : '—';
    $('v-counterparty').textContent = bundle.counterparty_pubkey || '(none)';

    let signerText = bundle.public_key;
    try {
      const fingerprint = await fingerprintHex(b64urlToBytes(bundle.public_key));
      signerText += `\nFingerprint ${fmtFingerprint(fingerprint)}`;
    } catch {
      /* the signature check will already have failed */
    }
    $('v-signer').textContent = signerText;

    $('v-signature').textContent = signatureOk
      ? 'Valid Ed25519 signature'
      : signatureError
        ? `Invalid: ${signatureError}`
        : 'Invalid signature';
    $('v-signature').className = signatureOk ? 'ok-text' : 'bad-text';

    $('v-digest').textContent = digestOk ? `${digest} · matches` : `${digest} · does not match`;
    $('v-digest').className = digestOk ? 'mono break ok-text' : 'mono break bad-text';

    const ipfsInfo = state.verify.ipfs;
    const metaCid = typeof bundle.ipfs_cid === 'string' ? bundle.ipfs_cid.trim() : '';
    $('v-ipfs').className = 'mono break';
    if (ipfsInfo) {
      const from = ipfsInfo.mock ? 'local mock store (mock, not on IPFS)' : ipfsInfo.source;
      let text = `${ipfsInfo.cid} · fetched from ${from}`;
      if (metaCid && metaCid !== ipfsInfo.cid) text += ` · metadata ipfs_cid ${metaCid} differs`;
      $('v-ipfs').textContent = text;
      if (!ipfsInfo.mock) $('v-ipfs').className = 'mono break ok-text';
    } else if (metaCid) {
      const mockMeta = bundle.ipfs_mock === true || isMockCid(metaCid);
      $('v-ipfs').textContent = `${metaCid} · bundle metadata only (not fetched${mockMeta ? '; mock CID, not on IPFS' : ''})`;
    } else {
      $('v-ipfs').textContent = '—';
    }

    if (signatureOk && digestOk) setChip($('bundle-verdict'), 'verified', 'Bundle valid');
    else if (!signatureOk) setChip($('bundle-verdict'), 'invalid', 'Signature invalid');
    else setChip($('bundle-verdict'), 'invalid', 'Digest mismatch');

    await renderOts(digest);
  } catch (err) {
    showVerifyError(err.message || 'Verification failed.');
  } finally {
    verifyInFlight = false;
    button.disabled = false;
    button.textContent = original;
    if (verifyQueued) {
      verifyQueued = false;
      runVerification();
    }
  }
}

function updateVerifyFiles() {
  const parts = [];
  if (state.verify.bundleName) parts.push(`Bundle: ${state.verify.bundleName}`);
  if (state.verify.contract) {
    const name = state.verify.contractName || 'pasted JSON';
    parts.push(`Contract: ${name} (${state.verify.contractSource || 'public bundle'})`);
  }
  const ipfs = state.verify.ipfs;
  if (ipfs) parts.push(`IPFS: ${ipfs.cid} (${ipfs.mock ? 'local mock store' : ipfs.source})`);
  if (state.verify.proofName) {
    const kind = state.verify.proof?.kind === 'mock' ? 'mock receipt' : 'real .ots';
    parts.push(`Proof: ${state.verify.proofName} (${kind})`);
  }
  $('verify-files').textContent = parts.length ? parts.join(' · ') : 'No files loaded.';
}

function clearContractState() {
  state.verify.contract = null;
  state.verify.contractSource = '';
  state.verify.contractName = '';
  state.verify.contractSnapshot = '';
  state.verify.contractKey = '';
  state.verify.contractCheck = null;
  state.verify.privateReceipt = null;
}

function setContractState(value, sourceName, snapshotText) {
  const fromPrivate = isPrivateReceipt(value);
  state.verify.bundle = null;
  state.verify.bundleName = '';
  state.verify.ipfs = null;
  state.verify.contract = fromPrivate ? value.public_bundle : value;
  state.verify.privateReceipt = fromPrivate ? value : null;
  state.verify.contractSource = fromPrivate ? 'private receipt' : 'public bundle';
  state.verify.contractName = sourceName || '';
  state.verify.contractSnapshot = snapshotText || '';
}

function consumeJsonText(text, filename) {
  const parsed = JSON.parse(text);
  const trimmed = text.trim();
  if (parsed && parsed.format === 'ptl-mock-ots-v1') {
    state.verify.proof = { kind: 'mock', receipt: parsed };
    state.verify.proofName = filename;
    return;
  }

  if (isSimpleBundle(parsed) || isPrivateReceipt(parsed)) {
    setContractState(parsed, filename, trimmed);
    $('verify-json').value = trimmed;
    return;
  }

  // Raw signed bundle: any previous contract review is no longer current.
  clearContractState();
  resetContractReviewUi();
  state.verify.bundle = parsed;
  state.verify.bundleName = filename;
  state.verify.ipfs = null;
  $('verify-json').value = trimmed;
}

async function handleFiles(fileList) {
  const files = Array.from(fileList || []);

  for (const file of files) {
    try {
      const lower = file.name.toLowerCase();

      if (lower.endsWith('.ots')) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (!bytes.length) throw new Error('file is empty');

        // Tolerate a JSON receipt that was renamed to .ots.
        if (bytes[0] === 0x7b || bytes[0] === 0x5b) {
          consumeJsonText(new TextDecoder().decode(bytes), file.name);
        } else {
          state.verify.proof = { kind: 'real', base64: bytesToBase64(bytes) };
          state.verify.proofName = file.name;
        }
        continue;
      }

      const text = await file.text();
      if (!text.trim()) throw new Error('file is empty');
      consumeJsonText(text, file.name);
    } catch (err) {
      toast(`Could not read ${file.name}: ${err.message}`, true);
    }
  }

  updateVerifyFiles();

  // Dropping a receipt or bundle (with or without a proof) verifies it right away.
  if (state.verify.bundle || state.verify.contract || $('verify-json').value.trim()) {
    runVerification();
  }
}

const dropzone = $('dropzone');
const fileInput = $('file-input');

dropzone.addEventListener('click', () => fileInput.click());
dropzone.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    fileInput.click();
  }
});

for (const name of ['dragenter', 'dragover']) {
  dropzone.addEventListener(name, (event) => {
    event.preventDefault();
    dropzone.classList.add('dragover');
  });
}

for (const name of ['dragleave', 'dragend', 'drop']) {
  dropzone.addEventListener(name, (event) => {
    event.preventDefault();
    dropzone.classList.remove('dragover');
  });
}

dropzone.addEventListener('drop', (event) => {
  if (event.dataTransfer?.files?.length) handleFiles(event.dataTransfer.files);
});

fileInput.addEventListener('change', () => {
  if (fileInput.files?.length) handleFiles(fileInput.files);
  fileInput.value = '';
});

$('btn-verify').addEventListener('click', runVerification);

$('verify-json').addEventListener('keydown', (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
    event.preventDefault();
    runVerification();
  }
});

$('verify-json').addEventListener('paste', () => {
  setTimeout(() => {
    if ($('verify-json').value.trim()) runVerification();
  }, 0);
});

$('verify-json').addEventListener('input', () => {
  const value = $('verify-json').value;
  const ipfs = state.verify.ipfs;
  if (ipfs && value !== ipfs.snapshot) {
    state.verify.ipfs = null;
    updateVerifyFiles();
  }
  if (state.verify.contract && value.trim() !== state.verify.contractSnapshot) {
    // Edited by hand: the original file name no longer describes this text.
    state.verify.contractName = '';
    updateVerifyFiles();
  }
});

/* Verify: fetch a bundle by IPFS CID ------------------------------------ */

let ipfsFetchInFlight = false;

async function fetchVerifyBundleFromIpfs() {
  if (ipfsFetchInFlight) return;

  const input = $('verify-cid').value.trim();
  const note = $('ipfs-fetch-note');
  note.hidden = true;
  note.textContent = '';

  if (!input) {
    note.hidden = false;
    note.textContent = 'Paste an IPFS CID (or an ipfs:// / gateway link) first.';
    $('verify-cid').focus();
    return;
  }

  const button = $('btn-fetch-ipfs');
  const original = button.textContent;
  ipfsFetchInFlight = true;
  button.disabled = true;
  button.textContent = 'Fetching…';

  try {
    const result = await fetchBundleByCid(input);
    const text = JSON.stringify(result.bundle, null, 2);

    clearContractState();
    resetContractReviewUi();
    state.verify.bundle = result.bundle;
    state.verify.bundleName = '';
    state.verify.ipfs = {
      cid: result.cid,
      mock: result.mock,
      gateway_url: result.gateway_url,
      source: result.source,
      snapshot: text
    };
    $('verify-json').value = text;
    updateVerifyFiles();
    await runVerification();
    toast(
      result.mock
        ? `Bundle loaded from the local mock store (${result.cid})`
        : `Bundle fetched from ${result.source}`
    );
  } catch (err) {
    note.hidden = false;
    note.textContent = err.message || 'Could not fetch the bundle by CID.';
    toast(err.message || 'Could not fetch the bundle by CID', true);
  } finally {
    ipfsFetchInFlight = false;
    button.disabled = false;
    button.textContent = original;
  }
}

$('btn-fetch-ipfs').addEventListener('click', fetchVerifyBundleFromIpfs);

$('verify-cid').addEventListener('keydown', (event) => {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  fetchVerifyBundleFromIpfs();
});

$('verify-cid').addEventListener('input', () => {
  $('ipfs-fetch-note').hidden = true;
});

$('btn-clear-verify').addEventListener('click', () => {
  state.verify = freshVerifyState();
  state.lastReview = null;
  verifyQueued = false;
  $('verify-json').value = '';
  $('verify-cid').value = '';
  $('ipfs-fetch-note').hidden = true;
  $('ipfs-fetch-note').textContent = '';
  $('file-input').value = '';
  $('verify-result').hidden = true;
  $('v-error').hidden = true;
  $('v-error').textContent = '';
  resetContractReviewUi();
  updateVerifyFiles();
});

/* Review Contract Terms (Simple Contract receipts) ------------------------ */

function freshVerifyState() {
  return {
    bundle: null,
    proof: null,
    bundleName: '',
    proofName: '',
    ipfs: null,
    contract: null,
    contractSource: '',
    contractName: '',
    contractSnapshot: '',
    contractKey: '',
    contractCheck: null,
    privateReceipt: null
  };
}

function loadReviewChains() {
  try {
    const parsed = JSON.parse(localStorage.getItem(REVIEW_CHAINS_KEY) || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function saveReviewChains(chains) {
  try {
    localStorage.setItem(REVIEW_CHAINS_KEY, JSON.stringify(chains));
  } catch {
    /* storage can be unavailable in private modes */
  }
}

function reviewsForContract(digest) {
  const chain = loadReviewChains()[digest];
  return Array.isArray(chain) ? chain.filter((item) => item && typeof item === 'object') : [];
}

let contractReviewRun = 0;

function resetReviewEscrowUi() {
  $('review-escrow').hidden = true;
  setChip($('review-escrow-status'), 'none', '—');
  $('review-escrow-warning').textContent = 'DEMO SIMULATION — verify on-chain before sending real USDT';
  $('review-escrow-cap').hidden = true;
  $('review-escrow-cap').textContent = `Exceeds ${MAX_ESCROW_USDT} USDT pilot cap`;
  $('review-escrow-amount').textContent = '—';
  $('review-escrow-network').textContent = '—';
  $('review-escrow-id').textContent = '—';
  $('review-escrow-id').className = 'mono break';
  $('review-escrow-threshold').textContent = '2 of 3 signatures';
  $('review-escrow-contract').textContent = '—';
  $('review-escrow-contract').className = 'mono break';
  $('review-escrow-count').textContent = 'RELEASE 0/2 · REFUND 0/2';
  $('review-escrow-signers').replaceChildren();
  $('review-escrow-error').hidden = true;
  $('review-escrow-error').textContent = '';
  $('review-escrow-settlement').hidden = true;
  setChip($('review-settlement-status'), 'none', '—');
  $('review-settlement-action').textContent = '—';
  $('review-settlement-digest').textContent = '—';
  $('review-settlement-time').textContent = '—';
  $('review-settlement-ots').textContent = '';
}

function renderReviewEscrow(contract, computedDigest) {
  const escrow = contract?.escrow;
  if (!isEscrowRecord(escrow)) {
    resetReviewEscrowUi();
    return;
  }

  $('review-escrow').hidden = false;
  const status = escrowStatusVisual(escrow.status);
  setChip($('review-escrow-status'), status.chip, status.text);
  $('review-escrow-warning').textContent = 'DEMO SIMULATION — verify on-chain before sending real USDT';

  const amount = Number(escrow.amount_usdt);
  const overCap = Number.isFinite(amount) && amount > MAX_ESCROW_USDT;
  $('review-escrow-cap').hidden = !overCap;
  $('review-escrow-cap').textContent = `Exceeds ${MAX_ESCROW_USDT} USDT pilot cap`;
  $('review-escrow-amount').textContent = Number.isFinite(amount) ? `${amount.toFixed(2)} USDT` : '—';
  $('review-escrow-network').textContent = typeof escrow.network === 'string' && escrow.network ? escrow.network : '—';
  $('review-escrow-id').textContent = typeof escrow.escrow_id === 'string' && escrow.escrow_id ? escrow.escrow_id : '—';
  $('review-escrow-threshold').textContent = escrow.threshold ? `${escrow.threshold} of 3 signatures` : '2 of 3 signatures';
  $('review-escrow-contract').textContent =
    typeof escrow.contract_digest === 'string' && escrow.contract_digest ? escrow.contract_digest : '—';

  const error = validateEscrowRecord(escrow, computedDigest);
  if (error) {
    $('review-escrow-error').hidden = false;
    $('review-escrow-error').textContent = error;
    $('review-escrow-count').textContent = '—';
    $('review-escrow-signers').replaceChildren();
    $('review-escrow-settlement').hidden = true;
    return;
  }

  $('review-escrow-error').hidden = true;
  $('review-escrow-error').textContent = '';
  $('review-escrow-count').textContent =
    `RELEASE ${countSignatures(escrow, 'RELEASE')}/2 · REFUND ${countSignatures(escrow, 'REFUND')}/2`;
  renderSignerList($('review-escrow-signers'), escrow);

  const settlement = escrow.settlement_receipt;
  if (!settlement || typeof settlement !== 'object' || Array.isArray(settlement)) {
    $('review-escrow-settlement').hidden = true;
    return;
  }

  $('review-escrow-settlement').hidden = false;
  const settlementStatus = escrowStatusVisual(settlement.status);
  setChip($('review-settlement-status'), settlementStatus.chip, settlementStatus.text);
  $('review-settlement-action').textContent =
    settlement.action === 'RELEASE'
      ? 'RELEASE — to Party B'
      : settlement.action === 'REFUND'
        ? 'REFUND — to Party A'
        : '—';
  $('review-settlement-digest').textContent = settlement.digest_sha256 || '—';
  $('review-settlement-time').textContent = settlement.settled_at ? fmtDate(settlement.settled_at) : '—';

  if (settlement.ots_status === 'pending' && settlement.ots_base64) {
    $('review-settlement-ots').textContent =
      'OpenTimestamps: pending real .ots proof attached — anchored in Bitcoin once a calendar confirms it.';
  } else if (settlement.ots_status === 'mock' && settlement.ots_receipt) {
    $('review-settlement-ots').textContent =
      'OpenTimestamps: mock receipt only — no calendar accepted the settlement digest.';
  } else {
    $('review-settlement-ots').textContent = 'OpenTimestamps: not timestamped yet.';
  }
}

function resetContractReviewUi() {
  contractReviewRun += 1;

  setChip($('review-verdict'), 'none', 'No contract');
  $('review-empty').hidden = false;
  $('review-body').hidden = true;
  $('review-error').hidden = true;
  $('review-error').textContent = '';
  $('review-summary').textContent = '';
  $('review-terms').textContent = '';

  $('review-digest').textContent = '—';
  $('review-digest').className = 'mono break';
  $('review-hash').textContent = '—';
  $('review-hash').className = '';
  $('review-party-a').textContent = '—';
  $('review-party-a').className = 'mono break';
  $('review-party-b').textContent = '—';
  $('review-party-b').className = 'mono break';
  $('review-signature').textContent = '—';
  $('review-signature').className = '';
  $('review-timestamp').textContent = '—';
  $('review-note').textContent = '—';
  $('review-note-row').hidden = true;
  $('review-source').textContent = '—';
  $('review-source-row').hidden = true;

  $('review-ots-status').className = 'chip chip-none';
  $('review-ots-status').textContent = 'No proof';
  $('review-ots-detail').textContent =
    'Add a .ots proof or mock receipt with the contract to check external anchoring.';
  $('review-ots-attestations').replaceChildren();

  $('claim-name').value = '';
  $('claim-salt').value = '';
  $('claim-result').hidden = true;
  $('claim-result').textContent = '';
  $('claim-result').className = 'claim-result';

  $('review-status').value = 'Neutral';
  $('review-status-note').value = '';
  $('review-result-note').hidden = true;
  $('review-result-note').textContent = '';
  $('btn-download-review').hidden = true;
  $('review-chain').replaceChildren();
  $('review-chain-block').hidden = true;

  resetReviewEscrowUi();

  state.lastReview = null;
  if (state.verify) {
    state.verify.contractKey = '';
    state.verify.contractCheck = null;
  }
}

function renderReviewChain(contractDigest) {
  const chain = reviewsForContract(contractDigest);
  const list = $('review-chain');
  list.replaceChildren();

  chain.forEach((review, index) => {
    const item = document.createElement('li');
    const previous = review.previous_review_sha256
      ? String(review.previous_review_sha256).slice(0, 12) + '…'
      : 'genesis';
    const note = typeof review.note === 'string' && review.note ? ` — ${review.note}` : '';
    item.textContent = `#${index + 1} · ${review.status || 'Neutral'} · ${fmtDate(review.timestamp)} · review ${String(review.review_sha256 || '').slice(0, 12)}… · previous ${previous}${note}`;
    list.append(item);
  });

  $('review-chain-block').hidden = chain.length === 0;

  const latest = chain[chain.length - 1] || null;
  if (!latest) {
    state.lastReview = null;
    $('btn-download-review').hidden = true;
    $('review-result-note').hidden = true;
    $('review-result-note').textContent = '';
    return;
  }

  state.lastReview = latest;
  $('btn-download-review').hidden = false;
  $('review-result-note').hidden = false;
  $('review-result-note').textContent =
    `Review #${chain.length} is chained to contract ${contractDigest.slice(0, 12)}…: ${latest.status} · review SHA-256 ${latest.review_sha256}`;
}

async function runContractReview() {
  const contract = state.verify.contract;
  if (!contract || typeof contract !== 'object' || Array.isArray(contract)) {
    resetContractReviewUi();
    return;
  }

  const runId = ++contractReviewRun;
  const isCurrent = () => runId === contractReviewRun;

  // The raw signed-bundle result card is not about this contract.
  $('verify-result').hidden = true;
  $('review-empty').hidden = true;
  $('review-body').hidden = false;
  $('review-error').hidden = true;
  $('review-error').textContent = '';

  const contractKey = JSON.stringify(contract);
  if (state.verify.contractKey !== contractKey) {
    state.verify.contractKey = contractKey;
    $('claim-name').value = '';
    $('claim-salt').value = '';
    $('claim-result').hidden = true;
    $('claim-result').textContent = '';
    $('claim-result').className = 'claim-result';
    $('review-status').value = 'Neutral';
    $('review-status-note').value = '';
    $('review-result-note').hidden = true;
    $('review-result-note').textContent = '';
    state.lastReview = null;

    // Your own private receipt already holds your name + salt — prefill them
    // (you still press the button to check).
    const mine = state.verify.privateReceipt?.me;
    if (mine && typeof mine.name === 'string' && typeof mine.salt === 'string') {
      $('claim-name').value = mine.name;
      $('claim-salt').value = mine.salt;
    }
  }

  state.verify.contractCheck = null;
  $('review-source').textContent = `${state.verify.contractName || 'pasted JSON'} · ${
    state.verify.privateReceipt
      ? 'private receipt (real names and salts are not displayed or uploaded)'
      : 'public proof bundle'
  }`;
  $('review-source-row').hidden = false;

  const error = validateSimpleBundle(contract);
  if (error) {
    $('review-summary').textContent = 'This file is not a valid Simple Contract receipt.';
    $('review-terms').textContent = typeof contract.terms === 'string' && contract.terms ? contract.terms : '—';
    $('review-digest').textContent =
      typeof contract.digest_sha256 === 'string' && contract.digest_sha256 ? contract.digest_sha256 : '—';
    $('review-hash').textContent = 'Not checked';
    $('review-hash').className = 'bad-text';
    $('review-party-a').textContent =
      typeof contract.creator_party_hash === 'string' && contract.creator_party_hash
        ? contract.creator_party_hash
        : '—';
    $('review-party-b').textContent =
      typeof contract.counterparty_party_hash === 'string' && contract.counterparty_party_hash
        ? contract.counterparty_party_hash
        : '—';
    $('review-signature').textContent = '—';
    $('review-signature').className = '';
    $('review-timestamp').textContent =
      typeof contract.timestamp === 'string' && contract.timestamp ? contract.timestamp : '—';
    $('review-note').textContent = typeof contract.note === 'string' && contract.note ? contract.note : '—';
    $('review-note-row').hidden = !(typeof contract.note === 'string' && contract.note);
    $('review-error').hidden = false;
    $('review-error').textContent = error;
    setChip($('review-verdict'), 'invalid', 'Invalid contract');

    setChip($('review-ots-status'), 'none', 'No proof');
    $('review-ots-detail').textContent = 'Check the contract file before checking its OpenTimestamps receipt.';
    $('review-ots-attestations').replaceChildren();
    resetReviewEscrowUi();
    $('review-chain').replaceChildren();
    $('review-chain-block').hidden = true;
    $('btn-download-review').hidden = true;
    $('review-result-note').hidden = true;
    state.lastReview = null;
    return;
  }

  const record = simpleRecordFromBundle(contract);
  const canonical = canonicalJSON(record);
  const bytes = encoder.encode(canonical);
  const computedDigest = bytesToHex(await sha256Bytes(bytes));
  if (!isCurrent()) return;

  const claimedDigest = contract.digest_sha256.trim().toLowerCase();
  const digestOk = computedDigest === claimedDigest;
  const creatorHash = record.creator_party_hash;
  const counterpartyHash = record.counterparty_party_hash;

  let signatureOk = false;
  let signatureError = '';
  try {
    const signature = b64urlToBytes(contract.signature);
    signatureOk = await verifySignature(bytes, signature, contract.public_key);
  } catch (err) {
    signatureError = err.message;
  }
  if (!isCurrent()) return;

  $('review-summary').textContent =
    `Party A (hash ${creatorHash.slice(0, 12)}…) and Party B (hash ${counterpartyHash.slice(0, 12)}…) recorded this agreement on ${fmtDate(record.timestamp)}: “${record.terms}”`;
  $('review-terms').textContent = record.terms;
  $('review-digest').textContent = computedDigest;
  $('review-hash').textContent = digestOk
    ? 'Matches — the terms, both party hashes, note and timestamp are exactly what was signed and timestamped.'
    : `Does not match — the file claims ${claimedDigest}`;
  $('review-hash').className = digestOk ? 'ok-text' : 'bad-text';
  $('review-party-a').textContent = creatorHash;
  $('review-party-b').textContent = counterpartyHash;
  $('review-timestamp').textContent = fmtDate(record.timestamp);
  $('review-note-row').hidden = !record.note;
  $('review-note').textContent = record.note || '—';
  $('review-signature').textContent = signatureOk
    ? 'Valid Ed25519 signature (automatic one-time key)'
    : signatureError
      ? `Invalid: ${signatureError}`
      : 'Invalid signature';
  $('review-signature').className = signatureOk ? 'ok-text' : 'bad-text';

  if (signatureOk && digestOk) setChip($('review-verdict'), 'verified', 'Contract valid');
  else if (!signatureOk) setChip($('review-verdict'), 'invalid', 'Signature invalid');
  else setChip($('review-verdict'), 'invalid', 'Hash mismatch');

  state.verify.contractCheck = { valid: signatureOk && digestOk, digest: computedDigest };

  renderReviewEscrow(contract, computedDigest);
  renderReviewChain(computedDigest);
  await renderOts(computedDigest, REVIEW_OTS_UI, isCurrent);
}

/* Proof of identity: "yes, this hash belongs to me" ----------------------- */

async function checkPartyClaim() {
  const contract = state.verify.contract;
  const out = $('claim-result');
  out.hidden = false;

  if (!contract || !state.verify.contractCheck?.valid) {
    out.className = 'claim-result bad-text';
    out.textContent = 'Load a valid contract before checking a name and salt.';
    return;
  }

  const name = $('claim-name').value.trim();
  const salt = $('claim-salt').value.trim().toLowerCase();
  if (!name) {
    out.className = 'claim-result bad-text';
    out.textContent = 'Type your real name exactly as it appears in the contract.';
    $('claim-name').focus();
    return;
  }
  if (!isValidSaltHex(salt)) {
    out.className = 'claim-result bad-text';
    out.textContent = 'The salt must be 32 hex characters (16 bytes) — copy it from My Private Receipt.';
    $('claim-salt').focus();
    return;
  }

  const hash = await partyHashHex(name, salt);
  if (state.verify.contract !== contract) return;

  const creatorHash = String(contract.creator_party_hash || '').trim().toLowerCase();
  const counterpartyHash = String(contract.counterparty_party_hash || '').trim().toLowerCase();
  const role =
    hash === creatorHash ? 'Party A (the creator)' : hash === counterpartyHash ? 'Party B (the counterparty)' : '';

  if (role) {
    out.className = 'claim-result ok-text';
    out.textContent = `Yes — this hash belongs to you. SHA-256(${JSON.stringify(name)} + ":" + salt) = ${hash}, which matches ${role} on this contract.`;
  } else {
    out.className = 'claim-result bad-text';
    out.textContent = `No match. SHA-256(${JSON.stringify(name)} + ":" + salt) = ${hash}, which matches neither party hash on this contract. Check the exact spelling of the name and the salt.`;
  }
}

$('btn-claim').addEventListener('click', checkPartyClaim);
for (const id of ['claim-name', 'claim-salt']) {
  $(id).addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    checkPartyClaim();
  });
}

/* Chained review / status notes ----------------------------------------- */

$('btn-add-review').addEventListener('click', async () => {
  const contract = state.verify.contract;
  const check = state.verify.contractCheck;
  if (!contract || !check?.valid) {
    toast('Load a valid contract first — reviews can only chain to a valid contract SHA-256.', true);
    return;
  }

  const status = $('review-status').value;
  if (!REVIEW_STATUSES.includes(status)) {
    toast('Choose a status: Neutral, Fulfilled, or Disputed.', true);
    return;
  }

  const button = $('btn-add-review');
  const original = button.textContent;
  button.disabled = true;
  button.textContent = 'Hashing & signing…';

  try {
    const contractDigest = check.digest;
    const note = $('review-status-note').value.trim();
    const timestamp = new Date().toISOString();
    const existing = reviewsForContract(contractDigest);
    const previous = existing.length ? String(existing[existing.length - 1].review_sha256 || '') : '';

    let payload;
    let signature;
    let reviewSha256;
    await withEphemeralKey(async (key) => {
      payload = buildContractReviewPayload({
        contractDigest,
        previousReviewDigest: previous,
        status,
        note,
        timestamp,
        publicKey: key.publicKey
      });
      const bytes = encoder.encode(canonicalJSON(payload));
      const sig = await key.sign(bytes);
      if (!(await key.verify(sig, bytes))) throw new Error('The one-time review key failed self-verification.');
      signature = bytesToB64url(sig);
      reviewSha256 = bytesToHex(await sha256Bytes(bytes));
    });

    const record = makeContractReviewRecord({
      payload,
      signature,
      reviewSha256,
      createdAt: new Date().toISOString()
    });

    // Append to the latest stored chain for this contract.
    const chains = loadReviewChains();
    const chain = Array.isArray(chains[contractDigest])
      ? chains[contractDigest].filter((item) => item && typeof item === 'object')
      : [];
    const latestPrevious = chain.length ? String(chain[chain.length - 1].review_sha256 || '') : '';
    if (latestPrevious !== previous) {
      throw new Error('The review chain for this contract changed while signing. Please try again.');
    }
    chain.push(record);
    chains[contractDigest] = chain;
    saveReviewChains(chains);

    if (state.verify.contractCheck?.digest !== contractDigest) return;
    renderReviewChain(contractDigest);
    toast(`Review “${status}” hashed, signed and chained to contract ${contractDigest.slice(0, 12)}…`);
  } catch (err) {
    toast(err.message || 'Could not add the review', true);
  } finally {
    button.disabled = false;
    button.textContent = original;
  }
});

$('btn-download-review').addEventListener('click', () => {
  const review = state.lastReview;
  if (!review) return;
  const contractPart = String(review.contract_digest_sha256 || '').slice(0, 12);
  const reviewPart = String(review.review_sha256 || '').slice(0, 12);
  downloadFile(
    `ptl-review-note-${contractPart}-${reviewPart}.json`,
    JSON.stringify(review, null, 2) + '\n',
    'application/json'
  );
  toast('Review JSON downloaded');
});

/* Init ------------------------------------------------------------------ */

selectTab('simple');
updateVerifyFiles();
resetContractReviewUi();
resetPinUi();
refreshIdentity();
