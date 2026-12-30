#!/usr/bin/env node
/**
 * Build the static Simulated Results evidence fixtures under
 * `public/sim-evidence/`.
 *
 * Every case is generated with the real deterministic 14-category heuristic
 * pipeline (`runLegalReview` + `aggregateSimpleReviews`), a deterministic
 * `sim-demo-key` Ed25519 keypair, canonical JSON/SHA-256 hash chaining, and
 * mock-labelled OpenTimestamps receipts (fixtures are built offline, so no
 * OpenTimestamps calendar is contacted).
 *
 * The artifacts are SIMULATED PROJECTIONS — NOT MEASURED DATA. Fictional
 * fighters, managers, and promoters. The hashes, signatures, and receipts are
 * real and verifiable.
 *
 *   node scripts/generate-sim-evidence.mjs
 *
 * Output is deterministic for a given script + reference library.
 */
import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { bytesToB64url, canonicalJSON, sha256Hex } from '../public/js/canonical.js';
import {
  FINAL_STAMP_DISCLAIMER,
  FINAL_STAMP_FORMAT,
  FINAL_STAMP_VERSION,
  buildFinalStampBundle,
  computeBaselineHash,
  computeFinalStampedHash
} from '../public/js/legal-review.js';
import { SIMPLE_REFERENCE_SCOPE } from '../public/js/ui-mode.js';
import {
  SIM_CASE_FORMAT,
  SIM_DEMO_KEY_DERIVATION,
  SIM_DEMO_KEY_NOTE,
  SIM_DEMO_KEY_TAG,
  SIM_DISCLAIMER,
  SIM_MANIFEST_FILE,
  SIM_MANIFEST_FORMAT,
  runSimCaseReview,
  simFlagsSummary,
  verifySimCaseEvidence
} from '../public/js/sim-evidence.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUTPUT_DIR = path.join(ROOT, 'public', 'sim-evidence');
const encoder = new TextEncoder();

export const SIM_SIMULATION = {
  horizon_months: 18,
  fighters: 12,
  contracts_reviewed: 24,
  featured_case_studies: 6
};

export const SIM_METRICS = {
  adverse_clauses_caught: { baseline: 0, with_ptl: 9 },
  disputes: { baseline: 4, with_ptl: 1, reduction_pct: 75 },
  dispute_cycle_time: {
    baseline: '4 months',
    with_ptl: '3 weeks',
    baseline_days: 120,
    with_ptl_days: 21
  },
  estimated_legal_dispute_cost_saved_usd: { min: 48000, max: 70000 },
  total_effort_hours: 2.5
};

export const SIM_COMPARISON = [
  {
    measure: 'Contracts reviewed',
    without_ptl: '24 signed ad hoc, no systematic reference check',
    with_ptl: '24 reviewed against all 14 reference categories'
  },
  {
    measure: 'Adverse clauses caught',
    without_ptl: '0',
    with_ptl: '9'
  },
  {
    measure: 'Disputes',
    without_ptl: '4',
    with_ptl: '1 (−75%)'
  },
  {
    measure: 'Dispute cycle time',
    without_ptl: '4 months',
    with_ptl: '3 weeks'
  },
  {
    measure: 'Estimated legal / dispute cost',
    without_ptl: 'Baseline dispute costs',
    with_ptl: '$48k–$70k saved'
  },
  {
    measure: 'Total effort',
    without_ptl: 'Not tracked',
    with_ptl: '2.5 hrs'
  }
];

export const SIM_WHAT_IT_DOES_NOT_PROVE = [
  {
    title: 'Promoter cooperation is assumed',
    detail:
      'The projection assumes a promoter shares complete contract text and honors the stamped record. In practice, adoption depends on counterparty buy-in; a fighter-side review cannot force a promoter to participate.'
  },
  {
    title: 'The heuristic review engine has limits',
    detail:
      'PTL compares clause text against 14 reference categories with deterministic rules. It can miss uncommon wording or flag language that is acceptable in context. It is a structural comparison, not legal advice, and attorney review remains necessary for major flags.'
  },
  {
    title: 'A hash chain is not legal enforcement',
    detail:
      'Hashes, Ed25519 signatures, and receipts prove what text existed, who signed it, and that it has not changed. They do not prove that a clause is enforceable or that a party will comply; enforcement still runs through counsel, commissions, arbitration, or courts.'
  },
  {
    title: 'Nothing here is measured field data',
    detail:
      'The fighters, managers, promoters, bouts, and dollar outcomes are fictional and modeled from documented MMA contract failure patterns. The 2.5-hour effort figure and $48k–$70k savings range are projections, not observed averages.'
  },
  {
    title: 'Offline OTS receipts are mock-labelled',
    detail:
      'These fixtures are built offline, so each OpenTimestamps receipt is explicitly marked mock: true. The SHA-256 hashes and Ed25519 signatures are still real and verifiable; only the external Bitcoin timestamp is absent.'
  }
];

const CLAUSE_TITLES = {
  1: 'Exclusivity',
  2: 'Term and Duration',
  3: 'Purse and Payment Schedule',
  4: 'Cancellation and Replacement',
  5: 'Medical Suspension',
  6: 'Matchmaking and Opponent Approval',
  7: 'Weight-Cut and Missed Weight Penalties',
  8: 'Termination for Cause',
  9: 'Mutual Termination Rights',
  10: 'Pay-Per-View and Revenue Share',
  11: 'Likeness and Image Rights',
  12: 'Sponsorship Rights',
  13: "Champion's Clause",
  14: 'Assignment and Transfer'
};

/** Balanced illustrative reference-style clauses; overrides create each flaw. */
const BASE_CLAUSES = {
  1: "Fighter grants Promoter exclusive rights to promote Fighter's professional mixed martial arts bouts for a period not exceeding 24 months from the date of execution, within a geographic radius not exceeding 500 miles of a designated city, subject to Promoter offering Fighter not fewer than three (3) bouts during the term.",
  2: 'This Agreement commences on the date of execution and expires at the end of the initial term specified in Section 1, unless earlier ended or extended as provided herein.',
  3: 'Promoter shall pay Fighter a contracted purse of $10,000 for each bout, payable 50% upon execution of the bout agreement and 50% upon completion of the bout. Payment shall be made by bank wire within five (5) business days of completion. Any deductions for taxes, commission fees, or agreed expenses shall be itemized in writing prior to payment.',
  4: "If a bout is cancelled by Promoter for any reason other than Fighter's breach or a commission ruling, Promoter shall pay Fighter 50% of the contracted purse unless a replacement bout is offered and accepted. If a bout is cancelled because Fighter is ruled out by the commission, neither Party owes a cancellation fee and Promoter shall offer a replacement bout within 90 days.",
  5: "If Fighter is placed on medical suspension by a regulatory body, Promoter shall hold Fighter's contract position and reschedule the bout within 120 days of the suspension lifting. Promoter shall not reduce Fighter's contracted purse due to a medically required reschedule.",
  6: 'Promoter has the right to propose opponents and bout dates. Fighter has the right to reasonable approval of opponents, which shall not be unreasonably withheld. Both Parties shall cooperate in good faith to schedule bouts. Bout offers and opponent changes shall be provided to Fighter with not fewer than 14 days prior written notice.',
  7: "Fighter shall make the contracted weight on the contracted weigh-in date. If Fighter misses weight, Fighter may be fined up to 20% of purse, with 50% of that fine paid to the opponent. Promoter bears any commission-levied fines not caused by Fighter's breach.",
  8: 'Either Party may terminate this Agreement for material breach by the other Party, provided the breaching Party is given written notice and 30 days to cure. If not cured within 30 days, termination is effective on the 31st day.',
  9: "Either Party may terminate this Agreement without cause upon 60 days' written notice. Upon such termination, Promoter shall pay Fighter all earned but unpaid purse amounts within 30 days.",
  10: "If a bout is featured on a pay-per-view event, Fighter shall receive points on net pay-per-view revenues as specified in Schedule A to be attached. The calculation methodology and payment schedule shall be provided in writing within 30 days of the event, and Fighter shall have the right to audit the Promoter's books and records relating to the calculation.",
  11: "Fighter grants Promoter a limited license to use Fighter's name, likeness, and biographical information for the promotion of events under this Agreement. This license does not extend to merchandise, video games, or use after the term without separate written consent.",
  12: "Fighter has the right to wear approved sponsors during bouts, subject to commission rules. Promoter shall not unreasonably withhold approval of sponsors who are not competitors of Promoter's sponsors.",
  13: "If Fighter wins a championship during the term, Promoter may offer an extension of up to 12 months, subject to mutual agreement. Fighter retains the right to decline the extension without penalty.",
  14: 'Neither Party may assign or transfer this Agreement without the written consent of the other Party. Consent shall not be unreasonably withheld.'
};

export const SIM_CASES = [
  {
    id: 'case-01-marcus-vale',
    number: 1,
    title: '48-month exclusivity with no guaranteed bouts',
    fighter: 'Marcus Vale',
    manager: 'Tessa Lindqvist',
    promoter: 'Meridian Fight League',
    reviewed_at: '2026-01-14T09:30:00.000Z',
    stamped_at: '2026-01-14T09:32:00.000Z',
    archetype: {
      id: 'exclusivity_overreach',
      label: 'Exclusivity overreach',
      description:
        'A multi-year exclusive term, unlimited territory, and no minimum bout guarantee leave the fighter locked to one promoter with no path to a fight.'
    },
    baseline:
      'What Marcus Vale understood was promised (audit record only — not compared against the contract): a two-year exclusive promotional deal with at least three bouts and a regional territory.',
    scenario_summary:
      'Marcus Vale signs a four-year exclusive deal after a verbal promise of regular bouts. The written text contains no bout guarantee, no geographic limit, and a 48-month term. The review catches the overreach before stamping and the manager renegotiates to a 24-month, 500-mile, three-bout term.',
    simulated_outcome:
      'Exclusivity overreach flagged before signing; manager returns to the promoter with the 24-month / 500-mile / three-bout reference baseline.',
    overrides: {
      1: "Fighter grants Promoter exclusive rights to promote Fighter's professional mixed martial arts bouts for a period of 48 months from the date of execution, with no geographic limit, and Promoter has no obligation to offer any minimum number of bouts."
    }
  },
  {
    id: 'case-02-dante-cross',
    number: 2,
    title: "Purse deductions at the promoter's sole discretion",
    fighter: 'Dante Cross',
    manager: 'Ruben Alvarez',
    promoter: 'Ironwood Combat Series',
    reviewed_at: '2026-02-03T11:00:00.000Z',
    stamped_at: '2026-02-03T11:01:00.000Z',
    archetype: {
      id: 'unbounded_purse_deductions',
      label: 'Unbounded purse deductions',
      description:
        'The promoter may deduct travel, licensing, and training costs from the contracted purse at its sole discretion and without limit.'
    },
    baseline:
      'What Dante Cross understood was promised (audit record only — not compared against the contract): a $12,000 purse per bout with only taxes and commission fees deducted and itemized in writing.',
    scenario_summary:
      'Dante Cross agrees to a $12,000 purse. The illustrative clause lets the promoter deduct taxes, travel, licensing, and training expenses at its sole discretion and without limit. The review flags the unbounded deduction language before the bout agreement is stamped.',
    simulated_outcome:
      'Unbounded deduction flagged before signing; manager requires itemized deductions and a written cap before the Final Stamp is generated.',
    overrides: {
      3: 'Promoter shall pay Fighter a contracted purse of $12,000 for each bout. Promoter may deduct taxes, travel, licensing, and training expenses from the purse at its sole discretion and without limit.'
    }
  },
  {
    id: 'case-03-rafael-okafor',
    number: 3,
    title: 'Medical suspension treated as a fighter breach',
    fighter: 'Rafael Okafor',
    manager: 'Nia Mensah',
    promoter: 'Meridian Fight League',
    reviewed_at: '2026-03-11T14:15:00.000Z',
    stamped_at: '2026-03-11T14:18:00.000Z',
    archetype: {
      id: 'medical_suspension_penalty',
      label: 'Medical suspension penalty',
      description:
        'A commission medical suspension is deemed a fighter breach, forfeiting payments and removing any rescheduling protection.'
    },
    baseline:
      'What Rafael Okafor understood was promised (audit record only — not compared against the contract): the promoter would hold his contract position and reschedule after a commission medical suspension, without reducing his purse.',
    scenario_summary:
      'Rafael Okafor faces a possible commission medical suspension after a hard weight cut. The illustrative clause deems any medical suspension a fighter breach, forfeits all payments, and makes the fighter bear medical costs. The review flags both the penalty and the missing rescheduling protection.',
    simulated_outcome:
      'Medical-suspension penalty flagged before signing; the reschedule and purse-protection language is restored. The roadmap preview shows how a future post-bout attestation could record a 90-day suspension and the honored reschedule.',
    overrides: {
      5: 'Any medical suspension imposed on Fighter shall be deemed a breach of this Agreement by Fighter, and Fighter forfeits all payments. Fighter bears all medical costs.'
    },
    post_bout_attestation: {
      bout_id: 'sim-bout-okafor-01',
      event: 'Meridian Fight League 07 (fictional)',
      bout_date: '2026-04-18',
      fighter: 'Rafael Okafor (fictional)',
      opponent: 'Fictional opponent — D. Mercer',
      result: 'win by unanimous decision',
      contracted_purse_usd: 15000,
      paid_usd: 15000,
      commission_medical_suspension_days: 90,
      rescheduled_bout_date: '2026-08-22',
      reschedule_deadline_days: 120,
      dispute_status: 'no dispute — reschedule honored within 120 days'
    }
  },
  {
    id: 'case-04-andre-kovac',
    number: 4,
    title: 'Opponent changes without approval and only 7 days notice',
    fighter: 'Andre Kovac',
    manager: 'Simone Duarte',
    promoter: 'Coastal Cage Championship',
    reviewed_at: '2026-04-22T16:05:00.000Z',
    stamped_at: '2026-04-22T16:07:00.000Z',
    archetype: {
      id: 'unilateral_matchmaking',
      label: 'Unilateral matchmaking',
      description:
        'The promoter selects and changes opponents at sole discretion without fighter approval and with less than 14 days notice.'
    },
    baseline:
      'What Andre Kovac understood was promised (audit record only — not compared against the contract): reasonable approval of opponents and at least 14 days notice of bout offers or opponent changes.',
    scenario_summary:
      'Andre Kovac accepts a bout on the understanding that he approves opponents. The illustrative clause grants the promoter sole discretion to change opponents at any time without fighter approval and with only 7 days notice. The review flags the short notice before the change is locked in.',
    simulated_outcome:
      'Short-notice matchmaking flagged before signing; manager restores the 14-day notice floor and reasonable opponent-approval language.',
    overrides: {
      6: 'Promoter has sole discretion to select opponents and may change the opponent at any time without Fighter approval. Promoter shall provide Fighter with 7 days notice of opponent changes.'
    }
  },
  {
    id: 'case-05-jun-tan',
    number: 5,
    title: 'Pay-per-view revenue retained with no audit right',
    fighter: 'Jun Tan',
    manager: 'Hana Mori',
    promoter: 'Ironwood Combat Series',
    reviewed_at: '2026-05-19T10:45:00.000Z',
    stamped_at: '2026-05-19T10:48:00.000Z',
    archetype: {
      id: 'ppv_revenue_opacity',
      label: 'PPV revenue opacity',
      description:
        'The promoter retains all pay-per-view revenue, deducts expenses at sole discretion, defines no revenue pool, and grants no audit right.'
    },
    baseline:
      'What Jun Tan understood was promised (audit record only — not compared against the contract): points on net pay-per-view revenues, a written calculation within 30 days, and the right to audit the promoter’s books.',
    scenario_summary:
      'Jun Tan is offered a headline bout on pay-per-view. The illustrative clause lets the promoter retain all pay-per-view revenue and deduct expenses at sole discretion, with no revenue definition, no audit right, and no fighter share. The review flags the revenue opacity.',
    simulated_outcome:
      'PPV opacity flagged before signing; the net-revenue definition, written calculation, and audit right are restored. The roadmap preview shows how a future post-bout attestation could record a paid PPV share and audit window.',
    overrides: {
      10: 'If a bout is featured on a pay-per-view event, Promoter shall retain all pay-per-view revenue and may deduct expenses from revenue at its sole discretion and without limit. Fighter shall receive no share of revenue.'
    },
    post_bout_attestation: {
      bout_id: 'sim-bout-tan-01',
      event: 'Ironwood Combat Series 12 (fictional)',
      bout_date: '2026-06-13',
      fighter: 'Jun Tan (fictional)',
      opponent: 'Fictional opponent — R. Sato',
      result: 'win by submission',
      contracted_purse_usd: 18000,
      ppv_share_paid_usd: 9500,
      ppv_revenue_reported_usd: 95000,
      calculation_delivered_within_days: 30,
      audit_window_days: 30,
      dispute_status: 'no dispute — calculation delivered and audit right available'
    }
  },
  {
    id: 'case-06-dario-reyes',
    number: 6,
    title: 'One-sided termination and free assignment',
    fighter: 'Dario Reyes',
    manager: 'Camila Torres',
    promoter: 'Meridian Fight League',
    reviewed_at: '2026-06-09T13:20:00.000Z',
    stamped_at: '2026-06-09T13:23:00.000Z',
    archetype: {
      id: 'asymmetric_termination_and_assignment',
      label: 'Asymmetric termination and assignment',
      description:
        'The promoter may terminate immediately without cure and without cause, while the fighter has no termination right and the promoter may assign the agreement without consent.'
    },
    baseline:
      'What Dario Reyes understood was promised (audit record only — not compared against the contract): either party could terminate after a 30-day cure period or on 60 days notice, and neither party could assign without written consent.',
    scenario_summary:
      'Dario Reyes is asked to sign a multi-fight deal with a promoter he has worked with for two years. The illustrative clauses let the promoter terminate immediately without cure and without cause, deny the fighter any termination right, and let the promoter assign the agreement without consent. The review flags the asymmetry before signing.',
    simulated_outcome:
      'Asymmetric termination and unilateral assignment flagged before signing; manager restores mutual cure, mutual notice, and written-consent assignment language.',
    overrides: {
      8: 'Promoter may terminate this Agreement immediately upon any suspected breach, without notice and with no opportunity to cure. Fighter has no right to terminate this Agreement.',
      9: 'Promoter may terminate this Agreement without cause at any time. Fighter has no right to terminate this Agreement.',
      14: "Promoter may assign or transfer this Agreement to any third party without Fighter's consent. Fighter may not assign this Agreement."
    }
  }
];

/**
 * Fixed demo-only Ed25519 keypair derived from a public string. Deterministic,
 * clearly tagged (`sim-demo-key`), and never a user identity or real secret.
 */
export function simDemoIdentity() {
  const seed = createHash('sha256').update(SIM_DEMO_KEY_DERIVATION).digest();
  const pkcs8Prefix = Buffer.from('302e020100300506032b657004220420', 'hex');
  const privateKey = createPrivateKey({
    key: Buffer.concat([pkcs8Prefix, seed]),
    format: 'der',
    type: 'pkcs8'
  });
  const spki = createPublicKey(privateKey).export({ format: 'der', type: 'spki' });
  const rawPublic = new Uint8Array(spki.subarray(spki.length - 32));
  const publicKey = bytesToB64url(rawPublic);
  const publicKeyJwk = { kty: 'OKP', crv: 'Ed25519', x: publicKey };
  return { privateKey, publicKey, publicKeyJwk };
}

/** Build illustrative clause text for a case (banner + preamble + 14 clauses). */
export function composeSimContractText(overrides = {}) {
  const lines = [
    'SIMULATED PROJECTION — NOT MEASURED DATA. Fictional fighters, managers, and promoters.',
    'ILLUSTRATIVE BOUT AGREEMENT CLAUSE TEXT — built for the PTL MMA Simulated Results demo.',
    '',
    'This Professional Mixed Martial Arts Bout Agreement is entered into by Promoter and Fighter (each, a "Party").'
  ];
  for (let i = 1; i <= 14; i += 1) {
    lines.push(`${i}. ${CLAUSE_TITLES[i]}. ${overrides[i] ?? BASE_CLAUSES[i]}`);
  }
  return lines.join('\n');
}

function mockOtsReceipt(digestHex, createdAt, attests, reason) {
  return {
    format: 'ptl-mock-ots-v1',
    mock: true,
    digest_sha256: digestHex,
    created_at: createdAt,
    reason,
    calendar_attempts: [],
    attests,
    note: 'This is NOT an OpenTimestamps proof. The simulated proof bundle is still cryptographically signed and hashed; only the external timestamp is mock-labelled because these fixtures are generated offline.'
  };
}

function buildProofBundleStatement({
  caseId,
  fighter,
  manager,
  promoter,
  archetype,
  baselineHash,
  reviewHash,
  finalStampedHash
}) {
  return (
    `${SIM_DISCLAIMER} Simulated Final Stamp Public Proof Bundle for ${caseId}: ` +
    `fictional fighter ${fighter}, fictional manager ${manager}, fictional promoter ${promoter}. ` +
    `Failure archetype: ${archetype.label}. ` +
    `Hash chain — baseline ${baselineHash}; review ${reviewHash}; final ${finalStampedHash}.`
  );
}

export async function buildSimEvidence() {
  const library = JSON.parse(
    await readFile(path.join(ROOT, 'public', 'js', 'legal-templates.json'), 'utf8')
  );
  const identity = simDemoIdentity();
  const cases = [];

  for (const def of SIM_CASES) {
    const contractText = composeSimContractText(def.overrides);
    const aggregate = await runSimCaseReview(library, {
      legalText: contractText,
      baselineTerms: def.baseline
    });

    const baselineHash = await computeBaselineHash(def.baseline);
    const intakeDocSha256 = await sha256Hex(encoder.encode(contractText));
    const finalText = contractText;
    const finalTextSha256 = await sha256Hex(encoder.encode(finalText));
    const reviewReportHash = aggregate.report_hash;
    // Mock OTS reference: fixtures are offline and never contact a calendar.
    const otsRef = `mock (simulated projection — offline fixture build, no OpenTimestamps calendar contacted) · ${finalTextSha256}`;

    const signedPayload = {
      format: FINAL_STAMP_FORMAT,
      version: FINAL_STAMP_VERSION,
      bout_id: intakeDocSha256,
      final_text_sha256: finalTextSha256,
      review_report_hash: reviewReportHash,
      baseline_hash: baselineHash,
      reference_id: SIMPLE_REFERENCE_SCOPE,
      reference_version: library.version,
      redline_accepted: false,
      ots_ref: otsRef,
      stamped_at: def.stamped_at,
      disclaimer: FINAL_STAMP_DISCLAIMER
    };
    const payloadBytes = Buffer.from(canonicalJSON(signedPayload), 'utf8');
    const signatureBytes = sign(null, payloadBytes, identity.privateKey);
    if (!verify(null, payloadBytes, createPublicKey(identity.privateKey), signatureBytes)) {
      throw new Error(`Simulated Final Stamp signature failed self-verification for ${def.id}.`);
    }
    const finalSignature = bytesToB64url(new Uint8Array(signatureBytes));
    const finalStampedHash = await computeFinalStampedHash({
      finalTextSha256,
      finalSignature,
      otsRef,
      reviewReportHash,
      baselineHash,
      referenceId: SIMPLE_REFERENCE_SCOPE,
      redlineAccepted: false
    });

    const bundle = buildFinalStampBundle({
      boutId: intakeDocSha256,
      finalTextSha256,
      finalSignature,
      otsRef,
      reviewReportHash,
      baselineHash,
      referenceId: SIMPLE_REFERENCE_SCOPE,
      referenceVersion: library.version,
      redlineAccepted: false,
      finalStampedHash,
      stampedAt: def.stamped_at,
      publicKey: identity.publicKey,
      publicKeyJwk: identity.publicKeyJwk
    });
    bundle.signature_algorithm = 'Ed25519';
    bundle.key_tag = SIM_DEMO_KEY_TAG;
    bundle.key_note = SIM_DEMO_KEY_NOTE;
    bundle.signed_payload = signedPayload;
    bundle.ots_receipt = mockOtsReceipt(
      finalTextSha256,
      def.stamped_at,
      'final_text_sha256',
      'Offline simulated fixture build; no OpenTimestamps calendar was contacted.'
    );
    bundle.simulation_disclaimer = SIM_DISCLAIMER;
    bundle.disclaimer = FINAL_STAMP_DISCLAIMER;

    const proofPayload = {
      alg: 'Ed25519',
      counterparty_pubkey: '',
      public_key: identity.publicKey,
      statement: buildProofBundleStatement({
        caseId: def.id,
        fighter: def.fighter,
        manager: def.manager,
        promoter: def.promoter,
        archetype: def.archetype,
        baselineHash,
        reviewHash: reviewReportHash,
        finalStampedHash
      }),
      timestamp: def.stamped_at,
      type: 'contract'
    };
    const proofCanonical = canonicalJSON(proofPayload);
    const proofDigest = await sha256Hex(encoder.encode(proofCanonical));
    const proofSignature = bytesToB64url(
      new Uint8Array(sign(null, Buffer.from(proofCanonical, 'utf8'), identity.privateKey))
    );

    const caseData = {
      format: SIM_CASE_FORMAT,
      case_id: def.id,
      case_number: def.number,
      title: def.title,
      fighter: def.fighter,
      manager: def.manager,
      promoter: def.promoter,
      fictional: true,
      simulated: true,
      disclaimer: SIM_DISCLAIMER,
      failure_archetype: def.archetype,
      scenario_summary: def.scenario_summary,
      simulated_outcome: def.simulated_outcome,
      baseline_summary: {
        terms: def.baseline,
        canonical_json: canonicalJSON({ baseline_terms: def.baseline }),
        hash_algorithm: 'SHA-256 over UTF-8 baseline terms (computeBaselineHash)',
        baseline_hash: baselineHash
      },
      illustrative_contract_text: contractText,
      reviewed_at: def.reviewed_at,
      review_report: aggregate.review_report,
      review_report_hash: reviewReportHash,
      flags_summary: simFlagsSummary(aggregate.review_report),
      final_stamp: bundle,
      public_proof_bundle: {
        ...proofPayload,
        signature: proofSignature,
        digest_sha256: proofDigest,
        key_mode: 'simulated_demo',
        key_tag: SIM_DEMO_KEY_TAG,
        key_note: SIM_DEMO_KEY_NOTE,
        baseline_hash: baselineHash,
        review_report_hash: reviewReportHash,
        final_stamped_hash: finalStampedHash,
        ots_receipt: mockOtsReceipt(
          proofDigest,
          def.stamped_at,
          'proof_bundle_digest',
          'Offline simulated fixture build; no OpenTimestamps calendar was contacted.'
        ),
        ots_base64: '',
        simulation_disclaimer: SIM_DISCLAIMER
      }
    };

    if (def.post_bout_attestation) {
      caseData.simulated_post_bout_attestation = {
        phase: 'roadmap_preview',
        label: 'Simulated post-bout attestation — roadmap preview',
        simulated: true,
        disclaimer: SIM_DISCLAIMER,
        data: def.post_bout_attestation,
        note: 'Roadmap preview only: v0.2 does not yet generate post-bout attestations. This object shows what a later release could record from the same hash chain. All values are fictional projections.'
      };
    }

    const verification = await verifySimCaseEvidence(caseData);
    if (!verification.ok) {
      throw new Error(
        `Simulated evidence self-check failed for ${def.id}: ${JSON.stringify(verification.checks)}`
      );
    }
    cases.push({ def, data: caseData });
  }

  const manifest = {
    format: SIM_MANIFEST_FORMAT,
    version: 1,
    generated_by: 'scripts/generate-sim-evidence.mjs',
    simulated: true,
    disclaimer: SIM_DISCLAIMER,
    simulation: {
      label: 'SIMULATED PROJECTION — NOT MEASURED DATA.',
      fictional: true,
      horizon_months: SIM_SIMULATION.horizon_months,
      fighters: SIM_SIMULATION.fighters,
      contracts_reviewed: SIM_SIMULATION.contracts_reviewed,
      featured_case_studies: SIM_SIMULATION.featured_case_studies,
      signing_key: {
        key_tag: SIM_DEMO_KEY_TAG,
        derivation_label: SIM_DEMO_KEY_DERIVATION,
        algorithm: 'Ed25519',
        public_key: identity.publicKey,
        public_key_jwk: identity.publicKeyJwk,
        note: SIM_DEMO_KEY_NOTE
      }
    },
    metrics: SIM_METRICS,
    comparison: SIM_COMPARISON,
    cases: cases.map(({ def, data }) => ({
      case_id: data.case_id,
      case_number: data.case_number,
      title: data.title,
      fighter: data.fighter,
      manager: data.manager,
      promoter: data.promoter,
      failure_archetype: data.failure_archetype,
      file: `${def.id}.json`,
      flags_total: data.flags_summary.total,
      flags_major: data.flags_summary.major,
      baseline_hash: data.baseline_summary.baseline_hash,
      review_report_hash: data.review_report_hash,
      final_stamped_hash: data.final_stamp.final_stamped_hash,
      has_post_bout_attestation: Boolean(data.simulated_post_bout_attestation)
    })),
    what_this_simulation_does_not_prove: SIM_WHAT_IT_DOES_NOT_PROVE,
    live_pilot_targets: {
      label: 'Live Pilot Targets',
      target: 'First 5 managers',
      contact: 'lockekdauch@proton.me',
      mailto: 'mailto:lockekdauch@proton.me?subject=PTL%20MMA%20pilot',
      note: 'Pilot outcomes will be measured, not simulated, and shared separately with consent.'
    }
  };

  return { manifest, cases };
}

async function main() {
  const { manifest, cases } = await buildSimEvidence();
  await mkdir(OUTPUT_DIR, { recursive: true });
  await writeFile(
    path.join(OUTPUT_DIR, SIM_MANIFEST_FILE),
    `${JSON.stringify(manifest, null, 2)}\n`,
    'utf8'
  );
  for (const { def, data } of cases) {
    await writeFile(
      path.join(OUTPUT_DIR, `${def.id}.json`),
      `${JSON.stringify(data, null, 2)}\n`,
      'utf8'
    );
  }
  console.log(`Wrote ${path.relative(ROOT, OUTPUT_DIR)}/manifest.json + ${cases.length} case fixtures`);
  for (const { def, data } of cases) {
    console.log(
      `- ${def.id}: ${data.flags_summary.total} flags (${data.flags_summary.major} major); ` +
        `review ${data.review_report_hash.slice(0, 12)}…; final ${data.final_stamp.final_stamped_hash.slice(0, 12)}…`
    );
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
