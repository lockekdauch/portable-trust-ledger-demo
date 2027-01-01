# Portable Trust Ledger — MMA (v0.2)

Portable Trust Ledger — MMA is a minimal, local-first, zero-dependency working prototype for fighters, promoters, managers, and reviewers who want a tamper-evident record of an MMA bout agreement alongside the formal paperwork. It pairs a structured **MMA Fight Contract** preset with salted party hashes, one-time Ed25519 signatures, SHA-256 digests, OpenTimestamps proofs, printable PDF contracts, and standalone proof bundles — with no central database and no account. v0.2 adds **Legal Diff**, a client-side contract-review workflow that compares contract text against a bundled MMA reference library, drafts a redline, and records a signed **Final Stamp** lineage alongside a saved bout, plus an Advanced-only **Simulated Results** tab with six fictional case studies whose SHA-256, Ed25519, and mock OpenTimestamps evidence can be inspected and verified locally.

> **Scope note:** Portable Trust Ledger is a tamper-evident verification and escrow coordination layer. It is **not** a replacement for athletic commission contracts, official bout agreements, regulatory filings, or legal counsel. Use it alongside formal contracts and the rules of the relevant commission and jurisdiction.

> **Legal Diff disclaimer:** This tool produces a structural comparison between a contract and reference language. It is not legal advice, not a compliance check, and not a substitute for licensed counsel. Athletic commission rules, union agreements, and jurisdiction-specific enforceability may apply and are outside the scope of this comparison. Consult a licensed attorney in the relevant jurisdiction before signing.

## Framing

Every rendered report opens with the Architecture of Care statement and closes with its one-line footer. This is display-only framing; the report object keys, hashes, and evidence fields are unchanged.

> This review applies the Architecture of Care to the whole agreement. AOC holds that extraction — shifting risk onto the party least able to carry it, or hiding asymmetry in clauses that outlast the deal — lowers coherence. PTL is the evidence layer: it makes those terms visible, grades them, and suggests counter-positions. Screening aid, not legal advice.

> PTL is an Architecture of Care tool. It reviews whole contracts for extraction and produces a timestamped evidence record. Self-reported or model-derived findings are illustrative; not legal advice.

## Features

- **MMA Fight Contract preset (Human Mode, default).** A structured form compiles fight fields deterministically into the exact Contract Terms text: event name, fight date, location; fighter A / fighter B roles; weight class and weigh-in allowance; bout format (rounds, minutes per round, title bout); purse and win bonus (show money, win bonus, currency or USDT); pre-fight medicals, missed weight penalty %, and cancellation / replacement clause; ruleset and jurisdiction. This is the preset selected on initial page load. The plain-English **Standard contract** preset remains available in the selector unchanged.
- **Privacy-separated salted party hashes.** Fighter real names are never placed in the compiled terms or Public Proof Bundle. Each party is represented by `SHA-256(name + ":" + 16-byte salt)` (64 lowercase hex characters); the real names and random salts stay in **My Private Receipt**.
- **OpenTimestamps anchoring across 4 calendar pools.** The contract SHA-256 digest is submitted to four public calendars (`a.pool.opentimestamps.org`, `b.pool.opentimestamps.org`, `a.pool.eternitywall.com`, `ots.btc.catallaxy.com`). A real `.ots` proof is attached when a calendar accepts the digest; if none is reachable, a clearly labelled mock receipt is used and the Ed25519 signature and hash remain valid.
- **Cold verification of `.json` + `.ots` Public Proof Bundles.** A standalone Public Proof Bundle can be dropped into **Verify** without this app's database or an account. The browser recomputes the canonical SHA-256, verifies the Ed25519 signature, shows the exact terms and party hashes, and checks the OpenTimestamps proof and Bitcoin anchor.
- **`Why PTL` comparison page.** A dedicated tab compares a traditional MMA fight contract with Portable Trust Ledger across record and integrity, privacy vs. verification, escrow and payout flow, portability and auditability, and the legal boundary, plus a 3-step workflow summary.
- **Print / Save PDF contract.** The Contract Receipt includes a **Print / Save PDF Contract** button that opens the native print dialog with a clean print-only layout: exact terms, timestamp, SHA-256, Party A/Party B hashes, signature, OpenTimestamps status and accepted calendar pools, wet-ink signature lines, and the prototype disclaimer.
- **My Bouts (Contract Dashboard).** A browser-local pilot dashboard (`localStorage` key `ptl_mma_bouts_v1`) tracks saved bouts across `DRAFTED` → `ANCHORED` → `WEIGH-IN` → `SETTLED` / `CANCELLED`, shows summary counts (Total Bouts, Anchored, Settled), and offers **Open / Verify**, **Delete**, and JSON **Export / Import** for portable backups. Nothing is sent to the server; exports can include saved private receipts, so backups should be kept private.
- **Legal Diff reference comparison (v0.2).** A dedicated **Legal Diff** tab compares pasted contract text (`.txt` / `.md` only; no PDF extraction) against an 18-category MMA reference library (`public/js/legal-templates.json`): 14 full reference-language categories plus 4 flag-only categories that produce only a `FLAG_ONLY_CONSULT_COUNSEL` notice. The deterministic offline heuristic emits at most 20 flags sorted by severity, asymmetry, party impact, and clause reference (with a `TRUNCATED` flag when capped), an escalation panel when major deviations are present, and a draft redline of up to 5 reference-language suggestions. A review can be run without an identity, but a **Final Stamp** requires the persistent Ed25519 identity from **Developer Tools → Keys**; it signs the lineage record, anchors the final contract text digest with OpenTimestamps, includes `redline_accepted` in the Final Stamp hash, saves `legal_lineage` on the linked bout, and can print a Final Stamp Addendum or download a Final Stamp Bundle with `public_key` and `public_key_jwk`.
- **SATR — Social & Advertising Terms Review (gated module).** A deterministic 12-term module (`modules/satr/`) checks posting obligations, post compensation, image and likeness licensing, content ownership, sponsor conflicts, exclusivity, approval rights, account access, conduct/morality, termination tail, attribution/tagging, and data/analytics. It runs inside the existing Legal Diff check only when the contract matches an activation phrase (for example `likeness`, `social media`, or `image licence`) **and** at least one term is detected. Active reports append `social_advertising` (one row per term with `term_id`, `term_name`, `found`, `extracted_text`, `grade` of `Red` / `Standard` / `Negotiable` / `N/A`, `favors`, `severity`, `note`, `suggested_counter`) plus `social_advertising_disclaimer` (`Screening aid only — not legal advice.`) and an illustrative `financial_impact` block (explicit `currency: "USD"`, exposure low/high range, recoverable low/high, purse multiple, `line_items`, `one_liner`, an `assumptions` appendix, and `Illustrative exposure model; not legal advice or a valuation. Assumptions in appendix.`). It appears in single-category and all-14-category reports, JSON exports, and the Simple report PDF. Rendered UI/PDF labels present the block as **EXTRACTION EXPOSURE (ILLUSTRATIVE, USD)**, with `recoverable via suggested counters` and an `Extraction multiple = exposure / purse` note; JSON keys stay `financial_impact`, `exposure_low`, `exposure_high`, `purse_multiple_low`, and `purse_multiple_high`. Inactive reports omit these keys and remain byte-identical, and SATR adds no tab or file format. The SATR simulation fixtures and before/after negotiation delta live in [`simulations/satr/`](simulations/satr/README.md).
- **Simple / Advanced modes (v0.2).** A header toggle switches between **Simple** (default) and **Advanced** and persists the choice as `ptl_mma_ui_mode`. Simple narrows the nav to **Review Contract · My Bouts**, auto-compares the pasted contract against all 14 full reference categories with heuristic mode only, shows plain-text-only redlines (always rejected, `redline_accepted: false`), and keeps the escalation panel, disclaimer, 20-flag cap, hash chain, Final Stamp, and bundle download (`.json` + `.ots` + report PDF). Simple histories live in `ptl_simple_reviews_v1`. Advanced preserves the full v0.2 workspace unchanged.
- **Simulated Results (Advanced only).** A dedicated **Simulated Results** tab presents six featured fictional case studies from an 18-month, 12-fighter simulated MMA ecosystem, each with a **SIMULATED PROJECTION — NOT MEASURED DATA** banner. A KPI strip and **Without PTL vs. with PTL** table summarize the modeled portfolio (9 adverse clauses caught vs. 0, disputes 4 → 1, cycle time 4 months → 3 weeks, $48k–$70k estimated legal/dispute cost saved for 2.5 hrs total effort). Every case card offers **Inspect Evidence** (hash-chain breakdown, exact review flags, raw canonical JSON), **Verify in App** (loads the case's Public Proof Bundle into **Verify** for live SHA-256 + Ed25519 verification), and **Download Proof Bundle** (`.json`, plus `.ots` only when a real proof exists). Cryptographic hashes, Ed25519 signatures (fixed `sim-demo-key`, never a user identity), and review reports are real and verifiable; the scenarios, people, and metrics are modeled fiction, the baseline/review engine is the same deterministic 14-category heuristic, and OpenTimestamps receipts are marked `mock: true` because the fixtures are built offline. See `scripts/generate-sim-evidence.mjs` and `public/sim-evidence/`.
- **Full Audit (default-disabled scaffold).** A pure deterministic module (`public/js/full-audit.js`) accepts `bout`, `addendum`, `release`, and `roster` documents, runs the existing 14-category heuristic review per document (sorted flags, 20-flag cap, `TRUNCATED`), and adds four cross-document checks: `CROSS_EXCLUSIVITY_CONFLICT`, `CROSS_PURSE_DRIFT`, `CROSS_ASSIGNMENT_CHAIN`, and `CROSS_LIKENESS_OVERREACH`. It returns `party_balance`, `summary`, the exact disclaimer, `status: "scaffold-disabled-by-default"`, and a canonical SHA-256 `full_audit_hash`. `POST /api/full-audit` returns `404 { "enabled": false }` unless the server sets `FULL_AUDIT_ENABLED=true`; the UI preview stays hidden inside Advanced → Developer Tools → For Developers behind a default-false config meta flag, never appears in Simple mode, and adds no tab. See [Full Audit](#full-audit).
- **Pilot Study tab.** Fight managers, gyms, coaches, fighters, and promoters can read the non-commercial pilot terms, complete a structured 5-question feedback form, generate a formatted summary, copy it, or send it via a pre-filled email to `lockekdauch@proton.me`.
- **Optional 2-of-3 USDT escrow workflow (simulated in demo mode).** Bound to the contract SHA-256, capped at **100 USDT**, with Party A, Party B, and Arbiter sign-offs and a downloadable **Escrow Settlement Receipt**.
- **Review notes and raw signed bundles.** Prove a salted hash belongs to you, chain signed status notes, or open **Developer Tools → Raw Bundle** to sign raw bundles, publish digests, and optionally pin to IPFS.
- **Developer Tools → For Developers.** A technical brief (zero-dependency Node.js, SHA-256 + salted party hashes, OpenTimestamps across 4 pools, PolyForm Noncommercial 1.0.0, `npm test`), scoped contribution areas (IPFS pinning via `PINATA_JWT`, commission-specific PDF layouts, UI/UX refinements, automated verification tooling), a protected-core note, and an inline partner/developer inquiry form with **Copy Summary** and pre-filled `mailto:lockekdauch@proton.me` subject `PTL MMA Developer Inquiry`.

## Demo mode boundaries

- **IPFS is mocked until `PINATA_JWT` is set.** Without a Pinata JWT (or when Pinata is unreachable), **Pin to IPFS** derives a deterministic `ptlmock…` CID and stores the bundle only in the local server's in-memory mock store. Mock CIDs are not uploaded to public IPFS, never resolve on public gateways, and are cleared when the server restarts.
- **Escrow is a simulated 2-of-3 state machine.** `AWAITING_DEPOSIT` → `FUNDED` → `RELEASED` or `REFUNDED`, driven by local Ed25519 sign-offs bound to the contract SHA-256. It never connects to a wallet, checks balances, or moves tokens. No real funds are touched, and networks/addresses are display-only.
- **Render free-tier spin-down notice.** When this prototype is hosted on Render's free tier, the service spins down after a period of inactivity and the next request may take up to a minute or more to wake. In-memory state — including the mock IPFS store and escrow state held only in the served process — is not durable; downloaded bundles and receipts remain the portable artifacts. Browser-local state (active key, review chains, and the **My Bouts** dashboard in `localStorage`) stays in that browser only and is never sent to the server.
- **Pilot Study submissions are never stored on disk.** The optional `PILOT_WEBHOOK_URL` environment variable forwards a sanitized summary of each Pilot Study submission to Discord, Slack, or a custom webhook (for example n8n or Make) without writing anything to local disk or a database. When `PILOT_WEBHOOK_URL` is unset, forwarding is skipped gracefully and the on-page summary, **Copy Pilot Summary**, and **Send via Email** actions remain the delivery path.
- **Legal Diff is a structural reference comparison, not legal advice or a compliance check.** Heuristic rules compare the submitted contract text against the selected reference language only; the recorded baseline (`baselineTerms`, prefilled from a saved bout's `publicBundle.terms` when chosen) is stored and hashed as `baseline_hash` for the audit trail and is **not** used by any heuristic rule. Reference entries are comparison language, never downloadable contract templates or signable agreements. Flag-only categories cannot be compared and return only a consult-counsel notice.
- **Legal Diff external mode is optional and server-keyed.** Heuristic mode is the default and runs fully offline. External mode is available only when `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, or `OLLAMA_HOST` is configured in the server environment; key-like fields in `providerConfig` are rejected with HTTP 400, and the browser never sends or stores provider keys. Likely PII in the contract text is redacted before the external `fetch()`, custom base URLs must be HTTPS (localhost HTTP allowed for Ollama only), requests time out after 30 seconds, and there is no streaming. If the provider is unconfigured the endpoint returns HTTP 400 with guidance to fall back to heuristic; if a configured provider fails, times out, or returns malformed JSON, the endpoint returns HTTP 200 with `mode: "heuristic"`, a warning, and the deterministic report.
- **Final Stamp lineage lives only in browser storage and exported files.** The stamp uses the persistent `ptl.identity.v1` key (never an automatic ephemeral key), is stored in `legal_lineage` on the linked bout in `ptl_mma_bouts_v1`, and appends stage entries (`CLAUSE_REVIEWED`, `REDLINE_DRAFTED`, `FINAL_STAMPED`) to `ptl.review-chains.v1`. A stand-alone (unsaved) contract is keyed by its intake SHA-256 and its lineage exists only in the downloaded Final Stamp Bundle. As with contract proofs, OpenTimestamps anchoring can be pending or a clearly labelled mock reference.
- **SATR is a deterministic screening aid, not legal advice.** Detection is keyword/regex over clause windows in `modules/satr/terms.json`; a red trigger in the same clause window grades `Red`, otherwise a `standard_triggers` marker grades `Standard`, otherwise `Negotiable`, and no trigger gives `found: false` / `N/A` without inference. `standard_triggers` is an additive machine-readable form of each term's `standard` semantics. The module activates only when both the activation-phrase rule and `min_terms_found` hold; otherwise the report omits the section entirely. `social_advertising_disclaimer` is `Screening aid only — not legal advice.` and the existing §0.8 disclaimer stays unchanged. No LLM note refinement is wired in; grades and notes are rule-derived. When active, the appendix is covered by the same canonical `review_report_hash` and Final Stamp hash chain as the rest of the report; when inactive, the report and hash are unchanged. The module is served read-only under `/modules/satr/*` for the browser pipeline.
- **SATR financial exposure is an illustrative range, not a valuation.** `modules/satr/financial.mjs` loads `financial_model.json` defaults plus per-`contract_id` overrides and maps `Red`/`Negotiable` terms to ranges: `SM-02` direct unpaid posting (with `SM-01` folded in once, never double-counted), `SM-03`/`SM-04` licence and content value over the 3–10 year horizon, `SM-05` blocked sponsor categories, `SM-06` foregone appearance fees, `SM-09` purse at risk, and `SM-10` surviving obligations. `SM-07`, `SM-08`, `SM-11`, and `SM-12` are listed as unquantified with no dollar value. Inactive scenarios return `$0` exposure and empty `line_items`; active reports carry `financial_impact` and the exact disclaimer `Illustrative exposure model; not legal advice or a valuation. Assumptions in appendix.` Mechanism factors and effective assumptions are echoed in every result. See [`simulations/satr/README.md`](simulations/satr/README.md) for the six curated fixtures and the predatory before/after delta (8 red flags → 0; $29k–$97k → $0–$5k exposure; 14.5–48.5× → 0–2.5× purse multiple).
- **Simple mode is a convenience layer, not a separate engine.** It calls the same `POST /api/legal-review` heuristic path once per full reference category and merges the results client-side (`ptl-legal-review-all-v1`, scope `all_reference_categories`); flag-only categories are excluded from Simple comparisons. Redlines are never accepted in Simple mode (`redline_accepted: false`), and the Simple report PDF is generated locally in the browser with zero dependencies. Simple review history is stored only in this browser under `ptl_simple_reviews_v1`; the Advanced dashboard (`ptl_mma_bouts_v1`) and `legal_lineage` are unchanged.
- **Simulated Results are modeled projections, not field measurements.** The six case studies, fighters, managers, promoters, portfolio KPIs ($48k–$70k saved, 4 → 1 disputes, 4 months → 3 weeks, 9 adverse clauses caught, 2.5 hrs effort) and the Cases 3 and 5 post-bout attestation (`phase: "roadmap_preview"`) are fictional illustrations modeled from documented MMA contract failure patterns. Only the cryptographic layer is real: SHA-256 hashes, Ed25519 signatures from the fixed `sim-demo-key` (clearly tagged, not a user identity), and deterministic heuristic review reports over illustrative clause text. The simulation assumes promoter cooperation, does not prove heuristic completeness, and is not legal enforcement; offline OpenTimestamps receipts are `mock: true` and no `.ots` proof is attached. The tab never appears in Simple mode and is not part of the 7-tab static navigation.
- **Full Audit is an opt-in scaffold, off by default.** `POST /api/full-audit` responds `404 { "enabled": false }` unless the server environment sets `FULL_AUDIT_ENABLED=true` exactly (any other value, including `TRUE` or unset, stays disabled). Requests are stateless and bounded to 12 documents, 200 KB per document, and 1 MB total; key-like fields anywhere in the body are rejected, client-supplied options are ignored, and the server uses its own loaded reference library. The cross-document rules are deterministic pattern checks, not a complete legal analysis, and every report carries the structural-comparison disclaimer. Nothing is written to disk. The dormant Advanced-only preview adds no tab and is hidden in Simple mode.
- **Fresh proofs are usually pending.** A calendar returns a real proof immediately, but Bitcoin anchoring completes only after the calendar batches the digest (normally minutes to hours). This demo does not upgrade pending proofs.
- **Working prototype, not production infrastructure.** The app is for study, testing, and demonstration. Do not rely on it as legal advice, a commission filing, or a production custody/payment system.

## Run locally

Requires **Node.js 20 or newer** (tested on Node 26). There are **zero external dependencies** to install.

```sh
node server.mjs
```

Open **http://127.0.0.1:8787** in a current browser (Chrome/Edge 137+, Firefox 129+, or Safari 17+ for Web Crypto Ed25519). `/` is the landing page; the app lives at **http://127.0.0.1:8787/app**. `npm start` runs the same server.

To use another port: `PORT=8788 node server.mjs`.

To pin bundles to real IPFS through Pinata, start the server with your Pinata JWT:

```sh
PINATA_JWT="<your pinata jwt>" node server.mjs
```

Without `PINATA_JWT` (or when Pinata is unreachable), **Pin to IPFS** falls back to a deterministic local mock CID. The startup log says which mode is active.

To also forward Pilot Study submissions to Discord, Slack, or a custom webhook (optional), start the server with `PILOT_WEBHOOK_URL`:

```sh
PILOT_WEBHOOK_URL="https://example.com/pilot-webhook" node server.mjs
```

The webhook receives a JSON body with `{ content, text, payload }`, where `content` and `text` carry the same sanitized summary text for Discord/Slack compatibility and `payload` carries the truncated fields plus an ISO timestamp. No file storage or database is used for pilot submissions. When `PILOT_WEBHOOK_URL` is not set, `POST /api/pilot-feedback` returns `200 { "ok": true, "forwarded": false, "reason": "PILOT_WEBHOOK_URL not set" }` without error and the pilot summary stays copy/email only.

Legal Diff heuristic mode needs no configuration. Optional external LLM comparison is enabled only through server environment variables — API keys are never accepted from request bodies or browser storage:

```sh
OPENAI_API_KEY="<key>" OPENAI_MODEL="gpt-4o-mini" node server.mjs
# or
ANTHROPIC_API_KEY="<key>" ANTHROPIC_MODEL="claude-3-5-sonnet-latest" node server.mjs
# or a local Ollama host
OLLAMA_HOST="http://127.0.0.1:11434" OLLAMA_MODEL="llama3.1" node server.mjs
```

`OPENAI_MODEL` and `ANTHROPIC_MODEL` are optional overrides (defaults are sent to the respective default endpoints). `GET /api/health` reports provider availability booleans (`openai`, `anthropic`, `ollama`) plus `heuristic: true` and never returns keys. The startup log also prints which providers are configured.

Run the test suite with:

```sh
npm test
```

## Landing page

Landing page at `/` — static marketing page; app at `/app`. Old `/landing` and `/landing/` links 301-redirect to `/`; `/landing.html` still serves the page directly. All API routes and static assets (`/js/*`, `/styles.css`, `/landing.css`, `/reference-contract.css`, `/favicon.svg`, `/sample-report.pdf`) stay at their root paths; the app uses root-absolute asset and `fetch()` paths so it works from `/app`.

`public/landing.html` is plain HTML styled by `public/landing.css` with the dark palette from the app: no JavaScript, no third-party scripts, analytics, or trackers, no animations or carousels, and no build step. Hero CTAs are **Try it now — free** (primary, opens `/app`), **Email to start a pilot** (secondary, `mailto:lockekdauch@proton.me`), **See a sample report** (tertiary, opens `public/sample-report.pdf`, a six-page sample report generated from an illustrative, deliberately one-sided sample bout agreement with no real client data), and **See the reference contract** (quaternary, opens `/reference-contract.html`). Regenerate the PDF after changing the reference library or the Simple report PDF builder with:

```sh
node scripts/build-sample-report.mjs
```

The script runs the same deterministic 14-category Simple-mode review pipeline and `buildSimpleReportPdf` used in the browser, and signs the sample Final Stamp with a fixed sample-only Ed25519 key derived from a public string (never use it as a real identity). There is no checkout, and pricing is display-only.

The app at `/app` keeps its header logo/title wrapped in a link back to `/` (plus a small "← Back to home" link); no Home tab is added to the app's tab navigation. In Simple mode Screen 1, below the contract textarea, a small link — "Not sure what to look for? View the reference contract example →" — opens `/reference-contract.html` in a new tab (`target="_blank" rel="noopener"`; a plain anchor, so no extra JavaScript wiring is needed and Advanced mode does not show it).

## Reference contract example

`GET /reference-contract.html` (also `/reference-contract` and `/reference-contract/`) serves `public/reference-contract.html`, a static, script-free reading page styled by `public/landing.css` + `public/reference-contract.css`: **Reference Contract Example**, subtitled **Illustrative Only — Not for Signing**, with the top illustrative-only disclaimer above the fold, the assembled `REFERENCE BOUT AGREEMENT — EXAMPLE` (Parties, clauses 1–14, flag-only clause 15 on dispute resolution, liability waivers and jurisdictional provisions), **Notes on this example** (including that pasting it into the review tool should produce zero major flags — no escalation), and the exact §0.8 disclaimer at the bottom. It carries no fillable fields, no template variables (`${`, `{{`, `[Date]`, `[Name]`), no download-as-contract action, and none of the prohibited marketing phrases (see `test/reference-contract.test.mjs`).

To keep the "zero major flags" note truthful, the example text is deliberately balanced against the 14 reference categories and the heuristic rules were tightened for drafting conventions found in the reference library itself — spelled-out numerals with parenthetical digits ("not fewer than three (3) bouts"), "reschedule"/"postponed" word forms, "Fighter has the right to reasonable approval of opponents", "net pay-per-view revenues", "not competitors of Promoter's sponsors", and a mutual "Neither Party may assign … without the written consent of the other Party" clause (a separate unilateral assignment sentence is still flagged). The sample report PDF's 20 flags are unchanged by these fixes.

## Simulated results

`public/sim-evidence/` ships a static, self-hosted evidence set generated by `scripts/generate-sim-evidence.mjs` (zero dependencies, deterministic, fixed timestamps and fixed `sim-demo-key` Ed25519 key; see `public/js/sim-evidence.js` for the shared helpers):

- `manifest.json` — labeling (`SIMULATED PROJECTION — NOT MEASURED DATA…`), the 18-month/12-fighter/24-contract simulation description, KPI metrics, comparison rows, the six case summaries, the five "what this simulation does not prove" items, and the live-pilot contact (`lockekdauch@proton.me`).
- `case-01-marcus-vale.json` … `case-06-dario-reyes.json` — each bundle carries `baseline_summary` (`baseline_hash` over canonical baseline terms), `review_report` + `review_report_hash` produced by the real 14-category heuristic engine against illustrative clause text, a `final_stamp` (`final_stamped_hash`, Ed25519 signature + public key, mock OTS receipt with `mock: true`), and a `public_proof_bundle` that **Verify in App** loads into the existing Verify engine. Cases 3 and 5 also include a `simulated_post_bout_attestation` marked `phase: "roadmap_preview"` (not part of v0.2).

The **Simulated Results** tab is Advanced-only: `app.js` injects the `#tab-sim` button before Developer Tools at runtime so the static nav remains seven tabs and Simple mode never shows it. **Inspect Evidence** recomputes and displays the baseline → review → final chain, every review flag, and raw canonical JSON; **Verify in App** runs live SHA-256 + Ed25519 verification in the Verify tab and shows the mock receipt as **Mock receipt**; **Download Proof Bundle** saves a labelled `.json` snapshot (and a `.ots` file only if one is present — the offline fixtures carry none). Regenerate the fixtures after changing the review engine or case definitions:

```sh
node scripts/generate-sim-evidence.mjs
```

The generator fails if any generated bundle does not pass `verifySimCaseEvidence` (hash recomputation, Ed25519 signature verification, chain links, disclaimer labeling, mock-OTS tagging).

## Full Audit

**Default-disabled scaffold.** Full Audit is a deterministic, stateless, zero-dependency module plus an env-gated server route and a dormant UI preview. It is off unless explicitly enabled and is not a tab in either mode.

- **Pure module (`public/js/full-audit.js`).** `runFullAudit({ documents, options })` accepts up to 12 documents shaped as `{ id, label, role, text }`, where `role` is one of `bout`, `addendum`, `release`, or `roster`, and `options.library` (or a top-level `library`) carries the reference library. Each document runs through the existing 14-category heuristic engine (`runLegalReview` + `aggregateSimpleReviews`), producing a deterministic `review_report` with sorted flags, the 20-flag cap and `TRUNCATED` marker, `review_report_hash`, per-document `text_sha256`, and `flags` / `flags_summary`. If no library is supplied, each document still gets a deterministic `runLegalReview` report and the cross-document checks still run.
- **Cross-document checks.** Four deterministic checks run across the document set and return only detected findings, in fixed order: `CROSS_EXCLUSIVITY_CONFLICT` (differing exclusivity polarity, duration, or territory/radius), `CROSS_PURSE_DRIFT` (differing purse amounts, deduction limits or percents, or escrow terms), `CROSS_ASSIGNMENT_CHAIN` (an assignment/transfer clause allowing transfer without matching consent protection in another document), and `CROSS_LIKENESS_OVERREACH` (perpetual, worldwide, all-media, merch/endorsement/IP, or unrestricted likeness rights without aligned scope, consent, or term). Each finding carries `document_ids`, `evidence`, structured `details`, `severity: "major"`, `party_impact: "fighter"`, and `escalation_recommended: true`.
- **Report shape.** The report includes `format: "ptl-full-audit-v1"`, `version`, `status: "scaffold-disabled-by-default"`, `scope: "full_audit"`, `reference_version`, `documents`, `cross_document_checks`, `summary`, `party_balance` (`fighter_adverse_count`, `promoter_adverse_count`, `mutual_flags`, `escalation_required`), the exact §0.8 `disclaimer`, and `full_audit_hash` = SHA-256 of the canonical JSON of the report without that hash field. Repeated runs over equivalent input are byte-identical.
- **Server route (`POST /api/full-audit`).** The route checks `process.env.FULL_AUDIT_ENABLED === 'true'` on every request. Unless that exact value is set, all methods return `404 { "enabled": false, "error": "…" }`. When enabled, only `POST` is allowed (`405` otherwise); the server enforces the 12-document, 200 KB per-document, 1 MB total, and 2 MB body limits (`413`), validates roles and duplicate ids (`400`), rejects key-like fields anywhere in the body with the standard environment-variable message (`400`), ignores `options` from the client, and uses its own `public/js/legal-templates.json` library. It writes nothing to disk and returns the audit report JSON.
- **Dormant UI preview.** `public/index.html` carries `<meta name="ptl-full-audit-enabled" content="false">` and a hidden `#full-audit-preview[data-full-audit-enabled="false"]` card inside **Advanced → Developer Tools → For Developers**. `app.js` reveals it only when the meta flag is `true` (or `window.PTL_FULL_AUDIT_ENABLED === true` / `window.PTL_CONFIG.fullAuditEnabled === true`) **and** the mode is Advanced; the Simple-mode legal markup never contains it, it is not a tab, the static nav keeps its seven tab buttons, `ADVANCED_TAB_ORDER` / `visibleTabsForMode` are unchanged, and the preview runs locally in the browser only on an explicit button click.

## SATR simulation

`simulations/satr/` contains the seven-fixture SATR simulation and its illustrative financial layer:

| Scenario | Activation | Red flags | Exposure (low–high) | Purse multiple |
| --- | --- | --- | --- | --- |
| `SIM-A-clear` | active | 0 | $0–$1,000 | 0–0.03× |
| `SIM-B-vague` | active | 5 | $15,500–$40,500 | 5.2–13.5× |
| `SIM-C-none` | inactive | 0 | $0 | — |
| `SIM-D-predatory-before` | active | 8 | $29,000–$97,000 | 14.5–48.5× |
| `SIM-D-predatory-after` | active | 0 | $0–$5,000 | 0–2.5× |
| `SIM-E-amateur-none` | inactive | 0 | $0 | — |
| `SIM-F-open-ended-exclusivity` | active | 0 | $15,000 | 5× |

The before/after pair applies the module's suggested counters to the same predatory deal: **8 red flags → 0; exposure $29k–$97k → $0–$5k; purse multiple 14.5–48.5× → 0–2.5×**. `SIM-E-amateur-none` is the activation edge case (one weak exclusivity clause, no posting/licence/sponsor terms) and stays inactive with `$0` exposure, as does `SIM-C-none`. `SIM-F-open-ended-exclusivity` is open-ended exclusivity with no duration or fee; `SM-06` is `Negotiable` with the note `Duration not specified — require a cap and fee.`, not a mitigation, and it is priced against the high horizon (default `$1,500 × 10 = $15,000`, recoverable `$10,500–$13,500`, 5× purse).

```sh
node simulations/satr/run.mjs
node --test test/satr-simulation.test.mjs
```

The driver prints one summary line per scenario and writes deterministic `out/<SIM-id>.report.json` files plus `out/summary.txt` (the `out/` directory is gitignored). Reports keep the existing `ptl-legal-review-all-v1` format and append `contract_id`, `module_active`, `satr`, and `satr_section`; active reports also append `financial_impact` (currency explicit `USD`, with an `assumptions` appendix) and `financial_disclaimer`. Inactive scenarios omit `financial_impact` and `financial_disclaimer`, matching the live report path. A canonical `report_hash` (SHA-256 of canonical JSON with the hash field omitted, using the existing `hashReviewReport` pipeline) covers the report content. Every active report carries `Illustrative exposure model; not legal advice or a valuation. Assumptions in appendix.`. `modules/report.mjs` is simulation-only and is not imported by the live browser/server report path; live inactive reports remain byte-identical to pre-SATR output. The original TypeScript/Vitest driver and test are adapted to zero-dependency `.mjs` and Node's built-in test runner; see [`simulations/satr/README.md`](simulations/satr/README.md).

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

A **`[ Simple | Advanced ]`** toggle in the top-right header switches the interface between the two modes. The choice is saved in `localStorage` as `ptl_mma_ui_mode` (`"simple"` or `"advanced"`); a fresh visit with no saved value starts in **Simple** mode and does not write the key until you toggle.

### Simple mode (default)

Simple mode is the low-friction path for a fighter or manager reviewing one contract. It exposes only two tabs, **Review Contract · My Bouts**, and hides Create Contract, Verify, Why PTL, Pilot Study, and Developer Tools (switch to Advanced to reach them).

1. **Review.** Paste the contract into **Your contract** (or load a `.txt` / `.md` file; no PDF extraction) and enter **What you agreed to** — labelled *"audit record — stored and hashed for reference. Not compared against the contract."* Press **Review**. There is no category picker, no mode selector, and no provider configuration: the app runs the deterministic offline heuristic in parallel against **all 14 full reference categories** and merges the results into one report.
2. **Report.** A prominent escalation panel appears at the top when `escalation_required` is true, followed by flag cards (severity badge, party impact, clause reference, contract and reference excerpts, summary, and the reference category it came from). The report is capped at 20 flags globally and appends `TRUNCATED` when capped. Redline drafts are shown as plain text only — they cannot be accepted in Simple mode, `redline_accepted` is always `false`, and redline text is never appended to the contract or included in the stamp hash. The required disclaimer is shown on screen and in the report. No stage log is displayed. Press **Stamp & Export** to continue.
3. **Final Stamp.** The final contract text is prefilled from Screen 1 and remains editable. As in Advanced, generating a stamp needs the persistent Ed25519 identity under `ptl.identity.v1`; without one the screen shows *"Final Stamp requires a persistent identity. Generate one in Developer Tools → Keys first."* and **Generate Final Stamp** stays disabled (switch to Advanced → Developer Tools → Keys to create one, then return). **Generate Final Stamp** hashes the edited text, requests a best-effort OpenTimestamps anchor, signs the canonical payload, and records the same `baseline_hash → review_report_hash → final_stamped_hash` chain as Advanced. **Download Final Stamp Bundle** saves the `.json` bundle, the `.ots` proof when OTS accepted the digest, and a generated report PDF (`…-report.pdf`).
4. **My Bouts (Simple).** Past Simple reviews are listed from the additive `localStorage` key `ptl_simple_reviews_v1` (the v0.1 `ptl_mma_bouts_v1` dashboard is untouched and remains available in Advanced). Each row shows a **Reviewed ✓ · Stamped ✓** badge once stamped (or **Reviewed ✓ · Not stamped** before); clicking a row reopens its report. No lineage chain detail or Legal Diff action is shown here. Re-reviewing the same contract text replaces its history record in place.

All safety guarantees carry over unchanged in Simple mode: the exact legal disclaimer on every review, report, stamp, and export view; the escalation panel when triggered; the 20-flag cap; the hash chain (`baseline_hash → review_report_hash → final_stamped_hash`); the persistent Ed25519 signature plus OpenTimestamps anchor; and the same bundled reference library (comparison language only, never signable templates).

### Advanced mode (full v0.2 workspace)

Advanced mode keeps the full v0.2 interface unchanged. The top navigation order is **Create Contract** (default, with the MMA Fight Contract preset selected) · **My Bouts** · **Verify** · **Why PTL** · **Pilot Study** · **Legal Diff** · **Simulated Results** · **Developer Tools**. Simulated Results is injected by `app.js` just before Developer Tools only in Advanced mode, so the static HTML keeps seven tab buttons and Simple mode never shows it. Developer Tools is the muted tab on the far right containing **Keys (Ed25519)**, **Raw Bundle**, and **For Developers**. Advanced adds the 18-option reference dropdown, heuristic/external mode radios with provider selection and optional base URL, redline acceptance checkbox, visible stage log, My Bouts lineage detail and Legal Diff action, and **Print Final Stamp Addendum**.

### Create Contract (Human Mode, default)

No keys to manage. Fill in **Your real name**, **Counterparty's real name**, **Contract terms** (plain text), and optionally a **Date** and **Note**, then press **Get Chain Receipt (OpenTimestamps)**. In the background the app:

1. Generates a random 16-byte salt for each party and computes `party_hash = SHA-256(real name + ":" + salt)` (64 lowercase hex chars). Real names and salts stay in the browser.
2. Builds the canonical contract record `{alg, counterparty_party_hash, creator_party_hash, note, public_key, terms, timestamp, type:"simple-contract"}`, hashes it with SHA-256 (`digest_sha256`), and signs it with a fresh non-extractable one-time Ed25519 key that is dropped immediately.
3. Submits only the 32-byte digest to the OpenTimestamps calendars. A real `.ots` proof shows **Pending · OpenTimestamps**; fresh proofs are pending until Bitcoin-anchored. If no calendar accepts the digest, or the stamping service is unreachable, the receipt is labelled **MOCK · no calendar** or **MOCK · offline** and a clearly labelled mock receipt is used instead. The signature and hash remain valid.

The receipt card shows the exact terms, the contract SHA-256, both public party hashes, the timestamp, note, signature, and OpenTimestamps status/attestations. If a **Date** is picked, it is stored as `YYYY-MM-DDT12:00:00.000Z`; otherwise the current time is used. Terms are trimmed when the receipt is created and then hashed exactly as stored.

**Print / Save PDF Contract** opens the browser's native print dialog with a print-only layout generated from the same terms and receipt fields: the exact plaintext terms, contract SHA-256, Party A and Party B hashes, signature, OpenTimestamps status with accepted calendar pools, wet-ink signature lines for Party A, Party B, and Promoter / Witness, and the prototype disclaimer. Use the browser's "Save as PDF" destination to archive a signed copy; the app never uploads the document.

**Preset: MMA Fight Contract (default).** The **Contract preset** selector is set to MMA Fight Contract on initial page load and can switch to Standard contract (plain-text terms) at any time. The existing name inputs are relabelled **Fighter A real name (you)** and **Fighter B real name (opponent)** and still feed the unchanged salted party-hash logic, so fighter names never enter the Public Proof Bundle or the compiled terms (the terms identify them as Party A / creator and Party B / counterparty). The preset adds structured fields for event name, fight date, location; weight class and weigh-in allowance; rounds, minutes per round, and title bout; show money, win bonus, and currency (`USD`, `USDT`, `EUR`, `GBP`); pre-fight medicals, missed weight penalty (% of show money), and cancellation / replacement clause; ruleset and jurisdiction. `compileMmaContractTerms` in `public/js/mma.js` compiles these deterministically (fixed section order, normalised whitespace, LF line endings, canonical money and percent formatting) into the read-only Contract Terms preview, and that exact text is hashed and signed. All other steps — canonical record, Ed25519 signature, SHA-256 digest, OpenTimestamps anchoring, downloads, escrow, and Review & Verify — are unchanged from Standard mode.

**Optional USDT Multi-Sig Escrow (2-of-3).** Tick **Add USDT Multi-Sig Escrow (2-of-3)** to reveal **Escrow Amount (USDT)** (`min="1"`, `max="100"`, `step="0.01"`), **Network** (`Polygon`, `Arbitrum`, `Ethereum`, `Tron` — display only), **Party A Address** (depositor/payer), **Party B Address** (payee/recipient), and **Arbiter Address** (neutral third signer). Generating or timestamping is blocked with a clear message when the amount is greater than 100 USDT, zero or negative, or has more than two decimals. The UI check is backed by `POST /api/escrow/validate`, which returns HTTP 400 for amounts outside `0 < amount_usdt <= 100`. The helper text states **Pilot cap: max 100 USDT per escrow contract.**

When the contract is signed, the escrow record is embedded in the Public Proof Bundle as `escrow`, bound to the contract's `digest_sha256` via `contract_digest`. Its `escrow_id` is `SHA-256(canonicalJSON({amount_usdt, arbiter_address, contract_digest, network, party_a_address, party_b_address, threshold:"2"}))`, so changing the contract digest, amount, network, or any address gives a different escrow ID. The record and receipt card are labelled **SIMULATION · No real funds**.

After the receipt appears, the card's **USDT multi-sig escrow (2-of-3)** panel shows the amount, network, escrow ID, threshold (`2 of 3 signatures`), status chip (`AWAITING_DEPOSIT`, `FUNDED`, `RELEASED`, `REFUNDED`), the three signer slots with addresses and signature badges, and `RELEASE x/2 · REFUND x/2` counts. Pick **Signing as** (Party A, Party B, or Arbiter) and use the simulation buttons:

- **Mark Funded** — only Party A (the depositor) can sign `FUND`, moving `AWAITING_DEPOSIT` → `FUNDED`.
- **Approve Release (to Party B)** / **Approve Refund (to Party A)** — only allowed while `FUNDED`. Each signer can sign one settlement action, once, with a fresh one-time Ed25519 key over `{action, alg, contract_digest, escrow_id, public_key, role, signer_address, timestamp, type:"escrow-signoff"}`.
- One signature (`1/2`) keeps the escrow `FUNDED`. The second **different** signer for the same action reaches `2/2`, automatically switches the status to `RELEASED` or `REFUNDED`, and generates the canonical **Escrow Settlement Receipt**.
- **Timestamp settlement (OpenTimestamps)** submits the settlement `digest_sha256` to the calendars; **Download Escrow Settlement (.json + .ots)** saves the receipt with a real `.ots` proof (**Pending · OpenTimestamps**) or, when no calendar is reachable, a clearly labelled `.mock.ots.json` (**Mock receipt**). Downloading the Public Proof Bundle again includes the updated `escrow` section and settlement receipt. The JSON-only download before timestamping has `ots_status: "none"`.

Two downloads (plus **Save to My Bouts**) become available once stamping finishes:

- **Download Public Proof Bundle (.json + .ots)** — safe to share. It contains the format tag, both salted party hashes, the exact terms, note, timestamp, one-time public key, digest, signature, and the proof (a real `ptl-simple-<timestamp>-<digest12>.ots` file, or a `….mock.ots.json` receipt when mock). It never contains real names or salts.
- **Download My Private Receipt (.json)** — secret; keep it private. It contains the public bundle plus your real name, salt, and party hash, and the counterparty's name, salt, and party hash, so either party can later prove that a public hash is theirs.
- **Save to My Bouts** — adds or updates the contract in the browser-local **My Bouts** dashboard. The event/bout name, fight date, weight class, SHA-256 digest, status, public bundle, proof, and private receipt are stored only in this browser's `localStorage`. Saving while the proof is still pending records `DRAFTED`; once the proof arrives the saved record is upgraded to `ANCHORED` and kept in sync with escrow changes.

The counterparty does not need to press anything: they receive the Public Proof Bundle (and `.ots` file) and verify or review it on their side. My Private Receipt holds both parties' real names and salts, so the creator can give the counterparty their own name + salt out of band if that party later wants to prove one of the public party hashes is theirs.

### My Bouts (Contract Dashboard)

A zero-dependency, client-side dashboard for pilot participants. Records live only in this browser under the namespaced `localStorage` key `ptl_mma_bouts_v1`; `server.mjs` remains stateless and never receives dashboard data.

- **Privacy note:** *"Stored locally in this browser only — no server database. Export a backup before clearing browser data."* Because exported backups can include saved private receipts (real names and salts), keep them private.
- **Summary bar:** **Total Bouts**, **Anchored** (status `ANCHORED`), and **Settled** (status `SETTLED`) counts update live as you save, change status, import, or delete.
- **Saved contracts table:** each row shows Event / Bout, Date, Weight Class, short SHA-256 hash (hover for the full digest), a status dropdown (`DRAFTED`, `ANCHORED`, `WEIGH-IN`, `SETTLED`, `CANCELLED`), and quick actions. Changing the status saves immediately. Bouts with v0.2 `legal_lineage` also show a **Legal reviewed** or **Final stamped** lineage badge and a short review-report hash; v0.1 records without `legal_lineage` are unchanged.
- **Legal Diff:** opens the **Legal Diff** tab and prefills the baseline from that saved bout's `publicBundle.terms`, showing *"Baseline prefilled from saved bout terms. Edit if the intent differs from what was recorded."* Linkage to the saved bout is kept by its digest so the review chain, lineage, and Final Stamp attach to that bout.
- **Open / Verify:** loads the saved public bundle and proof (if present) into the **Verify** tab, clears any previous review state, runs the existing verification and OpenTimestamps checks unchanged, and shows the full contract receipt details.
- **Delete:** asks for confirmation, then removes the record from this browser only.
- **Export Dashboard (.json)** writes `ptl-mma-my-bouts-<date>.json` with format `ptl-mma-bouts-dashboard`, version `1`, an export timestamp, and the saved bouts. **Import Dashboard (.json)** accepts that export format (or a raw array of bout records), validates each record, merges by SHA-256 digest (imported records update matching bouts and preserve their workflow status), appends new bouts, and persists the result locally.
- **Print safety:** the My Bouts tab and panel are hidden in `@media print` so the printable bout contract stays clean.

### Legal Diff (v0.2)

Legal Diff is a four-step client-side workflow: **contract intake → reference comparison → redline draft → Final Stamp**. Every report, stamp, and export view carries the required disclaimer: *"This tool produces a structural comparison between a contract and reference language. It is not legal advice, not a compliance check, and not a substitute for licensed counsel. Athletic commission rules, union agreements, and jurisdiction-specific enforceability may apply and are outside the scope of this comparison. Consult a licensed attorney in the relevant jurisdiction before signing."*

1. **Contract intake & reference baseline.** Choose one of 18 categories from `public/js/legal-templates.json` (14 with full reference language + 4 **flag-only** categories that say *"This category cannot be compared against a reference. Consult licensed counsel."*). Reference language is shown read-only as a comparison baseline, never as a fill-in contract template. Paste the contract or load a `.txt` / `.md` file (PDF extraction is not supported); the counter shows the 200 KB limit. The **recorded baseline / stated intent** field (50 KB limit) can be prefilled from a saved bout's `publicBundle.terms`; it is trimmed and hashed as `baseline_hash` for the audit trail only. **Reference comparison:** heuristic rules compare the contract text against the selected reference language, not against the baseline — the UI says so explicitly.
2. **Reference comparison report.** Choose **Heuristic (offline)** (default) or **External (server-configured)** mode. Heuristic mode is deterministic and makes no external requests. External mode shows which providers `GET /api/health` reports as configured and offers an optional custom base URL (HTTPS only; localhost HTTP allowed for Ollama only). API keys are never entered in the UI. The report card shows the mode and escalation chips, reference ID/version, `baseline_hash`, `report_hash`, a flag summary, each flag (severity, asymmetric/symmetric, party impact, clause reference, summary, contract/reference excerpts), an escalation panel when `escalation_required` is true, and a deterministic **Draft redline** (up to 5 suggestions; flag-only categories get none). Flags are capped at 20 and sorted major → minor, asymmetric → symmetric, fighter → mutual → promoter, then `clause_ref`; a `TRUNCATED` flag is appended when capped. **Download Review Report (.json)** exports the report with the disclaimer.
3. **Redline acceptance.** If a redline was generated, tick **Accept proposed redline for the Final Stamp** to make `redline_accepted: true`. The proposed redline is appended to the reviewed contract text when `final_text_sha256` is computed; the review report itself is unchanged. Changing acceptance changes `final_text_sha256` and `final_stamped_hash`, so any existing stamp becomes stale and is hidden.
4. **Final Stamp.** Requires the persistent Ed25519 identity stored under `ptl.identity.v1`. Without one, the button is disabled and the UI shows: *"Final Stamp requires a persistent identity. Generate one in Developer Tools → Keys first."* — with a shortcut to that tab. The app never auto-generates an ephemeral key for a Final Stamp. With an identity, **Create Final Stamp** computes `final_text_sha256`, requests a best-effort OpenTimestamps anchor for that digest, signs the canonical stamp payload with the persistent key, and builds the Final Stamp Bundle with `public_key` and `public_key_jwk`. The stamp card lists the final stamp hash, final text hash, review report hash, baseline hash, reference, bout ID (the saved bout ID, or the intake contract SHA-256 for an unsaved contract), signature, public key, OTS reference, timestamp, and disclaimers. **Download Final Stamp Bundle (.json)** also downloads the `.ots` proof when OTS accepted the digest; otherwise the bundle records a clearly labelled mock OTS reference.
5. **Lineage and review-chain stages.** When the review is linked to a saved bout, the Final Stamp writes `legal_lineage` to that bout in `ptl_mma_bouts_v1` (v0.1 records without it still load, sanitize, upsert, merge, and export unchanged). Review-chain entries are appended to `ptl.review-chains.v1` under the saved bout digest or, for unsaved contracts, the contract text's SHA-256: `CLAUSE_REVIEWED` after a review, `REDLINE_DRAFTED` when a redline is first accepted, and `FINAL_STAMPED` after stamping. Stage entries are `{ stage, at, hash }` objects stored beside v0.1 signed review notes; **Verify** renders them as `stage · …` lines while still chaining new signed review notes only to the previous signed review.
6. **Print Final Stamp Addendum.** Toggles `body.print-addendum` for the print dialog and cleans up on `afterprint`. In print mode the addendum prints alone (the contract and app chrome are hidden) with Bout ID, reference baseline used, baseline hash, review report hash, final stamp hash, final text hash, redline acceptance, flags summary, escalation, signature, public key, OTS reference, timestamp, and the required legal disclaimers. Normal **Print / Save PDF Contract** removes `print-addendum`, so the v0.1 contract print layout is unchanged and the addendum stays hidden on screen and in normal print.

### Verify

Drop or paste a **Public Proof Bundle**, **My Private Receipt**, or a raw signed bundle. Files dropped together are verified immediately; pasted JSON verifies on paste, with **Verify** or `Ctrl/Cmd+Enter` as manual triggers. A `.ots` proof or mock receipt can be dropped at the same time, or dropped later; the contract or bundle that is already loaded is kept and re-checked.

To load a raw bundle from IPFS, paste its CID into **fetch from IPFS by CID** and press **Fetch & verify** (or Enter). Raw `Qm…`/`bafy…` CIDs, local `ptlmock…` CIDs, `ipfs://` URIs, and gateway links containing `/ipfs/<cid>` are accepted. Real CIDs are fetched from public gateways by the local server; mock CIDs are read from the in-memory mock store. The fetched JSON replaces the textarea and is verified immediately.

Simple Contract receipts (`ptl-simple-contract-v1` or `ptl-private-receipt-v1`) are routed to the **Review contract terms** card:

- A plain-English summary and the exact contract terms, both party hashes (labelled Party A / Party B), timestamp, note, and where the file came from. Private receipts are accepted, but real names and salts are never displayed in the review.
- **Hash check**: rebuilds the canonical simple-contract record from the file, hashes it with SHA-256, and compares with `digest_sha256`; it also verifies the Ed25519 signature. Changing the digest, terms, hashes, note, or timestamp is detected (**Hash mismatch**, **Signature invalid**, or **Invalid contract**).
- **OpenTimestamps receipt**: same proof checks as raw bundles — **Verified · Bitcoin**, **Pending · real .ots**, **Mock receipt**, **Proof invalid**, or **No proof**.
- **USDT multi-sig escrow** (shown only when the loaded bundle includes an `escrow` section): displays the USDT amount, network, escrow ID, threshold, current status chip, `RELEASE x/2 · REFUND x/2` counts, the 2-of-3 signer checklist with each role's signed action (`✓ FUND`, `✓ RELEASE`, `✓ REFUND`, or **Not signed**), and the settlement receipt (action, SHA-256, settled time, and whether an `.ots` proof or mock receipt is attached). It always carries the warning **DEMO SIMULATION — verify on-chain before sending real USDT**. If `escrow.amount_usdt` is greater than 100, a red badge reads **Exceeds 100 USDT pilot cap**, the escrow is rejected with a clear error, and the contract itself still verifies; an escrow whose `contract_digest` differs from the contract's verified SHA-256 is rejected with **Escrow is bound to a different contract digest** (or a malformed-record error).
- **Does this hash belong to you?**: type your real name and the 32-hex salt from My Private Receipt (prefilled when a private receipt is loaded). The app recomputes `SHA-256(name + ":" + salt)` in the browser and says whether it matches Party A, Party B, or neither. Nothing is uploaded.
- **Add review / status note**: choose **Neutral**, **Fulfilled**, or **Disputed**, optionally add a note, and press **Add review / status note**. The note is canonicalised as `{alg, contract_digest_sha256, note, previous_review_sha256, public_key, status, timestamp, type:"contract-review"}`, hashed with SHA-256 (`review_sha256`), signed with a fresh one-time Ed25519 key, and chained: the first review has `previous_review_sha256: ""`; each later review for the same contract points at the previous review's `review_sha256`. Reviews are only accepted for a currently valid contract. The chain for this browser is listed under **Review chain for this contract** and stored in `localStorage` (`ptl.review-chains.v1`); **Download review JSON** saves the latest note so it can be shared. A review note is not itself submitted to OpenTimestamps by this demo — stamp its `review_sha256` as a raw record if you need an external timestamp for it. If Legal Diff stage entries (`CLAUSE_REVIEWED`, `REDLINE_DRAFTED`, `FINAL_STAMPED`) are present for the same contract, they are listed as `stage · …` lines and ignored when computing the previous signed review; v0.1 chains without stage entries behave exactly as before.

Raw signed bundles (`bundle_version: 1`) still show the **Signed bundle result** card:

- whether the Ed25519 signature is valid for the canonical payload and embedded public key;
- whether the recomputed SHA-256 matches `digest_sha256`;
- the OpenTimestamps status: **Verified · Bitcoin**, **Pending · real .ots**, **Mock receipt**, **Proof invalid**, or **No proof**;
- the IPFS row: either the CID and where the bundle was fetched from (gateway host or local mock store, labelled mock), or the bundle's own `ipfs_cid` metadata marked **bundle metadata only (not fetched)**. Metadata is informational; the signature check covers the signed payload, not the CID.

Stale results are cleared before each new check, so an old verdict or proof status is never shown for newly dropped files.

Verification needs no account. Signature, hash, and name+salt checks are local; proof checking and real IPFS gateway fetches go through this local server.

### Why PTL

A static comparison page (no data is uploaded or hashed) explaining the difference between a traditional MMA fight contract and Portable Trust Ledger:

- A responsive comparison table covering **Record & Integrity** (PDF/paper vs. SHA-256 + OpenTimestamps across 4 public calendar pools), **Privacy vs. Verification** (exposed IDs vs. salted party hashes with salts kept in My Private Receipt), **Escrow & Payout Flow** (delayed post-fight payouts vs. the simulated 2-of-3 escrow workflow), **Portability & Auditability** (platform-locked archives vs. a standalone `.json` + `.ots` Public Proof Bundle verifiable cold), and **Legal Boundary** (commission/court enforcement vs. a tamper-evident verification layer alongside formal contracts).
- A 3-step visual summary: **Draft Bout Terms → Anchor & Export Bundle → Verify Cold**.
- A prototype/demo notice: mock IPFS CIDs until `PINATA_JWT` is set, simulated escrow with no real funds, and fresh OpenTimestamps proofs pending until Bitcoin-anchored.

### Pilot Study

A free, non-commercial pilot tab for fight managers, gyms, coaches, fighters, and promoters:

- **Overview & terms box:** what is included (free non-commercial pilot access for 1 bout or 1 fight card with the MMA Fight Contract preset, printable PDF, and OpenTimestamps verification), what is asked in return (honest 5-minute feedback on workflow friction, missing bout clauses, and PDF/commission fit), and the scope boundary (tamper-evident verification and coordination layer only — not legal counsel or a replacement for commission contracts).
- **Sign-up & feedback form:** role (`Fight Manager`, `Gym Owner / Coach`, `Promoter / Matchmaker`, `Fighter`, `Other`), name/organization, preferred contact (email or Telegram/Line), optional number of bouts/cards planned, and 5 concise feedback questions about the most useful field, missing clauses, printable PDF fit, cold verification of the `.json` + `.ots` bundle, and the biggest friction point. A required consent checkbox must be ticked before submitting.
- **On submit:** the form validates required fields, generates a formatted summary on the page, and offers **Copy Pilot Summary** (clipboard copy with visual confirmation) and **Send via Email** (pre-filled `mailto:lockekdauch@proton.me` with subject `PTL MMA Pilot Study Submission`). It also POSTs the form fields plus `presetVersion: "mma-v1"` to `/api/pilot-feedback` and reports the result in `#pilot-submit-status`: if the server forwarded the summary (`forwarded: true`), the status says it was received and forwarded for review; otherwise the status tells the user to use Copy or Send via Email to complete the submission. It never writes local files or requires a database. If `PILOT_WEBHOOK_URL` is configured on the server, a sanitized summary is also forwarded to Discord, Slack, or a custom webhook; otherwise forwarding is skipped gracefully. The Pilot Study tab and form are hidden in `@media print` so they never interfere with the printable bout contract.
- **GitHub issue template:** `.github/ISSUE_TEMPLATE/pilot-feedback.yml` provides an **MMA Pilot Feedback** issue form (labels `pilot-feedback`, `mma`) with a privacy warning, required role dropdown, `preset_version` defaulting to `mma-v1`, and fields for missing clauses, printable PDF fit, and the biggest friction point.

### Developer Tools · Keys (Ed25519)

Create Contract mode does not need this tab.

- **Generate key pair** creates an Ed25519 key and shows the public key as your portable ID, plus a short fingerprint.
- **One-time use key** runs a self-test: it generates a non-extractable key, signs and verifies a payload, and drops the private key reference. Use the one-time mode in Raw Bundle for raw one-off signatures.

### Developer Tools · Raw Bundle

Fill in `type` (Contract or Review), optional `counterparty_pubkey`, `statement`, and `timestamp`. Pick the active key or a one-time use key, then **Sign & hash locally**.

- **Download bundle** saves the signed JSON.
- **Copy JSON** copies it.
- **Publish to OpenTimestamps** sends only the SHA-256 digest to the calendars. If a calendar accepts it, **Download .ots proof** saves a real `.ots` file. If every calendar fails (offline, rate-limited, blocked), the app creates a clearly named `.mock.ots.json` receipt instead and labels it **MOCK**. The signature and hash are still valid in that case; only the external timestamp is missing.
- **Pin to IPFS** (next to Publish) sends the signed bundle — no private keys, no IPFS metadata — to `POST /api/ipfs/pin`. With `PINATA_JWT` set it is pinned through Pinata and the panel shows the CID, a gateway link, and **Pinned · IPFS**. Without a JWT or if Pinata fails, it shows **MOCK · local** with a deterministic mock CID and the reason. **Include `ipfs_cid` in the downloaded bundle metadata** (checked by default) adds `ipfs_cid` (and `ipfs_mock: true` for mock pins) to the downloaded/copied JSON. Those fields are outside the canonical payload, so the signature and digest do not change. The pinned JSON is the bundle *without* `ipfs_cid`/`ipfs_mock`.
- After a one-time key signature, the private key reference has already been dropped.

### Developer Tools · For Developers

A short brief and contact path for contributors, auditors, and partners:

- **Brief:** zero-dependency Node.js, SHA-256 digests + salted party hashes (`SHA-256(name + ":" + 16-byte salt)`), OpenTimestamps across 4 calendar pools, PolyForm Noncommercial 1.0.0, and the passing `npm test` suite.
- **Scoped contribution areas:** IPFS pinning (`PINATA_JWT`), commission-specific PDF layouts, UI/UX refinements, and automated verification tooling.
- **Protected core:** hashing, salts, Ed25519 signatures, OTS anchoring, and Verify logic stay strictly deterministic and human-gated.
- **Inquiry form:** Name / Handle, Focus (`Contract Work`, `Technical Partner`, `Audit`, `Commercial License`), Email or Telegram, and a short message. Submitting generates a formatted summary with a one-click **Copy Summary** button and a pre-filled `mailto:lockekdauch@proton.me?subject=PTL%20MMA%20Developer%20Inquiry` link. The same submission is POSTed to `/api/pilot-feedback` with `role: "Developer / Partner"` and `agreed: true`; it is forwarded only if `PILOT_WEBHOOK_URL` is configured. Nothing is stored on disk.
- **Dormant Full Audit preview:** a hidden card (`#full-audit-preview`, `data-full-audit-enabled="false"`) sits below the inquiry form. It appears only when the `ptl-full-audit-enabled` meta flag (or an explicit runtime flag) is set to `true` and Advanced mode is active, and never during initialization or in Simple mode.
- **Print safety:** the header, navigation, Developer Tools tabs, and inquiry form are all hidden by `@media print` so the printable bout contract stays clean.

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

### Legal Diff review report export (`ptl-legal-review-<reference>-<report12>.json`)

```json
{
  "format": "ptl-legal-review-export-v1",
  "exported_at": "2026-12-30T12:00:00.000Z",
  "mode": "heuristic | external",
  "requested_mode": "heuristic | external",
  "warning": "<present when external fell back to heuristic>",
  "baseline_hash": "<64 hex: SHA-256 of the trimmed recorded baseline>",
  "baseline_terms": "<recorded baseline text>",
  "reference_id": "ref_exclusivity_bout",
  "reference_version": "0.2.0",
  "review_report": {
    "reference_id": "ref_exclusivity_bout",
    "reference_version": "0.2.0",
    "flags": [
      {
        "id": "EXCLUSIVITY_TERM_LONG",
        "severity": "major",
        "asymmetry_flag": true,
        "party_impact": "fighter",
        "clause_ref": "4.1",
        "summary": "…",
        "contract_excerpt": "…",
        "reference_excerpt": "…",
        "escalation_recommended": true
      }
    ],
    "escalation_required": true,
    "redline_draft": "…",
    "disclaimer": "This tool produces a structural comparison…"
  },
  "review_report_hash": "<64 hex: SHA-256 of canonical review_report>",
  "disclaimer": "This tool produces a structural comparison…"
}
```

`review_report.flags` is capped at 20 and sorted by severity (major before minor), `asymmetry_flag` (`true` before `false`), `party_impact` (`fighter`, `mutual`, `promoter`), then `clause_ref` lexicographically; a final flag with `id: "TRUNCATED"` is appended when more flags were dropped. Flag-only categories return a single `FLAG_ONLY_CONSULT_COUNSEL` notice and no `redline_draft`. When at least two major flags are present, an aggregate `ESCALATION_MULTI_MAJOR` flag is added alongside the individual major flags.

### Final Stamp Bundle (`ptl-final-stamp-<bout12>.json`, optional `.ots`)

```json
{
  "format": "ptl-final-stamp-bundle-v1",
  "version": 1,
  "bout_id": "<saved bout ID, or intake contract SHA-256 for an unsaved contract>",
  "final_text_sha256": "<64 hex: SHA-256 of reviewed text, plus accepted redline if redline_accepted>",
  "final_signature": "<base64url Ed25519 signature by the persistent key>",
  "ots_ref": "<calendar or mock reference bound to final_text_sha256>",
  "review_report_hash": "<64 hex>",
  "baseline_hash": "<64 hex>",
  "reference_id": "ref_exclusivity_bout",
  "reference_version": "0.2.0",
  "redline_accepted": true,
  "final_stamped_hash": "<64 hex>",
  "stamped_at": "2026-12-30T12:00:00.000Z",
  "public_key": "<base64url, 32 bytes — persistent identity>",
  "public_key_jwk": { "kty": "OKP", "crv": "Ed25519", "x": "…" },
  "disclaimer": "This stamp confirms the existence and integrity of the reviewed documents. It does not constitute legal advice or validation of contract enforceability.",
  "ots_status": "pending | mock",
  "ots_base64": "<base64 .ots bytes when ots_status is pending>",
  "signature_algorithm": "Ed25519",
  "signed_payload": { "format": "ptl-final-stamp-bundle-v1", "version": 1, "bout_id": "…", "final_text_sha256": "…", "review_report_hash": "…", "baseline_hash": "…", "reference_id": "…", "reference_version": "0.2.0", "redline_accepted": true, "ots_ref": "…", "stamped_at": "…", "disclaimer": "…" },
  "review_report": { "…": "the full review report object" },
  "legal_review_disclaimer": "This tool produces a structural comparison…"
}
```

`final_signature` signs the canonical JSON of `signed_payload` with the persistent `ptl.identity.v1` key. `final_stamped_hash` is the SHA-256 of the canonical JSON of `{ baseline_hash, final_signature, final_text_sha256, ots_ref, redline_accepted, reference_id, review_report_hash }`, so changing `redline_accepted` (or any bound hash/reference/signature) changes the stamped hash. `public_key` and `public_key_jwk` are the persistent identity public key.

### Bout `legal_lineage` and review-chain stages

A stamped bout in `ptl_mma_bouts_v1` gains an optional `legal_lineage` object (v0.1 records without it are left unchanged):

```json
{
  "baseline_hash": "<64 hex>",
  "baseline_ots_ref": null,
  "intake_doc_sha256": "<64 hex: SHA-256 of reviewed contract text>",
  "intake_filename": "contract.md | null",
  "intake_source": "paste | text-file",
  "review_report_hash": "<64 hex>",
  "reference_id": "ref_exclusivity_bout",
  "reference_version": "0.2.0",
  "flags": [ "sanitized review flags" ],
  "proposed_redline_hash": "<64 hex | null>",
  "redline_accepted": true,
  "final_stamped_hash": "<64 hex | null>",
  "final_ots_ref": "…",
  "final_signature": "<base64url | null>",
  "stamped_at": "2026-12-30T12:00:00.000Z"
}
```

Review chains in `ptl.review-chains.v1` keep the v0.1 shape `{ "<contractDigest>": [review1, review2, …] }`; Legal Diff appends stage entries to the same array beside signed review notes:

```json
{ "stage": "CLAUSE_REVIEWED | REDLINE_DRAFTED | FINAL_STAMPED", "at": "2026-12-30T12:00:00.000Z", "hash": "<64 hex>" }
```

`CLAUSE_REVIEWED.hash` is `review_report_hash`, `REDLINE_DRAFTED.hash` is `SHA-256(redline_draft)`, and `FINAL_STAMPED.hash` is `final_stamped_hash`. Chain keys are the saved bout digest, or the intake contract SHA-256 for an unsaved contract.

### Mock IPFS CID (`ptlmock…`)

Without a working Pinata JWT the pin endpoint derives a deterministic 59-character CID from the bundle's SHA-256:

```
cid = "ptlmock" + base32(sha256("ptl-ipfs-mock-v1:" + lowercase(digest_sha256)))[0..52]
```

The alphabet is lowercase RFC 4648 base32 (`a–z`, `2–7`). The `ptlmock` prefix cannot collide with a real CIDv0 (`Qm…`) or CIDv1 (`b…`). The matching bundle is kept only in the server's in-memory mock store and is fetched by the Verify tab when that CID is entered.

## Local server API

The static server also proxies OpenTimestamps so the browser does not hit calendar CORS or redirect behavior.

- `GET /api/health` returns provider availability booleans without secrets: `{ "providers": { "openai": false, "anthropic": false, "ollama": false }, "heuristic": true }` (booleans reflect whether the corresponding server environment variable is set).
- `POST /api/legal-review` accepts `{ baselineTerms, baselineHash, legalText, referenceId?, mode?, providerConfig? }`. `baselineTerms` is capped at **50 KB** and `legalText` at **200 KB** (HTTP 413 if exceeded). `baselineHash` must be a 64-character SHA-256 hex digest. `mode` defaults to `"heuristic"`; the other allowed value is `"external"`. `referenceId` is optional but must match an entry in `public/js/legal-templates.json` if present. Heuristic mode returns `200 { mode: "heuristic", review_report, report_hash, timing_ms }` and is deterministic/offline. When SATR activates for the contract text, `review_report` also carries `social_advertising`, `social_advertising_disclaimer`, and `financial_impact` (including its illustrative-model disclaimer) before `report_hash` is computed; inactive contracts keep the original report shape and hash. The SATR modules, `terms.json`, and `financial_model.json` are served read-only at `/modules/satr/*`. External mode uses `providerConfig.providerId` (`openai`, `anthropic`, or `ollama`) and optional `providerConfig.baseUrl` (HTTPS only; HTTP allowed only for localhost Ollama); any API-key-like field in `providerConfig` (keys matching `api_key`, `api-key`, `apiKey`, `key`, `token`, or `secret`, at any nesting depth) is rejected with `400 { error: "API keys must be configured via server environment variables, not passed in requests." }`. A missing server-side key returns `400 { error: "External mode requires server-side API key configuration. Set OPENAI_API_KEY or ANTHROPIC_API_KEY env var. Falling back to heuristic is recommended." }`. Configured external calls redact likely PII before `fetch()`, time out after 30 s, do not stream, and never log keys or provider config; if the provider fails, times out, or returns malformed JSON, the endpoint returns `200` with `mode: "heuristic"`, a `warning`, and the deterministic report. Flag-only categories also return the deterministic heuristic response with a warning in external mode.
- `POST /api/full-audit` is **disabled by default**: unless the server sets `FULL_AUDIT_ENABLED=true` exactly, any method returns `404 { "enabled": false, "error": "…" }`. When enabled, it accepts `{ "documents": [{ "id", "label", "role", "text" }] }` with up to 12 documents, 200 KB per document, and 1 MB total (413 if exceeded), roles `bout | addendum | release | roster`, unique ids, and rejects key-like fields anywhere in the body with `400`. Client options are ignored; the server loads its own reference library. It returns `200` with the deterministic audit report (`format: "ptl-full-audit-v1"`, `status: "scaffold-disabled-by-default"`, per-document review reports, `cross_document_checks`, `party_balance`, `summary`, exact `disclaimer`, and `full_audit_hash`).
- `POST /api/ots/stamp` with `{ "digest": "<64 hex>" }` tries all four calendars in parallel (8 s timeout each). It returns `{ "status": "stamped", "calendar", "ms", "ots_base64", "attempts" }` or `{ "status": "unavailable", "attempts" }`.
- `POST /api/ots/verify` with `{ "digest": "<64 hex>", "ots": "<base64 .ots>" }` returns `{ "status": "verified" | "pending" | "invalid", "digest_match", "attestations", "error?" }`.
- `POST /api/escrow/validate` with `{ "amount_usdt": 100 }` enforces the pilot cap: it returns `200 { "ok": true, "amount_usdt": 100, "max_usdt": 100, "threshold": "2 of 3" }` for `0 < amount_usdt <= 100` (at most two decimals), and `400 { "error": "…", "max_usdt": 100 }` for `100.01`, `0`, negative, missing, or non-numeric amounts. If an `"escrow"` object is included in the body (optionally with `"contract_digest"`), the full record shape, cap, threshold, signers, and contract binding are validated too.
- `POST /api/ipfs/pin` with the signed bundle JSON as the body (never a private key; fields matching private/secret/seed/mnemonic/passphrase/password/jwk are rejected with `400`). With `PINATA_JWT` set it uploads `pinataContent` (the bundle minus `ipfs_cid`/`ipfs_mock`) to Pinata and returns `{ "cid", "gateway_url", "mock": false }`. Without the JWT, or on any Pinata/network failure, it returns `{ "cid": "ptlmock…", "gateway_url": null, "mock": true, "reason": "…" }` and saves the bundle in the in-memory mock store. Both paths return HTTP 200 on success or graceful fallback.
- `GET /api/ipfs/fetch?cid=<cid>` resolves mock CIDs from the in-memory mock store (404 if missing) and real CIDs from public gateways in order (502 if all fail). It returns `{ "cid", "mock", "gateway_url", "source", "bundle" }`.
- `POST /api/pilot-feedback` accepts a Pilot Study feedback JSON body capped at **16 KB** (413 if exceeded). Required fields are `agreed`, `role`, and `contact` (400 if missing). Without `PILOT_WEBHOOK_URL` it returns `200 { "ok": true, "forwarded": false, "reason": "PILOT_WEBHOOK_URL not set" }`. With `PILOT_WEBHOOK_URL` set, it builds a sanitized summary (fields defensively truncated: role 80, nameOrg 120, contact 120, plannedBouts 40, mostUseful 300, missingClause 400, pdfFit 300, coldVerify 300, biggestFriction 500, presetVersion 32, plus an ISO timestamp) and POSTs `{ content, text, payload }` with `Content-Type: application/json` and an 8-second timeout, supporting Discord, Slack, and generic/n8n/Make webhooks. It returns `200 { "ok": true, "forwarded": <upstreamRes.ok>, "status": <upstreamRes.status> }`; parse or network errors return `500 { "ok": false, "error": "Invalid request or webhook error" }`. Nothing is stored on disk.

The default bind address is `127.0.0.1`; override with `HOST`. The server serves files only from `public/`, sets a restrictive Content-Security-Policy, and rejects bodies over 2 MB.

## Tests

```sh
npm test
```

Runs Node's built-in test runner covering canonical JSON, base64url helpers, public key normalization, persistent and one-time Ed25519 signing, OpenTimestamps serialization/parsing (multi-branch trees, long varints, block-height attestations), invalid proof rejection, IPFS helpers (deterministic mock CIDs, CID input normalization, Pinata upload and failure fallback, private-key rejection, mock store, and gateway fallback), Human Mode helpers (16-byte salts, salted party hashes, canonical simple-contract records, public bundles free of names/salts, private receipts, master validation errors, and chained review payloads), the MMA Fight Contract preset (deterministic terms compilation, whitespace/CRLF/numeric normalisation, money and title-bout formatting, field validation, and unchanged record/bundle hashing without leaking fighter names), Pilot Study helpers (required-field validation, optional bouts count, formatted summary, mailto subject/body encoding, and webhook payload shape), Developer Tools inquiry helpers (focus options, validation, summary, developer mailto subject/body, and feedback payload), My Bouts dashboard helpers (localStorage key and statuses, record validation/defaults, upsert preserving workflow status, status updates, summaries, JSON export/import, and merge behavior), and escrow helpers (100 USDT accept / 100.01 and 0 reject, deterministic escrow ID from contract digest + terms, record validation, 2-of-3 release and refund settlement, 1-of-3 never settling, duplicate/conflicting signers, and settlement digest stability). The suite currently has **179 tests** (the 65 v0.1 tests unchanged plus 32 v0.2 Legal Diff tests in `test/legal-review.test.mjs`, 10 Simple/Advanced mode tests in `test/ui-mode.test.mjs`, 6 landing-page/sample-report/routing tests in `test/landing.test.mjs`, 7 reference-contract tests in `test/reference-contract.test.mjs`, 9 simulated-results tests in `test/simulated-results.test.mjs`, 12 default-disabled Full Audit tests in `test/full-audit.test.mjs`, 17 SATR tests across `test/satr.test.mjs` (8 detection/grading tests) and `test/satr-integration.test.mjs` (9 report/aggregate/PDF/UI/server tests), and 21 SATR simulation tests in `test/satr-simulation.test.mjs`). The Legal Diff tests cover reference library structure (14 full + 4 flag-only with null reference language), baseline hash and flag sorting/cap/`TRUNCATED`, heuristic flags and escalation, redline draft and flag-only behaviour, review-chain stage helpers and v0.1/v0.2 compatibility, `legal_lineage` sanitize/upsert/merge/export preservation, Final Stamp bundle fields and `redline_accepted` hash binding, print CSS rules, PII redaction, and `GET /api/health` / `POST /api/legal-review` integration including size limits, forbidden provider key fields, external fallback, external PII redaction with a local mock provider, and exact disclaimers. The mode tests cover `ptl_mma_ui_mode` default/persistence, Simple and Advanced navigation order and labels, Simple markup hiding category pickers/mode radios/provider config/redline checkboxes/stage log, Simple redline default `redline_accepted: false`, auto-compare-all-14 aggregation with provenance and the global 20-flag cap plus `TRUNCATED`, the hash chain, `ptl_simple_reviews_v1` history with the **Reviewed ✓ · Stamped ✓** badge, and the dependency-free Simple report PDF. The landing tests cover the exact landing-page copy, pricing, pilot block, hero CTA hierarchy (**Try it now — free** → `/app`, email pilot, sample report, reference contract), required disclaimer, footer, absence of scripts/trackers/animations/inline styles/prohibited wording, the sample report PDF contents and deterministic regeneration, the app header link back to `/` and root-absolute asset/`fetch()` paths, and the routing: `GET /` and `/landing.html` (landing page), `GET /landing` and `/landing/` (301 → `/`), `GET /app` and `/app/` (app bytes), `/api/health`, `/js/app.js`, `/js/legal-templates.json`, `/sample-report.pdf`, `/landing.css`, `/reference-contract.css`, `/styles.css`, `/favicon.svg`, and 404 for unknown paths. The reference-contract tests cover the page's exact title/subtitle, top disclaimer, Parties + 14 clause headings + flag-only clause 15, notes, §0.8 disclaimer and top nav; its static/self-hosted/no-script/no-form constraints, prohibited words and absence of template variables; the landing quaternary CTA and Simple-mode Screen 1 link (new tab); the real 14-category pipeline yielding zero flags and no escalation on the example; heuristic rules accepting the balanced reference wording while still flagging one-sided wording (including a stray unilateral assignment sentence next to a mutual clause); and the `/reference-contract`, `/reference-contract/`, `/reference-contract.html`, `/reference-contract.css` routes plus 404s and unchanged `/` and `/app` routing. The simulated-results tests cover the manifest and all six fixture bundles, the exact simulated-projection disclaimer on every artifact, baseline/review/final hash recomputation, Ed25519 verification of Final Stamp and Public Proof Bundle signatures, re-running the 14-category heuristic engine to reproduce every stored `review_report_hash`, generator determinism, the Cases 3 and 5 roadmap-preview post-bout attestations, the Advanced-only injected tab vs. the 7-tab static nav and 2-tab Simple mode, prohibited-wording and third-party-script absence, and the `/sim-evidence/*`, `/js/sim-evidence.js`, and `/app` routes with security headers. The SATR tests cover `terms.json` loading and validation (12 unique terms, required fields, activation rules, `standard_triggers`), activation gating on both the phrase match and detected-term threshold, N/A rows with no inference, Red grading in a clause window with no cross-window leakage, Standard vs. Negotiable grading, negation-sensitive red words, anti-overfit mitigator tests for `SM-03` and `SM-06` (clause-scoped duration/fee thresholds, same-window only, long duration/no-fee/unrelated-window stay Red), weak-trigger non-activation (`SIM-E` equivalent), per-report and aggregate `social_advertising` + `financial_impact` shape, exact SATR and financial disclaimers, inactive report byte/schema stability (including the pre-SATR inactive hash guard), idempotent attachment across external + aggregate paths, canonical report-hash recomputation, external normalization, PDF and UI gating with AOC header/footer display-only chrome and `EXTRACTION EXPOSURE (ILLUSTRATIVE, USD)` / `Extraction multiple = exposure / purse` / `recoverable via suggested counters` labels (old display label absent, report keys unchanged), prohibited-wording and determinism checks, AGENTS/module documentation, and `/api/legal-review` plus read-only `/modules/satr/*` server tests with traversal rejection. The SATR simulation tests cover all seven fixtures (activation, red count, grades subset, notes, exposure/recoverable ranges, purse multiples), the inactive `$0`/empty behavior and omitted inactive `financial_impact`/`financial_disclaimer` parity with the live shape, the predatory before/after delta (8 Red → 0, $29k–$97k → $0–$5k, 14.5–48.5× → 0–2.5×), `SIM-F-open-ended-exclusivity` grading `SM-06` Negotiable with `Duration not specified — require a cap and fee.` plus fee-present and 90-day+fee cases, `SIM-D-predatory-after` containing the literal mitigators, `financial_model.json` validation and parity, defaults fallback for contracts with no override, unquantified `SM-07/08/11/12`, no double-count of `SM-01`/`SM-02` (with `SM-01` still present in `social_advertising`), exact line-item sums, explicit USD currency and assumptions appendix, canonical `report_hash` recomputation and tamper detection, simulation-only `modules/report.mjs` separation from the live path, report format continuity (`ptl-legal-review-all-v1` plus additive simulation/SATR fields), the financial disclaimer on every active report, and deterministic `simulations/satr/run.mjs` output to the gitignored `out/` directory. The Full Audit tests cover module constants and exact disclaimer, deterministic byte-identical reports and canonical `full_audit_hash` recomputation, reuse of the existing 14-category engine per document, the 20-flag cap with `TRUNCATED`, detection of exclusivity, purse, assignment, and likeness conflicts, clean aligned documents, party balance, input validation limits, the dormant default-off UI and unchanged 7-tab/2-tab navigation contract, prohibited-wording absence, and three spawned servers proving `POST /api/full-audit` is disabled when `FULL_AUDIT_ENABLED` is unset or `TRUE`, enabled only for exactly `true`, ignores client options, and enforces limits and key-field rejection.

## Project layout

```
server.mjs          static server + OTS, IPFS, escrow validation, optional pilot feedback webhook, v0.2 Legal Diff endpoints, read-only /modules/satr/* serving (including financial_model.json), and the default-disabled env-gated Full Audit endpoint (Node built-ins only)
modules/report.mjs  shared simulation report builder: existing ptl-legal-review-all-v1 report plus additive SATR/simulation blocks and report_hash (Node built-ins only)
.github/ISSUE_TEMPLATE/pilot-feedback.yml  GitHub issue form for structured MMA pilot feedback
lib/ots.mjs         .ots wrapping, parsing, calendar submission, Bitcoin header check
lib/ipfs.mjs        Pinata upload, local mock CID/store, gateway fetch
public/index.html   tabbed app UI served at /app (brand links back to /): Create Contract (with optional escrow and MMA preset), My Bouts, Verify, Why PTL, Pilot Study, Legal Diff, Developer Tools (Keys, Raw Bundle, For Developers), plus print-only Final Stamp Addendum
public/landing.html static marketing landing page served at / (no JS, no third-party assets)
public/landing.css  dark calm styling for the landing page
public/reference-contract.html  static Reference Contract Example reading page served at /reference-contract.html (no JS, no fillable fields)
public/reference-contract.css  page-specific document typography for the reference contract example (loads after landing.css)
public/sample-report.pdf  static sample Simple-mode review report linked from the landing page
public/styles.css   responsive light/dark styling and print/addendum rules
public/js/app.js    UI wiring, Simple/Advanced mode switching, simple-contract + escrow + review flow, My Bouts dashboard, Legal Diff workflow, Simple review flow, verification, downloads, drag and drop
public/js/ui-mode.js  Simple/Advanced mode helpers: mode storage, tab order/labels, Simple all-category aggregation, Simple history persistence, dependency-free Simple report PDF
public/js/simple.js Human Mode helpers: salts, salted party hashes, bundles, private receipts, review payloads
public/js/mma.js   MMA Fight Contract preset: deterministic structured-field terms compiler
public/js/bouts.js My Bouts dashboard helpers: localStorage parsing, record validation, upsert/status/delete, summaries, JSON export/import, optional legal_lineage preservation
public/js/legal-review.js  Legal Diff helpers: reference library lookup, heuristic rules, flag sorting/cap, redline draft, review-chain stages, PII redaction, Final Stamp hashing/bundle, legal_lineage sanitizer
public/js/full-audit.js  default-disabled Full Audit module: document validation, per-document 14-category review, four cross-document checks, party balance, canonical SHA-256 full_audit_hash
modules/satr/terms.json  SATR clause library: 12 terms, activation.any_of, triggers/red_triggers/standard_triggers, severity, favours, counters
modules/satr/module.md  SATR module contract: role, activation, deterministic detection/grading, output shape and guardrails
modules/satr/loader.mjs  SATR terms.json loader/validator (Node fs and browser fetch) plus the exact screening disclaimer
modules/satr/detect.mjs  SATR clause-window splitter, deterministic trigger/red/standard matching and one-row-per-term grading
modules/satr/activation.mjs  SATR activation gate (activation phrase AND min_terms_found)
modules/satr/report.mjs  SATR section builder/attachment helper (returns reports unchanged when inactive; adds financial_impact when active)
modules/satr/financial.mjs  SATR illustrative exposure model: term-to-dollar mapping, ranges, recoverable, purse multiple, line items, assumptions, financial disclaimer
modules/satr/financial_model.json  illustrative financial defaults (3–10 year horizon, 70%/90% recoverable fractions) and per-scenario overrides
modules/satr/index.mjs  SATR public barrel exporting loader, detection, activation, report and financial helpers
simulations/satr/  six SATR fixtures, expected outputs, financial_model copy and runnable zero-dependency driver (README.md; out/ gitignored)
public/js/legal-templates.json  v0.2 reference library: 18 MMA clause categories (14 full references + 4 flag-only)
public/js/sim-evidence.js  shared helpers/constants for Simulated Results: disclaimer, prohibited phrases, case URLs, review runner, live evidence verification
public/sim-evidence/  deterministic static fixtures: manifest.json + six case-0N-*.json simulated proof bundles (generated, committed)
public/sim-evidence/manifest.json  Simulated Results metrics, comparison rows, case index, limits, live-pilot contact
public/sim-evidence/case-01-marcus-vale.json … case-06-dario-reyes.json  six fictional case fixtures with real SHA-256/Ed25519 evidence and mock OTS receipts
public/js/pilot.js Pilot Study helpers: validation, formatted summary, mailto link, webhook payload
public/js/developer.js Developer Tools inquiry helpers: validation, summary, mailto link, feedback payload
public/js/escrow.js USDT 2-of-3 escrow helpers: cap validation, escrow ID, sign-offs, settlement receipt
public/js/identity.js  key generation, storage, signing, ephemeral key handling
public/js/canonical.js canonical JSON and encoding helpers
public/js/ots.js    browser calls to the local OTS endpoints, mock receipt, downloads
public/js/ipfs.js   browser calls to the local IPFS pin/fetch endpoints
test/core.test.mjs  core unit tests
test/ipfs.test.mjs  IPFS unit tests
test/simple.test.mjs  Human Mode unit tests
test/mma.test.mjs  MMA Fight Contract preset compiler tests
test/bouts.test.mjs  My Bouts dashboard helper tests
test/legal-review.test.mjs  v0.2 Legal Diff unit, print CSS, backward-compatibility, and server endpoint integration tests
test/ui-mode.test.mjs  v0.2 Simple/Advanced mode, Simple aggregation/history/PDF, and mode markup tests
test/landing.test.mjs  landing page copy/constraints, sample report PDF, app link/absolute paths, and / vs /app vs /landing route tests
test/reference-contract.test.mjs  reference contract example page content/safety constraints, landing + Simple-mode links, zero-flag pipeline and heuristic rule tests, and reference-contract routes
test/simulated-results.test.mjs  Simulated Results manifest/fixture integrity, hash-chain + Ed25519 + heuristic reproduction tests, Advanced-only tab/safety/prohibited-wording checks, and /sim-evidence routes
test/full-audit.test.mjs  Full Audit determinism, cross-document checks, validation limits, dormant UI/nav contract, prohibited-wording checks, and default-disabled / env-gated POST /api/full-audit server tests
test/satr.test.mjs  SATR terms validation, activation gate, detection/grading, clause-window isolation and weak-trigger non-activation tests
test/satr-integration.test.mjs  SATR report/aggregate/external/PDF/UI integration, byte-identity/idempotency checks, docs, prohibited wording, and /api/legal-review + /modules/satr routes
test/satr-simulation.test.mjs  six-scenario SATR simulation: expected activation/red/exposure/purse values, inactive $0, before/after delta, financial model validation, unquantified and no-double-count rules, driver output determinism
scripts/build-sample-report.mjs  deterministic generator for public/sample-report.pdf
scripts/generate-sim-evidence.mjs  deterministic generator for public/sim-evidence/ (manifest + six case proof bundles, signed with fixed sim-demo-key)
test/pilot.test.mjs  Pilot Study form helper tests
test/developer.test.mjs  Developer Tools inquiry helper tests
test/escrow.test.mjs  USDT escrow cap and 2-of-3 threshold tests
```

## Licensing

This MMA implementation is **source-available** under the **PolyForm Noncommercial License 1.0.0**. Non-commercial study, testing, and personal use are permitted under the license. **Commercial use requires written permission** from the author.

- License text: [LICENSE](LICENSE)
- License reference: <https://polyformproject.org/licenses/noncommercial/1.0.0/>
- Commercial licensing, pilot inquiries, and permissions: **lockekdauch@proton.me**

PolyForm Noncommercial 1.0.0 is a source-available license, not an OSI-approved open-source license. See [CONTRIBUTING.md](CONTRIBUTING.md) for feedback and pull-request guidance.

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
- **Legal Diff is a structural reference comparison, not a legal service.** Its 14 full categories use deterministic keyword/quantity heuristics that flag deviations from bundled reference language; they do not exhaustively model every clause, and the 4 flag-only categories perform no comparison at all. There is no PDF text extraction, no multi-language support, no streaming, no commission or union rule checking, no automated attorney referral, and no signable contract template. Reference language is a comparison baseline only — always consult licensed counsel in the relevant jurisdiction before signing.
- **`baseline_hash` records intent; it is not compared.** `baselineTerms` is trimmed, hashed into `baseline_hash`, stored in the lineage/bundle, and never read by any heuristic rule. Editing the baseline changes `baseline_hash` and the Final Stamp hash, but it does not change the flags or redline — those come only from comparing the contract text against the selected reference language. A saved bout's prefill is a convenience and its text remains editable.
- **Legal Diff external mode sends redacted contract text to a third party.** Only use external mode when the server operator has configured a provider and the contract text may be shared with that provider. PII redaction is pattern-based and may miss identifiers; names embedded in unusual forms can remain. Heuristic mode is fully local/offline. External responses are validated and capped, but an LLM may still misclassify clauses; the deterministic heuristic is returned instead when the provider fails.
- **Final Stamp proves integrity of a local lineage record, not enforceability.** It is signed with the same unencrypted persistent `ptl.identity.v1` key used elsewhere in the demo and anchors `final_text_sha256` (reviewed text, plus any accepted redline) with OpenTimestamps. It does not validate that the reference language is enforceable, that the contract is lawful, or that any party signed. A pending OTS proof is not yet Bitcoin-anchored, and a mock OTS reference is not an external timestamp. The addendum is hidden on screen and in normal print, appears only in the opt-in addendum print layout, and is not a substitute for the full contract or legal review.
