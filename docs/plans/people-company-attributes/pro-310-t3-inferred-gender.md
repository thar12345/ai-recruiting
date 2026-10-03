# T3 (PRO-310): infer gender from first name and evaluate the gender requirement

| Field                    | Value                                                                                         |
| ------------------------ | --------------------------------------------------------------------------------------------- |
| Status                   | `Done`                                                                                        |
| Owner                    | Shivam Suri (implementer: one agent in its own worktree)                                      |
| Tracking                 | [PRO-310](https://linear.app/provena-os/issue/PRO-310) in project P-PRO-15                    |
| Target                   | Sourcing Search: People & Company Attributes                                                  |
| Target branch            | `main`                                                                                        |
| Verified repository base | `099980aa7335940483eb0fe81f15852c7ef727af`                                                    |
| Last verified            | 2026-10-03                                                                                    |
| Review cadence           | Re-verify the line references after any of T2, T4, T5 or T6 merges before this branch is cut. |

Use Node `24.19.0` for every command below. The default `node` on the owner's
shell path is v20.20.1, under which `pnpm` 11 does not start.

## Outcome

"They should be male/female" becomes a code-checked checklist requirement.
Crustdata has no gender field, so the value is inferred from the first name on
the saved profile against a checked-in table built from public-domain US name
statistics. A name the table cannot decide leaves the requirement unverified,
which bands the person Near-miss when everything else passes.

Owner decision D1 fixes the product shape: a hard requirement, inferred from
the name, never sent to the AI judge.

### Acceptance criteria (reconciled with what T1 shipped)

- [ ] A decided name passes or fails outright: closeness `1` when the inferred
      value equals the requirement's `value`, `0` when it is the other value.
      There is no allowance (T1's `sourcingChecklistDefaultAllowance` already
      returns none for `inferred_gender`).
- [ ] An ambiguous name ("Jordan"), a name absent from the table, a name in a
      non-Latin script and a missing or unusable `fullName` all give closeness
      `null`, status `unverified`.
- [ ] An unverified gender with every other requirement passing bands
      `near_miss`, never `match` and never `hidden`. `computeBand` already does
      this; the new tests pin it.
- [ ] Evidence v4 `inferredGender` carries the person's inferred value
      (`male`, `female`) when the name decides and `null` otherwise. Every
      other evidence key stays `null`.
- [ ] The generated table is committed, its size (bytes, gzip bytes, name
      counts) is recorded in the PR, and the provider-free web build fails if
      the table reaches a client chunk.
- [ ] No migration, no prompt change, no schema-floor change, no change to
      `scripts/database/sourcing-chat-prompt-schema-drift.test.ts` or anything
      it reads.

### Ticket statements that are stale, and how each is settled

| Ticket text                                                         | Settled as                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "A checked-in, generated data file: first name → male/female share" | The file holds two sets of names that clear the threshold, not shares (R-2). The domain function returns `male`, `female` or `null`, and evidence v4 stores nothing finer.                                                                                                                                     |
| "Classify the new evidence field in the backup … classification"    | The backup classification is per table (`infrastructure/backups/production-classification.json`; `scripts/backup/classification.ts:182-200` compares table names only). A JSON key inside an existing exported column has no entry to add. The work is documentation only; exact text is under Docs.           |
| "`evaluateInferredGender` in … `sourcing-checklist-evaluator.ts`"   | Named `evaluateInferredGenderRule`, matching its siblings (`evaluateSchoolRule`, `evaluateTitleHeldRule`).                                                                                                                                                                                                     |
| Blocks "T7: Chat prompt v15 …"                                      | T1 shipped prompt v15 schema-only (PR #635), so T7 ships v16. Nothing in T3 depends on the number.                                                                                                                                                                                                             |
| T1's test header in `sourcing-checklist-evaluator-v4.test.ts:13-15` | Says every new kind reads unverified "until the ticket that computes it lands". The three `inferred_gender` cases there keep passing after T3 without an edit, because that file's `row()` fixture has no `fullName` (lines 100-124), which is the missing-name case. T3 leaves the file untouched on purpose. |

## Resolved decisions

| ID  | Decision                        | Outcome                                                                                                                                                                                                                                                                                                                                             | Date       |
| --- | ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| R-1 | Obtaining the SSA archive       | The owner approved its use. SSA refuses automated clients (HTTP 403), so the implementer does not fetch it, does not work around the refusal and does not use a mirror or any other copy. The owner places it by hand at `/Users/shivamsuri/provena_src/provena-os/.spike/ssa-names/names.zip` (gitignored). Generating the table is the last step. | 2026-10-03 |
| R-2 | Table content                   | Two sets of names that clear the threshold. No share map.                                                                                                                                                                                                                                                                                           | 2026-10-03 |
| R-3 | Year range and occurrence floor | Births 1940 to 2010 inclusive, pooled; floor of 100 occurrences. The script also prints the counts and sizes at floors 500 and 1,000 for the PR.                                                                                                                                                                                                    | 2026-10-03 |
| R-4 | Conservative `null` rules       | Kept: a title or initial followed by a single remaining token, a comma after the candidate, and hyphen segments that disagree all return `null`.                                                                                                                                                                                                    | 2026-10-03 |
| R-5 | Legal review                    | Happens before T7 teaches the chat prompt the requirement. T3 is not held. The PR notes say so.                                                                                                                                                                                                                                                     | 2026-10-03 |
| R-6 | Client-bundle enforcement       | The client-chunk check runs inside `build:test`, in addition to the dependency-cruiser rule.                                                                                                                                                                                                                                                        | 2026-10-03 |

## Current evidence

| Claim                                                                                                                                                   | Source/path                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| The predicate, its type and its value enum exist: `inferred_gender {value: "male" \| "female"}`                                                         | `packages/contracts/src/sourcing-checklist.ts:208, 253-258, 320-323, 447-451`                                                              |
| Evidence v4 detail has `inferredGender: "male" \| "female" \| null`                                                                                     | `packages/contracts/src/sourcing-checklist.ts:1075`                                                                                        |
| The evaluator reads the kind as unverified in a shared three-case arm                                                                                   | `packages/application/src/sourcing-checklist-evaluator.ts:495-501`                                                                         |
| The all-null evidence detail object                                                                                                                     | `packages/application/src/sourcing-checklist-evaluator.ts:86-102`                                                                          |
| Banding: exactly one unverified requirement gives `near_miss`; any fail gives `hidden`                                                                  | `packages/application/src/sourcing-checklist-evaluator.ts:584-603`                                                                         |
| `not` inverts a decided closeness and keeps unverified unverified; `or`/`and` let a decisive sibling win                                                | `packages/application/src/sourcing-checklist-evaluator.ts:447-476`                                                                         |
| The evaluator reads the profile through `readProfile`, which does not read a name today                                                                 | `packages/application/src/sourcing-checklist-evaluator.ts:625`; `packages/application/src/sourcing-profile-facts.ts:92-130`                |
| `profileJson.fullName` is a trimmed, non-empty string of at most 300 characters in every snapshot version; a row without one is quarantined             | `packages/application/src/sourcing-run-normalizer.ts:65-70, 309-312, 379-382`; v1 and v2 writers at commits `9d61c9eaf`, `b73f12429`       |
| `firstName` and `lastName` are always `null` on a normalized row, so `fullName` is the only name source                                                 | `packages/application/src/sourcing-run-normalizer.ts:405-408`                                                                              |
| The judge and `preview_people` receive a rebuilt, name-free profile                                                                                     | `packages/application/src/sourcing-profile-projection.ts:7-19`; `packages/application/src/sourcing-run-evaluation.ts:340-351`              |
| The judge prompt forbids inferring from a name                                                                                                          | `supabase/migrations/20260930010000_sourcing_profile_judgement_prompt_v2.sql` ("Do not infer anything from a person's name, photo, …")     |
| The judgement writer copies code evidence through unchanged and never re-evaluates                                                                      | `packages/application/src/sourcing-checklist-judgement.ts:115-135, 175-193, 219-223`                                                       |
| `@provena/domain` exports only its barrel                                                                                                               | `packages/domain/package.json` (`"exports": {".": "./src/index.ts"}`)                                                                      |
| Client Components value-import from both barrels (for example `projectSourcingChecklistScan`)                                                           | `apps/web/src/features/roles/components/sourcing/sourcing-controls.tsx:36`; 30 `"use client"` files import `@provena/domain`               |
| Turbopack currently prunes the evaluator from client chunks: `knownSpanMonths`, `earliestStart` and "evaluator dropped a row" appear in 0 client chunks | `grep` over the existing production build in `apps/web/.next/static/chunks` (built 2026-10-02); the same strings appear in 4 server chunks |
| Domain may not import Node core or npm modules, tests included                                                                                          | `dependency-cruiser.config.mjs` rule `domain-has-no-runtime-dependencies`                                                                  |
| Scripts that touch `process.*` must be registered                                                                                                       | `packages/config/scripts/verify-environment-access.ts:91` (`ALLOWED_PROCESS_MEMBERS`)                                                      |
| A generator script precedent, run with `pnpm exec tsx`, with no `package.json` script                                                                   | `scripts/database/generate-day-window-fixture.ts`                                                                                          |
| The repository has no zip library; `/usr/bin/unzip` is present; scripts already shell out to `tar`                                                      | `pnpm-lock.yaml`; `scripts/backup/staging-maintenance-rehearse.ts:105-108`                                                                 |
| `/.spike/` is gitignored and `.spike/ssa-names/` exists, empty, in the main checkout                                                                    | `.gitignore:25`; directory listing 2026-10-03                                                                                              |
| No application or domain test uses `vi.mock` today                                                                                                      | `grep` over `packages/application/test`, `packages/domain/test`                                                                            |
| SQL checks only that evidence is an object with an admitted `schemaVersion`; it does not inspect detail keys                                            | `supabase/migrations/20261003000000_sourcing_checklist_evidence_v4.sql:80`                                                                 |
| Compile-only copy already says "inferred gender from the name"                                                                                          | `apps/web/messages/en.json:869-871`                                                                                                        |
| The existing T1 test passes at this base                                                                                                                | `vitest run test/sourcing-checklist-evaluator-v4.test.ts` in `packages/application`: 12 passed, 2026-10-03                                 |

### Known gaps

- The archive has not been read, so the size and count figures below are
  estimates. The data step prints the real figures.
- SSA's page returned HTTP 403 during planning, so the file-format facts come
  from the data.gov entry and secondary descriptions of the bundled
  `NationalReadMe.pdf`. The script's strict line parser is the check: any line
  that does not fit fails the build with its file and line number.

## Scope

### In scope

- `inferGenderFromFirstName` and its generated table in `packages/domain`,
  behind a new subpath export.
- A deterministic build script and its tests under `scripts/domain/`.
- `evaluateInferredGenderRule` in the checklist evaluator and `fullName` on
  the shared profile reader.
- Enforcement that the table is imported only by the evaluator and never
  reaches a web client chunk.
- Documentation: personal-data classification of the evidence key, the new
  subpath, and the AGENTS/README boundary paragraph.

### Non-goals

- The AI judge, its prompt and its name-stripped projection.
- Any provider-side narrowing by name (T5 does not narrow on gender).
- UI for the inferred value or the non-US coverage notice (T6).
- Teaching the chat prompt the requirement, corpus cases, the live check (T7).
- A feature flag. The repository policy for this project is no new flags.

### Constraints

- Domain stays framework-free: no Node core, no npm import, no clock.
- No network anywhere in this ticket. The implementer does not download the
  archive, does not retry SSA with different headers or tools, and does not
  use a mirror, a package or any other copy of the data. The only permitted
  source is the file the owner places at the path in R-1.
- No personal data in events, logs, traces, step results or model requests.

## Design

### 1. Data source and licence

| Item             | Decision                                                                                                                                                                                                                                              |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dataset          | U.S. Social Security Administration, "Baby Names from Social Security Card Applications - National Data"                                                                                                                                              |
| Origin URL       | `https://www.ssa.gov/oact/babynames/names.zip` (recorded as provenance; never fetched by code or by the implementer)                                                                                                                                  |
| Local archive    | `/Users/shivamsuri/provena_src/provena-os/.spike/ssa-names/names.zip`, placed by the owner                                                                                                                                                            |
| Catalogue entry  | `https://catalog.data.gov/dataset/baby-names-from-social-security-card-applications-national-data` (dataset last updated 2026-05-08)                                                                                                                  |
| File format      | One `yobYYYY.txt` per birth year. Headerless CSV, one record per line: `Name,Sex,Count`. `Name` is 2 to 15 ASCII letters; `Sex` is `F` or `M`; a name with fewer than 5 occurrences in a year is withheld. Lines may end in CRLF.                     |
| Licence          | Public domain. It is a work of the U.S. federal government (17 U.S.C. § 105), and data.gov lists it under Creative Commons CC0 1.0 (`https://creativecommons.org/publicdomain/zero/1.0/`). Both lines go in the generated file's header.              |
| Years used       | `yob1940.txt` through `yob2010.txt` inclusive, pinned as constants. That covers people aged roughly 16 to 86 in 2026 and leaves out recent cohorts whose naming patterns say nothing about candidates.                                                |
| Aggregation      | Pooled counts: for each lowercased name, sum `F` counts and sum `M` counts across the pinned years. Pooling weights each year by its real births; averaging per-year shares would let a five-birth year count as much as a fifty-thousand-birth year. |
| Occurrence floor | A name is considered only when `female + male >= 100` across the pinned years.                                                                                                                                                                        |
| Threshold        | Exact integer arithmetic, no floating point: female when `female * 10 >= 9 * (female + male)`, male when `male * 10 >= 9 * (female + male)`, otherwise the name is ambiguous and omitted.                                                             |
| What "sex" is    | The sex recorded on a Social Security card application, `F` or `M`. The product calls the result "inferred gender"; every surface that shows it must say it is inferred from the first name.                                                          |

### 2. Generated file and its two states

`packages/domain/src/first-name-gender-data.ts` is written only by the build
script. It has two states.

**Generated** (after the data step):

```ts
// GENERATED FILE. Do not edit by hand.
// Regenerate: pnpm exec tsx scripts/domain/build-first-name-gender-data.ts --archive <path to names.zip>
// Source: U.S. Social Security Administration, "Baby Names from Social Security
//   Card Applications - National Data", https://www.ssa.gov/oact/babynames/names.zip,
//   files yob1940.txt to yob2010.txt.
// Licence: public domain. A work of the U.S. federal government (17 U.S.C. § 105);
//   catalogued on data.gov under CC0 1.0 (https://creativecommons.org/publicdomain/zero/1.0/).
// Method: counts pooled across the years above; a name is listed when it has at
//   least 100 recorded births and at least 9 in 10 of them are one sex.
// Limits: US births only. Coverage of names from other countries is weak, and the
//   recorded value is sex on a card application, not a person's gender.
export const firstNameGenderData = Object.freeze({
  marker: "provena:first-name-gender-data:v1",
  source: Object.freeze({
    url: "https://www.ssa.gov/oact/babynames/names.zip",
    firstYear: 1940,
    lastYear: 2010,
    minimumOccurrences: 100,
    decisionShare: "9/10",
    archiveSha256: "<64 hex>" as string | null,
    inputSha256: "<64 hex>" as string | null,
    femaleCount: 0,
    maleCount: 0,
  }),
  female: "provena:first-name-gender-data:v1 aaliyah abbey …",
  male: "provena:first-name-gender-data:v1 aaron abdul …",
});
```

**Empty** (written by `--empty`, committed in step 2 so the rest of the ticket
compiles, builds and can be tested before the archive exists): the same module
with the header's first line replaced by
`// NOT GENERATED. This table is empty until the SSA archive is supplied.`,
`archiveSha256: null`, `inputSha256: null`, both counts `0`, and `female` and
`male` each holding only the marker. With the empty table every name is
unknown, so the requirement reads unverified exactly as it does on `main`
today. The empty table cannot merge: two real-table test files (Test plan)
fail on it, so `pnpm check` is red until the data step replaces it.

Format rules for both states:

- `female` and `male` are single string literals: the marker, then names
  separated by one space, lowercase `a-z` only, sorted by UTF-16 code unit
  (plain `<`, never `localeCompare`), unique, and disjoint between the two.
- The marker is the first token of each string so it travels with the data
  into any bundle that contains it. It can never match a name, because a
  candidate must match `^[a-z]{2,15}$`.
- `archiveSha256` is the SHA-256 of the archive's bytes. `inputSha256` is the
  SHA-256 of the text made by joining, for each pinned year in ascending
  order, the line `yobYYYY.txt:<sha256 of that file's bytes>` with `\n`.
- The script passes its output through the repository's Prettier
  (`import { format, resolveConfig } from "prettier"`) so `pnpm format:check`
  passes by construction. No `.prettierignore` entry.

Why this format: a `.ts` module needs no JSON import attribute, no file read
and no Node API, so domain stays framework-free and it loads the same way under
`tsx`, Vitest and Turbopack. Two packed strings cost one string-literal parse
at import; the two `Set`s are built lazily on first lookup.

Estimated size of the generated state: about 25,000 to 30,000 names at about
7.3 bytes each, so roughly 180 to 230 KB of ASCII and 60 to 90 KB gzipped. It
is server-only. The data step prints the measured figures.

### 3. Build script

`scripts/domain/build-first-name-gender-data.ts`. Two invocations, no
`package.json` script (the precedent `generate-day-window-fixture.ts` has
none, and an edit to the root `package.json` makes CI run the recovery job):

- `pnpm exec tsx scripts/domain/build-first-name-gender-data.ts --empty`
  writes the empty state.
- `pnpm exec tsx scripts/domain/build-first-name-gender-data.ts --archive <path to names.zip>`
  writes the generated state.

Any other argument list fails with a usage line and exit code 2.

Exported pure functions (tested with synthetic text, no archive):

```ts
export const firstNameGenderBuild = Object.freeze({
  firstYear: 1940,
  lastYear: 2010,
  minimumOccurrences: 100,
  comparisonFloors: [500, 1000],
  marker: "provena:first-name-gender-data:v1",
  sourceUrl: "https://www.ssa.gov/oact/babynames/names.zip",
});

export type NameCounts = Readonly<{ female: number; male: number }>;

/** Throws `Error("yob<year>.txt line <n> is not Name,Sex,Count")` on any
 * non-empty line that does not match /^([A-Za-z]{2,15}),(F|M),(\d{1,7})$/.
 * The message never echoes the line's content. */
export function parseYearFile(
  text: string,
  year: number,
): readonly Readonly<{ name: string; sex: "F" | "M"; count: number }>[];

export function poolCounts(
  years: readonly ReturnType<typeof parseYearFile>[],
): ReadonlyMap<string, NameCounts>;

export function decideNames(
  pooled: ReadonlyMap<string, NameCounts>,
  minimumOccurrences: number,
): Readonly<{ female: readonly string[]; male: readonly string[] }>;

/** `readYear` returns one year file's bytes; throws if the file is missing. */
export function buildTable(readYear: (year: number) => Uint8Array): Readonly<{
  female: readonly string[];
  male: readonly string[];
  inputSha256: string;
  pooled: ReadonlyMap<string, NameCounts>;
}>;

export function renderDataModule(
  input: Readonly<{
    female: readonly string[];
    male: readonly string[];
    archiveSha256: string | null;
    inputSha256: string | null;
  }>,
): Promise<string>;
```

`--archive` behaviour: fail with `The archive was not found.` and exit code 1
when the path is not a regular file; compute `archiveSha256` with
`node:crypto` over `readFileSync(path)`; read each pinned year with
`spawnSync("unzip", ["-p", archivePath, "yob<year>.txt"], { maxBuffer: 16 * 1024 * 1024 })`
(no encoding, so the result is bytes) and fail naming the file when the exit
status is not 0 or the output is empty; call `buildTable`; write the module;
print one JSON summary line to stdout with `archiveSha256`, `inputSha256`,
`femaleCount`, `maleCount`, `bytes` (the written file's size), `gzipBytes`
(`gzipSync` of the written file) and, for each of floors 500 and 1,000, the
name counts and the byte length the two strings would have. The script has no
network code, reads no clock and reads no environment variable. Register it in
`ALLOWED_PROCESS_MEMBERS` with `argv` and `exitCode`.

### 4. Domain function

`packages/domain/src/first-name-gender.ts`:

```ts
import { firstNameGenderData } from "./first-name-gender-data.ts";

export type InferredFirstNameGender = "male" | "female";

export type FirstNameGenderTable = Readonly<{
  marker: string;
  female: string;
  male: string;
}>;

export type FirstNameGenderInference = (
  name: string | null | undefined,
) => InferredFirstNameGender | null;

/** Binds the name rules below to one table. Exported so tests can bind a
 * small synthetic table; production code uses `inferGenderFromFirstName`. */
export function createFirstNameGenderInference(
  table: FirstNameGenderTable,
): FirstNameGenderInference;

/** Accepts a bare first name or a whole display name; only the first usable
 * token is read. Returns null whenever the name does not decide. */
export const inferGenderFromFirstName: FirstNameGenderInference =
  createFirstNameGenderInference(firstNameGenderData);

/** The closed title list, exported for the real-table invariant test. */
export const firstNameGenderTitles: readonly string[];
```

`InferredFirstNameGender` is structurally the same union as contracts'
`SourcingChecklistInferredGender`; domain cannot import contracts.

`createFirstNameGenderInference` builds its two `Set`s on the returned
function's first call (`table.female.split(" ")`, `table.male.split(" ")`,
dropping the first token of each, which must equal `table.marker`) and keeps
them in the closure. That is a cache of a constant, so the function stays
deterministic.

Algorithm, in order:

1. Not a string, or longer than 300 characters: `null`.
2. Fold: `name.normalize("NFKD")`, delete `\p{M}` (combining marks),
   `toLowerCase()`, then replace the letters NFKD does not decompose:
   `ß→ss`, `æ→ae`, `œ→oe`, `ø→o`, `đ→d`, `ð→d`, `ł→l`, `þ→th`, `ı→i`. Map `’`
   and `ʼ` to `'` and the dashes U+2010 to U+2015 to `-`. (NFKD also turns a
   no-break space into a space and full-width Latin into ASCII.)
3. Split on `/\s+/u`; drop empty tokens.
4. Walk the tokens. For each, strip non-letters from both ends
   (`/^[^\p{L}]+|[^\p{L}]+$/gu`).
   - Nothing left (emoji, punctuation, digits): skip it.
   - Initials, `/^\p{L}(?:\.\p{L})*$/u` ("j", "j.r", "a.j"): skip it and set
     `skippedPrefix`.
   - A title (the token with `.`, `'`, `-` removed is in the title list):
     skip it and set `skippedPrefix`.
   - Otherwise this is the candidate; stop.
5. No candidate: `null`.
6. If `skippedPrefix` is set and no later token contains a letter, the
   candidate is probably a family name ("Dr. Smith", "J. Smith"): `null`.
7. If the candidate's original token ended with a comma and a later token
   contains a letter, the order is unclear ("Smith, John"; "Sarah, PhD"):
   `null`.
8. The candidate must match `/^[a-z]+(?:['.-][a-z]+)*$/`. Anything else, which
   includes every non-Latin script and a digit inside the token, is `null`.
9. `joined` = the candidate with `'`, `.`, `-` removed. If its length is 2 to
   15 and it is in a set, return that set's value. SSA records hyphenated and
   apostrophe names joined ("Maryjane", "Dandre"), so this is the form the
   table holds.
10. If the candidate has a hyphen: every hyphen segment (after removing `'`
    and `.`) must be 2 to 15 letters, in a set, and agree. Agreement returns
    that value; anything else is `null`.
11. Otherwise `null`.

Title list (closed, lowercase, compared without punctuation): `dr`, `mr`,
`mrs`, `ms`, `mx`, `miss`, `prof`, `professor`, `rev`, `reverend`, `hon`,
`capt`, `col`, `lt`, `sgt`, `cmdr`, `engr`, `shri`, `smt`, `mme`, `mlle`,
`sra`, `srta`, `dra`, `herr`, `frau`, `sheikh`. `don`, `dona`, `sir`, `dame`,
`major`, `sri` are left out because they are also given names.

Edge cases, evaluated against the synthetic table the domain test binds:
female `mary`, `maria`, `sarah`, `zoe`, `jane`, `anne`, `marie`, `jean`;
male `james`, `jose`, `robert`, `pierre`, `juan`, `smith`. Nothing else is in
it, so `jordan`, `maryjane`, `annemarie` and `jeanpierre` are unknown.

| Input `fullName`                                             | Candidate                                    | Result with the synthetic table                                |
| ------------------------------------------------------------ | -------------------------------------------- | -------------------------------------------------------------- |
| `Mary Smith`                                                 | `mary`                                       | `female`                                                       |
| `JAMES O'BRIEN`                                              | `james`                                      | `male`                                                         |
| ` maría  garcía`                                             | `maria`                                      | `female`                                                       |
| `José Álvarez`                                               | `jose`                                       | `male`                                                         |
| `Zoë Kravitz`                                                | `zoe`                                        | `female`                                                       |
| `Jordan Lee`                                                 | `jordan`                                     | `null` (not in either set)                                     |
| `Dr. Sarah Chen`, `Prof Sarah Chen`                          | `sarah` after a title                        | `female`                                                       |
| `Dr. Smith`                                                  | `smith` is the last token                    | `null` (rule 6), although `smith` is in the male set           |
| `J. Robert Oppenheimer`                                      | `robert` after an initial                    | `male`                                                         |
| `J. Smith`, `J.R. Smith`                                     | `smith` is the last token                    | `null` (rule 6)                                                |
| `Mr. T`                                                      | none                                         | `null` (rule 5)                                                |
| `Sarah`                                                      | `sarah`, nothing skipped                     | `female`                                                       |
| `Mary-Jane Watson`                                           | `maryjane` unknown, then `mary`+`jane` agree | `female`                                                       |
| `Jean-Pierre Dupont`                                         | `jean` and `pierre` disagree                 | `null` (rule 10)                                               |
| `Anne‑Marie Roux` (U+2011)                                   | `anne`+`marie` agree                         | `female`                                                       |
| `Mary-Zzyzx Lee`                                             | a segment is unknown                         | `null` (rule 10)                                               |
| `Mary Ann Smith`, `Juan Carlos Pérez`                        | first token only                             | `female`, `male`                                               |
| `Jean Pierre Dupont`                                         | `jean`                                       | `female`. Wrong for a French man; the known limitation         |
| `Smith John`                                                 | `smith`                                      | `male`. A family name read as a given name; the same limit     |
| `Smith, John`, `Sarah, PhD`                                  | comma after the candidate                    | `null` (rule 7)                                                |
| `Sarah,`                                                     | comma, no later token                        | `female`                                                       |
| `🌟 Sarah Lee ✨`, `(Sarah) Lee`                             | `sarah`                                      | `female`                                                       |
| `Sarah (she/her) Lee`                                        | `sarah`                                      | `female`. Stated pronouns are not read                         |
| `Sarah123 Lee`                                               | `sarah`                                      | `female`                                                       |
| `S4rah Lee`                                                  | digit inside                                 | `null` (rule 8)                                                |
| `Иван Петров`, `王伟`, `محمد علي`, `प्रिया शर्मा`            | non-Latin letters                            | `null` (rule 8)                                                |
| `Søren Mary`, `Łukasz Mary`                                  | `soren`, `lukasz`                            | `null` (unknown; proves the fold does not throw or skip ahead) |
| `""`, `"   "`, `null`, `undefined`, a number, 301 characters | none                                         | `null`                                                         |

### 5. Evaluator

`packages/application/src/sourcing-profile-facts.ts` gains one field so the
name is read once, defensively, where every other profile field is read:

```ts
export type SourcingReadProfile = Readonly<{
  // …existing fields…
  /** The display name as saved on the snapshot, or null when the snapshot has
   * none (malformed, or redacted). Read only by the inferred-gender check. */
  fullName: string | null;
}>;
```

`readProfile` sets it to the trimmed `profileJson.fullName` when that is a
string whose trimmed form is non-empty and at most 300 characters, else `null`
(also `null` in the not-a-record branch).

`packages/application/src/sourcing-checklist-evaluator.ts`:

```ts
import { inferGenderFromFirstName } from "@provena/domain/first-name-gender";

/**
 * T3 (PRO-310): owner decision D1. Crustdata has no gender field, so this is
 * an inference from the first name against US name statistics. A name that
 * does not decide is unverified, never a fail.
 */
function evaluateInferredGenderRule(
  rule: Extract<SourcingChecklistRule, { kind: "inferred_gender" }>,
  context: RequirementEvaluationContext,
): LeafOutcome {
  const inferred = inferGenderFromFirstName(context.profile.fullName);
  return {
    closeness: inferred === null ? null : inferred === rule.value ? 1 : 0,
    evidence: { ...emptyEvidenceDetail, inferredGender: inferred },
  };
}
```

and the switch gets its own arm:

```ts
case "inferred_gender":
  return evaluateInferredGenderRule(rule, context);
```

Consequences that need no code:

- `not(inferred_gender female)` passes a decided male, fails a decided female
  and stays unverified for an undecided name. It never passes an ambiguous
  name.
- `or[employer(X), inferred_gender(female)]` passes on the employer alone.
- A decided mismatch is a fail, so the row is Hidden and, like every Hidden
  row, gets no evaluation row. The inferred value is therefore persisted only
  for people who are kept.
- `selectRowsNeedingCompanyFacts` evaluates without facts first
  (`sourcing-company-facts-selection.ts:87`), so a row that already fails on
  gender no longer costs company-facts credits.

### 6. Keeping the table out of the client bundle

Three layers, because no single one proves it:

1. **Export shape.** `packages/domain/package.json` adds
   `"./first-name-gender": "./src/first-name-gender.ts"`. `src/index.ts` is
   not edited, so the barrel that 30 Client Components import never names the
   module.
2. **Import graph (dependency-cruiser).** One rule in
   `dependency-cruiser.config.mjs`, placed after
   `domain-has-no-runtime-dependencies`:

   ```js
   {
     name: "first-name-gender-table-has-one-importer",
     severity: "error",
     comment:
       "The first-name table is large and holds an inference about people. Only the checklist evaluator may import it; the domain barrel and both apps may not.",
     from: {
       path: "^(apps|packages)/",
       pathNot: [
         "^packages/domain/src/first-name-gender[.]ts$",
         "^packages/domain/test/first-name-gender(-table)?[.]test[.]ts$",
         "^packages/application/src/sourcing-checklist-evaluator[.]ts$",
       ],
     },
     to: { path: "^packages/domain/src/first-name-gender(-data)?[.]ts$" },
   },
   ```

   This fails if the barrel re-exports it, if `apps/web` imports the subpath,
   or if another package starts using it. `scripts/architecture/verify-boundaries.ts`
   gets one fixture case proving the rule fires: a fixture
   `packages/domain/src/first-name-gender.ts` (`export {};`) and
   `apps/web/first-name-gender.ts` importing it by relative path; assert the
   rule name appears in the output and the exit status is not 0.

3. **Build output.** The graph cannot see what a bundler keeps, because
   Client Components legitimately import the `@provena/application` barrel,
   which exports the evaluator. `scripts/architecture/verify-web-client-bundle.ts`
   exports one function and has no command-line entry and no `process` access:

   ```ts
   export type ClientBundleFinding =
     | Readonly<{ outcome: "clean"; scannedFileCount: number }>
     | Readonly<{ outcome: "missing_build" }>
     | Readonly<{ outcome: "marker_found"; files: readonly string[] }>;

   /** Reads every `.js` file under `staticDirectory`, recursively. */
   export function findMarkerInClientChunks(
     staticDirectory: string,
     marker: string,
   ): ClientBundleFinding;
   ```

   `missing_build` covers a directory that does not exist or holds no `.js`
   file, so a missing build cannot pass. `scripts/test/run-provider-free.ts`
   calls it with `apps/web/.next/static` and `firstNameGenderData.marker`
   after a successful `build-web`; on anything but `clean` it prints
   `The first-name table reached a web client chunk.` or
   `The web client build output was not found.` plus the chunk file names,
   and returns 1. That makes it part of `pnpm build:test`, so it runs in
   `pnpm check`, in both CI browser jobs (`.github/workflows/ci.yml:247, 294`)
   and before every Playwright production lane, with no `package.json` edit.
   The marker is in the empty table too, so the check is real in both states.

If the build-output check reports `marker_found`, stop and report it as a
blocker with the chunk file names. Do not change the check, the bundler
configuration or any package's `sideEffects`; the fix needs re-planning with
T2 and T4.

### 7. Callers and where the name can travel

| Caller of `evaluateSourcingChecklist`                                       | Row source                                                               | Name available                                             |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ---------------------------------------------------------- |
| `runSourcingScanPage` (`sourcing-run-scan.ts:583`)                          | Rows this page normalized                                                | Yes                                                        |
| `runSourcingRun` checklist branch (`sourcing-run.ts:439`)                   | Rows this run normalized                                                 | Yes                                                        |
| `runSourcingChecklistRescoreBatch` (`sourcing-checklist-rescore.ts:225`)    | `load_sourcing_rescore_batch` snapshots; redacted rows are skipped first | Yes for every row it evaluates                             |
| `runSourcingChecklistEstimate` (`sourcing-chat-estimate.ts:217-219, 307`)   | The preview port's raw provider rows, normalized here                    | Yes                                                        |
| `selectRowsNeedingCompanyFacts` (`sourcing-company-facts-selection.ts:87`)  | The same rows as its caller                                              | Yes                                                        |
| `scripts/local/sourcing-canary.ts:1468`, `apps/web/e2e/sourcing-fixture.ts` | In-memory rows                                                           | Yes                                                        |
| Judgement writer (`sourcing-checklist-judgement.ts`)                        | Does not call the evaluator; copies stored code evidence                 | Not needed. `inferredGender` rides through in the evidence |

None of these callers changes.

What reaches where after T3:

- **AI judge:** nothing new. Its request is `toModelPreviewSample(profileJson)`
  plus judgement criteria text; the code evidence is not in the request. A
  gender requirement is never a judgement criterion.
- **Chat model:** `estimate_checklist` already returns aggregate
  `requirementPassCounts` for the sample. For a gender requirement that count
  now reflects the inference. It is a count per requirement id, with no
  person, name or per-person value.
- **Events, outbox, step results:** unchanged; they carry identifiers and
  outcome tokens (`sourcing-run-scan.ts:133-272`).
- **Logs and telemetry:** the evaluator and the domain function log nothing.
  Add none.
- **Database:** `candidate_evaluations.checklist_evidence_json` and the staged
  `sourcing_run_results.code_checklist_evidence_json`, for kept rows only.
- **Member's browser:** evidence already reaches the results table through
  `load_sourcing_run_results_filtered_page`. The Why chip does not render
  `inferredGender` until T6.

Contract for T6: `inferredGender` is the person's inferred value, not the
requirement's. With status `pass` it equals the requirement's value; with
`unverified` it is `null`, meaning the name did not decide. Evidence does not
distinguish ambiguous from unknown from missing.

## Implementation steps

Steps 1 to 8 need no archive. Step 9 is the only step that does.

1. **Build script and its synthetic tests.** Create
   `scripts/domain/build-first-name-gender-data.ts` and
   `scripts/domain/build-first-name-gender-data.test.ts`. Add
   `["scripts/domain/build-first-name-gender-data.ts", new Set(["argv", "exitCode"])]`
   to `ALLOWED_PROCESS_MEMBERS` in
   `packages/config/scripts/verify-environment-access.ts`, beside the other
   `scripts/` entries.
   Run: `pnpm exec tsx --test scripts/domain/build-first-name-gender-data.test.ts`
   and `pnpm lint:environment`.
2. **Empty table.** Run
   `pnpm exec tsx scripts/domain/build-first-name-gender-data.ts --empty` and
   commit `packages/domain/src/first-name-gender-data.ts`.
   Run: `pnpm exec prettier --check packages/domain/src/first-name-gender-data.ts`.
3. **Domain function.** Create `packages/domain/src/first-name-gender.ts` and
   `packages/domain/test/first-name-gender.test.ts`; add the subpath to
   `packages/domain/package.json`.
   Run: `pnpm --filter @provena/domain exec vitest run test/first-name-gender.test.ts`
   and `pnpm --filter @provena/domain typecheck`.
4. **Evaluator.** Add `fullName` to `SourcingReadProfile` and `readProfile`;
   add the import, `evaluateInferredGenderRule` (directly above
   `evaluateTitleHeldRule`) and the switch arm; create
   `packages/application/test/sourcing-checklist-evaluator-inferred-gender.test.ts`.
   Run: `pnpm --filter @provena/application exec vitest run test/sourcing-checklist-evaluator-inferred-gender.test.ts test/sourcing-checklist-evaluator-v4.test.ts test/sourcing-checklist-evaluator.test.ts test/sourcing-checklist-rescore.test.ts test/sourcing-chat-estimate.test.ts`
   and `pnpm --filter @provena/application typecheck`.
5. **Enforcement.** Add the dependency-cruiser rule and its two fixture files
   and the fixture case in `verify-boundaries.ts`; create
   `scripts/architecture/verify-web-client-bundle.ts` and its test; call it
   from `scripts/test/run-provider-free.ts`.
   Run: `pnpm lint:dependencies`, `pnpm lint:architecture`,
   `pnpm exec tsx --test scripts/architecture/verify-web-client-bundle.test.ts`,
   then `pnpm build:test` and confirm it ends without either failure message.
6. **Docs.** Apply the text under Docs. Run `pnpm exec prettier --check` on
   each touched file and `git diff --check`.
7. **Real-table tests.** Create `scripts/domain/first-name-gender-table.test.ts`
   and `packages/domain/test/first-name-gender-table.test.ts`. They fail
   against the empty table; that is their purpose.
8. **Gate without the archive.** `pnpm check` stops at `pnpm test` because
   `test:scripts` runs first and `first-name-gender-table.test.ts` fails. Run
   the stages one by one and confirm each result:

   | Command                                                    | Expected with the empty table                                        |
   | ---------------------------------------------------------- | -------------------------------------------------------------------- |
   | `pnpm db:generate:check && pnpm format:check && pnpm lint` | pass                                                                 |
   | `pnpm typecheck`                                           | pass                                                                 |
   | `pnpm test:scripts`                                        | fails only in `scripts/domain/first-name-gender-table.test.ts`       |
   | `pnpm --recursive --if-present run test`                   | fails only in `packages/domain/test/first-name-gender-table.test.ts` |
   | `pnpm build:test`                                          | pass, client-chunk check included                                    |
   | `pnpm build:workflows:test`                                | pass                                                                 |

   Any other failure is a defect to fix before going on. Commit.

9. **Data step.** If
   `/Users/shivamsuri/provena_src/provena-os/.spike/ssa-names/names.zip` is a
   regular file:
   1. `pnpm exec tsx scripts/domain/build-first-name-gender-data.ts --archive /Users/shivamsuri/provena_src/provena-os/.spike/ssa-names/names.zip`
      and keep the JSON summary line it prints.
   2. `pnpm exec tsx --test scripts/domain/first-name-gender-table.test.ts`
      and `pnpm --filter @provena/domain exec vitest run test/first-name-gender-table.test.ts`.
      Both pass. If a parser error, an anchor or the title invariant fails,
      stop and report the failing assertion; do not edit the generated file,
      the anchors, the title list, the floor or the threshold.
   3. `pnpm check`, which now passes end to end, client-chunk check included.
   4. Commit `packages/domain/src/first-name-gender-data.ts`.
   5. Put the summary line's figures in the PR notes (below).

   If the archive is not there: do not fetch it. Finish with step 8's commit
   and report the ticket as complete except for the data step, listing these
   four remaining actions verbatim: run the script with `--archive`; run the
   two real-table tests and `pnpm check`; commit the generated file; record
   the summary figures in the PR. The branch is not mergeable until they are
   done.

### PR notes (required content)

- From the script's summary line: `archiveSha256`, `inputSha256`, female and
  male name counts, the data file's bytes and gzip bytes, and the counts and
  sizes at floors 500 and 1,000.
- The client-chunk check result from `pnpm build:test`.
- "A stored checklist version that already has an `inferred_gender`
  requirement starts hiding decided mismatches on its next scan or rescore.
  There is no flag."
- "Legal review of filtering by inferred sex happens before T7 teaches the
  chat prompt this requirement (owner decision, 2026-10-03). T3 is not held
  for it."

## Test plan

### Tests that pass with the synthetic fixture (green before and after the data step)

`scripts/domain/build-first-name-gender-data.test.ts` (`node:test`; synthetic
year text built inline)

- `parseYearFile`: accepts LF and CRLF; throws with file and line number on a
  bad sex, a non-numeric count, a name with a hyphen, a 1-letter or 16-letter
  name, a missing field; the message contains no line content.
- `poolCounts`: sums across years; merges `Mary` and `MARY`.
- `decideNames` thresholds: 90 F and 10 M is female; 89 and 11 is omitted; 10
  and 90 is male; 11 and 89 is omitted; 99 and 0 is omitted (below the
  floor); 100 and 0 is female; 900,001 and 100,000 is female and 899,999 and
  100,001 is omitted (integer arithmetic at scale).
- `buildTable`: a reader that throws for one year fails naming that year;
  shuffled line order gives the same lists and the same `inputSha256` only
  when the bytes are the same; output names are in ascending code-unit order.
- `renderDataModule`: the generated and the empty rendering both pass
  `prettier.check`, contain the source URL, both licence lines and the
  marker; the empty rendering has the `NOT GENERATED` first line, null hashes
  and zero counts; rendering twice is byte-identical.
- Arguments: no arguments, both `--empty` and `--archive`, and `--archive`
  with a path that does not exist each fail with the documented message.

`packages/domain/test/first-name-gender.test.ts` (Vitest; binds the synthetic
table from Design §4 with `createFirstNameGenderInference`)

- Every row of the edge-case table, as an `it.each`.
- Casing: `mary`, `MARY`, `mArY`.
- Each title with and without a period before `Sarah Chen` gives `female`.
- The first token of a table string that is not the table's marker throws on
  first use.
- The bound `inferGenderFromFirstName` returns `null` for `null`, `""` and a
  number (true for the empty and the generated table alike).

`packages/application/test/sourcing-checklist-evaluator-inferred-gender.test.ts`
(Vitest). The file starts with

```ts
vi.mock("@provena/domain/first-name-gender", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@provena/domain/first-name-gender")>();
  return {
    ...actual,
    inferGenderFromFirstName: actual.createFirstNameGenderInference({
      marker: "synthetic",
      female: "synthetic mary sarah",
      male: "synthetic james",
    }),
  };
});
```

so the evaluator runs the real name rules against a three-name table. Copy the
`spec`, `row` and `passingEmployer` helpers' shape from the v4 test and add a
`fullName` parameter to `row`.

- `Mary Smith` against `female`: status `pass`, closeness 1, band `match`,
  evidence `inferredGender: "female"`, every other evidence key `null`, and
  the evidence parses with `sourcingChecklistEvidenceV4Schema`.
- `Mary Smith` against `male`: status `fail`, closeness 0, band `hidden`,
  evidence `inferredGender: "female"`.
- `Jordan Lee` (not in the table), `fullName` absent, `fullName: ""`,
  `fullName: 42`, a `{"redacted": true}` snapshot: status `unverified`,
  closeness `null`, `inferredGender: null`, band `near_miss` beside a passing
  employer requirement, `matchRank` not null.
- Two unverified requirements (an undecided name and
  `{kind: "estimated_age", min: 25, max: 35}`) band `hidden`.
- `not(inferred_gender female)`: `James Lee` passes, `Mary Lee` fails,
  `Jordan Lee` stays unverified.
- `or[passing employer, inferred_gender male]` on `Mary Lee`: `pass`.
- `and[passing employer, inferred_gender female]` on `Jordan Lee`:
  `unverified`.
- `Dr. Sarah Chen` against `female` passes.
- `readProfile`: returns the trimmed `fullName`; `null` for a non-string, an
  empty string, a 301-character string and a non-record.
- `resolveSourcingChecklistJudgement` keeps `inferredGender: "female"` on a
  requirement it does not assess.

`scripts/architecture/verify-web-client-bundle.test.ts` (`node:test`,
temporary directories under `os.tmpdir()`)

- A tree with a clean `.js` file is `clean` with the right count; the marker
  in a nested `.js` file is `marker_found` naming that file; a missing
  directory and a directory with no `.js` file are `missing_build`; a `.map`
  or `.css` file holding the marker is ignored.

### Tests that need the real table (red until step 9, green after)

`scripts/domain/first-name-gender-table.test.ts` (`node:test`; imports the
committed data module and `firstNameGenderBuild`)

- The file's first line is `// GENERATED FILE. Do not edit by hand.`
- `archiveSha256` and `inputSha256` are 64 lowercase hex characters.
- `femaleCount` and `maleCount` are both at least 1,000 and equal the list
  lengths.
- Both strings start with the marker; every name matches `^[a-z]{2,15}$`;
  each list is strictly ascending; the two are disjoint.
- `firstYear`, `lastYear`, `minimumOccurrences` and `marker` equal the
  script's constants.

`packages/domain/test/first-name-gender-table.test.ts` (Vitest; uses the bound
`inferGenderFromFirstName`)

- Anchors: female `Mary`, `Jennifer`, `Linda`, `Elizabeth`, `Sarah`, `Maria`;
  male `James`, `John`, `Robert`, `Michael`, `David`, `Jose`; `null` for
  `Jordan`, `Taylor`, `Casey`, `Riley` and `Zzyzx`.
- No entry of `firstNameGenderTitles` is in either set.

Not changed: `packages/application/test/sourcing-checklist-evaluator-v4.test.ts`.
Its three `inferred_gender` cases still pass as the missing-name case.

## Files touched and conflict map

New files (no conflict):

- `packages/domain/src/first-name-gender.ts`
- `packages/domain/src/first-name-gender-data.ts` (script output; empty state
  in step 2, generated state in step 9)
- `packages/domain/test/first-name-gender.test.ts`
- `packages/domain/test/first-name-gender-table.test.ts`
- `scripts/domain/build-first-name-gender-data.ts`
- `scripts/domain/build-first-name-gender-data.test.ts`
- `scripts/domain/first-name-gender-table.test.ts`
- `scripts/architecture/verify-web-client-bundle.ts`
- `scripts/architecture/verify-web-client-bundle.test.ts`
- `scripts/architecture/fixtures/packages/domain/src/first-name-gender.ts`,
  `scripts/architecture/fixtures/apps/web/first-name-gender.ts`
- `packages/application/test/sourcing-checklist-evaluator-inferred-gender.test.ts`

Edited files:

| File                                                       | Exact region                                                                                                                                                 | Likely sibling              | Rule                                                                                                                                                                                                                                                                                                                                                                                                |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/application/src/sourcing-checklist-evaluator.ts` | (a) one import after line 18; (b) the new function inserted directly above `evaluateTitleHeldRule` (line 392); (c) the switch at lines 495-501               | T2, T4                      | **Certain small conflict with T2 at (c).** Both tickets take a case out of the shared three-case arm. Resolution: the final switch has a dedicated arm per kind; delete the shared arm and its T1 comment once the last of the three kinds has its own arm; until then the remaining kinds keep the shared arm. T4 edits `evaluateEmployerDefinitionRule` (lines 204-279), which T3 does not touch. |
| `packages/application/src/sourcing-profile-facts.ts`       | `SourcingReadProfile` (lines 92-104) and the two object literals in `readProfile` (lines 108-113, 124-129): one `fullName` line each                         | T2                          | T2 most likely changes `SourcingProfileSchoolEntry` and `readSchools` (lines 78-90). Different lines; if both add a field to `SourcingReadProfile`, keep both.                                                                                                                                                                                                                                      |
| `packages/domain/package.json`                             | One line in `exports`                                                                                                                                        | none expected               | —                                                                                                                                                                                                                                                                                                                                                                                                   |
| `dependency-cruiser.config.mjs`                            | One rule object after `domain-has-no-runtime-dependencies`                                                                                                   | none expected               | —                                                                                                                                                                                                                                                                                                                                                                                                   |
| `scripts/architecture/verify-boundaries.ts`                | One fixture cruise block before the cycle case                                                                                                               | none expected               | —                                                                                                                                                                                                                                                                                                                                                                                                   |
| `scripts/test/run-provider-free.ts`                        | Two imports plus a post-build call for `build-web`                                                                                                           | none expected               | —                                                                                                                                                                                                                                                                                                                                                                                                   |
| `packages/config/scripts/verify-environment-access.ts`     | One entry in `ALLOWED_PROCESS_MEMBERS` (line 91 onward)                                                                                                      | a ticket that adds a script | Keep both on conflict.                                                                                                                                                                                                                                                                                                                                                                              |
| `docs/DATABASE_ARCHITECTURE.md`                            | One paragraph after the `candidate_evaluations` S6 paragraph (ends line 1466); one retention-table row after "Filtered (Hidden checklist) profile snapshots" | T2, T4                      | Rows and paragraphs are independent; keep both.                                                                                                                                                                                                                                                                                                                                                     |
| `docs/OPERATIONS_RUNBOOKS.md`                              | One paragraph after "…an explicit read-all backup policy." (line 229)                                                                                        | T2                          | Keep both.                                                                                                                                                                                                                                                                                                                                                                                          |
| `docs/TYPESCRIPT_ARCHITECTURE.md`                          | One bullet after the "source-export private packages" bullet (line 102)                                                                                      | none expected               | —                                                                                                                                                                                                                                                                                                                                                                                                   |
| `AGENTS.md`, `README.md`                                   | One standalone paragraph each (text below)                                                                                                                   | every ticket                | Insert as its own paragraph; on conflict keep every ticket's paragraph in ticket order. Do not edit T1's sentence; T7 reconciles it.                                                                                                                                                                                                                                                                |

Not touched: `packages/domain/src/index.ts`, `packages/contracts/**`,
`packages/database/**`, `apps/**`, `supabase/**`, root `package.json`,
`.prettierignore`, `.gitignore`,
`packages/application/test/sourcing-checklist-evaluator-v4.test.ts`,
`packages/application/test/sourcing-checklist-evaluator.test.ts`.

Shared resources: none. No step needs the local Supabase stack, Docker, a
fixed port or a provider. `pnpm check` builds both apps inside the worktree
and needs no database. The archive lives in the main checkout's gitignored
`.spike/` and is only read.

## Migration, schema floor and prompt impact

- **Migration:** none. The reserved timestamp `20261004040000` is unused.
- **Schema floor and compatibility:** unchanged. Evidence stays v4; a non-null
  `inferredGender` is already valid under T1's contract, readers and SQL
  checks. An older build that reads a T3-written row parses it.
- **Prompt and strict JSON schema:** untouched. T3 edits nothing in
  `packages/contracts`, so `sourcingChecklistSpecJsonSchema`, the
  `estimate_checklist` tool parameters and
  `scripts/database/sourcing-chat-prompt-schema-drift.test.ts` are unaffected.
  Prompt v15 already admits `inferred_gender` without teaching it.
- **Prisma, grants, RLS, pgTAP, backup classification file:** no change.

## Docs

The texts carry no measured figure, so they are final in step 6 and need no
edit after the data step.

`docs/DATABASE_ARCHITECTURE.md`, new paragraph after the
`candidate_evaluations` S6 paragraph:

> T3 (PRO-310): inside checklist evidence v4, the per-requirement
> `inferredGender` key (`male`, `female` or null) is an inferred attribute
> about a person. It is a statistical inference from the first name on the
> saved profile against U.S. Social Security Administration name counts, not
> something the person or the provider stated, and it is null whenever the
> name does not decide. It is written only for a row that is kept (a Match or
> Near-miss evaluation, or a staged `awaiting_judgement` row); a Hidden row
> stores no evidence. It is never copied to `people`, never placed in an
> event, log, trace, step result or model request, and it is personal data
> with the same class, access and lifetime as the evaluation row that holds
> it.

`docs/DATABASE_ARCHITECTURE.md`, new retention-table row:

> | Inferred attributes in checklist evidence (`inferredGender`) | Implemented (T3, PRO-310): personal data held only inside `candidate_evaluations.checklist_evidence_json` and the staged `sourcing_run_results.code_checklist_evidence_json`; kept and erased with the Person's evaluation rows; an inference, never a recorded fact |

`docs/OPERATIONS_RUNBOOKS.md`, new paragraph after "…an explicit read-all
backup policy.":

> The classification is per table. A key added inside an existing exported
> JSON column needs no entry: PRO-310's `inferredGender` inside checklist
> evidence is exported, restored and erased with `app.candidate_evaluations`
> and `app.sourcing_run_results`, both already `exported`.

`docs/TYPESCRIPT_ARCHITECTURE.md`, new bullet:

> - `@provena/domain/first-name-gender` is the one domain subpath. It carries
>   a large generated name table and is deliberately absent from the domain
>   barrel, which Client Components import. A dependency-cruiser rule allows
>   only the checklist evaluator to import it, and the provider-free web build
>   fails if the table's marker appears in a client chunk.

`AGENTS.md`, standalone paragraph placed after the S6 paragraph that ends
"…must be finalized first (see the Operations runbook)." and before "Verify
this boundary in the code and `README.md`":

> The `inferred_gender` checklist requirement is evaluated in code now (T3,
> PRO-310). Crustdata has no gender field, so `inferGenderFromFirstName` in
> `packages/domain/src/first-name-gender.ts` infers `male`, `female` or
> nothing from the first usable token of the saved profile's `fullName` --
> lowercased, diacritics folded, a leading title or initial skipped -- against
> a checked-in table built from the U.S. Social Security Administration's
> public-domain national baby-name files for births 1940-2010
> (`packages/domain/src/first-name-gender-data.ts`, generated by
> `scripts/domain/build-first-name-gender-data.ts` from an archive the owner
> supplies; nothing fetches it): a name decides only with at least 100
> recorded births and a 90% share for one sex. A decided name passes or fails
> outright, with no allowance. An ambiguous, unknown, non-Latin or missing
> name is unverified, so the person bands Near-miss when everything else
> passes, never Match and never Hidden. The inferred value is stored only as
> `inferredGender` inside checklist evidence v4 for rows that are kept. It is
> an inference from US name statistics, not a fact about the person: coverage
> of names from other countries is weak, and a name written family-name-first
> or used differently in another language can be inferred wrongly. It is never
> written to a Person, an event, a log or a model request, and the profile
> judge stays name-stripped. The table is exported only as
> `@provena/domain/first-name-gender`, not from the domain barrel; a
> dependency-cruiser rule limits its importers to the checklist evaluator, and
> the provider-free web build fails if the table's marker appears in a client
> chunk. No migration, prompt or schema-floor change; the chat prompt does not
> teach the requirement until T7, which waits on legal review, and the
> Sourcing tab does not show the inferred value until T6.

`README.md`, standalone paragraph in the same relative position:

> A checklist's `inferred_gender` requirement is now checked in code (PRO-310)
> by inferring `male` or `female` from the profile's first name against a
> checked-in table built from public-domain U.S. Social Security
> Administration name counts. A name that does not decide leaves the
> requirement unverified (Near-miss at best). The value is an inference with
> weak coverage of non-US names, is stored only inside checklist evidence, and
> never reaches the AI judge.

## Validation

| Scope      | Command                                                                                                                                                                                               | Before the data step                                      | After |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- | ----- |
| Narrow     | `pnpm exec tsx --test scripts/domain/build-first-name-gender-data.test.ts`                                                                                                                            | pass                                                      | pass  |
| Narrow     | `pnpm --filter @provena/domain exec vitest run test/first-name-gender.test.ts`                                                                                                                        | pass                                                      | pass  |
| Narrow     | `pnpm --filter @provena/application exec vitest run test/sourcing-checklist-evaluator-inferred-gender.test.ts test/sourcing-checklist-evaluator-v4.test.ts test/sourcing-checklist-evaluator.test.ts` | pass                                                      | pass  |
| Narrow     | `pnpm exec tsx --test scripts/architecture/verify-web-client-bundle.test.ts`                                                                                                                          | pass                                                      | pass  |
| Real table | `pnpm exec tsx --test scripts/domain/first-name-gender-table.test.ts`                                                                                                                                 | **fail**                                                  | pass  |
| Real table | `pnpm --filter @provena/domain exec vitest run test/first-name-gender-table.test.ts`                                                                                                                  | **fail**                                                  | pass  |
| Lint       | `pnpm lint:dependencies` and `pnpm lint:architecture`                                                                                                                                                 | pass                                                      | pass  |
| Build      | `pnpm build:test` (includes the client-chunk check)                                                                                                                                                   | pass                                                      | pass  |
| Repository | `pnpm check`                                                                                                                                                                                          | **fail** at `pnpm test`, in the two real-table files only | pass  |
| Remote     | `CI` and `Database` workflows on the PR head                                                                                                                                                          | CI red for the same reason                                | green |

None of these needs the local Supabase stack. `pnpm test:e2e`,
`pnpm check:database:core` and `pnpm check:foundation` are not required: T3
changes no web source, no migration and no worker wiring. CI still runs the
browser smoke against the new build.

## Risks and rollback

| Risk                                                                                                                                                                                                                                            | Handling                                                                                                                                                                                                                                                                                                              |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Wrong inference.** US statistics decide names that mean something else elsewhere (`Jean`, `Andrea`, `Nicola`, `Sasha`), read a family name as a given name when the order is family-first, and read only the first of two given names.        | Unverified is the default for anything unclear; rules 6, 7 and 10 choose `null` over a guess. The limitation is stated in the generated header, AGENTS, README and the database doc, and T6 must state it on the Sourcing tab. A wrong decided value hides a person or matches one; it is not reviewable from Hidden. |
| **Honest wording.** The source records sex on a card application as `F` or `M`. It cannot represent a person's gender identity or anyone outside the binary.                                                                                    | Every surface says "inferred from the first name". No copy, doc or log may say a person "is" male or female. The evidence key keeps T1's name `inferredGender`.                                                                                                                                                       |
| **Legal exposure.** Selecting candidates by sex is regulated in employment (for example Title VII in the US and equality law in the EU and UK). T3 makes a gender requirement enforce for the first time: before T3 it left everyone Near-miss. | Owner decision R-5: legal review happens before T7 teaches the chat prompt the requirement; T3 is not held. Prompt v15 does not teach it, so until T7 it appears only if the model emits it untaught. The PR notes carry this.                                                                                        |
| **Behaviour change on merge, no flag.** A stored spec that already has `inferred_gender` starts hiding decided mismatches on its next scan or rescore.                                                                                          | Expected and stated in the PR notes. None are known to exist: the kind was admitted on 2026-10-03 and is untaught.                                                                                                                                                                                                    |
| **The empty table ships.**                                                                                                                                                                                                                      | The two real-table test files fail on it, so `pnpm check` and CI are red until step 9. If it did ship, every name would be unknown and the requirement would read unverified, as on `main` today.                                                                                                                     |
| **Bundle regression.** A bundler change pulls the table into a client chunk.                                                                                                                                                                    | The build check fails `pnpm check` and CI.                                                                                                                                                                                                                                                                            |
| **Dataset drift.** SSA reissues the archive yearly with revised counts.                                                                                                                                                                         | Pinned years; `archiveSha256` and `inputSha256` in the file. Regeneration is a reviewed change from an archive the owner supplies.                                                                                                                                                                                    |
| **Format assumption wrong** (the SSA page could not be fetched during planning).                                                                                                                                                                | The strict parser fails step 9 on the first unexpected line; the implementer stops and reports it.                                                                                                                                                                                                                    |
| **`unzip` missing on the machine that runs step 9.**                                                                                                                                                                                            | The script fails naming the first year file it could not read. It is present on the owner's machine (`/usr/bin/unzip`).                                                                                                                                                                                               |

Rollback: revert the PR. No data migration. Evidence rows written with a
non-null `inferredGender` remain valid v4 and stay readable; evaluation rows
are immutable, so they keep the value until the Person's evaluations are
erased or a later run supersedes them. After the revert the requirement reads
unverified again.

## Cross-ticket dependencies

- **Depends on:** T1 (merged). Nothing else. T3 builds and tests on `main`
  alone.
- **T2 (PRO-309):** textual conflict in the evaluator switch arm (lines
  495-501) and adjacent edits in `sourcing-profile-facts.ts` and the retention
  table. Resolution is stated in the conflict map. Merge order does not
  matter.
- **T4 (PRO-311):** same evaluator file, different function. No semantic
  overlap.
- **T5 (PRO-312):** none. Gender is never a pool filter.
- **T6 (PRO-313):** consumes the evidence contract in Design §7 and must state
  the non-US limitation and the "inferred from the first name" wording.
- **T7 (PRO-314):** teaches the requirement in prompt v16 after legal review
  (R-5), adds corpus cases, reconciles T1's "nothing evaluates them yet"
  sentence in AGENTS/README and links this plan.

## Progress log

| Date       | SHA         | Change or evidence                                                                                                         | Next step                       |
| ---------- | ----------- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| 2026-10-03 | `099980aa7` | Plan drafted from a read-only review; T1's v4 evaluator test confirmed 12 passing.                                         | Owner ruling.                   |
| 2026-10-03 | `099980aa7` | Owner accepted every recommendation (R-1 to R-6). Data generation moved to the last step, against an owner-placed archive. | Implement steps 1 to 8, then 9. |
