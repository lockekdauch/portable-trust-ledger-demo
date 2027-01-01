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
  buildPilotFeedbackPayload,
  buildPilotMailto,
  buildPilotSummary,
  validatePilotInput
} from './pilot.js';
import {
  buildDeveloperFeedbackPayload,
  buildDeveloperMailto,
  buildDeveloperSummary,
  validateDeveloperInput
} from './developer.js';
import {
  BOUTS_STORAGE_KEY,
  BOUT_STATUSES,
  createBoutRecord,
  deleteBout,
  exportDashboardJson,
  mergeBouts,
  parseDashboardImport,
  parseStoredBouts,
  summarizeBouts,
  updateBoutStatus,
  upsertBout
} from './bouts.js';
import {
  FINAL_STAMP_DISCLAIMER,
  FINAL_STAMP_FORMAT,
  FINAL_STAMP_VERSION,
  LEGAL_REVIEW_DISCLAIMER,
  MAX_BASELINE_BYTES,
  MAX_LEGAL_TEXT_BYTES,
  REFERENCE_VERSION,
  appendReviewStage,
  buildFinalStampBundle,
  buildLegalLineage,
  computeBaselineHash,
  computeFinalStampedHash,
  computeProposedRedlineHash,
  findReferenceTemplate,
  isFlagOnlyTemplate,
  isReviewStageEntry,
  reportDisplayChrome,
  reviewChainStageStatus
} from './legal-review.js';
import {
  DEFAULT_UI_MODE,
  SIMPLE_REFERENCE_SCOPE,
  SIMPLE_REVIEWS_KEY,
  SIMPLE_STAMPED_BADGE,
  SIMPLE_UNSTAMPED_BADGE,
  SIMULATED_RESULTS_TAB,
  UI_MODE_STORAGE_KEY,
  aggregateSimpleReviews,
  appTabsForMode,
  buildSimpleReportPdf,
  normalizeUiMode,
  parseStoredSimpleReviews,
  parseStoredUiMode,
  serializeSimpleReviews,
  simpleComparisonTemplates,
  simpleReviewTitle,
  tabLabelForMode,
  upsertSimpleReview,
  writeStoredUiMode
} from './ui-mode.js';
import {
  SIM_DISCLAIMER,
  SIM_MANIFEST_URL,
  simCaseFileUrl,
  simFlagCountLabel,
  simFlagsSummary,
  truncateHash,
  verifySimCaseEvidence
} from './sim-evidence.js';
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
import {
  FULL_AUDIT_DISCLAIMER,
  runFullAudit
} from './full-audit.js';
import { SATR_DISCLAIMER } from '../../modules/satr/report.mjs';

const $ = (id) => document.getElementById(id);
const encoder = new TextEncoder();
const REVIEW_CHAINS_KEY = 'ptl.review-chains.v1';

const state = {
  identity: null,
  bundle: null,
  proof: null,
  pin: null,
  simple: null,
  bouts: [],
  pilot: null,
  developer: null,
  lastReview: null,
  uiMode: DEFAULT_UI_MODE,
  activeTab: 'simple',
  simpleReview: {
    screen: 'intake',
    review: null,
    stamped: null,
    history: [],
    runId: 0
  },
  legal: {
    library: null,
    health: null,
    selectedBoutId: '',
    intakeSource: 'paste',
    intakeFilename: null,
    review: null,
    stamped: null
  },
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

const tabButtons = Array.from(document.querySelectorAll('.tabs [role="tab"]'));
const tabNav = document.querySelector('.tabs');

/**
 * Simulated Results is an Advanced-only tab injected at runtime so the static
 * nav keeps its seven original tab buttons and Simple mode never shows it.
 * It is inserted just before Developer Tools.
 */
function ensureSimulatedResultsTab() {
  const panel = $('panel-sim');
  if (!tabNav || !panel || $('tab-sim')) return;
  const button = document.createElement('button');
  button.type = 'button';
  button.setAttribute('role', 'tab');
  button.id = 'tab-sim';
  button.setAttribute('aria-controls', 'panel-sim');
  button.setAttribute('aria-selected', 'false');
  button.tabIndex = -1;
  button.dataset.tab = SIMULATED_RESULTS_TAB;
  button.textContent = 'Simulated Results';
  const developer = tabNav.querySelector('.tab-developer');
  tabNav.insertBefore(button, developer || null);
  tabButtons.push(button);
}
ensureSimulatedResultsTab();

const panels = {
  simple: $('panel-simple'),
  bouts: $('panel-bouts'),
  verify: $('panel-verify'),
  why: $('panel-why'),
  pilot: $('panel-pilot'),
  legal: $('panel-legal'),
  sim: $('panel-sim'),
  developer: $('panel-developer')
};

function visibleTabButtons() {
  if (!tabNav) return tabButtons.filter((button) => !button.hidden);
  return Array.from(tabNav.querySelectorAll('[role="tab"]')).filter((button) => !button.hidden);
}

function selectTab(name, focus = false) {
  const visible = appTabsForMode(state.uiMode);
  const target = visible.includes(name) ? name : visible[0];
  state.activeTab = target;
  for (const button of tabButtons) {
    const isVisible = visible.includes(button.dataset.tab);
    const selected = isVisible && button.dataset.tab === target;
    button.hidden = !isVisible;
    button.setAttribute('aria-selected', String(selected));
    button.tabIndex = selected ? 0 : -1;
    if (selected && focus) button.focus();
  }
  for (const [key, panel] of Object.entries(panels)) {
    panel.hidden = key !== target;
  }
  if (target === 'legal') {
    if (!state.legal.library) void loadLegalReferenceLibrary();
    if (state.uiMode === 'simple') {
      renderSimpleCurrentScreen();
      return;
    }
    renderLegalReferenceBox();
    renderLegalBoutOptions();
    updateLegalCounts();
    if (!state.legal.health) void loadLegalProviderHealth();
    else renderLegalProviderStatus();
    if (state.legal.review) void renderLegalStampStep();
  }
  if (target === 'bouts' && state.uiMode === 'simple') {
    renderSimpleReviews();
  }
  if (target === 'sim') {
    void ensureSimulatedResultsReady();
  }
}

function applyUiModeUi() {
  const mode = state.uiMode;
  document.body.classList.toggle('ui-mode-simple', mode === 'simple');
  document.body.classList.toggle('ui-mode-advanced', mode === 'advanced');
  $('ui-mode-simple').setAttribute('aria-pressed', String(mode === 'simple'));
  $('ui-mode-advanced').setAttribute('aria-pressed', String(mode === 'advanced'));

  const order = appTabsForMode(mode);
  for (const button of tabButtons) {
    const visible = order.includes(button.dataset.tab);
    button.hidden = !visible;
    button.textContent = tabLabelForMode(button.dataset.tab, mode);
    if (!visible) {
      button.setAttribute('aria-selected', 'false');
      button.tabIndex = -1;
    }
  }
  if (tabNav) {
    for (const tab of order) {
      const button = tabButtons.find((item) => item.dataset.tab === tab);
      if (button) tabNav.append(button);
    }
  }
  syncFullAuditPreview();
}

/* Full Audit internal preview (default-disabled scaffold) ------------------ */

const fullAuditPreview = $('full-audit-preview');

function fullAuditConfigEnabled() {
  if (window.PTL_FULL_AUDIT_ENABLED === true) return true;
  const config = window.PTL_CONFIG;
  if (config && config.fullAuditEnabled === true) return true;
  const meta = document.querySelector('meta[name="ptl-full-audit-enabled"]');
  return Boolean(meta && meta.getAttribute('content') === 'true');
}

function fullAuditPreviewEnabled() {
  return fullAuditConfigEnabled() && state.uiMode !== 'simple';
}

function syncFullAuditPreview(forceOff = false) {
  if (!fullAuditPreview) return;
  const enabled = !forceOff && fullAuditPreviewEnabled();
  fullAuditPreview.dataset.fullAuditEnabled = String(enabled);
  fullAuditPreview.hidden = !enabled;
  const controls = $('full-audit-preview-controls');
  if (controls) {
    controls.hidden = !enabled;
    if (!enabled) {
      const output = $('full-audit-preview-output');
      if (output) {
        output.hidden = true;
        output.textContent = '';
      }
      const status = $('full-audit-preview-status');
      if (status) status.textContent = '';
    }
  }
  const chip = $('full-audit-preview-chip');
  if (chip) chip.textContent = enabled ? 'Internal preview' : 'Disabled';
  const disclaimer = $('full-audit-preview-disclaimer');
  if (disclaimer) disclaimer.textContent = enabled ? FULL_AUDIT_DISCLAIMER : '';
}

if ($('btn-full-audit-preview')) {
  $('btn-full-audit-preview').addEventListener('click', async () => {
    if (!fullAuditPreviewEnabled()) {
      syncFullAuditPreview(true);
      return;
    }
    const status = $('full-audit-preview-status');
    const output = $('full-audit-preview-output');
    const boutText = $('full-audit-preview-bout')?.value?.trim() || '';
    const addendumText = $('full-audit-preview-addendum')?.value?.trim() || '';
    if (!boutText) {
      status.textContent = 'Paste bout agreement text before running the internal preview.';
      return;
    }
    status.textContent = 'Running deterministic local preview…';
    output.hidden = true;
    output.textContent = '';
    try {
      const library = await loadLegalReferenceLibrary();
      const documents = [
        { id: 'preview-bout', label: 'Preview bout agreement', role: 'bout', text: boutText }
      ];
      if (addendumText) {
        documents.push({
          id: 'preview-addendum',
          label: 'Preview addendum',
          role: 'addendum',
          text: addendumText
        });
      }
      const report = await runFullAudit({ documents, options: library ? { library } : {} });
      output.textContent = JSON.stringify(report, null, 2);
      output.hidden = false;
      status.textContent = `Preview complete — ${report.cross_document_checks.length} cross-document check(s). full_audit_hash: ${report.full_audit_hash}. This preview runs locally in the browser and is not uploaded.`;
    } catch (err) {
      status.textContent = `Preview failed: ${err?.message || 'unknown error'}`;
    }
  });
}

function setUiMode(mode, { persist = true } = {}) {
  const next = normalizeUiMode(mode);
  state.uiMode = next;
  if (persist) writeStoredUiMode(localStorage, next);
  applyUiModeUi();
  const allowed = appTabsForMode(next);
  const target = allowed.includes(state.activeTab) ? state.activeTab : allowed[0];
  if (next === 'simple') {
    state.simpleReview.history = loadStoredSimpleReviews();
    renderSimpleReviews();
  } else {
    renderBouts();
  }
  selectTab(target);
  if (next === 'simple') renderSimpleCurrentScreen();
}

$('ui-mode-simple').addEventListener('click', () => {
  if (state.uiMode !== 'simple') setUiMode('simple');
});
$('ui-mode-advanced').addEventListener('click', () => {
  if (state.uiMode !== 'advanced') setUiMode('advanced');
});

tabButtons.forEach((button) => {
  button.addEventListener('click', () => selectTab(button.dataset.tab));
  button.addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const visible = visibleTabButtons();
    const index = visible.indexOf(button);
    if (index < 0 || !visible.length) return;
    let next = index;
    if (event.key === 'ArrowLeft') next = (index - 1 + visible.length) % visible.length;
    if (event.key === 'ArrowRight') next = (index + 1) % visible.length;
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = visible.length - 1;
    selectTab(visible[next].dataset.tab, true);
  });
});

const devTabButtons = Array.from(document.querySelectorAll('.dev-tabs [role="tab"]'));
const devPanels = {
  identity: $('panel-identity'),
  create: $('panel-create'),
  developers: $('panel-for-developers')
};

function selectDevTab(name, focus = false) {
  for (const button of devTabButtons) {
    const selected = button.dataset.devTab === name;
    button.setAttribute('aria-selected', String(selected));
    button.tabIndex = selected ? 0 : -1;
    if (selected && focus) button.focus();
  }
  for (const [key, panel] of Object.entries(devPanels)) {
    panel.hidden = key !== name;
  }
}

devTabButtons.forEach((button, index) => {
  button.addEventListener('click', () => selectDevTab(button.dataset.devTab));
  button.addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    let next = index;
    if (event.key === 'ArrowLeft') next = (index - 1 + devTabButtons.length) % devTabButtons.length;
    if (event.key === 'ArrowRight') next = (index + 1) % devTabButtons.length;
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = devTabButtons.length - 1;
    selectDevTab(devTabButtons[next].dataset.devTab, true);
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
    if (state.legal.review) void renderLegalStampStep();
    renderSimpleStampIdentityGate();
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
  if (state.legal.review) void renderLegalStampStep();
  renderSimpleStampIdentityGate();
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
  renderPrintContract();
  $('btn-save-bout').disabled = !simple;
  $('simple-result').hidden = false;
  $('simple-result').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function printOtsStatusText(simple) {
  if (!simple.proof) return 'Pending — submitting the contract SHA-256 to OpenTimestamps calendars.';
  if (simple.proof.kind === 'real') {
    return 'Pending · OpenTimestamps (real .ots proof received; awaits Bitcoin anchoring).';
  }
  if (simple.offlineReason) return `Mock · offline (${simple.offlineReason}).`;
  return 'Mock · no OpenTimestamps calendar accepted the digest.';
}

function renderPrintContract() {
  const simple = state.simple;
  if (!simple) return;
  const { bundle } = simple;
  const mma = Boolean(simple.isMma);

  $('print-title').textContent = mma
    ? 'Bout Agreement & Cryptographic Verification Receipt'
    : 'Agreement & Cryptographic Verification Receipt';
  $('print-timestamp').textContent = bundle.timestamp || '—';
  $('print-terms').textContent = bundle.terms;
  $('print-digest').textContent = bundle.digest_sha256;
  $('print-party-a-hash').textContent = bundle.creator_party_hash;
  $('print-party-b-hash').textContent = bundle.counterparty_party_hash;
  $('print-signature').textContent = bundle.signature;
  $('print-party-a-label').textContent = mma ? 'Party A (Fighter A)' : 'Party A';
  $('print-party-b-label').textContent = mma ? 'Party B (Fighter B)' : 'Party B';
  $('print-ots-status').textContent = printOtsStatusText(simple);

  const accepted = [];
  for (const attempt of simple.attempts || []) {
    if (attempt && attempt.ok && attempt.calendar && !accepted.includes(attempt.calendar)) {
      accepted.push(attempt.calendar);
    }
  }
  if (simple.proof?.kind === 'real' && simple.proof.calendar && !accepted.includes(simple.proof.calendar)) {
    accepted.push(simple.proof.calendar);
  }

  const list = $('print-ots-calendars');
  list.replaceChildren();
  if (accepted.length) {
    for (const calendar of accepted) {
      const item = document.createElement('li');
      item.textContent = calendar;
      list.append(item);
    }
  } else {
    const item = document.createElement('li');
    item.textContent = simple.proof
      ? 'None — no calendar accepted the digest (mock receipt used).'
      : 'Waiting for calendar responses…';
    list.append(item);
  }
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
    renderPrintContract();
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
  renderPrintContract();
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
    syncSavedBout(simple);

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
    syncSavedBout(simple);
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
  $('btn-save-bout').disabled = true;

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
    const simple = {
      bundle: publicBundle,
      privateReceipt,
      proof: null,
      digest,
      attempts: [],
      offlineReason: '',
      isMma: mmaPreset,
      boutMeta: {
        eventName: mmaPreset
          ? $('mma-event-name').value.trim() || `MMA bout — ${yourName} vs ${otherName}`
          : 'Standard contract',
        date: mmaPreset
          ? $('mma-fight-date').value.trim() || boutDateFromTimestamp(publicBundle.timestamp)
          : boutDateFromTimestamp(publicBundle.timestamp),
        weightClass: mmaPreset ? $('mma-weight-class').value.trim() || '—' : '—'
      }
    };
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
    $('btn-save-bout').disabled = false;
    syncSavedBout(simple);

    if (simple.proof.kind === 'real') toast('Chain receipt created — real OpenTimestamps proof received (pending)');
    else toast('Chain receipt created — no calendar reachable, mock receipt attached', true);
  } catch (err) {
    toast(err.message || 'Could not create the chain receipt', true);
  } finally {
    button.disabled = false;
    button.textContent = original;
    $('btn-save-bout').disabled = !state.simple;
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

$('btn-print-contract').addEventListener('click', () => {
  if (!state.simple) return;
  document.body.classList.remove('print-addendum');
  renderPrintContract();
  window.print();
});

$('btn-download-private').addEventListener('click', () => {
  const simple = state.simple;
  if (!simple) return;
  const base = simpleBaseName(simple.bundle).replace(/^ptl-simple-/, 'ptl-private-');
  downloadFile(`${base}.json`, JSON.stringify(simple.privateReceipt, null, 2) + '\n', 'application/json');
  toast('Private receipt downloaded — keep it secret (it contains real names and salts)');
});

/* My Bouts (Contract Dashboard) ----------------------------------------- */

function boutDateFromTimestamp(timestamp) {
  const value = String(timestamp || '');
  return /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : fmtDate(value);
}

function loadStoredBouts() {
  try {
    return parseStoredBouts(localStorage.getItem(BOUTS_STORAGE_KEY));
  } catch {
    return [];
  }
}

function persistBouts() {
  try {
    localStorage.setItem(BOUTS_STORAGE_KEY, JSON.stringify(state.bouts));
    return true;
  } catch {
    toast('Could not write to browser storage — export a dashboard backup instead.', true);
    return false;
  }
}

function setBoutsIoStatus(message, isError = false) {
  const el = $('bouts-io-status');
  if (!message) {
    el.hidden = true;
    el.textContent = '';
    el.className = 'hint';
    return;
  }
  el.hidden = false;
  el.className = isError ? 'hint bad-text' : 'hint';
  el.textContent = message;
}

function findSavedBout(id) {
  return state.bouts.find((item) => item.id === id || item.digest_sha256 === id) || null;
}

function buildBoutRow(record) {
  const row = document.createElement('tr');

  const nameCell = document.createElement('td');
  const name = document.createElement('span');
  name.className = 'bout-name';
  name.textContent = record.eventName;
  name.title = record.eventName;
  nameCell.append(name);
  if (record.legal_lineage) {
    const lineageRow = document.createElement('span');
    lineageRow.className = 'bout-lineage';
    const badge = document.createElement('span');
    const lineage = record.legal_lineage;
    badge.className = 'lineage-badge' + (lineage.final_stamped_hash ? ' lineage-final' : '');
    badge.textContent = lineage.final_stamped_hash
      ? 'Final stamped'
      : lineage.review_report_hash
        ? 'Legal reviewed'
        : 'Legal lineage';
    lineageRow.append(badge);
    if (lineage.review_report_hash) {
      const report = document.createElement('code');
      report.className = 'bout-lineage-hash';
      report.textContent = `report ${lineage.review_report_hash.slice(0, 8)}…`;
      report.title = lineage.review_report_hash;
      lineageRow.append(report);
    }
    nameCell.append(lineageRow);
  }
  row.append(nameCell);

  const dateCell = document.createElement('td');
  dateCell.textContent = record.date || '—';
  row.append(dateCell);

  const weightCell = document.createElement('td');
  weightCell.textContent = record.weightClass || '—';
  row.append(weightCell);

  const digestCell = document.createElement('td');
  const digest = document.createElement('code');
  digest.className = 'bouts-digest';
  digest.textContent = `${record.digest_sha256.slice(0, 12)}…`;
  digest.title = record.digest_sha256;
  digestCell.append(digest);
  row.append(digestCell);

  const statusCell = document.createElement('td');
  const select = document.createElement('select');
  select.className = 'bouts-status-select';
  select.dataset.action = 'status';
  select.dataset.id = record.id;
  select.setAttribute('aria-label', `Status for ${record.eventName}`);
  for (const status of BOUT_STATUSES) {
    const option = document.createElement('option');
    option.value = status;
    option.textContent = status;
    option.selected = status === record.status;
    select.append(option);
  }
  statusCell.append(select);
  row.append(statusCell);

  const actionsCell = document.createElement('td');
  const actions = document.createElement('div');
  actions.className = 'bouts-actions';

  const legalButton = document.createElement('button');
  legalButton.type = 'button';
  legalButton.className = 'btn small';
  legalButton.dataset.action = 'legal';
  legalButton.dataset.id = record.id;
  legalButton.textContent = 'Legal Diff';
  actions.append(legalButton);

  const openButton = document.createElement('button');
  openButton.type = 'button';
  openButton.className = 'btn small';
  openButton.dataset.action = 'open';
  openButton.dataset.id = record.id;
  openButton.textContent = 'Open / Verify';
  actions.append(openButton);

  const deleteButton = document.createElement('button');
  deleteButton.type = 'button';
  deleteButton.className = 'btn small danger';
  deleteButton.dataset.action = 'delete';
  deleteButton.dataset.id = record.id;
  deleteButton.textContent = 'Delete';
  actions.append(deleteButton);

  actionsCell.append(actions);
  row.append(actionsCell);
  return row;
}

function renderBouts() {
  const summary = summarizeBouts(state.bouts);
  $('bouts-total').textContent = String(summary.total);
  $('bouts-anchored').textContent = String(summary.anchored);
  $('bouts-settled').textContent = String(summary.settled);

  const list = $('bouts-list');
  list.replaceChildren();
  const hasBouts = state.bouts.length > 0;
  $('bouts-empty').hidden = hasBouts;
  $('bouts-table-wrap').hidden = !hasBouts;
  for (const record of state.bouts) list.append(buildBoutRow(record));
  renderLegalBoutOptions();
  renderSimpleReviews();
}

function buildBoutFromSimple(simple, status) {
  return createBoutRecord({
    bundle: simple.bundle,
    privateReceipt: simple.privateReceipt || null,
    eventName: simple.boutMeta?.eventName || 'Untitled Bout',
    date: simple.boutMeta?.date || '',
    weightClass: simple.boutMeta?.weightClass || '',
    isMma: Boolean(simple.isMma),
    proof: simple.proof || null,
    status
  });
}

/** Keep an already-saved bout in sync when its proof, escrow or status changes. */
function syncSavedBout(simple) {
  if (!simple?.bundle || !state.bouts.length) return;
  const digest = String(simple.bundle.digest_sha256 || '').toLowerCase();
  const existing = state.bouts.find(
    (item) => item.id === digest || item.digest_sha256 === digest
  );
  if (!existing) return;

  try {
    const result = upsertBout(state.bouts, buildBoutFromSimple(simple, existing.status));
    let bouts = result.bouts;
    if (existing.status === 'DRAFTED' && simple.proof) {
      bouts = updateBoutStatus(bouts, existing.id, 'ANCHORED');
    }
    state.bouts = bouts;
    if (persistBouts()) renderBouts();
  } catch {
    /* A malformed current contract should not break the Create Contract flow. */
  }
}

$('btn-save-bout').addEventListener('click', () => {
  const simple = state.simple;
  if (!simple?.bundle) return;
  const status = simple.proof ? 'ANCHORED' : 'DRAFTED';
  const digest = String(simple.bundle.digest_sha256 || '').toLowerCase();
  const existing = findSavedBout(digest);

  try {
    const record = buildBoutFromSimple(simple, status);
    const result = upsertBout(state.bouts, record);
    let bouts = result.bouts;
    if (existing && existing.status === 'DRAFTED' && status === 'ANCHORED') {
      bouts = updateBoutStatus(bouts, existing.id, 'ANCHORED');
    }
    state.bouts = bouts;
    if (!persistBouts()) return;
    renderBouts();
    toast(
      result.created
        ? 'Saved to My Bouts — open the My Bouts tab to track it'
        : 'Updated in My Bouts'
    );
  } catch (err) {
    toast(err.message || 'Could not save to My Bouts', true);
  }
});

$('bouts-list').addEventListener('change', (event) => {
  const select = event.target.closest('select[data-action="status"]');
  if (!select) return;
  try {
    state.bouts = updateBoutStatus(state.bouts, select.dataset.id, select.value);
    if (persistBouts()) renderBouts();
    toast(`Bout status set to ${select.value}`);
  } catch (err) {
    renderBouts();
    toast(err.message || 'Could not update bout status', true);
  }
});

$('bouts-list').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  const record = findSavedBout(button.dataset.id);
  if (!record) return;

  if (button.dataset.action === 'open') {
    void openSavedBout(record);
    return;
  }

  if (button.dataset.action === 'legal') {
    openLegalDiffForBout(record);
    return;
  }

  if (button.dataset.action === 'delete') {
    const confirmed = window.confirm(
      `Delete “${record.eventName}” from My Bouts? This only removes it from this browser — export a backup first if you still need it.`
    );
    if (!confirmed) return;
    state.bouts = deleteBout(state.bouts, record.id);
    if (persistBouts()) renderBouts();
    toast('Bout removed from My Bouts');
  }
});

async function openSavedBout(record) {
  state.verify = freshVerifyState();
  state.lastReview = null;
  verifyQueued = false;
  resetContractReviewUi();

  const json = JSON.stringify(record.publicBundle, null, 2);
  setContractState(record.publicBundle, `${record.eventName} (My Bouts)`, json);
  $('verify-json').value = json;
  $('verify-cid').value = '';
  $('ipfs-fetch-note').hidden = true;
  $('ipfs-fetch-note').textContent = '';
  $('file-input').value = '';
  if (record.proof) {
    state.verify.proof =
      record.proof.kind === 'real'
        ? { kind: 'real', base64: record.proof.base64 }
        : { kind: 'mock', receipt: record.proof.receipt };
    state.verify.proofName = `${record.eventName} (My Bouts)`;
  }
  updateVerifyFiles();
  selectTab('verify');
  await runVerification();
}

$('btn-export-bouts').addEventListener('click', () => {
  if (!state.bouts.length) {
    setBoutsIoStatus('No saved bouts to export yet. Save a contract from Create Contract first.', true);
    toast('No saved bouts to export yet', true);
    return;
  }
  const json = exportDashboardJson(state.bouts);
  downloadFile(`ptl-mma-my-bouts-${new Date().toISOString().slice(0, 10)}.json`, json + '\n', 'application/json');
  setBoutsIoStatus(
    `Exported ${state.bouts.length} bout(s). Keep this backup private — it may contain private receipts (real names and salts).`
  );
  toast('My Bouts dashboard exported');
});

$('btn-import-bouts').addEventListener('click', () => $('bouts-import-file').click());

$('bouts-import-file').addEventListener('change', async () => {
  const input = $('bouts-import-file');
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;

  try {
    const text = await file.text();
    const incoming = parseDashboardImport(text);
    const before = state.bouts.length;
    const merged = mergeBouts(state.bouts, incoming);
    const added = merged.length - before;
    const updated = Math.max(0, incoming.length - added);
    state.bouts = merged;
    if (!persistBouts()) return;
    renderBouts();
    const detail = added || updated ? `${added} new, ${updated} updated` : 'no changes';
    setBoutsIoStatus(`Imported ${file.name}: ${detail}.`);
    toast(`Dashboard imported — ${added} new bout(s)`);
  } catch (err) {
    const message = err.message || 'Could not import that dashboard file.';
    setBoutsIoStatus(message, true);
    toast(message, true);
  }
});

/* Pilot Study ------------------------------------------------------------ */

let pilotCopyTimer = null;

function readPilotForm() {
  return {
    role: $('pilot-role').value,
    nameOrg: $('pilot-name-org').value,
    contact: $('pilot-contact').value,
    bouts: $('pilot-bouts').value,
    q1: $('pilot-q1').value,
    q2: $('pilot-q2').value,
    q3: $('pilot-q3').value,
    q3Note: $('pilot-q3-note').value,
    q4: $('pilot-q4').value,
    q4Why: $('pilot-q4-why').value,
    q5: $('pilot-q5').value,
    consent: $('pilot-consent').checked
  };
}

function renderPilotResult() {
  const pilot = state.pilot;
  if (!pilot) {
    $('pilot-result').hidden = true;
    return;
  }

  $('pilot-summary-text').textContent = pilot.summary;
  $('btn-send-pilot-email').href = buildPilotMailto(pilot.summary);
  $('btn-copy-pilot').textContent = 'Copy Pilot Summary';
  $('pilot-copy-status').hidden = true;
  $('pilot-result').hidden = false;
  $('pilot-result').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function submitPilotFeedback(payload) {
  const status = $('pilot-submit-status');
  const fallbackMessage =
    'Summary generated below. Use Copy or Send via Email to complete your submission.';
  status.className = 'hint';
  status.textContent = fallbackMessage;

  try {
    const response = await fetch('/api/pilot-feedback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await response.json().catch(() => ({}));
    if (state.pilot?.payload !== payload) return;

    if (data && data.forwarded === true) {
      status.textContent =
        'Received and forwarded for review. You can still copy or email your summary below.';
    } else {
      status.textContent = fallbackMessage;
    }
  } catch {
    if (state.pilot?.payload !== payload) return;
    status.textContent = fallbackMessage;
  }
}

$('pilot-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const errorEl = $('pilot-error');
  const input = readPilotForm();
  const error = validatePilotInput(input);
  if (error) {
    errorEl.textContent = error.message;
    errorEl.hidden = false;
    const field = $(error.field);
    if (field) field.focus();
    toast(error.message, true);
    return;
  }

  errorEl.hidden = true;
  errorEl.textContent = '';

  const submittedAt = new Date().toISOString();
  const summary = buildPilotSummary(input, submittedAt);
  const payload = buildPilotFeedbackPayload(input);
  state.pilot = { summary, payload };
  renderPilotResult();
  $('pilot-submit-status').textContent =
    'Summary generated below. Use Copy or Send via Email to complete your submission.';
  void submitPilotFeedback(payload);
  toast('Pilot summary generated');
});

$('btn-copy-pilot').addEventListener('click', async () => {
  const pilot = state.pilot;
  if (!pilot) return;
  const button = $('btn-copy-pilot');
  const status = $('pilot-copy-status');
  const ok = await copyText(pilot.summary);
  clearTimeout(pilotCopyTimer);

  if (!ok) {
    status.hidden = true;
    toast('Could not access the clipboard — select and copy the summary manually', true);
    return;
  }

  button.textContent = 'Copied ✓';
  status.textContent = 'Copied ✓';
  status.hidden = false;
  toast('Pilot summary copied to clipboard');
  pilotCopyTimer = setTimeout(() => {
    button.textContent = 'Copy Pilot Summary';
    status.hidden = true;
  }, 2200);
});

/* Developer Tools · For Developers --------------------------------------- */

let devCopyTimer = null;

function readDeveloperForm() {
  return {
    name: $('dev-name').value,
    focus: $('dev-focus').value,
    contact: $('dev-contact').value,
    message: $('dev-message').value
  };
}

function renderDeveloperResult() {
  const developer = state.developer;
  if (!developer) {
    $('dev-result').hidden = true;
    return;
  }

  $('dev-summary-text').textContent = developer.summary;
  $('btn-send-dev-email').href = buildDeveloperMailto(developer.summary);
  $('btn-copy-dev-summary').textContent = 'Copy Summary';
  $('dev-copy-status').hidden = true;
  $('dev-result').hidden = false;
  $('dev-result').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function submitDeveloperFeedback(payload) {
  const status = $('dev-submit-status');
  const fallbackMessage =
    'Summary generated below. Use Copy Summary or Send via Email to send your inquiry.';
  status.className = 'hint';
  status.textContent = fallbackMessage;

  try {
    const response = await fetch('/api/pilot-feedback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await response.json().catch(() => ({}));
    if (state.developer?.payload !== payload) return;

    if (data && data.forwarded === true) {
      status.textContent =
        'Received and forwarded for review. You can still copy or email your summary below.';
    } else {
      status.textContent = fallbackMessage;
    }
  } catch {
    if (state.developer?.payload !== payload) return;
    status.textContent = fallbackMessage;
  }
}

$('dev-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const errorEl = $('dev-error');
  const input = readDeveloperForm();
  const error = validateDeveloperInput(input);
  if (error) {
    errorEl.textContent = error.message;
    errorEl.hidden = false;
    const field = $(error.field);
    if (field) field.focus();
    toast(error.message, true);
    return;
  }

  errorEl.hidden = true;
  errorEl.textContent = '';

  const submittedAt = new Date().toISOString();
  const summary = buildDeveloperSummary(input, submittedAt);
  const payload = buildDeveloperFeedbackPayload(input);
  state.developer = { summary, payload };
  renderDeveloperResult();
  $('dev-submit-status').textContent =
    'Summary generated below. Use Copy Summary or Send via Email to send your inquiry.';
  void submitDeveloperFeedback(payload);
  toast('Developer inquiry summary generated');
});

$('btn-copy-dev-summary').addEventListener('click', async () => {
  const developer = state.developer;
  if (!developer) return;
  const button = $('btn-copy-dev-summary');
  const status = $('dev-copy-status');
  const ok = await copyText(developer.summary);
  clearTimeout(devCopyTimer);

  if (!ok) {
    status.hidden = true;
    toast('Could not access the clipboard — select and copy the summary manually', true);
    return;
  }

  button.textContent = 'Copied ✓';
  status.textContent = 'Copied ✓';
  status.hidden = false;
  toast('Developer inquiry summary copied to clipboard');
  devCopyTimer = setTimeout(() => {
    button.textContent = 'Copy Summary';
    status.hidden = true;
  }, 2200);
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

  let reviewCount = 0;
  let latest = null;
  chain.forEach((entry) => {
    const item = document.createElement('li');
    if (isReviewStageEntry(entry)) {
      // v0.2 Legal Diff stage entries live beside v0.1 signed review notes.
      item.className = 'review-stage-entry';
      item.textContent = `stage · ${entry.stage} · ${fmtDate(entry.at)} · hash ${String(entry.hash || '').slice(0, 12)}…`;
      list.append(item);
      return;
    }
    reviewCount += 1;
    latest = entry;
    const previous = entry.previous_review_sha256
      ? String(entry.previous_review_sha256).slice(0, 12) + '…'
      : 'genesis';
    const note = typeof entry.note === 'string' && entry.note ? ` — ${entry.note}` : '';
    item.textContent = `#${reviewCount} · ${entry.status || 'Neutral'} · ${fmtDate(entry.timestamp)} · review ${String(entry.review_sha256 || '').slice(0, 12)}… · previous ${previous}${note}`;
    list.append(item);
  });

  $('review-chain-block').hidden = chain.length === 0;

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
    `Review #${reviewCount} is chained to contract ${contractDigest.slice(0, 12)}…: ${latest.status} · review SHA-256 ${latest.review_sha256}`;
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
    const existing = reviewsForContract(contractDigest).filter((item) => !isReviewStageEntry(item));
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
    const priorReviews = chain.filter((item) => !isReviewStageEntry(item));
    const latestPrevious = priorReviews.length
      ? String(priorReviews[priorReviews.length - 1].review_sha256 || '')
      : '';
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

/* Simple mode: Review Contract & My Bouts (v0.2) ------------------------- */

function loadStoredSimpleReviews() {
  try {
    return parseStoredSimpleReviews(localStorage.getItem(SIMPLE_REVIEWS_KEY));
  } catch {
    return [];
  }
}

function persistSimpleReviews() {
  try {
    localStorage.setItem(SIMPLE_REVIEWS_KEY, serializeSimpleReviews(state.simpleReview.history));
    return true;
  } catch {
    toast('Could not write reviews to browser storage — download the report or bundle to keep it.', true);
    return false;
  }
}

function showSimpleError(message) {
  const el = $('simple-error');
  el.hidden = false;
  el.textContent = message;
}

function clearSimpleError() {
  const el = $('simple-error');
  el.hidden = true;
  el.textContent = '';
}

function showSimpleStampError(message) {
  const el = $('simple-stamp-error');
  el.hidden = false;
  el.textContent = message;
}

function clearSimpleStampError() {
  const el = $('simple-stamp-error');
  el.hidden = true;
  el.textContent = '';
}

function updateSimpleCounts() {
  const baselineBytes = legalByteLength($('simple-baseline-text').value);
  const contractBytes = legalByteLength($('simple-contract-text').value);
  const baselineEl = $('simple-baseline-count');
  baselineEl.textContent = `${baselineBytes} / ${MAX_BASELINE_BYTES} bytes`;
  baselineEl.className = baselineBytes > MAX_BASELINE_BYTES ? 'bad-text' : '';
  const contractEl = $('simple-contract-count');
  contractEl.textContent = `${contractBytes} / ${MAX_LEGAL_TEXT_BYTES} bytes`;
  contractEl.className =
    'hint legal-count' + (contractBytes > MAX_LEGAL_TEXT_BYTES ? ' bad-text' : '');
}

function clearSimpleIntake() {
  state.simpleReview.runId = (state.simpleReview.runId || 0) + 1;
  state.simpleReview.review = null;
  state.simpleReview.stamped = null;
  $('simple-contract-text').value = '';
  $('simple-baseline-text').value = '';
  $('simple-contract-file').value = '';
  state.simpleReview.intakeSource = 'paste';
  state.simpleReview.intakeFilename = null;
  clearSimpleError();
  clearSimpleStampError();
  setChip($('simple-stage-chip'), 'none', 'Not reviewed');
  updateSimpleCounts();
  showSimpleScreen('intake', { scroll: false });
}

function simpleReviewRecord(review, stamped) {
  return {
    id: review.intakeDocSha256,
    title: simpleReviewTitle(review.reviewedText, review.intakeFilename),
    created_at: review.createdAt || new Date().toISOString(),
    updated_at: new Date().toISOString(),
    baselineTerms: review.baselineTerms,
    baselineHash: review.baselineHash,
    reviewedText: review.reviewedText,
    intakeFilename: review.intakeFilename || null,
    intakeSource: review.intakeSource || 'paste',
    intakeDocSha256: review.intakeDocSha256,
    review_report: review.review_report,
    report_hash: review.report_hash,
    referenceId: review.referenceId,
    referenceVersion: review.referenceVersion,
    referenceTitle: review.referenceTitle,
    mode: 'heuristic',
    requestedMode: 'heuristic',
    warning: review.warning || '',
    proposedRedlineHash: review.proposedRedlineHash || null,
    redlineAccepted: false,
    finalText: typeof review.finalText === 'string' ? review.finalText : null,
    stamped: stamped
      ? {
          bundle: stamped.bundle,
          lineage: stamped.lineage || null,
          referenceTitle: stamped.referenceTitle || review.referenceTitle,
          chainKey: stamped.chainKey || review.chainKey
        }
      : null
  };
}

function reviewFromSimpleRecord(record) {
  return {
    uiMode: 'simple',
    mode: 'heuristic',
    requestedMode: 'heuristic',
    warning: record.warning || '',
    timing_ms: null,
    review_report: record.review_report,
    report_hash: record.report_hash,
    baselineTerms: record.baselineTerms || '',
    baselineHash: record.baselineHash || '',
    reviewedText: record.reviewedText || '',
    referenceId: record.referenceId || SIMPLE_REFERENCE_SCOPE,
    referenceVersion: record.referenceVersion || REFERENCE_VERSION,
    referenceTitle: record.referenceTitle || 'All 14 reference categories',
    template: null,
    selectedBoutId: '',
    intakeDocSha256: record.intakeDocSha256 || record.id,
    proposedRedlineHash: record.proposedRedlineHash || null,
    redlineAccepted: false,
    redlineStageLogged: false,
    chainKey: record.intakeDocSha256 || record.id,
    chainKeyIsBout: false,
    chain: [],
    intakeSource: record.intakeSource || 'paste',
    intakeFilename: record.intakeFilename || null,
    createdAt: record.created_at || record.updated_at || new Date().toISOString(),
    finalText: typeof record.finalText === 'string' ? record.finalText : undefined,
    finalTextDraft: typeof record.finalText === 'string' ? record.finalText : undefined
  };
}

function stampedFromSimpleRecord(record, review) {
  if (!record?.stamped?.bundle) return null;
  return {
    bundle: record.stamped.bundle,
    lineage: record.stamped.lineage || null,
    chainKey: record.stamped.chainKey || review.chainKey,
    hasBout: false,
    lineageSaved: false,
    referenceTitle: record.stamped.referenceTitle || review.referenceTitle,
    referenceLanguage: ''
  };
}

function buildSimpleFlagItem(flag) {
  const item = document.createElement('div');
  const major = flag.severity === 'major';
  item.className = `legal-flag legal-flag-${major ? 'major' : 'minor'}`;
  item.dataset.severity = flag.severity || 'minor';
  item.dataset.flagId = flag.id || '';

  const head = document.createElement('div');
  head.className = 'legal-flag-head';
  const severity = document.createElement('span');
  severity.className = `chip ${major ? 'chip-invalid' : 'chip-mock'}`;
  severity.textContent = flag.severity || 'minor';
  const clause = document.createElement('strong');
  clause.textContent = flag.clause_ref || 'General';
  const category = document.createElement('span');
  category.className = 'legal-flag-category';
  category.textContent = flag.reference_category || '';
  const tags = document.createElement('span');
  tags.className = 'legal-flag-tags';
  const parts = [
    `party impact: ${flag.party_impact || 'mutual'}`,
    flag.asymmetry_flag ? 'asymmetric' : 'symmetric'
  ];
  if (flag.escalation_recommended) parts.push('escalation recommended');
  tags.textContent = parts.join(' · ');
  head.append(severity, clause, category, tags);
  item.append(head);

  const summary = document.createElement('p');
  summary.className = 'legal-flag-summary';
  summary.textContent = flag.summary || '';
  item.append(summary);

  if (flag.contract_excerpt) {
    const p = document.createElement('p');
    p.className = 'legal-flag-excerpt';
    const label = document.createElement('span');
    label.textContent = 'Contract:';
    p.append(label, document.createTextNode(` ${flag.contract_excerpt}`));
    item.append(p);
  }
  if (flag.reference_excerpt) {
    const p = document.createElement('p');
    p.className = 'legal-flag-excerpt';
    const label = document.createElement('span');
    label.textContent = 'Reference:';
    p.append(label, document.createTextNode(` ${flag.reference_excerpt}`));
    item.append(p);
  }
  return item;
}

function buildSocialTermItem(row) {
  const item = document.createElement('li');
  const grade = row.found === true ? row.grade || 'Negotiable' : 'N/A';
  item.className = 'legal-social-item';
  item.dataset.grade = grade;
  item.dataset.termId = row.term_id || '';

  const head = document.createElement('div');
  head.className = 'legal-social-head';
  const chip = document.createElement('span');
  chip.className =
    grade === 'Red'
      ? 'chip chip-invalid'
      : grade === 'Standard'
        ? 'chip chip-verified'
        : grade === 'Negotiable'
          ? 'chip chip-mock'
          : 'chip chip-none';
  chip.textContent = grade;
  const title = document.createElement('strong');
  title.textContent = `${row.term_id || ''} · ${row.term_name || 'SATR term'}`;
  const tags = document.createElement('span');
  tags.className = 'legal-flag-tags';
  tags.textContent = `favors ${row.favors || '-'} · severity ${row.severity ?? '-'}`;
  head.append(chip, title, tags);
  item.append(head);

  if (row.found === true) {
    if (row.extracted_text) {
      const p = document.createElement('p');
      p.className = 'legal-flag-excerpt';
      const label = document.createElement('span');
      label.textContent = 'Extracted:';
      p.append(label, document.createTextNode(` ${row.extracted_text}`));
      item.append(p);
    }
    if (row.note) {
      const note = document.createElement('p');
      note.className = 'legal-social-note';
      note.textContent = `Note: ${row.note}`;
      item.append(note);
    }
    if (row.suggested_counter) {
      const counter = document.createElement('p');
      counter.className = 'hint';
      counter.textContent = `Suggested counter: ${row.suggested_counter}`;
      item.append(counter);
    }
  }
  return item;
}

function renderSocialAdvertising({ containerId, disclaimerId, listId, financialId }, report) {
  const container = $(containerId);
  const disclaimer = $(disclaimerId);
  const list = $(listId);
  const financial = financialId ? $(financialId) : null;
  if (!container || !disclaimer || !list) return;
  const rows = Array.isArray(report?.social_advertising) ? report.social_advertising : [];
  list.replaceChildren();
  if (financial) {
    financial.textContent = '';
    financial.hidden = true;
  }
  if (!rows.length) {
    container.hidden = true;
    disclaimer.textContent = '';
    return;
  }
  container.hidden = false;
  disclaimer.textContent = report.social_advertising_disclaimer || SATR_DISCLAIMER;
  for (const row of rows) {
    if (row && typeof row === 'object') list.append(buildSocialTermItem(row));
  }
  const impact = report.financial_impact;
  if (financial && impact && typeof impact === 'object') {
    const usd = (value) =>
      String(Math.round(Number(value) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    const currency = impact.currency || 'USD';
    const lowMultiple = impact.purse_multiple_low ?? 0;
    const highMultiple = impact.purse_multiple_high ?? 0;
    const multipleText =
      lowMultiple === highMultiple ? `${highMultiple}x` : `${lowMultiple}–${highMultiple}x`;
    const parts = [
      `EXTRACTION EXPOSURE (ILLUSTRATIVE, USD) — Extraction exposure: $${usd(impact.exposure_low)}–$${usd(impact.exposure_high)} ${currency}; recoverable via suggested counters: $${usd(impact.recoverable_low)}–$${usd(impact.recoverable_high)} ${currency}.`,
      `Extraction multiple = exposure / purse: ${multipleText}.`
    ];
    if (impact.disclaimer) parts.push(impact.disclaimer);
    financial.textContent = parts.join(' ');
    financial.hidden = false;
  }
}

function renderSimpleScreen2() {
  const review = state.simpleReview.review;
  if (!review) {
    $('simple-screen-2').hidden = true;
    return;
  }
  const report = review.review_report || {};
  const flags = Array.isArray(report.flags) ? report.flags : [];
  const major = flags.filter((flag) => flag.severity === 'major').length;
  const minor = flags.filter((flag) => flag.severity === 'minor').length;
  const truncated = flags.some((flag) => flag.id === 'TRUNCATED');

  $('simple-report-disclaimer').textContent = report.disclaimer || LEGAL_REVIEW_DISCLAIMER;
  setChip($('simple-report-mode-chip'), 'none', 'Heuristic · all 14 categories');
  setChip(
    $('simple-report-escalation-chip'),
    report.escalation_required ? 'mock' : 'none',
    report.escalation_required ? 'Escalation recommended' : 'Escalation: not triggered'
  );
  const categoriesCount = Array.isArray(report.compared_reference_ids)
    ? report.compared_reference_ids.length
    : 14;
  $('simple-report-reference').textContent =
    `All ${categoriesCount} reference categories (${report.reference_id || SIMPLE_REFERENCE_SCOPE}) · v${report.reference_version || review.referenceVersion || '—'}`;
  $('simple-report-baseline-hash').textContent = review.baselineHash || '—';
  $('simple-report-hash').textContent = review.report_hash || '—';
  let summary = `${flags.length} flag${flags.length === 1 ? '' : 's'} · ${major} major · ${minor} minor`;
  if (truncated) summary += ' · capped at 20 (TRUNCATED)';
  $('simple-report-flag-summary').textContent = summary;

  const container = $('simple-flags');
  container.replaceChildren();
  if (!flags.length) {
    $('simple-flags-empty').hidden = false;
  } else {
    $('simple-flags-empty').hidden = true;
    for (const flag of flags) container.append(buildSimpleFlagItem(flag));
  }
  renderSocialAdvertising(
    {
      containerId: 'simple-social',
      disclaimerId: 'simple-social-disclaimer',
      listId: 'simple-social-terms',
      financialId: 'simple-social-financial'
    },
    report
  );

  const escalation = $('simple-escalation');
  const escalationList = $('simple-escalation-list');
  escalationList.replaceChildren();
  if (report.escalation_required) {
    escalation.hidden = false;
    const multi = flags.some((flag) => flag.id === 'ESCALATION_MULTI_MAJOR');
    $('simple-escalation-summary').textContent = multi
      ? `${major} major deviations were flagged across ${categoriesCount} reference categories and an aggregate ESCALATION_MULTI_MAJOR flag was added. Attorney review is recommended before signing.`
      : `${major} major deviation${major === 1 ? '' : 's'} flagged. Attorney review is recommended before signing.`;
    for (const flag of flags) {
      if (!(flag.severity === 'major' || flag.escalation_recommended || flag.id === 'ESCALATION_MULTI_MAJOR')) {
        continue;
      }
      const item = document.createElement('li');
      const where = flag.clause_ref || 'General';
      const category = flag.reference_category ? ` [${flag.reference_category}]` : '';
      item.textContent = `${where}${category} — ${flag.summary || ''}`;
      escalationList.append(item);
    }
  } else {
    escalation.hidden = true;
    $('simple-escalation-summary').textContent = '';
  }

  const redline = typeof report.redline_draft === 'string' && report.redline_draft ? report.redline_draft : null;
  if (redline) {
    $('simple-redline').hidden = false;
    $('simple-redline-empty').hidden = true;
    $('simple-redline-text').textContent = redline;
  } else {
    $('simple-redline').hidden = true;
    $('simple-redline-empty').hidden = false;
  }
  $('btn-simple-stamp-export').textContent = 'Stamp & Export';
  $('btn-simple-stamp-export').disabled = false;
}

function renderSimpleStampIdentityGate() {
  const gate = $('simple-stamp-gate');
  const hint = $('simple-stamp-gate-hint');
  const note = $('simple-stamp-identity-note');
  const identityLine = $('simple-stamp-identity');
  const button = $('btn-simple-stamp');
  if (!gate || !button) return;
  const identity = loadStoredIdentity();
  const stamped = Boolean(state.simpleReview.stamped);
  const gateText = 'Final Stamp requires a persistent identity. Generate one in Developer Tools → Keys first.';
  gate.textContent = gateText;

  if (!identity) {
    gate.hidden = false;
    hint.hidden = false;
    note.className = 'hint';
    note.textContent = '';
    identityLine.hidden = true;
    identityLine.textContent = '';
    button.disabled = true;
    button.textContent = 'Generate Final Stamp';
    return;
  }

  gate.hidden = true;
  hint.hidden = true;
  note.className = 'hint';
  note.textContent = stamped
    ? 'Final Stamp created. The stamped final text is locked below so final_text_sha256 stays verifiable.'
    : 'Final Stamp signs the lineage record with your persistent Ed25519 identity (ptl.identity.v1) and anchors the final contract text digest with OpenTimestamps.';
  identityLine.hidden = false;
  identityLine.className = 'hint legal-stamp-identity mono break';
  identityLine.textContent = `Persistent public key: ${identity.publicKey}`;
  button.disabled = stamped;
  button.textContent = 'Generate Final Stamp';
}

async function updateSimpleFinalTextHash() {
  const review = state.simpleReview.review;
  if (!review) return;
  const text = $('simple-final-text').value;
  const sha = await legalSha256Text(text);
  if (state.simpleReview.review !== review) return;
  if ($('simple-final-text').value !== text) return;
  $('simple-final-text-hash').textContent = state.simpleReview.stamped
    ? `Final text SHA-256: ${sha} (stamped final text — locked)`
    : `Final text SHA-256: ${sha} (recomputed when you generate the stamp)`;
}

function renderSimpleStamped() {
  const stamped = state.simpleReview.stamped;
  const review = state.simpleReview.review;
  if (!stamped || !review) return;
  const bundle = stamped.bundle;
  const otsPending = bundle.ots_status === 'pending';
  setChip(
    $('simple-stamped-chip'),
    otsPending ? 'verified' : 'mock',
    otsPending ? 'Stamped · OTS pending' : 'Stamped · mock OTS'
  );
  $('simple-stamped-hash').textContent = bundle.final_stamped_hash || '—';
  $('simple-stamped-text-hash').textContent = bundle.final_text_sha256 || '—';
  $('simple-stamped-report-hash').textContent = bundle.review_report_hash || '—';
  $('simple-stamped-baseline-hash').textContent = bundle.baseline_hash || '—';
  $('simple-stamped-reference').textContent =
    `${stamped.referenceTitle || review.referenceTitle} · v${bundle.reference_version || review.referenceVersion}`;
  $('simple-stamped-signature').textContent = bundle.final_signature || '—';
  $('simple-stamped-pubkey').textContent = bundle.public_key || '—';
  $('simple-stamped-ots').textContent = bundle.ots_ref || '—';
  $('simple-stamped-at').textContent = `${fmtDate(bundle.stamped_at)} (${bundle.stamped_at})`;
  $('simple-stamped-lineage-note').textContent =
    'Saved to My Bouts as a past review. The Final Stamp Bundle download includes the signed bundle (.json), the OpenTimestamps proof (.ots) when available, and this report (PDF).';
  $('simple-stamped-disclaimer').textContent = `${LEGAL_REVIEW_DISCLAIMER} ${FINAL_STAMP_DISCLAIMER}`;
  $('simple-stamped').hidden = false;
}

function renderSimpleScreen3() {
  const review = state.simpleReview.review;
  if (!review) {
    $('simple-screen-3').hidden = true;
    return;
  }
  const stamped = state.simpleReview.stamped;
  clearSimpleStampError();
  const area = $('simple-final-text');
  if (typeof review.finalTextDraft !== 'string') {
    review.finalTextDraft =
      typeof review.finalText === 'string' ? review.finalText : review.reviewedText;
  }
  if (area.value !== review.finalTextDraft) area.value = review.finalTextDraft;
  area.disabled = Boolean(stamped);
  setChip($('simple-stamp-chip'), stamped ? 'verified' : 'none', stamped ? 'Stamped' : 'Not stamped');
  renderSimpleStampIdentityGate();
  void updateSimpleFinalTextHash();
  if (stamped) renderSimpleStamped();
  else $('simple-stamped').hidden = true;
}

function showSimpleScreen(screen, { scroll = true } = {}) {
  state.simpleReview.screen = screen;
  $('simple-screen-1').hidden = screen !== 'intake';
  $('simple-screen-2').hidden = screen !== 'report';
  $('simple-screen-3').hidden = screen !== 'stamp';
  if (screen === 'report') renderSimpleScreen2();
  if (screen === 'stamp') renderSimpleScreen3();
  if (scroll && state.uiMode === 'simple' && state.activeTab === 'legal') {
    $('panel-legal').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

function renderSimpleCurrentScreen() {
  const screen = state.simpleReview.screen || 'intake';
  if (screen === 'report' && state.simpleReview.review) renderSimpleScreen2();
  else if (screen === 'stamp' && state.simpleReview.review) renderSimpleScreen3();
  else {
    $('simple-screen-1').hidden = false;
    $('simple-screen-2').hidden = true;
    $('simple-screen-3').hidden = true;
  }
}

function renderSimpleReviews() {
  const list = $('simple-reviews-list');
  if (!list) return;
  const history = Array.isArray(state.simpleReview.history) ? state.simpleReview.history : [];
  $('simple-reviews-count').textContent = `${history.length} review${history.length === 1 ? '' : 's'}`;
  $('simple-reviews-empty').hidden = history.length > 0;
  list.replaceChildren();
  for (const record of history) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'simple-review-row';
    row.dataset.simpleReviewId = record.id;

    const body = document.createElement('span');
    body.className = 'simple-review-row-body';
    const title = document.createElement('span');
    title.className = 'simple-review-title';
    title.textContent = record.title || simpleReviewTitle(record.reviewedText, record.intakeFilename);
    const report = record.review_report || {};
    const flagCount = Array.isArray(report.flags) ? report.flags.length : 0;
    const meta = document.createElement('span');
    meta.className = 'simple-review-meta';
    meta.textContent =
      `${fmtDate(record.updated_at || record.created_at)} · ${flagCount} flag${flagCount === 1 ? '' : 's'} · ` +
      `${report.escalation_required ? 'escalation recommended' : 'no escalation'}`;
    body.append(title, meta);

    const stamped = Boolean(record.stamped?.bundle);
    const badge = document.createElement('span');
    badge.className = `simple-review-badge${stamped ? '' : ' is-pending'}`;
    badge.textContent = stamped ? SIMPLE_STAMPED_BADGE : SIMPLE_UNSTAMPED_BADGE;
    row.append(body, badge);
    list.append(row);
  }
}

function openSimpleReviewFromHistory(record) {
  const review = reviewFromSimpleRecord(record);
  state.simpleReview.review = review;
  state.simpleReview.stamped = stampedFromSimpleRecord(record, review);
  showSimpleScreen('report', { scroll: false });
  if (state.activeTab !== 'legal') selectTab('legal');
  else renderSimpleScreen2();
  $('panel-legal').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function runSimpleReviewFlow() {
  clearSimpleError();
  const library = await loadLegalReferenceLibrary();
  if (!library) {
    showSimpleError('Reference library is not available. Reload the page and try again.');
    return;
  }
  const templates = simpleComparisonTemplates(library);
  if (!templates.length) {
    showSimpleError('Reference library has no comparable categories. Reload the page and try again.');
    return;
  }

  const legalText = $('simple-contract-text').value;
  const baselineTerms = $('simple-baseline-text').value.trim();
  if (!legalText.trim()) {
    showSimpleError('Paste contract text or load a .txt / .md file before running the review.');
    $('simple-contract-text').focus();
    return;
  }
  if (!baselineTerms) {
    showSimpleError('Write what you agreed to before running the review. It is stored and hashed as an audit record.');
    $('simple-baseline-text').focus();
    return;
  }
  if (legalByteLength(legalText) > MAX_LEGAL_TEXT_BYTES) {
    showSimpleError(`The contract text exceeds the ${MAX_LEGAL_TEXT_BYTES}-byte limit. Shorten it or split it and try again.`);
    return;
  }
  if (legalByteLength(baselineTerms) > MAX_BASELINE_BYTES) {
    showSimpleError(`The audit record exceeds the ${MAX_BASELINE_BYTES}-byte limit. Shorten it and try again.`);
    return;
  }

  const baselineHash = await computeBaselineHash(baselineTerms);
  const runId = (state.simpleReview.runId || 0) + 1;
  state.simpleReview.runId = runId;
  const button = $('btn-simple-review');
  const original = button.textContent;
  button.disabled = true;
  button.textContent = `Reviewing ${templates.length} reference categories…`;

  try {
    const results = await Promise.all(
      templates.map(async (template) => {
        let response;
        try {
          response = await fetch('/api/legal-review', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              baselineTerms,
              baselineHash,
              legalText,
              referenceId: template.id,
              mode: 'heuristic'
            })
          });
        } catch (err) {
          throw new Error(`Could not reach the local review service: ${err.message}`);
        }
        let data = null;
        try {
          data = await response.json();
        } catch {
          /* handled below */
        }
        if (!response.ok) {
          throw new Error(data?.error || `Review service returned HTTP ${response.status}`);
        }
        if (!data || !data.review_report || typeof data.report_hash !== 'string') {
          throw new Error('Review service returned an unexpected response.');
        }
        return {
          reference_id: template.id,
          review_report: data.review_report,
          report_hash: data.report_hash,
          warning: typeof data.warning === 'string' ? data.warning : ''
        };
      })
    );
    if (state.simpleReview.runId !== runId) return;

    const aggregate = await aggregateSimpleReviews(library, results);
    const intakeDocSha256 = await legalSha256Text(legalText);
    const proposedRedlineHash = aggregate.review_report.redline_draft
      ? await computeProposedRedlineHash(aggregate.review_report.redline_draft)
      : null;
    if (state.simpleReview.runId !== runId) return;

    const warnings = [...new Set(results.map((item) => item.warning).filter(Boolean))].join(' ');
    const review = {
      uiMode: 'simple',
      mode: 'heuristic',
      requestedMode: 'heuristic',
      warning: warnings,
      timing_ms: null,
      review_report: aggregate.review_report,
      report_hash: aggregate.report_hash,
      baselineTerms,
      baselineHash,
      reviewedText: legalText,
      referenceId: SIMPLE_REFERENCE_SCOPE,
      referenceVersion: library.version || REFERENCE_VERSION,
      referenceTitle: `All ${templates.length} reference categories`,
      template: null,
      selectedBoutId: '',
      intakeDocSha256,
      proposedRedlineHash,
      redlineAccepted: false,
      redlineStageLogged: false,
      chainKey: intakeDocSha256,
      chainKeyIsBout: false,
      chain: [],
      intakeSource: state.simpleReview.intakeSource || 'paste',
      intakeFilename: state.simpleReview.intakeFilename || null,
      createdAt: new Date().toISOString(),
      finalText: undefined,
      finalTextDraft: undefined
    };
    logLegalStage('CLAUSE_REVIEWED', aggregate.report_hash, intakeDocSha256, review);

    state.simpleReview.review = review;
    state.simpleReview.stamped = null;
    const record = simpleReviewRecord(review, null);
    state.simpleReview.history = upsertSimpleReview(state.simpleReview.history, record);
    persistSimpleReviews();
    renderSimpleReviews();
    setChip($('simple-stage-chip'), 'verified', 'Reviewed');
    showSimpleScreen('report');
    toast(`Review complete — ${templates.length} reference categories compared`);
  } catch (err) {
    showSimpleError(err.message || 'Could not run the review');
    toast(err.message || 'Could not run the review', true);
  } finally {
    if (state.simpleReview.runId === runId) {
      button.disabled = false;
      button.textContent = original;
    }
  }
}

$('simple-review-form').addEventListener('submit', (event) => {
  event.preventDefault();
  void runSimpleReviewFlow();
});

$('btn-simple-clear').addEventListener('click', () => {
  clearSimpleIntake();
  toast('Review form cleared');
});

$('simple-contract-text').addEventListener('input', () => {
  updateSimpleCounts();
  clearSimpleError();
});

$('simple-baseline-text').addEventListener('input', () => {
  updateSimpleCounts();
  clearSimpleError();
});

$('btn-simple-load-file').addEventListener('click', () => $('simple-contract-file').click());

$('simple-contract-file').addEventListener('change', async () => {
  const input = $('simple-contract-file');
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  clearSimpleError();
  if (!/\.(txt|md|markdown)$/i.test(file.name) && !/^(text\/|.*markdown)/i.test(file.type || '')) {
    showSimpleError('Only .txt and .md files can be loaded. PDF text extraction is not supported — paste the text instead.');
    return;
  }
  if (file.size > MAX_LEGAL_TEXT_BYTES) {
    showSimpleError(`The file exceeds the ${MAX_LEGAL_TEXT_BYTES}-byte contract text limit.`);
    return;
  }
  try {
    const text = await file.text();
    if (legalByteLength(text) > MAX_LEGAL_TEXT_BYTES) {
      showSimpleError(`The file exceeds the ${MAX_LEGAL_TEXT_BYTES}-byte contract text limit.`);
      return;
    }
    $('simple-contract-text').value = text;
    state.simpleReview.intakeSource = 'text-file';
    state.simpleReview.intakeFilename = file.name.slice(0, 255);
    updateSimpleCounts();
    toast(`Contract text loaded from ${file.name}`);
  } catch (err) {
    showSimpleError(`Could not read ${file.name}: ${err.message || 'unknown error'}`);
  }
});

$('btn-simple-stamp-export').addEventListener('click', () => {
  const review = state.simpleReview.review;
  if (!review) return;
  if (!state.simpleReview.stamped && typeof review.finalTextDraft !== 'string') {
    review.finalTextDraft =
      typeof review.finalText === 'string' ? review.finalText : review.reviewedText;
  }
  showSimpleScreen('stamp');
});

$('btn-simple-new-review').addEventListener('click', () => {
  showSimpleScreen('intake');
  $('simple-contract-text').focus();
});

$('btn-simple-back-report').addEventListener('click', () => {
  showSimpleScreen('report');
});

$('btn-simple-stamp').addEventListener('click', () => {
  const review = state.simpleReview.review;
  if (!review || state.simpleReview.stamped) return;
  const finalText = $('simple-final-text').value;
  if (!finalText.trim()) {
    showSimpleStampError('Final contract text cannot be empty.');
    $('simple-final-text').focus();
    return;
  }
  if (legalByteLength(finalText) > MAX_LEGAL_TEXT_BYTES) {
    showSimpleStampError(`The final contract text exceeds the ${MAX_LEGAL_TEXT_BYTES}-byte limit. Shorten it and try again.`);
    return;
  }
  review.finalText = finalText;
  review.finalTextDraft = finalText;
  // Simple mode never accepts the redline draft into the Final Stamp.
  review.redlineAccepted = false;
  void createFinalStamp(review);
});

$('simple-final-text').addEventListener('input', () => {
  const review = state.simpleReview.review;
  if (!review || state.simpleReview.stamped) return;
  review.finalTextDraft = $('simple-final-text').value;
  clearSimpleStampError();
  void updateSimpleFinalTextHash();
});

$('simple-reviews-list').addEventListener('click', (event) => {
  const row = event.target.closest('[data-simple-review-id]');
  if (!row) return;
  const record = state.simpleReview.history.find((item) => item.id === row.dataset.simpleReviewId);
  if (!record) return;
  openSimpleReviewFromHistory(record);
});

$('btn-simple-download-report').addEventListener('click', () => {
  const review = state.simpleReview.review;
  if (!review) return;
  const exported = {
    format: 'ptl-legal-review-export-v1',
    exported_at: new Date().toISOString(),
    ui_mode: 'simple',
    mode: review.mode,
    baseline_hash: review.baselineHash,
    baseline_terms: review.baselineTerms,
    reference_id: review.referenceId,
    reference_version: review.referenceVersion,
    compared_reference_ids: review.review_report?.compared_reference_ids || [],
    review_report: review.review_report,
    review_report_hash: review.report_hash,
    redline_accepted: false,
    disclaimer: LEGAL_REVIEW_DISCLAIMER
  };
  const filename = `ptl-legal-review-all-categories-${review.report_hash.slice(0, 12)}.json`;
  downloadFile(filename, JSON.stringify(exported, null, 2) + '\n', 'application/json');
  toast('Review report downloaded');
});

$('btn-simple-download-stamp').addEventListener('click', () => {
  const stamped = state.simpleReview.stamped;
  const review = state.simpleReview.review;
  if (!stamped || !review) return;
  const shortId = String(stamped.bundle.bout_id || stamped.bundle.final_stamped_hash || 'final').slice(0, 12);
  const base = `ptl-final-stamp-${shortId}`;
  downloadFile(`${base}.json`, JSON.stringify(stamped.bundle, null, 2) + '\n', 'application/json');
  const extras = ['JSON'];
  if (stamped.bundle.ots_status === 'pending' && stamped.bundle.ots_base64) {
    downloadFile(`${base}.ots`, base64ToBytes(stamped.bundle.ots_base64), 'application/vnd.opentimestamps.v1');
    extras.push('OTS proof');
  }
  try {
    const pdfBytes = buildSimpleReportPdf(simpleReviewRecord(review, stamped));
    downloadFile(`${base}-report.pdf`, pdfBytes, 'application/pdf');
    extras.push('report PDF');
  } catch {
    /* PDF is best-effort; the JSON bundle still downloads. */
  }
  toast(`Final Stamp Bundle downloaded (${extras.join(' + ')})`);
});

/* Legal Diff (v0.2) ----------------------------------------------------- */

function legalByteLength(text) {
  return encoder.encode(String(text ?? '')).length;
}

async function legalSha256Text(text) {
  return bytesToHex(await sha256Bytes(encoder.encode(String(text ?? ''))));
}

function setupAocChrome() {
  const { header, footer } = reportDisplayChrome();
  for (const element of document.querySelectorAll('[data-aoc="header"]')) {
    element.textContent = header;
  }
  for (const element of document.querySelectorAll('[data-aoc="footer"]')) {
    element.textContent = footer;
  }
}

function setupLegalDisclaimer() {
  $('legal-disclaimer-top').textContent = LEGAL_REVIEW_DISCLAIMER;
  $('legal-report-disclaimer').textContent = LEGAL_REVIEW_DISCLAIMER;
  $('legal-stamped-disclaimer').textContent = `${LEGAL_REVIEW_DISCLAIMER} ${FINAL_STAMP_DISCLAIMER}`;
  $('addendum-disclaimer').textContent = `${LEGAL_REVIEW_DISCLAIMER} ${FINAL_STAMP_DISCLAIMER}`;
  $('legal-report-warning').hidden = true;

  $('simple-disclaimer-top').textContent = LEGAL_REVIEW_DISCLAIMER;
  $('simple-report-disclaimer').textContent = LEGAL_REVIEW_DISCLAIMER;
  $('simple-stamp-disclaimer').textContent = `${LEGAL_REVIEW_DISCLAIMER} ${FINAL_STAMP_DISCLAIMER}`;
  $('simple-stamped-disclaimer').textContent = `${LEGAL_REVIEW_DISCLAIMER} ${FINAL_STAMP_DISCLAIMER}`;
}

function showLegalError(message) {
  const el = $('legal-error');
  el.hidden = false;
  el.textContent = message;
}

function clearLegalError() {
  const el = $('legal-error');
  el.hidden = true;
  el.textContent = '';
}

function showLegalStampError(message) {
  const el = $('legal-stamp-error');
  el.hidden = false;
  el.textContent = message;
}

function clearLegalStampError() {
  const el = $('legal-stamp-error');
  el.hidden = true;
  el.textContent = '';
}

async function loadLegalProviderHealth() {
  try {
    const response = await fetch('/api/health');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    state.legal.health = data && typeof data === 'object' ? data : null;
  } catch {
    state.legal.health = null;
  }
  renderLegalProviderStatus();
}

function renderLegalProviderStatus() {
  const el = $('legal-provider-status');
  if (!el) return;
  const health = state.legal.health;
  const provider = $('legal-provider').value;
  const labels = { openai: 'OpenAI', anthropic: 'Anthropic', ollama: 'Ollama' };
  if (!health?.providers) {
    el.textContent = 'Server provider status unavailable. Heuristic mode always works offline.';
    return;
  }
  const parts = Object.keys(labels).map(
    (id) => `${labels[id]}: ${health.providers[id] ? 'configured' : 'not configured'}`
  );
  const current = labels[provider] || provider;
  el.textContent =
    `Server-side providers — ${parts.join(' · ')}. Selected: ${current} ` +
    `${health.providers[provider] ? 'is configured.' : 'is not configured (external mode returns a configuration error; use heuristic).'}`;
}

async function loadLegalReferenceLibrary() {
  if (state.legal.library) return state.legal.library;
  if (state.legal.libraryPromise) return state.legal.libraryPromise;
  state.legal.libraryPromise = (async () => {
    try {
      const response = await fetch('/js/legal-templates.json');
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const library = await response.json();
      if (!library || !Array.isArray(library.templates)) throw new Error('malformed reference library');
      state.legal.library = library;
      populateLegalReferenceSelect(library);
      renderLegalReferenceBox();
      return library;
    } catch (err) {
      $('legal-reference-title').textContent = 'Reference library unavailable';
      $('legal-reference-description').textContent =
        `Could not load the reference library (${err.message || 'network error'}). Reload the page or check the server.`;
      return null;
    } finally {
      state.legal.libraryPromise = null;
    }
  })();
  return state.legal.libraryPromise;
}

function populateLegalReferenceSelect(library) {
  const select = $('legal-reference');
  select.replaceChildren();
  const fullGroup = document.createElement('optgroup');
  fullGroup.label = 'Reference comparison (14 categories)';
  const flagOnlyGroup = document.createElement('optgroup');
  flagOnlyGroup.label = 'Flag-only — consult licensed counsel (4 categories)';
  for (const template of library.templates) {
    const option = document.createElement('option');
    option.value = template.id;
    option.textContent = template.category;
    if (isFlagOnlyTemplate(template)) flagOnlyGroup.append(option);
    else fullGroup.append(option);
  }
  select.append(fullGroup, flagOnlyGroup);
  const preferred = findReferenceTemplate(library, 'ref_exclusivity_bout');
  select.value = preferred ? preferred.id : library.templates[0]?.id || '';
}

function currentLegalTemplate() {
  const library = state.legal.library;
  if (!library) return null;
  return findReferenceTemplate(library, $('legal-reference').value);
}

function renderLegalReferenceBox() {
  const template = currentLegalTemplate();
  if (!template) return;
  const flagOnly = isFlagOnlyTemplate(template);
  $('legal-reference-title').textContent = `${template.category} · ${template.id}`;
  $('legal-reference-flag-badge').hidden = !flagOnly;
  $('legal-reference-description').textContent = flagOnly
    ? template.flag_only_message || 'This category cannot be compared against a reference. Consult licensed counsel.'
    : `Reference comparison baseline for ${template.category}. Deviations from this language are flagged; this is not a compliance check.`;
  $('legal-reference-language-wrap').hidden = flagOnly;
  $('legal-reference-language').textContent = flagOnly ? '' : template.reference_language || '';
  $('legal-reference-jurisdiction').textContent = template.jurisdiction_note || '';
  $('legal-reference-escalation-prompt').hidden = flagOnly;
  $('legal-reference-escalation-prompt').textContent = flagOnly
    ? ''
    : `Escalation guidance: ${template.escalation_prompt || ''}`;
}

function renderLegalBoutOptions() {
  const select = $('legal-bout-select');
  if (!select) return;
  const current = state.legal.selectedBoutId || select.value || '';
  select.replaceChildren();
  const none = document.createElement('option');
  none.value = '';
  none.textContent = 'None — enter baseline manually';
  select.append(none);
  for (const record of state.bouts) {
    const option = document.createElement('option');
    option.value = record.id;
    option.textContent = `${record.eventName} · ${record.date || '—'} · ${record.digest_sha256.slice(0, 8)}…`;
    select.append(option);
  }
  const exists = state.bouts.some((record) => record.id === current);
  select.value = exists ? current : '';
  state.legal.selectedBoutId = select.value;
  updateLegalBoutNote();
}

function updateLegalBoutNote() {
  const note = $('legal-bout-note');
  if (!note) return;
  const bout = state.legal.selectedBoutId ? findSavedBout(state.legal.selectedBoutId) : null;
  note.hidden = !bout;
}

function updateLegalCounts() {
  const baselineBytes = legalByteLength($('legal-baseline').value);
  const contractBytes = legalByteLength($('legal-text').value);
  const baselineEl = $('legal-baseline-count');
  baselineEl.textContent = `${baselineBytes} / ${MAX_BASELINE_BYTES} bytes`;
  baselineEl.className = baselineBytes > MAX_BASELINE_BYTES ? 'bad-text' : '';
  const contractEl = $('legal-text-count');
  contractEl.textContent = `${contractBytes} / ${MAX_LEGAL_TEXT_BYTES} bytes`;
  contractEl.className = 'hint legal-count' + (contractBytes > MAX_LEGAL_TEXT_BYTES ? ' bad-text' : '');
}

function resetLegalRun() {
  state.legal.runId = (state.legal.runId || 0) + 1;
  state.legal.review = null;
  state.legal.stamped = null;
  $('legal-report').hidden = true;
  $('legal-stamp').hidden = true;
  $('legal-stamped').hidden = true;
  $('legal-redline-accept').checked = false;
  $('legal-report-warning').hidden = true;
  $('legal-report-warning').textContent = '';
  clearLegalStampError();
  setChip($('legal-stage-chip'), 'none', 'Not reviewed');
  $('legal-stage-log').replaceChildren();
  $('legal-stage-log-wrap').hidden = true;
  $('legal-flags').replaceChildren();
}

function applyLegalBoutPrefill(boutId) {
  const record = boutId ? findSavedBout(boutId) : null;
  state.legal.selectedBoutId = record ? record.id : '';
  $('legal-bout-select').value = state.legal.selectedBoutId;
  if (record) {
    $('legal-baseline').value = String(record.publicBundle?.terms || '');
    state.legal.intakeSource = 'paste';
    state.legal.intakeFilename = null;
  }
  updateLegalBoutNote();
  updateLegalCounts();
  resetLegalRun();
}

function openLegalDiffForBout(record) {
  selectTab('legal');
  renderLegalBoutOptions();
  applyLegalBoutPrefill(record.id);
  if (!state.legal.library) void loadLegalReferenceLibrary();
  else renderLegalReferenceBox();
  $('panel-legal').scrollIntoView({ behavior: 'smooth', block: 'start' });
  $('legal-baseline').focus({ preventScroll: true });
  toast(`Legal Diff ready for “${record.eventName}” — baseline prefilled from saved bout terms`);
}

function setLegalModeUi() {
  const mode = document.querySelector('input[name="legal-mode"]:checked')?.value || 'heuristic';
  $('legal-external-fields').hidden = mode !== 'external';
  renderLegalProviderStatus();
}

function clearLegalIntake() {
  resetLegalRun();
  clearLegalError();
  $('legal-baseline').value = '';
  $('legal-text').value = '';
  $('legal-file').value = '';
  $('legal-provider').value = 'openai';
  $('legal-base-url').value = '';
  const heuristic = document.querySelector('input[name="legal-mode"][value="heuristic"]');
  if (heuristic) heuristic.checked = true;
  setLegalModeUi();
  state.legal.intakeSource = 'paste';
  state.legal.intakeFilename = null;
  state.legal.selectedBoutId = '';
  $('legal-bout-select').value = '';
  if (state.legal.library?.templates?.length) {
    $('legal-reference').value = state.legal.library.templates[0].id;
    renderLegalReferenceBox();
  }
  updateLegalBoutNote();
  updateLegalCounts();
}

function logLegalStage(stage, hash, chainKey, reviewRef = state.legal.review) {
  const chains = loadReviewChains();
  const existing = Array.isArray(chains[chainKey])
    ? chains[chainKey].filter((item) => item && typeof item === 'object')
    : [];
  const next = appendReviewStage(existing, { stage, at: new Date().toISOString(), hash });
  chains[chainKey] = next;
  saveReviewChains(chains);
  if (reviewRef && reviewRef.chainKey === chainKey) {
    reviewRef.chain = next;
  }
  return next;
}

function renderLegalStageLog() {
  const review = state.legal.review;
  if (!review) {
    $('legal-stage-log-wrap').hidden = true;
    return;
  }
  const chain = Array.isArray(review.chain) ? review.chain : [];
  const status = reviewChainStageStatus(chain);
  const mark = (value) => (value ? '✓' : '—');
  $('legal-stage-log-wrap').hidden = false;
  $('legal-stage-log-key').textContent =
    `${review.chainKeyIsBout ? 'Chain key: saved bout ' : 'Chain key: contract SHA-256 '}${review.chainKey} ` +
    `(ptl.review-chains.v1) · CLAUSE_REVIEWED ${mark(status.CLAUSE_REVIEWED)} · ` +
    `REDLINE_DRAFTED ${mark(status.REDLINE_DRAFTED)} · FINAL_STAMPED ${mark(status.FINAL_STAMPED)}`;

  const list = $('legal-stage-log');
  list.replaceChildren();
  const stageEntries = chain.filter(isReviewStageEntry);
  if (!stageEntries.length) {
    const item = document.createElement('li');
    item.textContent = 'No stages logged yet.';
    list.append(item);
    return;
  }
  for (const entry of stageEntries) {
    const item = document.createElement('li');
    item.textContent = `${entry.stage} · ${fmtDate(entry.at)} · ${entry.hash || '—'}`;
    list.append(item);
  }
}

function buildFinalLegalText(review) {
  // Simple mode prefills an editable final contract text; Advanced keeps the
  // original reviewed text plus an optionally accepted redline.
  if (typeof review.finalText === 'string') return review.finalText;
  const redline = review.review_report?.redline_draft;
  if (review.redlineAccepted === true && typeof redline === 'string' && redline) {
    return `${review.reviewedText}\n\nAccepted redline suggestions:\n${redline}\n`;
  }
  return review.reviewedText;
}

function buildLegalFlagItem(flag) {
  const item = document.createElement('div');
  const major = flag.severity === 'major';
  item.className = `legal-flag legal-flag-${major ? 'major' : 'minor'}`;

  const head = document.createElement('div');
  head.className = 'legal-flag-head';
  const severity = document.createElement('span');
  severity.className = `chip ${major ? 'chip-invalid' : 'chip-mock'}`;
  severity.textContent = flag.severity || 'minor';
  const clause = document.createElement('strong');
  clause.textContent = flag.clause_ref || 'General';
  const tags = document.createElement('span');
  tags.className = 'legal-flag-tags';
  const parts = [
    flag.asymmetry_flag ? 'asymmetric' : 'symmetric',
    `impact: ${flag.party_impact || 'mutual'}`
  ];
  if (flag.escalation_recommended) parts.push('escalation recommended');
  tags.textContent = parts.join(' · ');
  head.append(severity, clause, tags);
  item.append(head);

  const summary = document.createElement('p');
  summary.className = 'legal-flag-summary';
  summary.textContent = flag.summary || '';
  item.append(summary);

  if (flag.contract_excerpt) {
    const p = document.createElement('p');
    p.className = 'legal-flag-excerpt';
    const label = document.createElement('span');
    label.textContent = 'Contract:';
    p.append(label, document.createTextNode(` ${flag.contract_excerpt}`));
    item.append(p);
  }
  if (flag.reference_excerpt) {
    const p = document.createElement('p');
    p.className = 'legal-flag-excerpt';
    const label = document.createElement('span');
    label.textContent = 'Reference:';
    p.append(label, document.createTextNode(` ${flag.reference_excerpt}`));
    item.append(p);
  }
  return item;
}

function renderLegalReport() {
  const review = state.legal.review;
  if (!review) return;
  const report = review.review_report;
  const template = review.template;
  const flagOnly = template ? isFlagOnlyTemplate(template) : false;

  const returnedMode = review.mode;
  const fellBack = review.requestedMode === 'external' && returnedMode === 'heuristic';
  setChip(
    $('legal-report-mode-chip'),
    returnedMode === 'external' ? 'verified' : fellBack ? 'mock' : 'none',
    returnedMode === 'external' ? 'External LLM' : fellBack ? 'Heuristic fallback' : 'Heuristic'
  );
  $('legal-report-warning').hidden = !review.warning;
  $('legal-report-warning').textContent = review.warning || '';

  setChip(
    $('legal-report-escalation-chip'),
    report.escalation_required ? 'mock' : 'none',
    report.escalation_required ? 'Escalation recommended' : 'Escalation: not triggered'
  );

  $('legal-report-disclaimer').textContent = report.disclaimer || LEGAL_REVIEW_DISCLAIMER;
  $('legal-report-reference').textContent = template
    ? `${template.category} · ${report.reference_id || template.id}`
    : report.reference_id || 'None';
  $('legal-report-reference-version').textContent = report.reference_version || review.referenceVersion || '—';
  $('legal-report-baseline-hash').textContent = review.baselineHash;
  $('legal-report-hash').textContent = review.report_hash;

  const flags = Array.isArray(report.flags) ? report.flags : [];
  const major = flags.filter((flag) => flag.severity === 'major').length;
  const minor = flags.filter((flag) => flag.severity === 'minor').length;
  const truncated = flags.some((flag) => flag.id === 'TRUNCATED');
  let summary = `${flags.length} flag${flags.length === 1 ? '' : 's'} · ${major} major · ${minor} minor`;
  if (flagOnly) summary += ' · flag-only category (no reference comparison)';
  if (truncated) summary += ' · capped at 20 (TRUNCATED)';
  $('legal-report-flag-summary').textContent = summary;

  const container = $('legal-flags');
  container.replaceChildren();
  if (!flags.length) {
    $('legal-flags-empty').hidden = false;
    $('legal-flags-empty').textContent =
      'No deviations from the selected reference language were flagged by the deterministic rules. This is not a legal clearance or compliance check.';
  } else {
    $('legal-flags-empty').hidden = true;
    for (const flag of flags) container.append(buildLegalFlagItem(flag));
  }
  renderSocialAdvertising(
    {
      containerId: 'legal-social',
      disclaimerId: 'legal-social-disclaimer',
      listId: 'legal-social-terms',
      financialId: 'legal-social-financial'
    },
    report
  );

  if (report.escalation_required) {
    $('legal-escalation').hidden = false;
    const multi = flags.some((flag) => flag.id === 'ESCALATION_MULTI_MAJOR');
    $('legal-escalation-summary').textContent = multi
      ? `${major} major deviations were flagged and an aggregate ESCALATION_MULTI_MAJOR flag was added. Attorney review is recommended before signing.`
      : `${major} major deviation${major === 1 ? '' : 's'} flagged. Attorney review is recommended before signing.`;
    $('legal-escalation-prompt').textContent =
      `${template?.escalation_prompt || 'Consider attorney review before signing.'} This is reference guidance, not legal advice.`;
  } else {
    $('legal-escalation').hidden = true;
    $('legal-escalation-summary').textContent = '';
    $('legal-escalation-prompt').textContent = '';
  }

  const redline = typeof report.redline_draft === 'string' && report.redline_draft ? report.redline_draft : null;
  if (redline) {
    $('legal-redline').hidden = false;
    $('legal-redline-empty').hidden = true;
    $('legal-redline-text').textContent = redline;
    $('legal-redline-accept').disabled = false;
    $('legal-redline-accept').checked = review.redlineAccepted === true;
  } else {
    $('legal-redline').hidden = true;
    $('legal-redline-empty').hidden = false;
    $('legal-redline-accept').checked = false;
    $('legal-redline-accept').disabled = true;
  }
}

async function renderLegalStampStep() {
  const review = state.legal.review;
  if (!review) return;
  $('legal-stamp').hidden = false;
  clearLegalStampError();

  const identity = loadStoredIdentity();
  const button = $('btn-legal-stamp');
  const openKeys = $('btn-legal-open-keys');
  const note = $('legal-stamp-identity-note');
  const identityLine = $('legal-stamp-identity');
  const stamped = state.legal.stamped;

  setChip($('legal-stamp-status'), stamped ? 'verified' : 'none', stamped ? 'Stamped' : 'Not stamped');
  button.textContent = stamped ? 'Final Stamp created' : 'Create Final Stamp';

  if (!identity) {
    note.textContent = 'Final Stamp requires a persistent identity. Generate one in Developer Tools → Keys first.';
    note.className = 'hint bad-text';
    identityLine.hidden = true;
    identityLine.textContent = '';
    button.disabled = true;
    openKeys.hidden = false;
  } else {
    note.className = 'hint';
    note.textContent =
      'Final Stamp signs the lineage record with your persistent Ed25519 identity (ptl.identity.v1) and anchors the final contract text digest with OpenTimestamps.';
    identityLine.hidden = false;
    identityLine.className = 'hint legal-stamp-identity mono break';
    identityLine.textContent = `Persistent public key: ${identity.publicKey}`;
    button.disabled = Boolean(stamped);
    openKeys.hidden = true;
  }

  const finalText = buildFinalLegalText(review);
  const finalTextSha = await legalSha256Text(finalText);
  if (state.legal.review !== review) return;
  $('legal-stamp-final-text-hash').textContent = finalTextSha;
  const bout = review.selectedBoutId ? findSavedBout(review.selectedBoutId) : null;
  $('legal-stamp-bout-id').textContent = bout
    ? `${bout.id} (saved bout)`
    : `${review.intakeDocSha256} (unsaved contract — intake SHA-256)`;
  $('legal-stamp-redline-summary').textContent =
    review.redlineAccepted === true
      ? 'Redline accepted: the proposed redline text is appended to the reviewed contract text for final_text_sha256, and redline_accepted=true is included in the Final Stamp hash.'
      : 'Redline not accepted: final_text_sha256 is computed from the reviewed contract text as submitted, and redline_accepted=false is included in the Final Stamp hash.';
}

async function runLegalDiffFlow() {
  clearLegalError();
  const library = await loadLegalReferenceLibrary();
  if (!library) {
    showLegalError('Reference library is not available. Reload the page and try again.');
    return;
  }
  const referenceId = $('legal-reference').value;
  const template = findReferenceTemplate(library, referenceId);
  if (!template) {
    showLegalError('Choose a reference category first.');
    return;
  }

  const baselineTerms = $('legal-baseline').value.trim();
  const legalText = $('legal-text').value;
  if (!baselineTerms) {
    showLegalError('Enter the recorded baseline / stated intent before running Legal Diff. It is hashed into the lineage record.');
    $('legal-baseline').focus();
    return;
  }
  if (!legalText.trim()) {
    showLegalError('Paste contract text or load a .txt / .md file before running Legal Diff.');
    $('legal-text').focus();
    return;
  }
  if (legalByteLength(baselineTerms) > MAX_BASELINE_BYTES) {
    showLegalError(`The recorded baseline exceeds the ${MAX_BASELINE_BYTES}-byte limit. Shorten it and try again.`);
    return;
  }
  if (legalByteLength(legalText) > MAX_LEGAL_TEXT_BYTES) {
    showLegalError(`The contract text exceeds the ${MAX_LEGAL_TEXT_BYTES}-byte limit. Shorten it or split it and try again.`);
    return;
  }

  const mode = document.querySelector('input[name="legal-mode"]:checked')?.value || 'heuristic';
  const request = {
    baselineTerms,
    baselineHash: await computeBaselineHash(baselineTerms),
    legalText,
    referenceId: template.id,
    mode
  };
  if (mode === 'external') {
    request.providerConfig = { providerId: $('legal-provider').value };
    const baseUrl = $('legal-base-url').value.trim();
    if (baseUrl) request.providerConfig.baseUrl = baseUrl;
  }

  const runId = (state.legal.runId || 0) + 1;
  state.legal.runId = runId;
  const button = $('btn-legal-run');
  const original = button.textContent;
  button.disabled = true;
  button.textContent = mode === 'external' ? 'Requesting external review…' : 'Running reference comparison…';

  try {
    let response;
    try {
      response = await fetch('/api/legal-review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(request)
      });
    } catch (err) {
      throw new Error(`Could not reach the local Legal Diff service: ${err.message}`);
    }
    let data = null;
    try {
      data = await response.json();
    } catch {
      /* handled below */
    }
    if (!response.ok) {
      throw new Error(data?.error || `Legal Diff service returned HTTP ${response.status}`);
    }
    if (!data || !data.review_report || typeof data.report_hash !== 'string') {
      throw new Error('Legal Diff service returned an unexpected response.');
    }
    if (state.legal.runId !== runId) return;

    const report = data.review_report;
    const intakeDocSha256 = await legalSha256Text(legalText);
    const proposedRedlineHash = report.redline_draft
      ? await computeProposedRedlineHash(report.redline_draft)
      : null;
    if (state.legal.runId !== runId) return;

    const reportReference = report.reference_id || template.id;
    const reportTemplate = findReferenceTemplate(library, reportReference) || template;
    const selectedBout = state.legal.selectedBoutId ? findSavedBout(state.legal.selectedBoutId) : null;
    const chainKey = selectedBout ? selectedBout.id : intakeDocSha256;

    state.legal.review = {
      mode: data.mode === 'external' ? 'external' : 'heuristic',
      requestedMode: mode,
      warning: typeof data.warning === 'string' ? data.warning : '',
      timing_ms: typeof data.timing_ms === 'number' ? data.timing_ms : null,
      review_report: report,
      report_hash: data.report_hash,
      baselineTerms,
      baselineHash: request.baselineHash,
      reviewedText: legalText,
      referenceId: reportReference,
      referenceVersion: report.reference_version || library.version,
      template: reportTemplate,
      selectedBoutId: selectedBout ? selectedBout.id : '',
      intakeDocSha256,
      proposedRedlineHash,
      redlineAccepted: false,
      redlineStageLogged: false,
      chainKey,
      chainKeyIsBout: Boolean(selectedBout),
      chain: []
    };
    state.legal.stamped = null;
    logLegalStage('CLAUSE_REVIEWED', data.report_hash, chainKey);

    $('legal-stamped').hidden = true;
    setChip($('legal-stage-chip'), 'verified', data.mode === 'external' ? 'Reviewed · external' : 'Reviewed');
    renderLegalReport();
    renderLegalStageLog();
    await renderLegalStampStep();
    $('legal-report').hidden = false;
    $('legal-report').scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (mode === 'external' && state.legal.review?.mode === 'heuristic') {
      toast('External review unavailable — returned the deterministic heuristic report', true);
    } else {
      toast('Legal Diff complete — review the flags and escalation guidance');
    }
  } catch (err) {
    showLegalError(err.message || 'Could not run Legal Diff');
    toast(err.message || 'Could not run Legal Diff', true);
  } finally {
    button.disabled = false;
    button.textContent = original;
  }
}

async function createFinalStamp(reviewRef = state.legal.review) {
  const review = reviewRef;
  if (!review) return;
  const isSimple = review === state.simpleReview.review;
  const clearStampError = () => (isSimple ? clearSimpleStampError() : clearLegalStampError());
  const showStampError = (message) =>
    isSimple ? showSimpleStampError(message) : showLegalStampError(message);
  const isStale = () =>
    isSimple ? state.simpleReview.review !== review : state.legal.review !== review;

  clearStampError();
  const identity = loadStoredIdentity();
  if (!identity) {
    showStampError('Final Stamp requires a persistent identity. Generate one in Developer Tools → Keys first.');
    return;
  }

  const button = isSimple ? $('btn-simple-stamp') : $('btn-legal-stamp');
  const original = button.textContent;
  button.disabled = true;
  button.textContent = 'Signing & timestamping…';

  try {
    const finalText = buildFinalLegalText(review);
    const finalTextSha256 = await legalSha256Text(finalText);
    const bout = review.selectedBoutId ? findSavedBout(review.selectedBoutId) : null;
    const boutId = bout ? bout.id : review.intakeDocSha256;
    const stampedAt = new Date().toISOString();
    // Simple mode never accepts redline suggestions into the Final Stamp.
    const redlineAccepted = isSimple ? false : review.redlineAccepted === true;

    // Best-effort OpenTimestamps anchor on the final contract text digest.
    let ots;
    try {
      const result = await publishDigest(finalTextSha256);
      const attempts = Array.isArray(result.attempts) ? result.attempts : [];
      if (result.status === 'stamped' && result.ots_base64) {
        ots = {
          otsRef: `${result.calendar} · ${finalTextSha256}`,
          otsStatus: 'pending',
          otsBase64: result.ots_base64,
          attempts
        };
      } else {
        ots = {
          otsRef: `mock (no OpenTimestamps calendar accepted) · ${finalTextSha256}`,
          otsStatus: 'mock',
          otsBase64: '',
          attempts
        };
      }
    } catch (err) {
      ots = {
        otsRef: `mock (offline: ${err.message || 'unavailable'}) · ${finalTextSha256}`,
        otsStatus: 'mock',
        otsBase64: '',
        attempts: []
      };
    }

    if (isStale()) return;

    const signedPayload = {
      format: FINAL_STAMP_FORMAT,
      version: FINAL_STAMP_VERSION,
      bout_id: boutId,
      final_text_sha256: finalTextSha256,
      review_report_hash: review.report_hash,
      baseline_hash: review.baselineHash,
      reference_id: review.referenceId,
      reference_version: review.referenceVersion,
      redline_accepted: redlineAccepted,
      ots_ref: ots.otsRef,
      stamped_at: stampedAt,
      disclaimer: FINAL_STAMP_DISCLAIMER
    };
    const payloadBytes = encoder.encode(canonicalJSON(signedPayload));
    const signatureBytes = await signWithStoredIdentity(identity, payloadBytes);
    if (!(await verifySignature(payloadBytes, signatureBytes, identity.publicKey))) {
      throw new Error('The persistent signing key failed self-verification.');
    }
    const finalSignature = bytesToB64url(signatureBytes);
    const finalStampedHash = await computeFinalStampedHash({
      finalTextSha256,
      finalSignature,
      otsRef: ots.otsRef,
      reviewReportHash: review.report_hash,
      baselineHash: review.baselineHash,
      referenceId: review.referenceId,
      redlineAccepted
    });

    const bundle = buildFinalStampBundle({
      boutId,
      finalTextSha256,
      finalSignature,
      otsRef: ots.otsRef,
      reviewReportHash: review.report_hash,
      baselineHash: review.baselineHash,
      referenceId: review.referenceId,
      referenceVersion: review.referenceVersion,
      redlineAccepted,
      finalStampedHash,
      stampedAt,
      publicKey: identity.publicKey,
      publicKeyJwk: identity.publicKeyJwk
    });
    bundle.ots_status = ots.otsStatus;
    if (ots.otsBase64) bundle.ots_base64 = ots.otsBase64;
    bundle.signature_algorithm = 'Ed25519';
    bundle.signed_payload = signedPayload;
    bundle.review_report = review.review_report;
    bundle.legal_review_disclaimer = LEGAL_REVIEW_DISCLAIMER;

    const lineage = buildLegalLineage({
      baselineHash: review.baselineHash,
      baselineOtsRef: null,
      intakeDocSha256: review.intakeDocSha256,
      intakeFilename: isSimple ? review.intakeFilename : state.legal.intakeFilename,
      intakeSource: isSimple ? review.intakeSource : state.legal.intakeSource,
      reviewReportHash: review.report_hash,
      referenceId: review.referenceId,
      referenceVersion: review.referenceVersion,
      flags: review.review_report.flags,
      proposedRedlineHash: review.proposedRedlineHash,
      redlineAccepted,
      finalStampedHash,
      finalOtsRef: ots.otsRef,
      finalSignature,
      stampedAt
    });

    let lineageSaved = false;
    if (bout) {
      const result = upsertBout(state.bouts, { ...bout, legal_lineage: lineage });
      state.bouts = result.bouts;
      if (persistBouts()) {
        renderBouts();
        lineageSaved = true;
      }
    }

    if (isStale()) return;
    const referenceTitle =
      review.referenceTitle ||
      (review.template ? `${review.template.category} (${review.referenceId})` : review.referenceId);

    const stampToast = () =>
      toast(
        ots.otsStatus === 'pending'
          ? 'Final Stamp created — signed, lineage saved, OpenTimestamps anchor requested'
          : 'Final Stamp created — signed; OpenTimestamps anchor unavailable (mock reference recorded)',
        ots.otsStatus !== 'pending'
      );

    if (isSimple) {
      const stamped = {
        bundle,
        lineage,
        chainKey: review.chainKey,
        hasBout: false,
        lineageSaved: false,
        referenceTitle,
        referenceLanguage: ''
      };
      review.finalText = finalText;
      state.simpleReview.stamped = stamped;
      logLegalStage('FINAL_STAMPED', finalStampedHash, review.chainKey, review);
      const record = simpleReviewRecord(review, stamped);
      state.simpleReview.history = upsertSimpleReview(state.simpleReview.history, record);
      persistSimpleReviews();
      renderSimpleReviews();
      showSimpleScreen('stamp', { scroll: false });
      renderSimpleStamped();
      renderSimpleStampIdentityGate();
      $('simple-stamped').scrollIntoView({ behavior: 'smooth', block: 'start' });
      stampToast();
      return;
    }

    state.legal.stamped = {
      bundle,
      lineage,
      chainKey: review.chainKey,
      hasBout: Boolean(bout),
      lineageSaved,
      referenceTitle,
      referenceLanguage: review.template?.reference_language || ''
    };
    logLegalStage('FINAL_STAMPED', finalStampedHash, review.chainKey);

    renderLegalStageLog();
    renderLegalStamped();
    renderFinalStampAddendum();
    await renderLegalStampStep();
    $('legal-stamped').hidden = false;
    $('legal-stamped').scrollIntoView({ behavior: 'smooth', block: 'start' });
    stampToast();
  } catch (err) {
    showStampError(err.message || 'Could not create the Final Stamp');
    toast(err.message || 'Could not create the Final Stamp', true);
  } finally {
    if (isSimple) {
      // In Simple mode the textarea edits can be in flight; keep "Generate
      // Final Stamp" as the label, except while another simple stamp runs.
      if (state.simpleReview.review === review) {
        button.textContent = 'Generate Final Stamp';
        button.disabled = Boolean(state.simpleReview.stamped) || !loadStoredIdentity();
      }
    } else {
      button.textContent = state.legal.stamped ? 'Final Stamp created' : original;
      button.disabled = Boolean(state.legal.stamped) || !loadStoredIdentity();
    }
  }
}

function renderLegalStamped() {
  const stamped = state.legal.stamped;
  const review = state.legal.review;
  if (!stamped || !review) return;
  const bundle = stamped.bundle;
  const otsPending = bundle.ots_status === 'pending';
  setChip(
    $('legal-stamped-chip'),
    otsPending ? 'verified' : 'mock',
    otsPending ? 'Stamped · OTS pending' : 'Stamped · mock OTS'
  );
  $('legal-stamped-hash').textContent = bundle.final_stamped_hash || '—';
  $('legal-stamped-text-hash').textContent = bundle.final_text_sha256 || '—';
  $('legal-stamped-report-hash').textContent = bundle.review_report_hash || '—';
  $('legal-stamped-baseline-hash').textContent = bundle.baseline_hash || '—';
  $('legal-stamped-reference').textContent =
    `${stamped.referenceTitle} · v${bundle.reference_version || review.referenceVersion}`;
  $('legal-stamped-bout-id').textContent = bundle.bout_id || '—';
  $('legal-stamped-signature').textContent = bundle.final_signature || '—';
  $('legal-stamped-pubkey').textContent = bundle.public_key || '—';
  $('legal-stamped-ots').textContent = bundle.ots_ref || '—';
  $('legal-stamped-at').textContent = `${fmtDate(bundle.stamped_at)} (${bundle.stamped_at})`;
  if (stamped.hasBout && stamped.lineageSaved) {
    $('legal-stamped-lineage-note').textContent =
      'Lineage saved to this bout in My Bouts (ptl_mma_bouts_v1); stage FINAL_STAMPED appended to ptl.review-chains.v1.';
  } else if (stamped.hasBout) {
    $('legal-stamped-lineage-note').textContent =
      'Could not write lineage to My Bouts browser storage; download the Final Stamp Bundle to keep it. Stage FINAL_STAMPED was appended to ptl.review-chains.v1.';
  } else {
    $('legal-stamped-lineage-note').textContent =
      'This contract is not linked to a saved bout; download the Final Stamp Bundle to keep the lineage. Stage FINAL_STAMPED was appended to ptl.review-chains.v1.';
  }
  $('legal-stamped-disclaimer').textContent = `${LEGAL_REVIEW_DISCLAIMER} ${FINAL_STAMP_DISCLAIMER}`;
}

function renderFinalStampAddendum() {
  const stamped = state.legal.stamped;
  if (!stamped) return;
  const bundle = stamped.bundle;
  const report = bundle.review_report || {};
  const flags = Array.isArray(report.flags) ? report.flags : [];
  const major = flags.filter((flag) => flag.severity === 'major').length;
  const minor = flags.filter((flag) => flag.severity === 'minor').length;
  const truncated = flags.some((flag) => flag.id === 'TRUNCATED');

  $('addendum-timestamp').textContent = `${fmtDate(bundle.stamped_at)} (${bundle.stamped_at})`;
  $('addendum-bout-id').textContent = bundle.bout_id || '—';
  $('addendum-reference').textContent =
    `${stamped.referenceTitle} · ${bundle.reference_id || '—'} · v${bundle.reference_version || '—'}`;
  $('addendum-baseline-hash').textContent = bundle.baseline_hash || '—';
  $('addendum-report-hash').textContent = bundle.review_report_hash || '—';
  $('addendum-final-hash').textContent = bundle.final_stamped_hash || '—';
  $('addendum-final-text-hash').textContent = bundle.final_text_sha256 || '—';
  $('addendum-redline-accepted').textContent = bundle.redline_accepted ? 'Yes' : 'No';
  $('addendum-flags-summary').textContent =
    `${flags.length} flag${flags.length === 1 ? '' : 's'} (${major} major, ${minor} minor)` +
    (truncated ? ' · capped at 20 (TRUNCATED)' : '');
  $('addendum-escalation').textContent = report.escalation_required
    ? `Escalation recommended (${major} major deviation${major === 1 ? '' : 's'}).`
    : 'Escalation not triggered.';
  $('addendum-reference-language').textContent = stamped.referenceLanguage
    ? `${stamped.referenceTitle}: ${stamped.referenceLanguage}`
    : `${stamped.referenceTitle}: flag-only category — no reference language; consult licensed counsel.`;
  $('addendum-signature').textContent = bundle.final_signature || '—';
  $('addendum-public-key').textContent = bundle.public_key || '—';
  $('addendum-ots').textContent = bundle.ots_ref || '—';
  $('addendum-disclaimer').textContent = `${LEGAL_REVIEW_DISCLAIMER} ${FINAL_STAMP_DISCLAIMER}`;
}

$('legal-form').addEventListener('submit', (event) => {
  event.preventDefault();
  void runLegalDiffFlow();
});

$('btn-legal-reset').addEventListener('click', () => {
  clearLegalIntake();
  toast('Legal Diff intake cleared');
});

$('legal-text').addEventListener('input', () => {
  updateLegalCounts();
  resetLegalRun();
});

$('legal-baseline').addEventListener('input', () => {
  updateLegalCounts();
  resetLegalRun();
});

$('legal-reference').addEventListener('change', () => {
  renderLegalReferenceBox();
  resetLegalRun();
});

$('legal-bout-select').addEventListener('change', () => {
  const value = $('legal-bout-select').value;
  const record = value ? findSavedBout(value) : null;
  state.legal.selectedBoutId = record ? record.id : '';
  if (record) {
    $('legal-baseline').value = String(record.publicBundle?.terms || '');
    state.legal.intakeSource = 'paste';
    state.legal.intakeFilename = null;
  }
  updateLegalBoutNote();
  updateLegalCounts();
  resetLegalRun();
});

document.querySelectorAll('input[name="legal-mode"]').forEach((radio) => {
  radio.addEventListener('change', () => setLegalModeUi());
});

$('legal-provider').addEventListener('change', renderLegalProviderStatus);

$('btn-legal-load-file').addEventListener('click', () => $('legal-file').click());

$('legal-file').addEventListener('change', async () => {
  const input = $('legal-file');
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  clearLegalError();
  if (!/\.(txt|md|markdown)$/i.test(file.name) && !/^(text\/|.*markdown)/i.test(file.type || '')) {
    showLegalError('Only .txt and .md files can be loaded. PDF text extraction is not supported — paste the text instead.');
    return;
  }
  if (file.size > MAX_LEGAL_TEXT_BYTES) {
    showLegalError(`The file exceeds the ${MAX_LEGAL_TEXT_BYTES}-byte contract text limit.`);
    return;
  }
  try {
    const text = await file.text();
    if (legalByteLength(text) > MAX_LEGAL_TEXT_BYTES) {
      showLegalError(`The file exceeds the ${MAX_LEGAL_TEXT_BYTES}-byte contract text limit.`);
      return;
    }
    $('legal-text').value = text;
    state.legal.intakeSource = 'text-file';
    state.legal.intakeFilename = file.name.slice(0, 255);
    updateLegalCounts();
    resetLegalRun();
    toast(`Contract text loaded from ${file.name}`);
  } catch (err) {
    showLegalError(`Could not read ${file.name}: ${err.message || 'unknown error'}`);
  }
});

$('legal-redline-accept').addEventListener('change', async () => {
  const review = state.legal.review;
  if (!review) return;
  review.redlineAccepted = $('legal-redline-accept').checked === true;
  if (review.redlineAccepted && review.proposedRedlineHash && !review.redlineStageLogged) {
    review.redlineStageLogged = true;
    logLegalStage('REDLINE_DRAFTED', review.proposedRedlineHash, review.chainKey);
    renderLegalStageLog();
  }
  // Acceptance changes final_stamped_hash, so any prior stamp is stale.
  state.legal.stamped = null;
  $('legal-stamped').hidden = true;
  await renderLegalStampStep();
});

$('btn-legal-download-report').addEventListener('click', () => {
  const review = state.legal.review;
  if (!review) return;
  const exported = {
    format: 'ptl-legal-review-export-v1',
    exported_at: new Date().toISOString(),
    mode: review.mode,
    requested_mode: review.requestedMode,
    warning: review.warning || undefined,
    baseline_hash: review.baselineHash,
    baseline_terms: review.baselineTerms,
    reference_id: review.referenceId,
    reference_version: review.referenceVersion,
    review_report: review.review_report,
    review_report_hash: review.report_hash,
    disclaimer: LEGAL_REVIEW_DISCLAIMER
  };
  const filename = `ptl-legal-review-${review.referenceId || 'reference'}-${review.report_hash.slice(0, 12)}.json`;
  downloadFile(filename, JSON.stringify(exported, null, 2) + '\n', 'application/json');
  toast('Legal review report downloaded');
});

$('btn-legal-stamp').addEventListener('click', () => {
  void createFinalStamp();
});

$('btn-legal-open-keys').addEventListener('click', () => {
  selectTab('developer');
  selectDevTab('identity');
  $('panel-developer').scrollIntoView({ behavior: 'smooth', block: 'start' });
});

$('btn-legal-download-stamp').addEventListener('click', () => {
  const stamped = state.legal.stamped;
  if (!stamped) return;
  const shortId = String(stamped.bundle.bout_id || stamped.bundle.final_stamped_hash || 'final').slice(0, 12);
  const base = `ptl-final-stamp-${shortId}`;
  downloadFile(`${base}.json`, JSON.stringify(stamped.bundle, null, 2) + '\n', 'application/json');
  if (stamped.bundle.ots_status === 'pending' && stamped.bundle.ots_base64) {
    downloadFile(`${base}.ots`, base64ToBytes(stamped.bundle.ots_base64), 'application/vnd.opentimestamps.v1');
    toast('Final Stamp Bundle downloaded (.json + .ots)');
  } else {
    toast('Final Stamp Bundle downloaded (mock OTS reference — no .ots proof)', true);
  }
});

$('btn-print-addendum').addEventListener('click', () => {
  if (!state.legal.stamped) return;
  renderFinalStampAddendum();
  document.body.classList.remove('print-addendum');
  document.body.classList.add('print-addendum');
  const cleanup = () => {
    document.body.classList.remove('print-addendum');
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  window.print();
});

/* Simulated Results ------------------------------------------------------ */

const simState = {
  loaded: false,
  loading: null,
  manifest: null,
  cases: [],
  byId: new Map(),
  activeCaseId: ''
};

const SIM_CHECK_LABELS = {
  simulated_label: 'Simulation disclaimer and simulated flag present',
  baseline_hash: 'Baseline SHA-256 matches canonical baseline terms',
  review_report_hash: 'Review report SHA-256 matches the 14-category engine output',
  final_stamped_hash: 'Final stamped SHA-256 recomputes from the Final Stamp fields',
  final_signature: 'Final Stamp Ed25519 signature valid (sim-demo-key)',
  chain_links: 'Hash-chain links agree across baseline, review, final stamp, and proof bundle',
  proof_bundle_digest: 'Public Proof Bundle SHA-256 matches its canonical payload',
  proof_bundle_signature: 'Public Proof Bundle Ed25519 signature valid',
  mock_ots_labelled: 'OTS receipts clearly mock-labelled (mock: true; no external timestamp claimed)'
};

function simNode(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== '' && text !== null && text !== undefined) node.textContent = String(text);
  return node;
}

function simActionButton(label, className, action, caseId) {
  const button = simNode('button', `btn${className ? ` ${className}` : ''}`, label);
  button.type = 'button';
  button.dataset.simAction = action;
  if (caseId) button.dataset.caseId = caseId;
  return button;
}

function ensureSimulatedResultsReady() {
  if (simState.loaded) return Promise.resolve();
  if (simState.loading) return simState.loading;
  simState.loading = loadSimulatedResults().finally(() => {
    simState.loading = null;
  });
  return simState.loading;
}

async function loadSimulatedResults() {
  const status = $('sim-cases-status');
  status.hidden = false;
  status.classList.remove('error-text');
  status.textContent = 'Loading simulated case evidence…';
  try {
    const manifestRes = await fetch(SIM_MANIFEST_URL, { cache: 'no-store' });
    if (!manifestRes.ok) throw new Error(`manifest request returned HTTP ${manifestRes.status}`);
    const manifest = await manifestRes.json();
    if (
      !manifest ||
      manifest.format !== 'ptl-sim-evidence-manifest-v1' ||
      !Array.isArray(manifest.cases) ||
      !manifest.cases.length
    ) {
      throw new Error('manifest format was not recognised');
    }
    const loaded = [];
    for (const entry of manifest.cases) {
      const res = await fetch(simCaseFileUrl(entry.file), { cache: 'no-store' });
      if (!res.ok) throw new Error(`${entry.file} returned HTTP ${res.status}`);
      const data = await res.json();
      if (!data || data.case_id !== entry.case_id) {
        throw new Error(`${entry.file} did not match its manifest case id`);
      }
      loaded.push({ entry, data });
    }
    simState.manifest = manifest;
    simState.cases = loaded;
    simState.byId = new Map(loaded.map(({ data }) => [data.case_id, data]));
    simState.loaded = true;
    renderSimCaseCards();
    status.hidden = true;
  } catch (err) {
    status.hidden = false;
    status.classList.add('error-text');
    status.textContent = `Could not load simulated evidence: ${err.message || 'unavailable'}. The rest of the app still works.`;
    simState.loaded = false;
  }
}

function renderSimCaseCards() {
  const host = $('sim-cases');
  host.replaceChildren();
  for (const { data } of simState.cases) {
    const card = simNode('article', 'card sim-case-card');
    card.dataset.caseId = data.case_id;

    const head = simNode('div', 'sim-case-head');
    head.append(simNode('span', 'sim-case-number', `Case ${String(data.case_number).padStart(2, '0')}`));
    head.append(simNode('h3', '', data.title));
    card.append(head);

    card.append(
      simNode(
        'p',
        'sim-case-people',
        `Fighter: ${data.fighter} (fictional) · Manager: ${data.manager} (fictional) · Promoter: ${data.promoter} (fictional)`
      )
    );

    const archetype = simNode('p', 'sim-case-archetype');
    archetype.append(simNode('span', 'chip chip-mock', 'Failure archetype'));
    archetype.append(
      document.createTextNode(` ${data.failure_archetype.label}: ${data.failure_archetype.description}`)
    );
    card.append(archetype);

    card.append(simNode('p', 'sim-scenario', data.scenario_summary));
    card.append(simNode('p', 'sim-card-banner', SIM_DISCLAIMER));

    const hashes = simNode('dl', 'sim-hash-list');
    const hashRows = [
      ['Baseline SHA-256', data.baseline_summary.baseline_hash],
      ['Review report SHA-256', data.review_report_hash],
      ['Final stamped SHA-256', data.final_stamp.final_stamped_hash]
    ];
    for (const [label, value] of hashRows) {
      const row = simNode('div', 'sim-hash-row');
      row.append(simNode('dt', '', label));
      const dd = simNode('dd', 'mono', truncateHash(value));
      dd.title = value;
      row.append(dd);
      hashes.append(row);
    }
    card.append(hashes);

    const badges = simNode('div', 'sim-badges');
    badges.append(simNode('span', 'chip chip-verified', 'Ed25519 signature: sim-demo-key'));
    badges.append(simNode('span', 'chip chip-mock', 'OTS receipt: mock (offline)'));
    badges.append(simNode('span', 'chip chip-none', simFlagCountLabel(data.review_report)));
    if (data.simulated_post_bout_attestation) {
      badges.append(simNode('span', 'chip chip-pending', 'Post-bout attestation preview'));
    }
    card.append(badges);

    const actions = simNode('div', 'btn-row sim-case-actions');
    actions.append(simActionButton('Inspect Evidence', 'primary', 'inspect', data.case_id));
    actions.append(simActionButton('Verify in App', '', 'verify', data.case_id));
    actions.append(simActionButton('Download Proof Bundle', '', 'download', data.case_id));
    card.append(actions);

    host.append(card);
  }
}

function simJsonDetails(title, content, open = false) {
  const details = document.createElement('details');
  if (open) details.open = true;
  details.append(simNode('summary', '', title));
  details.append(simNode('pre', 'mono code-block sim-json', content));
  return details;
}

async function openSimInspector(caseId) {
  const data = simState.byId.get(caseId);
  if (!data) return;
  simState.activeCaseId = caseId;
  const host = $('sim-inspector');
  const body = $('sim-inspector-body');
  $('sim-inspector-title').textContent = `Case ${String(data.case_number).padStart(2, '0')} evidence inspector — ${data.title}`;
  body.replaceChildren();
  host.hidden = false;

  body.append(simNode('p', 'sim-card-banner', SIM_DISCLAIMER));

  const meta = simNode('dl', 'meta sim-inspector-meta');
  const metaRows = [
    ['Case ID', data.case_id],
    ['Fighter (fictional)', data.fighter],
    ['Manager (fictional)', data.manager],
    ['Promoter (fictional)', data.promoter],
    ['Failure archetype', `${data.failure_archetype.label} — ${data.failure_archetype.description}`],
    ['Scenario', data.scenario_summary],
    ['Simulated outcome', data.simulated_outcome || '—']
  ];
  for (const [label, value] of metaRows) {
    const row = simNode('div');
    row.append(simNode('dt', '', label));
    row.append(simNode('dd', '', value));
    meta.append(row);
  }
  body.append(meta);

  const actions = simNode('div', 'btn-row sim-inspector-actions');
  actions.append(simActionButton('Verify in App', 'primary', 'verify', data.case_id));
  actions.append(simActionButton('Download Proof Bundle', '', 'download', data.case_id));
  body.append(actions);

  const verification = await verifySimCaseEvidence(data);
  if (simState.activeCaseId !== caseId) return;

  const chainWrap = simNode('section', 'sim-chain-wrap');
  const chainHead = simNode('div', 'sim-chain-head');
  chainHead.append(simNode('h4', '', 'Hash-chain breakdown: baseline → review → final'));
  chainHead.append(
    simNode(
      'span',
      `chip ${verification.ok ? 'chip-verified' : 'chip-invalid'}`,
      verification.ok ? 'All checks verified locally' : 'Verification failed'
    )
  );
  chainWrap.append(chainHead);

  const chain = simNode('div', 'sim-chain');
  const steps = [
    {
      label: '1 · Baseline',
      hash: data.baseline_summary.baseline_hash,
      ok: verification.checks.baseline_hash,
      note: 'SHA-256 of the baseline audit terms'
    },
    {
      label: '2 · Review report',
      hash: data.review_report_hash,
      ok: verification.checks.review_report_hash,
      note: `SHA-256 of the deterministic 14-category review report (${simFlagCountLabel(data.review_report)})`
    },
    {
      label: '3 · Final stamp',
      hash: data.final_stamp.final_stamped_hash,
      ok: verification.checks.final_stamped_hash && verification.checks.final_signature,
      note: 'SHA-256 binding final text, baseline, review report, signature, and OTS reference'
    }
  ];
  steps.forEach((step, index) => {
    if (index > 0) {
      const arrow = simNode('span', 'sim-chain-arrow', '→');
      arrow.setAttribute('aria-hidden', 'true');
      chain.append(arrow);
    }
    const box = simNode('div', 'sim-chain-step');
    box.append(
      simNode('span', `chip ${step.ok ? 'chip-verified' : 'chip-invalid'}`, step.ok ? 'Verified' : 'Mismatch')
    );
    box.append(simNode('p', 'sim-chain-label', step.label));
    box.append(simNode('code', 'sim-chain-hash', step.hash));
    box.append(simNode('p', 'hint', step.note));
    chain.append(box);
  });
  chainWrap.append(chain);

  const checksList = simNode('ul', 'sim-checks');
  for (const [key, label] of Object.entries(SIM_CHECK_LABELS)) {
    const ok = verification.checks[key] === true;
    const item = simNode('li', ok ? 'sim-check ok-text' : 'sim-check bad-text');
    item.append(simNode('span', 'sim-check-mark', ok ? '✓' : '✗'));
    item.append(simNode('span', '', label));
    checksList.append(item);
  }
  chainWrap.append(checksList);
  body.append(chainWrap);

  const flagsWrap = simNode('section', 'sim-flags-wrap');
  const flagSummary = simFlagsSummary(data.review_report);
  flagsWrap.append(simNode('h4', '', `Exact review flags (${flagSummary.total} — ${flagSummary.major} major, ${flagSummary.minor} minor)`));
  flagsWrap.append(
    simNode(
      'p',
      'hint',
      `Deterministic 14-category engine output. escalation_required: ${String(data.review_report.escalation_required === true)}. ${data.review_report.disclaimer}`
    )
  );
  const flagList = simNode('div', 'sim-flags');
  for (const flag of data.review_report.flags) {
    const item = simNode('article', 'sim-flag');
    const flagHead = simNode('div', 'sim-flag-head');
    flagHead.append(simNode('span', `chip ${flag.severity === 'major' ? 'chip-invalid' : 'chip-mock'}`, flag.severity));
    flagHead.append(simNode('code', 'sim-flag-id', flag.id));
    flagHead.append(simNode('span', 'sim-flag-clause', flag.clause_ref || 'General'));
    flagHead.append(simNode('span', 'sim-flag-impact', `Party impact: ${flag.party_impact || 'mutual'}`));
    item.append(flagHead);
    item.append(simNode('p', '', flag.summary || ''));
    if (flag.contract_excerpt) item.append(simNode('p', 'sim-excerpt', `Contract excerpt: ${flag.contract_excerpt}`));
    if (flag.reference_excerpt) item.append(simNode('p', 'sim-excerpt', `Reference excerpt: ${flag.reference_excerpt}`));
    flagList.append(item);
  }
  flagsWrap.append(flagList);
  body.append(flagsWrap);

  if (data.simulated_post_bout_attestation) {
    const pba = data.simulated_post_bout_attestation;
    const attestation = simNode('section', 'sim-attestation');
    const attestationHead = simNode('div', 'card-head');
    attestationHead.append(simNode('h4', '', pba.label || 'Simulated post-bout attestation — roadmap preview'));
    attestationHead.append(simNode('span', 'chip chip-pending', 'Roadmap preview · not in v0.2'));
    attestation.append(attestationHead);
    attestation.append(simNode('p', 'hint', pba.note || ''));
    attestation.append(simNode('pre', 'mono code-block sim-json', JSON.stringify(pba.data, null, 2)));
    body.append(attestation);
  }

  const canonical = simNode('section', 'sim-canonical');
  canonical.append(simNode('h4', '', 'Raw canonical JSON'));
  canonical.append(simJsonDetails('Baseline canonical JSON', data.baseline_summary.canonical_json));
  canonical.append(simJsonDetails('Review report canonical JSON (hash preimage)', canonicalJSON(data.review_report)));
  canonical.append(simJsonDetails('Final Stamp signed payload canonical JSON', canonicalJSON(data.final_stamp.signed_payload)));
  const bundle = data.public_proof_bundle;
  canonical.append(
    simJsonDetails(
      'Public Proof Bundle canonical payload (signed + hashed)',
      canonicalJSON({
        alg: bundle.alg,
        counterparty_pubkey: typeof bundle.counterparty_pubkey === 'string' ? bundle.counterparty_pubkey : '',
        public_key: bundle.public_key,
        statement: bundle.statement,
        timestamp: bundle.timestamp,
        type: bundle.type
      })
    )
  );
  canonical.append(simJsonDetails('Public Proof Bundle (as stored)', JSON.stringify(bundle, null, 2)));
  canonical.append(simJsonDetails('Full case fixture JSON', JSON.stringify(data, null, 2)));
  body.append(canonical);

  if (typeof host.scrollIntoView === 'function') {
    host.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

async function verifySimCaseInApp(caseId) {
  const data = simState.byId.get(caseId);
  if (!data) return;
  const bundle = data.public_proof_bundle;
  state.verify = freshVerifyState();
  state.lastReview = null;
  verifyQueued = false;
  resetContractReviewUi();
  state.verify.bundle = bundle;
  state.verify.bundleName = `${data.case_id}.proof-bundle.json (Simulated Results)`;
  state.verify.proof = { kind: 'mock', receipt: bundle.ots_receipt };
  state.verify.proofName = `${data.case_id} mock OTS receipt (simulated evidence)`;
  $('verify-json').value = JSON.stringify(bundle, null, 2);
  $('verify-cid').value = '';
  $('ipfs-fetch-note').hidden = true;
  $('ipfs-fetch-note').textContent = '';
  $('file-input').value = '';
  updateVerifyFiles();
  selectTab('verify');
  await runVerification();
  toast('Loaded simulated proof bundle into Verify — mock OTS receipt clearly labelled');
}

function downloadSimCaseBundle(caseId) {
  const data = simState.byId.get(caseId);
  if (!data) return;
  const base = `${data.case_id}.simulated-proof-bundle`;
  downloadFile(`${base}.json`, `${JSON.stringify(data, null, 2)}\n`, 'application/json');
  const bundle = data.public_proof_bundle || {};
  if (typeof bundle.ots_base64 === 'string' && bundle.ots_base64.trim()) {
    downloadFile(`${base}.ots`, base64ToBytes(bundle.ots_base64), 'application/vnd.opentimestamps.v1');
    toast('Downloaded simulated proof bundle (.json + .ots)');
  } else {
    toast('Downloaded simulated proof bundle (.json; OTS receipt is mock — no .ots proof)', true);
  }
}

function handleSimActionClick(event) {
  const button = event.target.closest('button[data-sim-action]');
  if (!button) return;
  const { simAction, caseId } = button.dataset;
  if (simAction === 'inspect') void openSimInspector(caseId);
  else if (simAction === 'verify') void verifySimCaseInApp(caseId);
  else if (simAction === 'download') downloadSimCaseBundle(caseId);
}

$('sim-cases').addEventListener('click', handleSimActionClick);
$('sim-inspector-body').addEventListener('click', handleSimActionClick);
$('btn-sim-inspector-close').addEventListener('click', () => {
  $('sim-inspector').hidden = true;
  simState.activeCaseId = '';
});

/* Init ------------------------------------------------------------------ */

state.bouts = loadStoredBouts();
state.simpleReview.history = loadStoredSimpleReviews();
state.uiMode = parseStoredUiMode(localStorage.getItem(UI_MODE_STORAGE_KEY));
state.activeTab = state.uiMode === 'advanced' ? 'simple' : 'legal';
renderBouts();
renderSimpleReviews();
applyUiModeUi();
selectTab(state.activeTab);
selectDevTab('identity');
updateVerifyFiles();
resetContractReviewUi();
resetPinUi();
setupAocChrome();
setupLegalDisclaimer();
renderLegalBoutOptions();
updateLegalCounts();
updateSimpleCounts();
setLegalModeUi();
void loadLegalReferenceLibrary();
void loadLegalProviderHealth();
refreshIdentity();
