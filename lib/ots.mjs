import { createHash } from 'node:crypto';

export const OTS_MAGIC = Buffer.from(
  '004f70656e54696d657374616d7073000050726f6f6600bf89e2e884e89294',
  'hex'
);

const MAX_TIMESTAMP_BYTES = 10_000;
const MAX_DEPTH = 256;

export const CALENDARS = [
  'https://a.pool.opentimestamps.org',
  'https://b.pool.opentimestamps.org',
  'https://a.pool.eternitywall.com',
  'https://ots.btc.catallaxy.com'
];

class Reader {
  constructor(buf) {
    this.buf = buf;
    this.pos = 0;
  }

  byte() {
    if (this.pos >= this.buf.length) throw new Error('Unexpected end of .ots data');
    return this.buf[this.pos++];
  }

  bytes(n) {
    if (this.pos + n > this.buf.length) throw new Error('Unexpected end of .ots data');
    const out = this.buf.subarray(this.pos, this.pos + n);
    this.pos += n;
    return out;
  }

  varuint() {
    let value = 0;
    let shift = 0;
    let byte;
    do {
      byte = this.byte();
      value += (byte & 0x7f) * 2 ** shift;
      shift += 7;
      if (shift > 49) throw new Error('Varint is too large');
    } while (byte & 0x80);
    return value;
  }

  eof() {
    return this.pos === this.buf.length;
  }
}

function parseOp(reader, tag) {
  switch (tag) {
    case 0x02:
      return { name: 'sha1' };
    case 0x03:
      return { name: 'ripemd160' };
    case 0x08:
      return { name: 'sha256' };
    case 0x67:
      return { name: 'keccak256' };
    case 0xf0:
      return { name: 'append', data: Buffer.from(reader.bytes(reader.varuint())) };
    case 0xf1:
      return { name: 'prepend', data: Buffer.from(reader.bytes(reader.varuint())) };
    case 0xf2:
      return { name: 'reverse' };
    case 0xf3:
      return { name: 'hexlify' };
    default:
      throw new Error(`Unsupported OpenTimestamps operation 0x${tag.toString(16)}`);
  }
}

function applyOp(op, msg) {
  switch (op.name) {
    case 'sha256':
      return createHash('sha256').update(msg).digest();
    case 'sha1':
      return createHash('sha1').update(msg).digest();
    case 'ripemd160':
      try {
        return createHash('ripemd160').update(msg).digest();
      } catch {
        throw new Error('RIPEMD160 is not available in this Node build');
      }
    case 'keccak256':
      throw new Error('KECCAK256 proofs are not supported by this demo');
    case 'append':
      return Buffer.concat([msg, op.data]);
    case 'prepend':
      return Buffer.concat([op.data, msg]);
    case 'hexlify':
      return Buffer.from(msg.toString('hex'), 'ascii');
    case 'reverse':
      return Buffer.from(msg).reverse();
    default:
      throw new Error('Unknown OpenTimestamps operation');
  }
}

// 8-byte attestation tags used by the current OpenTimestamps format.
const ATTESTATION_TAGS = {
  '83dfe30d2ef90c8e': 'pending',
  '0588960d73d71901': 'bitcoin',
  '06869a0d73d71b45': 'litecoin',
  '30fe8087b5c7ead7': 'ethereum'
};

/**
 * A 0x00 byte in the timestamp stream introduces an attestation:
 *   8-byte tag, varbytes payload.
 * For pending attestations the payload is itself a varbytes URI; for block
 * height attestations the payload is a varuint height.
 */
function parseAttestation(reader, msg) {
  const tag = Buffer.from(reader.bytes(8)).toString('hex');
  const payloadLength = reader.varuint();
  if (payloadLength > 8192) throw new Error('Attestation payload is too large');
  const payload = Buffer.from(reader.bytes(payloadLength));
  const kind = ATTESTATION_TAGS[tag];

  if (kind === 'pending') {
    const inner = new Reader(payload);
    const uriLength = inner.varuint();
    if (uriLength > 1000) throw new Error('Pending attestation URI is too long');
    const uri = inner.bytes(uriLength).toString('utf8');
    if (!inner.eof()) throw new Error('Trailing bytes in pending attestation');
    if (!/^[A-Za-z0-9\-._/:]+$/.test(uri)) throw new Error('Invalid calendar URI in proof');
    return { kind, calendar: uri, message: msg.toString('hex') };
  }

  if (kind === 'bitcoin' || kind === 'litecoin' || kind === 'ethereum') {
    const inner = new Reader(payload);
    const height = inner.varuint();
    if (!inner.eof()) throw new Error('Trailing bytes in block height attestation');
    return { kind, height, message: msg.toString('hex') };
  }

  return {
    kind: 'unknown',
    tag,
    payload: payload.toString('hex'),
    message: msg.toString('hex')
  };
}

function parseTimestamp(reader, msg, out, depth = 0) {
  if (depth > MAX_DEPTH) throw new Error('Timestamp tree is too deep');
  let tag = reader.byte();
  while (tag === 0xff) {
    parseNode(reader, reader.byte(), msg, out, depth);
    tag = reader.byte();
  }
  parseNode(reader, tag, msg, out, depth);
}

function parseNode(reader, tag, msg, out, depth) {
  if (tag === 0x00) {
    out.push(parseAttestation(reader, msg));
    return;
  }
  const op = parseOp(reader, tag);
  parseTimestamp(reader, applyOp(op, msg), out, depth + 1);
}

/**
 * Parse a detached OpenTimestamps proof (.ots).
 * Returns the SHA-256 file digest and every attestation in the proof tree.
 */
export function parseOts(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  if (buf.length < OTS_MAGIC.length + 2) {
    throw new Error('File is too short to be an OpenTimestamps proof');
  }
  if (!buf.subarray(0, OTS_MAGIC.length).equals(OTS_MAGIC)) {
    throw new Error('Not an OpenTimestamps proof (bad magic bytes)');
  }

  const reader = new Reader(buf.subarray(OTS_MAGIC.length));
  const version = reader.byte();
  if (version !== 1) throw new Error(`Unsupported .ots version ${version}`);

  const hashOp = reader.byte();
  if (hashOp !== 0x08) throw new Error('Only SHA-256 .ots proofs are supported');

  const digest = Buffer.from(reader.bytes(32));
  const attestations = [];
  parseTimestamp(reader, digest, attestations);

  if (!reader.eof()) throw new Error('Trailing data after timestamp');
  if (!attestations.length) throw new Error('Proof contains no attestations');

  return { version, digest, attestations };
}

/**
 * Wrap the bare timestamp returned by a calendar into a complete .ots file.
 */
export function buildOts(digest, timestampBytes) {
  if (!Buffer.isBuffer(digest) || digest.length !== 32) {
    throw new Error('A SHA-256 digest must be 32 bytes');
  }
  return Buffer.concat([OTS_MAGIC, Buffer.from([1, 0x08]), digest, timestampBytes]);
}

async function fetchText(url, timeoutMs) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'PortableTrustLedger/1.0 (+local demo)' },
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} from block explorer`);
  return (await res.text()).trim();
}

async function fetchBitcoinBlock(height) {
  const hash = await fetchText(`https://mempool.space/api/block-height/${height}`, 10_000);
  if (!/^[0-9a-f]{64}$/i.test(hash)) throw new Error('Unexpected block hash from explorer');

  const headerHex = await fetchText(`https://mempool.space/api/block/${hash}/header`, 10_000);
  if (!/^[0-9a-f]{160}$/i.test(headerHex)) throw new Error('Unexpected block header from explorer');

  const header = Buffer.from(headerHex, 'hex');

  // A block hash is the reversed double-SHA256 of its 80-byte header.
  const headerHash = createHash('sha256')
    .update(createHash('sha256').update(header).digest())
    .digest()
    .reverse()
    .toString('hex');
  if (headerHash !== hash.toLowerCase()) {
    throw new Error('Block header does not match the explorer block hash');
  }

  return {
    hash,
    merkleRoot: header.subarray(36, 68),
    time: new Date(header.readUInt32LE(68) * 1000).toISOString()
  };
}

/**
 * Submit a 32-byte SHA-256 digest to the public OpenTimestamps calendars.
 * Resolves with a real .ots proof if at least one calendar accepts it.
 */
export async function stampDigest(digestHex) {
  const hex = String(digestHex || '').trim();
  if (!/^[0-9a-f]{64}$/i.test(hex)) throw new Error('digest must be 64 hex characters');
  const digest = Buffer.from(hex, 'hex');

  const attempts = [];

  const results = await Promise.allSettled(
    CALENDARS.map(async (calendar) => {
      const started = Date.now();
      try {
        const res = await fetch(`${calendar}/digest`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Accept: 'application/vnd.opentimestamps.v1',
            'User-Agent': 'PortableTrustLedger/1.0 (+local demo)'
          },
          body: digest,
          signal: AbortSignal.timeout(8000),
          redirect: 'error'
        });

        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const timestamp = Buffer.from(await res.arrayBuffer());
        if (!timestamp.length) throw new Error('Empty calendar response');
        if (timestamp.length > MAX_TIMESTAMP_BYTES) throw new Error('Calendar response too large');

        // Reject anything that is not a valid timestamp before handing it to the browser.
        const probe = new Reader(timestamp);
        const found = [];
        parseTimestamp(probe, digest, found);
        if (!probe.eof()) throw new Error('Trailing bytes in calendar response');
        if (!found.length) throw new Error('Calendar response has no attestations');

        attempts.push({ calendar, ok: true, ms: Date.now() - started });
        return { calendar, timestamp, ms: Date.now() - started };
      } catch (err) {
        attempts.push({
          calendar,
          ok: false,
          ms: Date.now() - started,
          error: err?.message || String(err)
        });
        throw err;
      }
    })
  );

  attempts.sort((a, b) => CALENDARS.indexOf(a.calendar) - CALENDARS.indexOf(b.calendar));

  const success = results.find((result) => result.status === 'fulfilled');
  if (!success) return { status: 'unavailable', attempts };

  return {
    status: 'stamped',
    calendar: success.value.calendar,
    ms: success.value.ms,
    ots_base64: buildOts(digest, success.value.timestamp).toString('base64'),
    attempts
  };
}

/**
 * Check that a proof commits to the bundle digest and, for Bitcoin
 * attestations, that the attested merkle root matches the block header.
 */
export async function verifyOts(digestHex, otsBase64) {
  const expected = Buffer.from(String(digestHex || '').trim(), 'hex');
  if (expected.length !== 32) {
    return { status: 'invalid', error: 'Bundle digest must be 32 bytes of hex', attestations: [] };
  }

  let parsed;
  try {
    parsed = parseOts(Buffer.from(String(otsBase64 || ''), 'base64'));
  } catch (err) {
    return {
      status: 'invalid',
      error: `Could not parse .ots proof: ${err.message}`,
      attestations: []
    };
  }

  if (!parsed.digest.equals(expected)) {
    return {
      status: 'invalid',
      digest_match: false,
      error: 'The proof does not commit to this bundle digest',
      attestations: []
    };
  }

  const attestations = [];
  let verified = false;
  let mismatch = false;
  let sawBitcoin = false;

  for (const attestation of parsed.attestations) {
    if (attestation.kind === 'pending') {
      attestations.push({
        kind: 'pending',
        calendar: attestation.calendar,
        message: attestation.message
      });
      continue;
    }

    if (attestation.kind === 'bitcoin') {
      sawBitcoin = true;
      try {
        const block = await fetchBitcoinBlock(attestation.height);
        const matches = block.merkleRoot.equals(Buffer.from(attestation.message, 'hex'));
        attestations.push({
          kind: 'bitcoin',
          height: attestation.height,
          blockHash: block.hash,
          blockTime: block.time,
          merkleRoot: block.merkleRoot.toString('hex'),
          matches
        });
        if (matches) verified = true;
        else mismatch = true;
      } catch (err) {
        attestations.push({
          kind: 'bitcoin',
          height: attestation.height,
          error: err?.message || String(err)
        });
      }
      continue;
    }

    attestations.push({
      kind: attestation.kind,
      note: 'This attestation type is not checked by the demo'
    });
  }

  let status;
  if (verified) status = 'verified';
  else if (mismatch) status = 'invalid';
  else if (sawBitcoin) status = 'pending';
  else if (attestations.some((a) => a.kind === 'pending')) status = 'pending';
  else status = 'invalid';

  return { status, digest_match: true, attestations };
}
