#!/usr/bin/env node
/**
 * SATR simulation driver (zero dependencies).
 *
 * Runs the six fixtures through detectTerms / shouldActivate /
 * computeFinancialImpact and writes deterministic reports to
 * simulations/satr/out/ (gitignored), plus summary.txt.
 *
 *   node simulations/satr/run.mjs
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { detectTerms } from '../../modules/satr/detect.mjs';
import { shouldActivate } from '../../modules/satr/activation.mjs';
import { computeFinancialImpact } from '../../modules/satr/financial.mjs';
import { buildReport } from '../../modules/report.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

const scenarios = [
  'SIM-A-clear',
  'SIM-B-vague',
  'SIM-C-none',
  'SIM-D-predatory-before',
  'SIM-D-predatory-after',
  'SIM-E-amateur-none',
  'SIM-F-open-ended-exclusivity'
];

const outDir = path.join(HERE, 'out');
mkdirSync(outDir, { recursive: true });

const summary = [];

for (const id of scenarios) {
  const text = readFileSync(path.join(HERE, 'contracts', `${id}.txt`), 'utf8');
  const detected = detectTerms(text);
  const active = shouldActivate(text, detected);

  const financial = active
    ? computeFinancialImpact(detected, { contract_id: id })
    : computeFinancialImpact([], { contract_id: id, active: false });

  const report = await buildReport({
    contract_id: id,
    contract_text: text,
    satr: active ? { detected } : null,
    financial_impact: financial
  });

  writeFileSync(path.join(outDir, `${id}.report.json`), `${JSON.stringify(report, null, 2)}\n`);
  summary.push(
    `${id}: active=${active} red=${report.satr?.red_count ?? 0} exposure=$${financial.exposure_low}-$${financial.exposure_high}`
  );
}

writeFileSync(path.join(outDir, 'summary.txt'), `${summary.join('\n')}\n`);
console.log(summary.join('\n'));
