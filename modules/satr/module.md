# SATR — Social & Advertising Terms Review

## Role
A gated module inside the PTL contract check. Not a separate product.

## Activation
Run only if the agreement text matches at least one `activation.any_of`
phrase AND at least `activation.min_terms_found` terms are detected.
If not activated, omit the SATR section from the report entirely.

## Detection (deterministic, rules first)
1. For each term, scan for any `triggers` phrase (case-insensitive) inside a
   clause window.
2. If a `red_triggers` phrase also matches in the same clause window,
   grade = Red.
3. Else if the clause matches a `standard_triggers` phrase in the same
   clause window (the machine-readable form of the `standard` semantics),
   grade = Standard.
4. Else grade = Negotiable.
5. No match = found=false, grade=N/A. Do not infer.

`standard_triggers` is an additive machine-readable field on each term in
`terms.json`; the supplied human-readable `standard`, `negotiable`, and
`red_flag` language is unchanged. Matching lowercases text, normalises
`licence` to `license`, collapses whitespace, and checks phrase starts on a
word boundary so stems such as `assign` cover `assignment` without matching
inside unrelated words.

## Output
Append a `social_advertising` section to the existing report when activated:

    {
      "social_advertising": [
        { "term_id", "term_name", "found", "extracted_text", "grade", "favors",
          "severity", "note", "suggested_counter" }
      ],
      "social_advertising_disclaimer": "Screening aid only — not legal advice."
    }

One row per term in `terms.json`, in library order, including `found: false`
/ `grade: "N/A"` rows. `extracted_text` is the relevant sentence from the
matched clause window (clipped to 500 characters). The existing 14-category
Legal Diff report is not changed; when SATR is inactive both keys are absent
and the report is byte-identical. The existing `disclaimer` stays unchanged.
Same timestamped PDF, same hash/report format, and the same hash chain when
enabled (the report hash covers the added keys).

Red-trigger matching ignores a plain negation immediately before a
negation-sensitive red word ("no credentials", "not be assigned", "shall not
remain") because that language describes the opposite of the red flag.
Library red phrases that intentionally begin with a negation ("no limit",
"no compensation", "without notice") remain Red.

In this repository the pure modules live under `modules/satr/` as `.mjs`
(no TypeScript build is available with zero dependencies). `loader.mjs`
loads and validates `terms.json` for Node and the browser; the server
exposes the directory read-only under `/modules/satr/`.

## Guardrails
- Screening aid only, not legal advice. Keep the disclaimer.
- Grade only against terms.json. Do not freestyle legal opinions.
- Do not grade terms that are not present.
- Optional LLM assist may refine `note` only; grade stays rule-derived.
  No LLM assist is wired into this implementation; all notes are
  deterministic.
