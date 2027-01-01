import http from 'node:http';
import path from 'node:path';
import { readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { stampDigest, verifyOts } from './lib/ots.mjs';
import { pinBundle, fetchBundleFromIpfs, createMockStore } from './lib/ipfs.mjs';
import {
  MAX_ESCROW_USDT,
  normalizeEscrowAmount,
  validateEscrowAmount,
  validateEscrowRecord
} from './public/js/escrow.js';
import {
  LEGAL_REVIEW_MODES,
  MAX_BASELINE_BYTES,
  MAX_LEGAL_TEXT_BYTES,
  REFERENCE_VERSION,
  detokenizePii,
  findReferenceTemplate,
  hashReviewReport,
  isFlagOnlyTemplate,
  normalizeExternalReview,
  redactPii,
  runLegalReview
} from './public/js/legal-review.js';
import { runFullAudit } from './public/js/full-audit.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(ROOT, 'public');
const SATR_MODULES_DIR = path.join(ROOT, 'modules', 'satr');
const HOST = process.env.HOST || '0.0.0.0';
const PORT = Number(process.env.PORT || 8787);
const MAX_BODY = 2 * 1024 * 1024;
const MAX_BYTES = 16 * 1024; // Pilot feedback body cap (16 KB).

// Mock IPFS pins live in memory only and are cleared on restart.
const mockPins = createMockStore();

// Legal review reference library: read-only, loaded once, never written.
let legalTemplatesPromise = null;
function loadLegalTemplates() {
  if (!legalTemplatesPromise) {
    legalTemplatesPromise = readFile(path.join(PUBLIC_DIR, 'js', 'legal-templates.json'), 'utf8').then((raw) =>
      JSON.parse(raw)
    );
  }
  return legalTemplatesPromise;
}

const PROVIDER_DEFAULTS = {
  openai: {
    env: 'OPENAI_API_KEY',
    base: 'https://api.openai.com/v1',
    path: '/chat/completions',
    modelEnv: 'OPENAI_MODEL',
    model: 'gpt-4o-mini'
  },
  anthropic: {
    env: 'ANTHROPIC_API_KEY',
    base: 'https://api.anthropic.com/v1',
    path: '/messages',
    modelEnv: 'ANTHROPIC_MODEL',
    model: 'claude-3-5-haiku-latest'
  },
  ollama: {
    env: 'OLLAMA_HOST',
    base: '',
    path: '/api/chat',
    modelEnv: 'OLLAMA_MODEL',
    model: 'llama3.1'
  }
};

function providerAvailability() {
  return {
    providers: {
      openai: Boolean(String(process.env.OPENAI_API_KEY || '').trim()),
      anthropic: Boolean(String(process.env.ANTHROPIC_API_KEY || '').trim()),
      ollama: Boolean(String(process.env.OLLAMA_HOST || '').trim())
    },
    heuristic: true
  };
}

const FORBIDDEN_PROVIDER_KEY = /(?:api[-_]?key|^key$|token|secret)/i;

function hasForbiddenProviderKey(value, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 4) return false;
  for (const [key, nested] of Object.entries(value)) {
    if (FORBIDDEN_PROVIDER_KEY.test(key)) return true;
    if (hasForbiddenProviderKey(nested, depth + 1)) return true;
  }
  return false;
}

// Full Audit accepts only document text and no client options, so any
// key/token/secret/credential-like field name anywhere in the body is rejected.
const FULL_AUDIT_FORBIDDEN_FIELD = /(?:api[-_]?key|key|token|secret|credential|password|authorization)/i;

function hasForbiddenFullAuditField(value, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 6) return false;
  for (const [key, nested] of Object.entries(value)) {
    if (FULL_AUDIT_FORBIDDEN_FIELD.test(key)) return true;
    if (hasForbiddenFullAuditField(nested, depth + 1)) return true;
  }
  return false;
}

function parseProviderUrl(raw, { allowLocalHttp = false } = {}) {
  let url;
  try {
    url = new URL(String(raw || '').trim());
  } catch {
    return null;
  }
  if (url.protocol === 'https:') return url;
  const localHosts = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
  if (url.protocol === 'http:' && allowLocalHttp && localHosts.has(url.hostname)) return url;
  return null;
}

function providerEndpoint(providerId, base) {
  const spec = PROVIDER_DEFAULTS[providerId];
  const trimmed = String(base || '').replace(/\/+$/, '');
  if (providerId !== 'ollama' && trimmed.endsWith(spec.path)) return trimmed;
  if (providerId === 'ollama' && trimmed.endsWith(spec.path)) return trimmed;
  return `${trimmed}${spec.path}`;
}

/**
 * Resolve external provider configuration. API keys are ONLY read from
 * server-side environment variables — never from the request body.
 */
function resolveProvider(providerConfig) {
  if (!providerConfig || typeof providerConfig !== 'object' || Array.isArray(providerConfig)) {
    return { error: 'mode "external" requires providerConfig with a providerId.', status: 400 };
  }
  const providerId = String(providerConfig.providerId || '').trim().toLowerCase();
  const spec = PROVIDER_DEFAULTS[providerId];
  if (!spec) {
    return { error: 'Unsupported external provider. Use "openai", "anthropic", or "ollama".', status: 400 };
  }

  const envValue = String(process.env[spec.env] || '').trim();
  if (!envValue) {
    const message =
      providerId === 'ollama'
        ? 'External mode requires server-side configuration. Set OLLAMA_HOST to enable the ollama provider. Falling back to heuristic is recommended.'
        : 'External mode requires server-side API key configuration. Set OPENAI_API_KEY or ANTHROPIC_API_KEY env var. Falling back to heuristic is recommended.';
    return { error: message, status: 400 };
  }

  if (providerId === 'ollama') {
    const host = parseProviderUrl(providerConfig.baseUrl || envValue, { allowLocalHttp: true });
    if (!host) {
      return { error: 'OLLAMA_HOST / providerConfig.baseUrl must be HTTPS or a localhost HTTP URL.', status: 400 };
    }
    return {
      providerId,
      apiKey: null,
      endpoint: providerEndpoint('ollama', host.toString()),
      model: String(process.env.OLLAMA_MODEL || spec.model).trim() || spec.model
    };
  }

  const base = providerConfig.baseUrl ? String(providerConfig.baseUrl).trim() : spec.base;
  const parsedBase = parseProviderUrl(base, { allowLocalHttp: false });
  if (!parsedBase) {
    return { error: 'providerConfig.baseUrl must be an HTTPS URL.', status: 400 };
  }
  return {
    providerId,
    apiKey: envValue,
    endpoint: providerEndpoint(providerId, parsedBase.toString()),
    model: String(process.env[spec.modelEnv] || spec.model).trim() || spec.model
  };
}

function buildExternalPrompt({ template, redactedLegalText }) {
  return [
    'Compare the contract against the reference language. For each deviation, produce a flag with severity (minor/major), which party bears the impact (fighter/promoter/mutual), clause reference, contract excerpt, reference excerpt, summary. Do not produce legal advice. Do not recommend specific legal action. Output JSON only, capped at 20 flags.',
    '',
    `Reference category: ${template?.category || template?.id || 'none'}`,
    `Reference language: ${template?.reference_language || ''}`,
    '',
    'Return a JSON object with this shape:',
    '{"flags":[{"id":"string","severity":"minor|major","party_impact":"fighter|promoter|mutual","clause_ref":"string","contract_excerpt":"string","reference_excerpt":"string","summary":"string","asymmetry_flag":true,"escalation_recommended":true}],"redline_draft":"string|null"}',
    '',
    'Redacted contract text to compare:',
    redactedLegalText
  ].join('\n');
}

async function callExternalProvider(provider, prompt) {
  const system =
    'You compare contract language against reference language. You do not give legal advice. Output JSON only.';
  let headers;
  let body;

  if (provider.providerId === 'openai') {
    headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${provider.apiKey}` };
    body = {
      model: provider.model,
      temperature: 0,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: prompt }
      ]
    };
  } else if (provider.providerId === 'anthropic') {
    headers = {
      'Content-Type': 'application/json',
      'x-api-key': provider.apiKey,
      'anthropic-version': '2023-06-01'
    };
    body = {
      model: provider.model,
      max_tokens: 4096,
      temperature: 0,
      system,
      messages: [{ role: 'user', content: prompt }]
    };
  } else {
    headers = { 'Content-Type': 'application/json' };
    body = {
      model: provider.model,
      stream: false,
      format: 'json',
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: prompt }
      ]
    };
  }

  const upstream = await fetch(provider.endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000)
  });
  if (!upstream.ok) {
    await upstream.arrayBuffer().catch(() => {});
    throw new Error(`provider returned HTTP ${upstream.status}`);
  }
  const data = await upstream.json();

  let content;
  if (provider.providerId === 'openai') {
    content = data?.choices?.[0]?.message?.content;
  } else if (provider.providerId === 'anthropic') {
    content = Array.isArray(data?.content)
      ? data.content.map((part) => (typeof part?.text === 'string' ? part.text : '')).join('')
      : null;
  } else {
    content = data?.message?.content;
  }
  if (typeof content !== 'string' || !content.trim()) {
    throw new Error('provider returned empty content');
  }
  return content;
}

function parseExternalJson(content) {
  let text = String(content || '').trim();
  const fenced = text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenced) text = fenced[1].trim();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('provider returned malformed JSON');
  }
}

function safeExternalErrorReason(err) {
  if (err?.name === 'TimeoutError' || err?.name === 'AbortError') return 'provider request timed out';
  const message = String(err?.message || '');
  if (/timed out|timeout|abort/i.test(message)) return 'provider request timed out';
  if (/malformed JSON/i.test(message)) return 'provider returned malformed JSON';
  if (/empty content/i.test(message)) return 'provider returned empty content';
  const status = message.match(/HTTP \d+/);
  if (status) return `provider ${status[0].toLowerCase()}`;
  if (/validation/i.test(message)) return 'provider response failed validation';
  return 'provider request failed';
}

/**
 * Run one external comparison with PII redaction. Returns `{ report }` or
 * `{ fallback: safeReason }`. The token map stays in local variables only.
 */
async function runExternalReview({ provider, template, referenceId, referenceVersion, legalText }) {
  let redacted;
  try {
    redacted = redactPii(legalText);
  } catch {
    return { fallback: 'PII redaction failed' };
  }

  const prompt = buildExternalPrompt({ template, redactedLegalText: redacted.redactedText });
  let content;
  try {
    content = await callExternalProvider(provider, prompt);
  } catch (err) {
    return { fallback: safeExternalErrorReason(err) };
  }

  let parsed;
  try {
    parsed = parseExternalJson(content);
  } catch (err) {
    return { fallback: safeExternalErrorReason(err) };
  }

  const detokenized = detokenizePii(parsed, redacted.tokenMap);
  const report = normalizeExternalReview(detokenized, {
    template,
    referenceId,
    referenceVersion,
    legalText
  });
  if (!report) return { fallback: 'external response failed validation' };
  return { report };
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.pdf': 'application/pdf'
};

const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; connect-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store'
};

function sendJson(res, status, payload) {
  const body = Buffer.from(JSON.stringify(payload));
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    ...SECURITY_HEADERS
  });
  res.end(body);
}

function sendText(res, status, text) {
  const body = Buffer.from(text);
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': body.length,
    ...SECURITY_HEADERS
  });
  res.end(body);
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) {
      throw Object.assign(new Error('Request body is too large'), { status: 413 });
    }
    chunks.push(chunk);
  }
  if (!chunks.length) throw Object.assign(new Error('Empty request body'), { status: 400 });
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw Object.assign(new Error('Request body is not valid JSON'), { status: 400 });
  }
}

function readBodyLimited(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let settled = false;

    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > maxBytes) {
      reject(Object.assign(new Error('Request body is too large'), { status: 413 }));
      return;
    }

    req.on('data', (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > maxBytes) {
        settled = true;
        req.pause();
        reject(Object.assign(new Error('Request body is too large'), { status: 413 }));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

const cleanPilotField = (value, maxLength) =>
  String(value ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLength);

function buildPilotFeedbackSummary(body) {
  const fields = {
    role: cleanPilotField(body.role, 80),
    nameOrg: cleanPilotField(body.nameOrg, 120),
    contact: cleanPilotField(body.contact, 120),
    plannedBouts: cleanPilotField(body.plannedBouts, 40),
    mostUseful: cleanPilotField(body.mostUseful, 300),
    missingClause: cleanPilotField(body.missingClause, 400),
    pdfFit: cleanPilotField(body.pdfFit, 300),
    coldVerify: cleanPilotField(body.coldVerify, 300),
    biggestFriction: cleanPilotField(body.biggestFriction, 500),
    presetVersion: cleanPilotField(body.presetVersion, 32) || 'mma-v1'
  };
  const timestamp = new Date().toISOString();
  const payload = { ...fields, agreed: true, timestamp };
  const summaryText = [
    'PTL MMA Pilot Study Feedback',
    `Timestamp: ${timestamp}`,
    `Preset version: ${fields.presetVersion}`,
    `Role: ${fields.role}`,
    `Name / Organization: ${fields.nameOrg || '—'}`,
    `Preferred Contact: ${fields.contact}`,
    `Planned bouts / cards: ${fields.plannedBouts || '—'}`,
    `Most useful field: ${fields.mostUseful || '—'}`,
    `Missing bout term / clause: ${fields.missingClause || '—'}`,
    `Printable PDF fit: ${fields.pdfFit || '—'}`,
    `Cold verify .json + .ots: ${fields.coldVerify || '—'}`,
    `Biggest friction / improvement: ${fields.biggestFriction || '—'}`
  ].join('\n');
  return { summaryText, payload };
}

function safeJoin(pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;
  const rel = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
  const full = path.resolve(PUBLIC_DIR, rel);
  if (full !== PUBLIC_DIR && !full.startsWith(PUBLIC_DIR + path.sep)) return null;
  return full;
}

// Browser-importable SATR modules live outside public/ and are exposed
// read-only at /modules/satr/* (no directory listing, no traversal).
function safeJoinSatr(pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes('\0') || !decoded.startsWith('/modules/satr/')) return null;
  const rel = decoded.slice('/modules/satr/'.length);
  const full = path.resolve(SATR_MODULES_DIR, rel);
  if (full !== SATR_MODULES_DIR && !full.startsWith(SATR_MODULES_DIR + path.sep)) return null;
  return full;
}

// Static page routes: `/` is the marketing landing page and the app lives at
// `/app` (all API routes and static assets stay at their existing paths).
const STATIC_PAGE_ROUTES = {
  '/': '/landing.html',
  '/landing.html': '/landing.html',
  '/app': '/index.html',
  '/app/': '/index.html',
  '/reference-contract': '/reference-contract.html',
  '/reference-contract/': '/reference-contract.html',
  '/reference-contract.html': '/reference-contract.html'
};

async function serveStatic(req, res, pathname) {
  // Old `/landing` bookmarks redirect to the landing page at `/`.
  if (pathname === '/landing' || pathname === '/landing/') {
    res.writeHead(301, { Location: '/', ...SECURITY_HEADERS });
    res.end();
    return;
  }
  const target = STATIC_PAGE_ROUTES[pathname] || pathname;
  const full = target.startsWith('/modules/satr/') ? safeJoinSatr(target) : safeJoin(target);
  if (!full) return sendText(res, 403, 'Forbidden');

  try {
    let file = full;
    const info = await stat(file);
    if (info.isDirectory()) file = path.join(file, 'index.html');
    const data = await readFile(file);
    const ext = path.extname(file).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': data.length,
      ...SECURITY_HEADERS
    });
    if (req.method === 'HEAD') res.end();
    else res.end(data);
  } catch {
    sendText(res, 404, 'Not found');
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

    if (req.method === 'POST' && url.pathname === '/api/ots/stamp') {
      const body = await readJson(req);
      const result = await stampDigest(body.digest);
      return sendJson(res, 200, result);
    }

    if (req.method === 'POST' && url.pathname === '/api/ots/verify') {
      const body = await readJson(req);
      if (!body.digest || !body.ots) {
        return sendJson(res, 400, { error: 'Both "digest" and "ots" are required' });
      }
      const result = await verifyOts(body.digest, body.ots);
      return sendJson(res, 200, result);
    }

    if (req.method === 'POST' && url.pathname === '/api/escrow/validate') {
      const body = await readJson(req);
      const amountError = validateEscrowAmount(body?.amount_usdt);
      if (amountError) {
        return sendJson(res, 400, { error: amountError, max_usdt: MAX_ESCROW_USDT });
      }
      if (body?.escrow !== undefined) {
        const recordError = validateEscrowRecord(body.escrow, body.contract_digest);
        if (recordError) {
          return sendJson(res, 400, { error: recordError, max_usdt: MAX_ESCROW_USDT });
        }
      }
      return sendJson(res, 200, {
        ok: true,
        amount_usdt: normalizeEscrowAmount(body.amount_usdt),
        max_usdt: MAX_ESCROW_USDT,
        threshold: '2 of 3'
      });
    }

    if (req.method === 'POST' && url.pathname === '/api/pilot-feedback') {
      let raw;
      try {
        raw = await readBodyLimited(req, MAX_BYTES);
      } catch (err) {
        if (err?.status === 413) {
          req.pause();
          res.once('finish', () => req.destroy());
          return sendJson(res, 413, { ok: false, error: 'Request body too large' });
        }
        return sendJson(res, 500, { ok: false, error: 'Invalid request or webhook error' });
      }

      try {
        const body = JSON.parse(raw);
        const isObject = body && typeof body === 'object' && !Array.isArray(body);
        const agreed = isObject ? body.agreed : undefined;
        const role = isObject ? cleanPilotField(body.role, 80) : '';
        const contact = isObject ? cleanPilotField(body.contact, 120) : '';
        if (agreed !== true || !role || !contact) {
          return sendJson(res, 400, {
            ok: false,
            error: 'Missing required fields: agreed, role, contact'
          });
        }

        const webhookUrl = String(process.env.PILOT_WEBHOOK_URL || '').trim();
        if (!webhookUrl) {
          return sendJson(res, 200, {
            ok: true,
            forwarded: false,
            reason: 'PILOT_WEBHOOK_URL not set'
          });
        }

        const { summaryText, payload } = buildPilotFeedbackSummary(body);
        const upstreamRes = await fetch(webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ content: summaryText, text: summaryText, payload }),
          signal: AbortSignal.timeout(8000)
        });
        await upstreamRes.arrayBuffer().catch(() => {});
        return sendJson(res, 200, {
          ok: true,
          forwarded: upstreamRes.ok,
          status: upstreamRes.status
        });
      } catch {
        return sendJson(res, 500, {
          ok: false,
          error: 'Invalid request or webhook error'
        });
      }
    }

    if (req.method === 'POST' && url.pathname === '/api/ipfs/pin') {
      const bundle = await readJson(req);
      const result = await pinBundle(bundle, { jwt: process.env.PINATA_JWT, mockStore: mockPins });
      return sendJson(res, 200, result);
    }

    if (req.method === 'GET' && url.pathname === '/api/ipfs/fetch') {
      const result = await fetchBundleFromIpfs(url.searchParams.get('cid') || '', { mockStore: mockPins });
      if (!result.ok) return sendJson(res, result.status, { error: result.error });
      return sendJson(res, 200, {
        cid: result.cid,
        mock: result.mock,
        gateway_url: result.gateway_url,
        source: result.source,
        bundle: result.bundle
      });
    }

    if (req.method === 'GET' && url.pathname === '/api/health') {
      return sendJson(res, 200, providerAvailability());
    }

    // Full Audit is a default-disabled scaffold: the route does not exist
    // unless the server explicitly opts in with FULL_AUDIT_ENABLED=true.
    if (url.pathname === '/api/full-audit') {
      if (process.env.FULL_AUDIT_ENABLED !== 'true') {
        return sendJson(res, 404, {
          enabled: false,
          error: 'Full Audit is disabled by default. Set FULL_AUDIT_ENABLED=true on the server to enable it.'
        });
      }
      if (req.method !== 'POST') {
        return sendJson(res, 405, { error: 'Method not allowed' });
      }
      const body = await readJson(req);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return sendJson(res, 400, { error: 'Request body must be a JSON object.' });
      }
      // Keys are env-only: reject key-like fields anywhere in the request body.
      if (hasForbiddenProviderKey(body) || hasForbiddenFullAuditField(body)) {
        return sendJson(res, 400, {
          error: 'API keys must be configured via server environment variables, not passed in requests.'
        });
      }
      if (!Array.isArray(body.documents)) {
        return sendJson(res, 400, { error: 'documents must be an array of documents.' });
      }
      // runFullAudit enforces the document-count (12), per-document (200 KB),
      // and total (1 MB) limits and uses the server-loaded reference library.
      const library = await loadLegalTemplates();
      const report = await runFullAudit({ documents: body.documents, options: { library } });
      return sendJson(res, 200, report);
    }

    if (req.method === 'POST' && url.pathname === '/api/legal-review') {
      const started = Date.now();
      const body = await readJson(req);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return sendJson(res, 400, { error: 'Request body must be a JSON object.' });
      }

      // Keys are env-only: reject key-like fields in providerConfig before anything else.
      if (body.providerConfig !== undefined && hasForbiddenProviderKey(body.providerConfig)) {
        return sendJson(res, 400, {
          error: 'API keys must be configured via server environment variables, not passed in requests.'
        });
      }

      const baselineTerms = body.baselineTerms;
      const legalText = body.legalText;
      const baselineHash = typeof body.baselineHash === 'string' ? body.baselineHash.trim().toLowerCase() : '';
      if (typeof baselineTerms !== 'string' || typeof legalText !== 'string' || !baselineHash) {
        return sendJson(res, 400, { error: 'baselineTerms, baselineHash and legalText are required.' });
      }
      if (!/^[0-9a-f]{64}$/.test(baselineHash)) {
        return sendJson(res, 400, { error: 'baselineHash must be a 64-character SHA-256 hex digest.' });
      }
      if (Buffer.byteLength(baselineTerms, 'utf8') > MAX_BASELINE_BYTES) {
        return sendJson(res, 413, {
          error: `baselineTerms exceeds the ${MAX_BASELINE_BYTES}-byte limit.`
        });
      }
      if (Buffer.byteLength(legalText, 'utf8') > MAX_LEGAL_TEXT_BYTES) {
        return sendJson(res, 413, {
          error: `legalText exceeds the ${MAX_LEGAL_TEXT_BYTES}-byte limit.`
        });
      }

      const rawMode = body.mode === undefined || body.mode === null ? '' : String(body.mode).trim().toLowerCase();
      const mode = rawMode === '' ? 'heuristic' : rawMode;
      if (!LEGAL_REVIEW_MODES.includes(mode)) {
        return sendJson(res, 400, { error: 'mode must be "heuristic" or "external".' });
      }

      const library = await loadLegalTemplates();
      const referenceVersion = library?.version || REFERENCE_VERSION;
      const referenceId =
        body.referenceId === undefined || body.referenceId === null || body.referenceId === ''
          ? null
          : String(body.referenceId).trim();
      let template = null;
      if (referenceId) {
        template = findReferenceTemplate(library, referenceId);
        if (!template) {
          return sendJson(res, 400, { error: `Unknown referenceId "${referenceId}".` });
        }
      }

      const baseOptions = { baselineTerms, legalText, template, referenceId, referenceVersion };

      if (mode === 'heuristic') {
        const { review_report, report_hash } = await runLegalReview(baseOptions);
        return sendJson(res, 200, {
          mode: 'heuristic',
          review_report,
          report_hash,
          timing_ms: Date.now() - started
        });
      }

      // External mode: env-configured provider only.
      const provider = resolveProvider(body.providerConfig);
      if (provider.error) {
        return sendJson(res, provider.status, { error: provider.error });
      }

      // Flag-only categories have no reference language to send externally.
      if (!template || isFlagOnlyTemplate(template)) {
        const { review_report, report_hash } = await runLegalReview(baseOptions);
        return sendJson(res, 200, {
          mode: 'heuristic',
          warning:
            'Selected category has no reference language to compare externally; returned the deterministic flag-only response.',
          review_report,
          report_hash,
          timing_ms: Date.now() - started
        });
      }

      const external = await runExternalReview({
        provider,
        template,
        referenceId,
        referenceVersion,
        legalText
      });

      if (external.report) {
        const report_hash = await hashReviewReport(external.report);
        return sendJson(res, 200, {
          mode: 'external',
          review_report: external.report,
          report_hash,
          timing_ms: Date.now() - started
        });
      }

      const reason = external.fallback || 'external provider unavailable';
      // Log only a safe reason: never providerConfig, headers, keys, or token maps.
      console.warn(`[legal-review] External mode fell back to heuristic: ${reason}`);
      const { review_report, report_hash } = await runLegalReview(baseOptions);
      return sendJson(res, 200, {
        mode: 'heuristic',
        warning: `External mode unavailable (${reason}); fell back to deterministic heuristic mode.`,
        review_report,
        report_hash,
        timing_ms: Date.now() - started
      });
    }

    if (req.method === 'GET' || req.method === 'HEAD') {
      return await serveStatic(req, res, url.pathname);
    }

    sendJson(res, 405, { error: 'Method not allowed' });
  } catch (err) {
    if (!res.headersSent) {
      sendJson(res, err?.status || 500, { error: err?.message || 'Internal server error' });
    } else {
      res.end();
    }
  }
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`Port ${PORT} is already in use. Start with: PORT=8788 npm start`);
    process.exit(1);
  }
  throw err;
});

server.listen(PORT, HOST, () => {
  console.log(`Portable Trust Ledger running at http://${HOST}:${PORT}`);
  console.log(
    process.env.PINATA_JWT?.trim()
      ? 'IPFS pinning: Pinata (PINATA_JWT is set); offline/API errors fall back to local mock CIDs.'
      : 'IPFS pinning: local mock CIDs (PINATA_JWT is not set).'
  );
  console.log(
    process.env.PILOT_WEBHOOK_URL?.trim()
      ? 'Pilot study webhook: configured (submissions are also forwarded server-side).'
      : 'Pilot study webhook: not configured (submissions stay copy/email only).'
  );
  const providers = providerAvailability().providers;
  console.log(
    `Legal review external providers: openai=${providers.openai ? 'configured' : 'off'}, anthropic=${providers.anthropic ? 'configured' : 'off'}, ollama=${providers.ollama ? 'configured' : 'off'} (heuristic always available).`
  );
  console.log(
    process.env.FULL_AUDIT_ENABLED === 'true'
      ? 'Full Audit: enabled (FULL_AUDIT_ENABLED=true); POST /api/full-audit is available.'
      : 'Full Audit: disabled by default (set FULL_AUDIT_ENABLED=true to enable POST /api/full-audit).'
  );
  console.log('Press Ctrl+C to stop.');
});
