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

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(ROOT, 'public');
const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 8787);
const MAX_BODY = 2 * 1024 * 1024;

// Mock IPFS pins live in memory only and are cleared on restart.
const mockPins = createMockStore();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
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

async function serveStatic(req, res, pathname) {
  const full = safeJoin(pathname);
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
  console.log('Press Ctrl+C to stop.');
});
