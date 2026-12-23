# Portable Trust Ledger

A minimal, local-first demo of a sovereign contract and review ledger. The default **Simple Contract** (Human Mode) flow asks only for both real names and the terms in plain English: it salts and hashes the names, signs the contract automatically with a one-time Ed25519 key, hashes it with SHA-256, anchors the hash with real OpenTimestamps proofs, and gives you a shareable **Public Proof Bundle** plus a secret **My Private Receipt**. An optional **USDT Multi-Sig Escrow (2-of-3)** simulation can be attached to a Simple Contract: it is bound to the contract SHA-256, capped at **100 USDT**, and settled by simulated local Ed25519 sign-offs with a downloadable **Escrow Settlement Receipt**. A **Review & Verify** tab checks receipts, shows escrow details, proves a salted hash belongs to you, and lets you chain signed review / status notes. Raw signed bundles can still be created, published to OpenTimestamps, and optionally pinned to IPFS, with no central database or account.

## Run it

Requires **Node.js 20 or newer** (tested on Node 26). There are no dependencies to install.

```sh
npm start
```

Then open **http://127.0.0.1:8787** in a current browser (Chrome/Edge 137+, Firefox 129+, or Safari 17+ for Web Crypto Ed25519).

To use another port: `PORT=8788 npm start`.

To pin bundles to real IPFS through Pinata, start the server with your Pinata JWT:

```sh
PINATA_JWT="<your pinata jwt>" npm start
```

Without `PINATA_JWT` (or when Pinata is unreachable), **Pin to IPFS** falls back to a deterministic local mock CID. The startup log says which mode is active.

## What is real

- **Ed25519 key generation, signing and verification** run entirely in the browser through the Web Crypto API. Private keys never leave the page.
- **Salted name hashing** runs in the browser: each party hash is `SHA-256(real name + ":" + random 16-byte salt)`, with a fresh salt per party. Real names and salts never enter the Public Proof Bundle.
- **SHA-256 hashing** of the canonical JSON payload runs in the browser.
- **OpenTimestamps stamping** is real: the 32-byte digest is submitted to the public calendars (`a.pool.opentimestamps.org`, `b.pool.opentimestamps.org`, `a.pool.eternitywall.com`, `ots.btc.catallaxy.com`), and the returned timestamp is wrapped into a genuine detached `.ots` file.
- **OpenTimestamps verification** parses the `.ots` proof, checks that it commits to the bundle digest, and for Bitcoin attestations fetches the block header from `mempool.space`, checks that the header hashes to the block hash, and compares the attested value with the header's merkle root.
- **IPFS pinning** is real when `PINATA_JWT` is set: the signed bundle is uploaded to Pinata's `pinJSONToIPFS` API and the returned CID and gateway URL are shown. When verifying by CID, real CIDs are fetched through public IPFS gateways (`ipfs.io`, `gateway.pinata.cloud`, `dweb.link`, tried in order).
- **Escrow sign-offs** use real local Ed25519 signatures from fresh one-time keys, and the settlement receipt's SHA-256 is real and can be submitted to OpenTimestamps. The escrow itself is a **simulation**: no wallet, contract, token, or chain transaction is ever touched.

## What is demo-only

- **The active private key is stored unencrypted in `localStorage`** under `ptl.identity.v1`. Anyone with access to the browser profile can use it. Do not use this key for anything of value. Use "Forget key" to remove it.
- **One-time keys are non-extractable.** The browser generates a non-extractable Ed25519 key for a single signature and drops the only reference to it immediately afterwards. JavaScript cannot guarantee physical memory zeroization, but the key cannot be exported and is no longer reachable by the page.
- **There is no database, sync, or backup.** Bundles, receipts, and proofs are portable files you keep and share yourself.
- **Review chains are stored only in this browser.** Chained review / status notes live unencrypted in `localStorage` under `ptl.review-chains.v1`, keyed by the contract's SHA-256. Download a review JSON to move a note elsewhere; there is no automatic sync and clearing browser storage loses the local chain (the signed review files themselves remain verifiable).
- **Your Private Receipt is not encrypted.** It contains both real names and salts in plain text, because it is meant to let you prove later that a party hash is yours. Keep it secret; share the Public Proof Bundle instead. Anyone who has your name and salt can recompute your party hash.
- **Names are not secret if you type them into the terms or note.** The Public Proof Bundle omits real names and salts, but it publishes the exact terms, note, timestamp, and both party hashes. Do not write the names into the terms or note if you want them hidden.
- **Fresh proofs are usually `pending`.** A calendar returns a real proof immediately, but the hash is only anchored in Bitcoin after the calendar batches it (normally minutes to hours). This demo does not upgrade pending proofs; Verify reports what the proof contains.
- **Proof verification supports SHA-256 `.ots` files** and checks Bitcoin attestations. Pending, Bitcoin, Litecoin, Ethereum, and unknown attestations are parsed; only Bitcoin is checked against a block header. RIPEMD160/KECCAK256 operations are not supported.
- **Mock IPFS CIDs are not on IPFS.** Without a working `PINATA_JWT`, pinning returns a deterministic `ptlmock…` CID derived from the bundle's SHA-256 and keeps the bundle in the server's **in-memory** mock store so the Verify tab can fetch it by CID. The store is bounded (200 entries) and cleared when the server restarts. Mock CIDs never resolve on public gateways and are labelled **MOCK** everywhere.
- **Any bundle pinned to IPFS is public.** Pinning uploads the full signed bundle (statement included, never a private key) to a third-party pinning service, and anyone with the CID can fetch it. Do not pin confidential statements unless you accept that.
- **The USDT escrow is a mock simulation (`SIMULATION · No real funds`).** It never connects to a wallet, asks for a seed phrase or private key, checks balances, or sends USDT. Networks (`Polygon`, `Arbitrum`, `Ethereum`, `Tron`) and addresses are display-only strings; no address checksum or chain-specific validation is done. Status changes (`AWAITING_DEPOSIT` → `FUNDED` → `RELEASED`/`REFUNDED`) are stored only in the bundle's `escrow` section (and the in-page receipt) — download the updated Public Proof Bundle to keep them. Nothing is settled on-chain or enforceable; always verify on-chain before sending real USDT.
- **Fees, revocation, disputes, and key rotation are out of scope.**

## Using the tabs

The tab bar starts with three everyday tabs and puts the raw tools under an **Advanced** divider.

### 01 Simple Contract (Human Mode, default)

No keys to manage. Fill in **Your real name**, **Counterparty's real name**, **Contract terms** (plain text), and optionally a **Date** and **Note**, then press **Get Chain Receipt (OpenTimestamps)**. In the background the app:

1. Generates a random 16-byte salt for each party and computes `party_hash = SHA-256(real name + ":" + salt)` (64 lowercase hex chars). Real names and salts stay in the browser.
2. Builds the canonical contract record `{alg, counterparty_party_hash, creator_party_hash, note, public_key, terms, timestamp, type:"simple-contract"}`, hashes it with SHA-256 (`digest_sha256`), and signs it with a fresh non-extractable one-time Ed25519 key that is dropped immediately.
3. Submits only the 32-byte digest to the OpenTimestamps calendars. A real `.ots` proof shows **Pending · OpenTimestamps**; fresh proofs are pending until Bitcoin-anchored. If no calendar accepts the digest, or the stamping service is unreachable, the receipt is labelled **MOCK · no calendar** or **MOCK · offline** and a clearly labelled mock receipt is used instead. The signature and hash remain valid.

The receipt card shows the exact terms, the contract SHA-256, both public party hashes, the timestamp, note, signature, and OpenTimestamps status/attestations. If a **Date** is picked, it is stored as `YYYY-MM-DDT12:00:00.000Z`; otherwise the current time is used. Terms are trimmed when the receipt is created and then hashed exactly as stored.

**Preset: MMA Fight Contract.** The **Contract preset** selector switches the form from Standard contract to MMA Fight Contract. The existing name inputs are relabelled **Fighter A real name (you)** and **Fighter B real name (opponent)** and still feed the unchanged salted party-hash logic, so fighter names never enter the Public Proof Bundle or the compiled terms (the terms identify them as Party A / creator and Party B / counterparty). The preset adds structured fields for event name, fight date, location; weight class and weigh-in allowance; rounds, minutes per round, and title bout; show money, win bonus, and currency (`USD`, `USDT`, `EUR`, `GBP`); pre-fight medicals, missed weight penalty (% of show money), and cancellation / replacement clause; ruleset and jurisdiction. `compileMmaContractTerms` in `public/js/mma.js` compiles these deterministically (fixed section order, normalised whitespace, LF line endings, canonical money and percent formatting) into the read-only Contract Terms preview, and that exact text is hashed and signed. All other steps — canonical record, Ed25519 signature, SHA-256 digest, OpenTimestamps anchoring, downloads, escrow, and Review & Verify — are unchanged from the default mode.

**Optional USDT Multi-Sig Escrow (2-of-3).** Tick **Add USDT Multi-Sig Escrow (2-of-3)** to reveal **Escrow Amount (USDT)** (`min="1"`, `max="100"`, `step="0.01"`), **Network** (`Polygon`, `Arbitrum`, `Ethereum`, `Tron` — display only), **Party A Address** (depositor/payer), **Party B Address** (payee/recipient), and **Arbiter Address** (neutral third signer). Generating or timestamping is blocked with a clear message when the amount is greater than 100 USDT, zero or negative, or has more than two decimals. The UI check is backed by `POST /api/escrow/validate`, which returns HTTP 400 for amounts outside `0 < amount_usdt <= 100`. The helper text states **Pilot cap: max 100 USDT per escrow contract.**

When the contract is signed, the escrow record is embedded in the Public Proof Bundle as `escrow`, bound to the contract's `digest_sha256` via `contract_digest`. Its `escrow_id` is `SHA-256(canonicalJSON({amount_usdt, arbiter_address, contract_digest, network, party_a_address, party_b_address, threshold:"2"}))`, so changing the contract digest, amount, network, or any address gives a different escrow ID. The record and receipt card are labelled **SIMULATION · No real funds**.

After the receipt appears, the card's **USDT multi-sig escrow (2-of-3)** panel shows the amount, network, escrow ID, threshold (`2 of 3 signatures`), status chip (`AWAITING_DEPOSIT`, `FUNDED`, `RELEASED`, `REFUNDED`), the three signer slots with addresses and signature badges, and `RELEASE x/2 · REFUND x/2` counts. Pick **Signing as** (Party A, Party B, or Arbiter) and use the simulation buttons:

- **Mark Funded** — only Party A (the depositor) can sign `FUND`, moving `AWAITING_DEPOSIT` → `FUNDED`.
- **Approve Release (to Party B)** / **Approve Refund (to Party A)** — only allowed while `FUNDED`. Each signer can sign one settlement action, once, with a fresh one-time Ed25519 key over `{action, alg, contract_digest, escrow_id, public_key, role, signer_address, timestamp, type:"escrow-signoff"}`.
- One signature (`1/2`) keeps the escrow `FUNDED`. The second **different** signer for the same action reaches `2/2`, automatically switches the status to `RELEASED` or `REFUNDED`, and generates the canonical **Escrow Settlement Receipt**.
- **Timestamp settlement (OpenTimestamps)** submits the settlement `digest_sha256` to the calendars; **Download Escrow Settlement (.json + .ots)** saves the receipt with a real `.ots` proof (**Pending · OpenTimestamps**) or, when no calendar is reachable, a clearly labelled `.mock.ots.json` (**Mock receipt**). Downloading the Public Proof Bundle again includes the updated `escrow` section and settlement receipt. The JSON-only download before timestamping has `ots_status: "none"`.

Two downloads become available once stamping finishes:

- **Download Public Proof Bundle (.json + .ots)** — safe to share. It contains the format tag, both salted party hashes, the exact terms, note, timestamp, one-time public key, digest, signature, and the proof (a real `ptl-simple-<timestamp>-<digest12>.ots` file, or a `….mock.ots.json` receipt when mock). It never contains real names or salts.
- **Download My Private Receipt (.json)** — secret; keep it private. It contains the public bundle plus your real name, salt, and party hash, and the counterparty's name, salt, and party hash, so either party can later prove that a public hash is theirs.

The counterparty does not need to press anything: they receive the Public Proof Bundle (and `.ots` file) and verify or review it on their side. My Private Receipt holds both parties' real names and salts, so the creator can give the counterparty their own name + salt out of band if that party later wants to prove one of the public party hashes is theirs.

### 02 Review & Verify

Drop or paste a **Public Proof Bundle**, **My Private Receipt**, or a raw signed bundle. Files dropped together are verified immediately; pasted JSON verifies on paste, with **Verify** or `Ctrl/Cmd+Enter` as manual triggers. A `.ots` proof or mock receipt can be dropped at the same time, or dropped later; the contract or bundle that is already loaded is kept and re-checked.

To load a raw bundle from IPFS, paste its CID into **fetch from IPFS by CID** and press **Fetch & verify** (or Enter). Raw `Qm…`/`bafy…` CIDs, local `ptlmock…` CIDs, `ipfs://` URIs, and gateway links containing `/ipfs/<cid>` are accepted. Real CIDs are fetched from public gateways by the local server; mock CIDs are read from the in-memory mock store. The fetched JSON replaces the textarea and is verified immediately.

Simple Contract receipts (`ptl-simple-contract-v1` or `ptl-private-receipt-v1`) are routed to the **Review contract terms** card:

- A plain-English summary and the exact contract terms, both party hashes (labelled Party A / Party B), timestamp, note, and where the file came from. Private receipts are accepted, but real names and salts are never displayed in the review.
- **Hash check**: rebuilds the canonical simple-contract record from the file, hashes it with SHA-256, and compares with `digest_sha256`; it also verifies the Ed25519 signature. Changing the digest, terms, hashes, note, or timestamp is detected (**Hash mismatch**, **Signature invalid**, or **Invalid contract**).
- **OpenTimestamps receipt**: same proof checks as raw bundles — **Verified · Bitcoin**, **Pending · real .ots**, **Mock receipt**, **Proof invalid**, or **No proof**.
- **USDT multi-sig escrow** (shown only when the loaded bundle includes an `escrow` section): displays the USDT amount, network, escrow ID, threshold, current status chip, `RELEASE x/2 · REFUND x/2` counts, the 2-of-3 signer checklist with each role's signed action (`✓ FUND`, `✓ RELEASE`, `✓ REFUND`, or **Not signed**), and the settlement receipt (action, SHA-256, settled time, and whether an `.ots` proof or mock receipt is attached). It always carries the warning **DEMO SIMULATION — verify on-chain before sending real USDT**. If `escrow.amount_usdt` is greater than 100, a red badge reads **Exceeds 100 USDT pilot cap**, the escrow is rejected with a clear error, and the contract itself still verifies; an escrow whose `contract_digest` differs from the contract's verified SHA-256 is rejected with **Escrow is bound to a different contract digest** (or a malformed-record error).
- **Does this hash belong to you?**: type your real name and the 32-hex salt from My Private Receipt (prefilled when a private receipt is loaded). The app recomputes `SHA-256(name + ":" + salt)` in the browser and says whether it matches Party A, Party B, or neither. Nothing is uploaded.
- **Add review / status note**: choose **Neutral**, **Fulfilled**, or **Disputed**, optionally add a note, and press **Add review / status note**. The note is canonicalised as `{alg, contract_digest_sha256, note, previous_review_sha256, public_key, status, timestamp, type:"contract-review"}`, hashed with SHA-256 (`review_sha256`), signed with a fresh one-time Ed25519 key, and chained: the first review has `previous_review_sha256: ""`; each later review for the same contract points at the previous review's `review_sha256`. Reviews are only accepted for a currently valid contract. The chain for this browser is listed under **Review chain for this contract** and stored in `localStorage` (`ptl.review-chains.v1`); **Download review JSON** saves the latest note so it can be shared. A review note is not itself submitted to OpenTimestamps by this demo — stamp its `review_sha256` as a raw record if you need an external timestamp for it.

Raw signed bundles (`bundle_version: 1`) still show the **Signed bundle result** card:

- whether the Ed25519 signature is valid for the canonical payload and embedded public key;
- whether the recomputed SHA-256 matches `digest_sha256`;
- the OpenTimestamps status: **Verified · Bitcoin**, **Pending · real .ots**, **Mock receipt**, **Proof invalid**, or **No proof**;
- the IPFS row: either the CID and where the bundle was fetched from (gateway host or local mock store, labelled mock), or the bundle's own `ipfs_cid` metadata marked **bundle metadata only (not fetched)**. Metadata is informational; the signature check covers the signed payload, not the CID.

Stale results are cleared before each new check, so an old verdict or proof status is never shown for newly dropped files.

Verification needs no account. Signature, hash, and name+salt checks are local; proof checking and real IPFS gateway fetches go through this local server.

### 03 Why PTL (MMA)

A static comparison page (no data is uploaded or hashed) explaining the difference between a traditional MMA fight contract and Portable Trust Ledger:

- A responsive comparison table covering **Record & Integrity** (PDF/paper vs. SHA-256 + OpenTimestamps across 4 public calendar pools), **Privacy vs. Verification** (exposed IDs vs. salted party hashes with salts kept in My Private Receipt), **Escrow & Payout Flow** (delayed post-fight payouts vs. the simulated 2-of-3 escrow workflow), **Portability & Auditability** (platform-locked archives vs. a standalone `.json` + `.ots` Public Proof Bundle verifiable cold), and **Legal Boundary** (commission/court enforcement vs. a tamper-evident verification layer alongside formal contracts).
- A 3-step visual summary: **Draft Bout Terms → Anchor & Export Bundle → Verify Cold**.
- A prototype/demo notice: mock IPFS CIDs until `PINATA_JWT` is set, simulated escrow with no real funds, and fresh OpenTimestamps proofs pending until Bitcoin-anchored.

### Advanced · 04 Keys (Ed25519)

Simple Contract mode does not need this tab.

- **Generate key pair** creates an Ed25519 key and shows the public key as your portable ID, plus a short fingerprint.
- **One-time use key** runs a self-test: it generates a non-extractable key, signs and verifies a payload, and drops the private key reference. Use the one-time mode in Create & Timestamp for raw one-off signatures.

### Advanced · 05 Create & Timestamp (raw bundle)

Fill in `type` (Contract or Review), optional `counterparty_pubkey`, `statement`, and `timestamp`. Pick the active key or a one-time use key, then **Sign & hash locally**.

- **Download bundle** saves the signed JSON.
- **Copy JSON** copies it.
- **Publish to OpenTimestamps** sends only the SHA-256 digest to the calendars. If a calendar accepts it, **Download .ots proof** saves a real `.ots` file. If every calendar fails (offline, rate-limited, blocked), the app creates a clearly named `.mock.ots.json` receipt instead and labels it **MOCK**. The signature and hash are still valid in that case; only the external timestamp is missing.
- **Pin to IPFS** (next to Publish) sends the signed bundle — no private keys, no IPFS metadata — to `POST /api/ipfs/pin`. With `PINATA_JWT` set it is pinned through Pinata and the panel shows the CID, a gateway link, and **Pinned · IPFS**. Without a JWT or if Pinata fails, it shows **MOCK · local** with a deterministic mock CID and the reason. **Include `ipfs_cid` in the downloaded bundle metadata** (checked by default) adds `ipfs_cid` (and `ipfs_mock: true` for mock pins) to the downloaded/copied JSON. Those fields are outside the canonical payload, so the signature and digest do not change. The pinned JSON is the bundle *without* `ipfs_cid`/`ipfs_mock`.
- After a one-time key signature, the private key reference has already been dropped.

## File formats

### Signed bundle (`*.json`)

```json
{
  "bundle_version": 1,
  "alg": "Ed25519",
  "type": "contract",
  "counterparty_pubkey": "<base64url, 32 bytes, or empty>",
  "public_key": "<base64url, 32 bytes>",
  "statement": "…",
  "timestamp": "2026-12-22T08:30:00.000Z",
  "digest_sha256": "<64 hex chars>",
  "signature": "<base64url, 64 bytes>",
  "key_mode": "persistent",
  "created_at": "2026-12-22T08:30:00.000Z",
  "ipfs_cid": "<optional: CID recorded after pinning>",
  "ipfs_mock": true
}
```

`ipfs_cid` and `ipfs_mock` are optional unsigned metadata added when the pin checkbox is ticked; `ipfs_mock` is present only for mock pins. They are **not** part of the canonical payload below and can be added, changed, or removed without affecting the signature or digest.

The **canonical payload** is the JSON object with keys sorted recursively and no whitespace:

```json
{"alg":"Ed25519","counterparty_pubkey":"…","public_key":"…","statement":"…","timestamp":"…","type":"…"}
```

That exact UTF-8 byte string is hashed with SHA-256 to produce `digest_sha256` and signed with Ed25519 to produce `signature`.

### Real proof (`*.ots`)

A standard detached OpenTimestamps file: the 31-byte OTS magic, version `1`, file hash op `0x08` (SHA-256), the 32-byte digest, and the calendar's timestamp tree.

### Mock receipt (`*.mock.ots.json`)

```json
{
  "format": "ptl-mock-ots-v1",
  "mock": true,
  "digest_sha256": "…",
  "created_at": "…",
  "reason": "No OpenTimestamps calendar accepted the digest",
  "calendar_attempts": [
    { "calendar": "https://a.pool.opentimestamps.org", "ok": false, "ms": 8000, "error": "…" }
  ],
  "note": "This is NOT an OpenTimestamps proof. …"
}
```

The Verify tab recognizes this format and always labels it **Mock receipt**, never as a verified timestamp.

### Public Proof Bundle (`ptl-simple-<timestamp>-<digest12>.json`)

```json
{
  "format": "ptl-simple-contract-v1",
  "bundle_version": 1,
  "alg": "Ed25519",
  "type": "simple-contract",
  "creator_party_hash": "<64 hex: SHA-256(your name + ':' + your salt)>",
  "counterparty_party_hash": "<64 hex: SHA-256(their name + ':' + their salt)>",
  "terms": "Deliver the three logo files by Friday 5 pm and pay $500 on delivery.",
  "note": "paid on delivery",
  "timestamp": "2026-01-15T12:00:00.000Z",
  "public_key": "<base64url, 32 bytes — automatic one-time key>",
  "digest_sha256": "<64 hex chars>",
  "signature": "<base64url, 64 bytes>",
  "key_mode": "ephemeral",
  "created_at": "2026-12-22T09:10:00.000Z",
  "escrow": { "format": "ptl-usdt-escrow-v1", "...": "optional, see below" }
}
```

The **canonical simple-contract record** is:

```json
{"alg":"Ed25519","counterparty_party_hash":"…","creator_party_hash":"…","note":"…","public_key":"…","terms":"…","timestamp":"…","type":"simple-contract"}
```

That exact UTF-8 string is hashed with SHA-256 to produce `digest_sha256` and signed with Ed25519 to produce `signature`. `digest_sha256` is what is sent to OpenTimestamps. Real names and salts are not in this file and are not covered by the signature because they are never published; only the salted party hashes are. The optional `escrow` section is outside the signed simple-contract record; it is bound to the contract by `contract_digest`, not by the contract signature.

### USDT escrow record (`escrow` inside the Public Proof Bundle)

```json
{
  "format": "ptl-usdt-escrow-v1",
  "escrow_version": 1,
  "simulation": true,
  "label": "SIMULATION · No real funds",
  "escrow_id": "<64 hex: SHA-256 of canonical escrow terms>",
  "contract_digest": "<64 hex: the contract's digest_sha256>",
  "amount_usdt": 100,
  "network": "Polygon | Arbitrum | Ethereum | Tron",
  "threshold": 2,
  "signers": [
    { "role": "party_a", "label": "Party A", "address": "0x…" },
    { "role": "party_b", "label": "Party B", "address": "0x…" },
    { "role": "arbiter", "label": "Arbiter", "address": "0x…" }
  ],
  "status": "AWAITING_DEPOSIT | FUNDED | RELEASED | REFUNDED",
  "action": "RELEASE | REFUND (once settled)",
  "signoffs": [
    {
      "role": "party_a",
      "action": "FUND | RELEASE | REFUND",
      "public_key": "<base64url, 32 bytes — fresh one-time key>",
      "signature": "<base64url, 64 bytes>",
      "timestamp": "2026-12-22T09:10:53.000Z"
    }
  ],
  "funded_at": "…",
  "settled_at": "…",
  "settlement_receipt": { "format": "ptl-escrow-settlement-v1", "...": "see below" },
  "created_at": "…"
}
```

`amount_usdt` must satisfy `0 < amount_usdt <= 100`; both the browser and `POST /api/escrow/validate` enforce the pilot cap. The canonical sign-off payload signed with Ed25519 is:

```json
{"action":"RELEASE","alg":"Ed25519","contract_digest":"…","escrow_id":"…","public_key":"…","role":"party_a","signer_address":"…","timestamp":"…","type":"escrow-signoff"}
```

`FUND` is a single Party A sign-off (`AWAITING_DEPOSIT` → `FUNDED`). `RELEASE`/`REFUND` require two distinct signer roles; the second matching signature sets `RELEASED`/`REFUNDED` and fills `settlement_receipt`. A role can sign one settlement action, once; `FUND` does not consume that signer's settlement signature.

### Escrow Settlement Receipt (`ptl-escrow-settlement-<escrow12>-<digest12>.json`)

```json
{
  "format": "ptl-escrow-settlement-v1",
  "settlement_version": 1,
  "simulation": true,
  "escrow_id": "<64 hex>",
  "contract_digest": "<64 hex>",
  "amount_usdt": 100,
  "network": "Polygon",
  "action": "RELEASE | REFUND",
  "status": "RELEASED | REFUNDED",
  "threshold": 2,
  "signers": [ "the three signer slots" ],
  "signoffs": [ "the two matching action sign-offs, each with public_key, signature, timestamp" ],
  "settled_at": "2026-12-22T09:10:53.000Z",
  "digest_sha256": "<64 hex: SHA-256 of the canonical settlement payload>",
  "created_at": "…",
  "ots_status": "none | pending | mock",
  "ots_base64": "<base64 .ots bytes when ots_status is pending, else empty>",
  "ots_receipt": "<mock OTS receipt object when ots_status is mock, else null>"
}
```

The canonical settlement payload is `{action, amount_usdt, contract_digest, escrow_id, network, settlement_version, signers, signoffs, simulation, settled_at, status, threshold}`; fields after `digest_sha256` (`created_at`, `ots_*`) are not covered by it.

### My Private Receipt (`ptl-private-<timestamp>-<digest12>.json`)

```json
{
  "format": "ptl-private-receipt-v1",
  "created_at": "2026-12-22T09:10:00.000Z",
  "warning": "PRIVATE: contains real names and salts. Do not share this file; share the Public Proof Bundle instead.",
  "contract_digest_sha256": "<64 hex chars>",
  "me": { "role": "creator", "name": "Alice Rivera", "salt": "<32 hex>", "party_hash": "<64 hex>" },
  "counterparty": { "name": "Bob Chen", "salt": "<32 hex>", "party_hash": "<64 hex>" },
  "public_bundle": { "...": "the complete Public Proof Bundle object above" }
}
```

The Verify / Review tab accepts either format (dropping the private receipt pre-fills your own name + salt for the ownership check, but never displays names or salts in the review panel). `SHA-256(name + ":" + salt)` recomputes a party hash from the name and 32-hex salt.

### Review / status note (`ptl-review-note-<contract12>-<review12>.json`)

```json
{
  "format": "ptl-contract-review-v1",
  "review_version": 1,
  "alg": "Ed25519",
  "type": "contract-review",
  "contract_digest_sha256": "<the contract's SHA-256>",
  "note": "Delivered on time and paid in full.",
  "previous_review_sha256": "<previous review_sha256 for this contract, or empty for the first>",
  "public_key": "<base64url, 32 bytes — fresh one-time key>",
  "status": "Neutral | Fulfilled | Disputed",
  "timestamp": "2026-12-22T09:10:53.000Z",
  "review_sha256": "<64 hex: SHA-256 of the canonical payload below>",
  "signature": "<base64url, 64 bytes>",
  "key_mode": "ephemeral",
  "created_at": "2026-12-22T09:10:53.010Z"
}
```

The canonical review payload hashed and signed is:

```json
{"alg":"Ed25519","contract_digest_sha256":"…","note":"…","previous_review_sha256":"…","public_key":"…","status":"…","timestamp":"…","type":"contract-review"}
```

Note that `format`, `review_version`, `review_sha256`, `signature`, `key_mode`, and `created_at` are outside the canonical payload. Each review uses a new one-time key, so chaining is by hash: `previous_review_sha256` points at the previous review's `review_sha256` for the same `contract_digest_sha256`. In this browser, chains are stored in `localStorage` as `{ "<contractDigest>": [review1, review2, …] }` under `ptl.review-chains.v1`.

### Mock IPFS CID (`ptlmock…`)

Without a working Pinata JWT the pin endpoint derives a deterministic 59-character CID from the bundle's SHA-256:

```
cid = "ptlmock" + base32(sha256("ptl-ipfs-mock-v1:" + lowercase(digest_sha256)))[0..52]
```

The alphabet is lowercase RFC 4648 base32 (`a–z`, `2–7`). The `ptlmock` prefix cannot collide with a real CIDv0 (`Qm…`) or CIDv1 (`b…`). The matching bundle is kept only in the server's in-memory mock store and is fetched by the Verify tab when that CID is entered.

## Local server API

The static server also proxies OpenTimestamps so the browser does not hit calendar CORS or redirect behavior.

- `POST /api/ots/stamp` with `{ "digest": "<64 hex>" }` tries all four calendars in parallel (8 s timeout each). It returns `{ "status": "stamped", "calendar", "ms", "ots_base64", "attempts" }` or `{ "status": "unavailable", "attempts" }`.
- `POST /api/ots/verify` with `{ "digest": "<64 hex>", "ots": "<base64 .ots>" }` returns `{ "status": "verified" | "pending" | "invalid", "digest_match", "attestations", "error?" }`.
- `POST /api/escrow/validate` with `{ "amount_usdt": 100 }` enforces the pilot cap: it returns `200 { "ok": true, "amount_usdt": 100, "max_usdt": 100, "threshold": "2 of 3" }` for `0 < amount_usdt <= 100` (at most two decimals), and `400 { "error": "…", "max_usdt": 100 }` for `100.01`, `0`, negative, missing, or non-numeric amounts. If an `"escrow"` object is included in the body (optionally with `"contract_digest"`), the full record shape, cap, threshold, signers, and contract binding are validated too.
- `POST /api/ipfs/pin` with the signed bundle JSON as the body (never a private key; fields matching private/secret/seed/mnemonic/passphrase/password/jwk are rejected with `400`). With `PINATA_JWT` set it uploads `pinataContent` (the bundle minus `ipfs_cid`/`ipfs_mock`) to Pinata and returns `{ "cid", "gateway_url", "mock": false }`. Without the JWT, or on any Pinata/network failure, it returns `{ "cid": "ptlmock…", "gateway_url": null, "mock": true, "reason": "…" }` and saves the bundle in the in-memory mock store. Both paths return HTTP 200 on success or graceful fallback.
- `GET /api/ipfs/fetch?cid=<cid>` resolves mock CIDs from the in-memory mock store (404 if missing) and real CIDs from public gateways in order (502 if all fail). It returns `{ "cid", "mock", "gateway_url", "source", "bundle" }`.

The default bind address is `127.0.0.1`; override with `HOST`. The server serves files only from `public/`, sets a restrictive Content-Security-Policy, and rejects bodies over 2 MB.

## Tests

```sh
npm test
```

Runs Node's built-in test runner covering canonical JSON, base64url helpers, public key normalization, persistent and one-time Ed25519 signing, OpenTimestamps serialization/parsing (multi-branch trees, long varints, block-height attestations), invalid proof rejection, IPFS helpers (deterministic mock CIDs, CID input normalization, Pinata upload and failure fallback, private-key rejection, mock store, and gateway fallback), Human Mode helpers (16-byte salts, salted party hashes, canonical simple-contract records, public bundles free of names/salts, private receipts, master validation errors, and chained review payloads), the MMA Fight Contract preset (deterministic terms compilation, whitespace/CRLF/numeric normalisation, money and title-bout formatting, field validation, and unchanged record/bundle hashing without leaking fighter names), and escrow helpers (100 USDT accept / 100.01 and 0 reject, deterministic escrow ID from contract digest + terms, record validation, 2-of-3 release and refund settlement, 1-of-3 never settling, duplicate/conflicting signers, and settlement digest stability).

## Project layout

```
server.mjs          static server + OTS, IPFS, and escrow validation endpoints (Node built-ins only)
lib/ots.mjs         .ots wrapping, parsing, calendar submission, Bitcoin header check
lib/ipfs.mjs        Pinata upload, local mock CID/store, gateway fetch
public/index.html   tabbed UI: Simple Contract (with optional escrow and MMA preset), Review & Verify, Why PTL (MMA), Advanced (Keys, Create & Timestamp)
public/styles.css   responsive light/dark styling
public/js/app.js    UI wiring, simple-contract + escrow + review flow, verification, downloads, drag and drop
public/js/simple.js Human Mode helpers: salts, salted party hashes, bundles, private receipts, review payloads
public/js/mma.js   MMA Fight Contract preset: deterministic structured-field terms compiler
public/js/escrow.js USDT 2-of-3 escrow helpers: cap validation, escrow ID, sign-offs, settlement receipt
public/js/identity.js  key generation, storage, signing, ephemeral key handling
public/js/canonical.js canonical JSON and encoding helpers
public/js/ots.js    browser calls to the local OTS endpoints, mock receipt, downloads
public/js/ipfs.js   browser calls to the local IPFS pin/fetch endpoints
test/core.test.mjs  core unit tests
test/ipfs.test.mjs  IPFS unit tests
test/simple.test.mjs  Human Mode unit tests
test/mma.test.mjs  MMA Fight Contract preset compiler tests
test/escrow.test.mjs  USDT escrow cap and 2-of-3 threshold tests
```

## Notes and limitations

- Ed25519 in Web Crypto is required. If `crypto.subtle` or Ed25519 is unavailable, the app shows an error instead of silently falling back to weaker crypto.
- Calendars are third parties. If they are unreachable, the demo falls back to a mock receipt; the bundle remains independently verifiable.
- Block header lookups use `mempool.space`. If it is unreachable, a real proof with only a Bitcoin attestation is reported as unavailable rather than verified.
- `.ots` proofs containing unsupported operations are rejected as invalid rather than partially verified.
- IPFS metadata (`ipfs_cid`) is not covered by the signature and is not checked against the fetched content. The Verify tab reports where a bundle came from and what its metadata claims, separately. Real gateway fetches trust the gateway to serve the content for that CID; the Ed25519 signature check then protects the bundle's integrity.
- Only the bundle JSON is pinned. A `.ots` proof is not uploaded to IPFS; share the proof alongside the CID.
- The canonical JSON implementation handles the flat string payload used here; it is not a general JCS implementation for numbers or nested objects.
- **Human Mode is a usability layer over the same primitives, not a formal identity system.** "This hash is mine" means "my name and salt hash to this value"; anyone who knows both can produce the same claim, so treat the salt like a password. Simple Contract receipts are not IPFS-pinned and their review notes are not automatically submitted to OpenTimestamps; only the contract digest is stamped.
- **Simple Contract terms are taken literally.** Leading/trailing whitespace is trimmed when the receipt is created, and line endings inside the terms are kept as typed. Reviewers check against the exact stored terms shown on the card.
- **IPFS, OpenTimestamps, and Pinata are third parties.** Offline or blocked networks fall back to mock receipts for OTS; see the labels in the UI.
- **Raw bundle verification and simple contract review are separate result cards.** Dropping a simple contract receipt shows the Review contract terms card; dropping a raw signed bundle shows the Signed bundle result card. Both share the same OpenTimestamps proof status logic.
- **Escrow state is not saved in `localStorage`.** It lives in the in-page receipt and in the Public Proof Bundle you download. Re-downloading the Public Proof Bundle after sign-offs or settlement is how you keep the updated `escrow` section; the settlement JSON can be shared and timestamped on its own.
- **Escrow fields are not covered by the contract's Ed25519 signature.** The escrow is bound to the signed contract only through `contract_digest` (and its own `escrow_id` hash of the terms). Verify checks the record shape, cap, signer list, and that `contract_digest` matches the verified contract, but it does not prove the addresses/network were the ones originally agreed off-chain, and it does not check real wallet ownership or on-chain state. Treat the escrow as an educational mock only.
