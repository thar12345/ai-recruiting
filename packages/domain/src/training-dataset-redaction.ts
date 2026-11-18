import { partialDateDayBounds } from "./partial-date-months.ts";
import type { PartialCalendarDate } from "./partial-date-months.ts";
import { findPersonalDataMatches } from "./personal-data.ts";
import type { PersonalDataKind } from "./personal-data.ts";

/**
 * De-identification rules for the training dataset export (PRO-353 design
 * §8-§9 as amended by the legal decisions of 2026-10-12): HMAC pseudonyms,
 * coarsened dates, title normalisation with k-anonymity, a two-gate free-text
 * scrub, and the protected-attribute audit partition.
 *
 * Every function is pure and synchronous. The HMAC is injected rather than
 * computed here: this package may not load `node:crypto`, and WebCrypto is
 * asynchronous, while the export pseudonymises row by row. The key therefore
 * never enters this module.
 *
 * Any change that can alter an output for the same input must bump
 * `trainingDatasetRedactionVersion`, which each release records; the pinned
 * fixture in `test/fixtures/training-dataset-redaction/` fails otherwise.
 */
export const trainingDatasetRedactionVersion = 2 as const;

/**
 * The entity an identifier refers to. A foreign key is pseudonymised under
 * its target's scope, so joins inside a release work while the same uuid
 * under two scopes yields unrelated pseudonyms.
 */
export const trainingDatasetEntityScopes = Object.freeze([
  "person",
  "snapshot",
  "member",
  "company",
  "role",
  "candidacy",
  "result",
  "run",
  "strategy",
  "strategy_version",
  "turn",
  "employer",
  "criterion",
  "evaluation",
  "criterion_evaluation",
  "review_action",
  "feedback",
  "submission",
  "message",
  "state_event",
  "ai_run",
  "prompt_version",
  "brain",
  "brain_version",
  "brain_item",
  "sample",
  "label",
  "release",
  "bulk_operation",
  "client_decision",
  "client_decision_correction",
  "criterion_correction",
  "reply_label_event",
] as const);
export type TrainingDatasetEntityScope =
  (typeof trainingDatasetEntityScopes)[number];

/** Lowercase hex HMAC-SHA256 of `message` under the release's pseudonym key. */
export type HmacSha256Hex = (message: string) => string;

export type TrainingDatasetPseudonymizer = (
  scope: TrainingDatasetEntityScope,
  id: string,
) => string;

export type TrainingDatasetSplit = "train" | "eval";

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const sha256HexPattern = /^[0-9a-f]{64}$/u;
const pseudonymPattern = /^[0-9a-f]{32}$/u;
const pseudonymLength = 32;
const pseudonymKeyIdLength = 16;

function requireDigest(hmac: HmacSha256Hex, message: string): string {
  const digest = hmac(message);
  if (!sha256HexPattern.test(digest)) {
    throw new TypeError("invalid_hmac_digest");
  }
  return digest;
}

function requireUuid(id: string): string {
  if (!uuidPattern.test(id)) {
    throw new TypeError("invalid_pseudonym_source");
  }
  return id.toLowerCase();
}

function isEntityScope(value: string): value is TrainingDatasetEntityScope {
  return (trainingDatasetEntityScopes as readonly string[]).includes(value);
}

/**
 * `hex(HMAC(key, scope || ':' || uuid))[0:32]`. Memoised per pseudonymizer,
 * because the export pseudonymises the same foreign keys many times.
 */
export function createTrainingDatasetPseudonymizer(
  hmac: HmacSha256Hex,
): TrainingDatasetPseudonymizer {
  const memo = new Map<string, string>();
  return (scope, id) => {
    if (!isEntityScope(scope)) {
      throw new TypeError("invalid_pseudonym_scope");
    }
    const message = `${scope}:${requireUuid(id)}`;
    const known = memo.get(message);
    if (known !== undefined) return known;
    const pseudonym = requireDigest(hmac, message).slice(0, pseudonymLength);
    memo.set(message, pseudonym);
    return pseudonym;
  };
}

/** `sha256(key)[0:16]`: names the key a release used without revealing it. */
export function trainingDatasetPseudonymKeyId(keySha256Hex: string): string {
  if (!sha256HexPattern.test(keySha256Hex)) {
    throw new TypeError("invalid_key_digest");
  }
  return keySha256Hex.slice(0, pseudonymKeyIdLength);
}

/**
 * A Role's split: `HMAC(key, 'split:' || role_id) mod 100 < trainPercent`.
 * Assigned per Role so every row of a Role lands in one split.
 */
export function trainingDatasetSplitForRole(
  hmac: HmacSha256Hex,
  roleId: string,
  trainPercent = 80,
): TrainingDatasetSplit {
  if (
    !Number.isInteger(trainPercent) ||
    trainPercent < 0 ||
    trainPercent > 100
  ) {
    throw new RangeError("invalid_train_percent");
  }
  const digest = requireDigest(hmac, `split:${requireUuid(roleId)}`);
  // The whole digest mod 100, one hex digit at a time; the workflows build
  // targets below ES2020, so a BigInt literal is not available.
  const bucket = [...digest].reduce(
    (remainder, digit) => (remainder * 16 + Number.parseInt(digit, 16)) % 100,
    0,
  );
  return bucket < trainPercent ? "train" : "eval";
}

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

const isoInstantPattern =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/u;
const isoDayPattern = /^\d{4}-\d{2}-\d{2}$/u;
const isoMonthPattern = /^\d{4}-(?:0[1-9]|1[0-2])$/u;

function isValidIsoDay(value: string): boolean {
  return (
    isoDayPattern.test(value) &&
    partialDateDayBounds({ precision: "day", value }) !== null
  );
}

function utcIsoString(value: Date | string): string {
  const instant =
    typeof value === "string"
      ? isoInstantPattern.test(value)
        ? new Date(value)
        : null
      : value;
  if (instant === null || Number.isNaN(instant.getTime())) {
    throw new TypeError("invalid_instant");
  }
  const iso = instant.toISOString();
  if (!/^[1-9]\d{3}-/u.test(iso)) {
    throw new TypeError("invalid_instant");
  }
  return iso;
}

/**
 * The UTC calendar day (`YYYY-MM-DD`) of a decision or outcome instant. A day
 * is returned unchanged, so coarsening is idempotent.
 */
export function coarsenInstantToDay(
  value: Date | string | null,
): string | null {
  if (value === null) return null;
  if (typeof value === "string" && isValidIsoDay(value)) return value;
  return utcIsoString(value).slice(0, 10);
}

/** The UTC month (`YYYY-MM`) of an instant or a day; a month is unchanged. */
export function coarsenInstantToMonth(
  value: Date | string | null,
): string | null {
  if (value === null) return null;
  if (typeof value === "string") {
    if (isoMonthPattern.test(value)) return value;
    if (isValidIsoDay(value)) return value.slice(0, 7);
  }
  return utcIsoString(value).slice(0, 7);
}

/**
 * Employment and education dates to month precision (legal decision Q2). A
 * year stays a year, since coarsening never invents precision; a malformed
 * date becomes null.
 */
export function coarsenPartialDateToMonth(
  date: PartialCalendarDate | null,
): PartialCalendarDate | null {
  if (date === null || partialDateDayBounds(date) === null) return null;
  return Object.freeze({
    precision: date.precision === "day" ? "month" : date.precision,
    value: date.precision === "day" ? date.value.slice(0, 7) : date.value,
  });
}

// ---------------------------------------------------------------------------
// Free-text scrub
// ---------------------------------------------------------------------------

const tokenSeparatorPattern = /[^\p{L}\p{N}]+/u;
const combiningMarkPattern = /\p{M}/gu;
const minimumTermLength = 3;
const companyLegalSuffixes = new Set([
  "ag",
  "bv",
  "co",
  "company",
  "corp",
  "corporation",
  "gmbh",
  "inc",
  "limited",
  "llc",
  "ltd",
  "plc",
  "sa",
]);

/** Case- and accent-insensitive word tokens, so "José" matches "jose". */
function foldTokens(text: string): string[] {
  return text
    .normalize("NFD")
    .replace(combiningMarkPattern, "")
    .toLowerCase()
    .split(tokenSeparatorPattern)
    .filter((token) => token !== "");
}

export type TrainingDatasetScrubSubject = Readonly<{
  companyDomain?: string | null;
  companyName?: string | null;
  firstName?: string | null;
  fullName?: string | null;
  lastName?: string | null;
}>;

function companyPhrases(tokens: readonly string[]): string[] {
  const kept = [...tokens];
  while (kept.length > 1 && companyLegalSuffixes.has(kept.at(-1) ?? "")) {
    kept.pop();
  }
  return [kept.join(" "), kept.join("")];
}

function domainLabelTokens(domain: string): string[] {
  const host = domain
    .trim()
    .toLowerCase()
    .replace(/^www\./u, "");
  return foldTokens(host.split(".")[0] ?? "");
}

/**
 * The terms `scrubTrainingDatasetFreeText` refuses: each token (three or more
 * characters) of the data subject's first, last and full name, and the client
 * company's name and primary-domain label as whole phrases, trailing legal
 * suffixes removed. The Role title is deliberately absent (legal decision Q5).
 * A term is one token or a space-separated phrase of folded tokens.
 */
export function trainingDatasetScrubTerms(
  subject: TrainingDatasetScrubSubject,
): readonly string[] {
  const terms = new Set<string>();
  for (const name of [subject.firstName, subject.lastName, subject.fullName]) {
    for (const token of foldTokens(name ?? "")) {
      if (token.length >= minimumTermLength) terms.add(token);
    }
  }
  for (const phrase of [
    ...companyPhrases(foldTokens(subject.companyName ?? "")),
    ...companyPhrases(domainLabelTokens(subject.companyDomain ?? "")),
  ]) {
    if (phrase.replaceAll(" ", "").length >= minimumTermLength) {
      terms.add(phrase);
    }
  }
  return Object.freeze([...terms].sort());
}

function containsPhrase(
  tokens: readonly string[],
  phrase: readonly string[],
): boolean {
  if (phrase.length === 0) return false;
  for (let start = 0; start + phrase.length <= tokens.length; start += 1) {
    if (phrase.every((token, offset) => tokens[start + offset] === token)) {
      return true;
    }
  }
  return false;
}

export type TrainingDatasetScrubReason = "personal_data" | "name_token";

export type TrainingDatasetScrubResult = Readonly<{
  reason: TrainingDatasetScrubReason | null;
  value: string | null;
}>;

/**
 * Two gates (design §8.4): no personal-data shape (credential, email, URL,
 * phone) and no scrub term as a whole word or phrase. A failing text becomes
 * null rather than being edited, so nothing partially redacted is exported.
 */
export function scrubTrainingDatasetFreeText(
  text: string | null,
  terms: readonly string[],
): TrainingDatasetScrubResult {
  if (text === null) return Object.freeze({ reason: null, value: null });
  if (findPersonalDataMatches(text).length > 0) {
    return Object.freeze({ reason: "personal_data", value: null });
  }
  const tokens = foldTokens(text);
  for (const term of terms) {
    if (containsPhrase(tokens, foldTokens(term))) {
      return Object.freeze({ reason: "name_token", value: null });
    }
  }
  return Object.freeze({ reason: null, value: text });
}

// ---------------------------------------------------------------------------
// Titles and k-anonymity
// ---------------------------------------------------------------------------

const bracketedPattern = /\([^()]*\)|\[[^[\]]*\]/gu;
const controlPattern = /\p{Cc}/gu;

/**
 * NFC, lowercase, the first non-empty `|` segment, bracketed asides removed,
 * whitespace collapsed. Idempotent; an empty result is null.
 */
export function normalizeTrainingDatasetTitle(
  value: string | null,
): string | null {
  if (value === null) return null;
  const lowered = value
    .normalize("NFC")
    .toLowerCase()
    .replace(controlPattern, " ");
  const segment = lowered.split("|").find((part) => part.trim() !== "") ?? "";
  let stripped = segment;
  for (let previous = ""; previous !== stripped;) {
    previous = stripped;
    stripped = stripped.replace(bracketedPattern, " ");
  }
  const normalized = stripped
    .replace(/[()[\]]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
  return normalized === "" ? null : normalized;
}

export const trainingDatasetSeniorityClasses = Object.freeze([
  "executive",
  "head",
  "director",
  "manager",
  "lead",
  "senior",
  "mid",
  "junior",
  "intern",
  "other",
] as const);
export type TrainingDatasetSeniorityClass =
  (typeof trainingDatasetSeniorityClasses)[number];

/** First matching row wins, so "associate director" is a director. */
const seniorityRules: readonly (readonly [
  TrainingDatasetSeniorityClass,
  ReadonlySet<string>,
])[] = Object.freeze([
  ["intern", new Set(["apprentice", "intern", "internship", "trainee"])],
  [
    "executive",
    new Set([
      "ceo",
      "cfo",
      "chief",
      "cio",
      "ciso",
      "cmo",
      "cofounder",
      "coo",
      "cpo",
      "cro",
      "cto",
      "evp",
      "founder",
      "owner",
      "partner",
      "president",
      "svp",
      "vp",
    ]),
  ],
  ["head", new Set(["head"])],
  ["director", new Set(["director"])],
  ["manager", new Set(["manager", "mgr"])],
  ["lead", new Set(["lead", "principal", "staff"])],
  ["senior", new Set(["senior", "sr"])],
  ["junior", new Set(["associate", "entry", "graduate", "jr", "junior"])],
  ["mid", new Set(["ii", "iii", "intermediate", "mid"])],
] as const);

const generalizedTitlePrefix = "seniority:";

/** The closed seniority class a rare title is generalised to. */
export function trainingDatasetSeniorityClass(
  title: string,
): TrainingDatasetSeniorityClass {
  const generalized = trainingDatasetSeniorityClasses.find(
    (seniority) => title === `${generalizedTitlePrefix}${seniority}`,
  );
  if (generalized !== undefined) return generalized;
  const tokens = new Set(foldTokens(title));
  for (const [seniority, markers] of seniorityRules) {
    for (const marker of markers) {
      if (tokens.has(marker)) return seniority;
    }
  }
  return "other";
}

// ---------------------------------------------------------------------------
// Profile overlay (design §8.3, legal decisions Q2, Q3)
// ---------------------------------------------------------------------------

export type TrainingDatasetEmployment = Readonly<{
  /**
   * The provider's own id for the employer, namespaced by provider
   * (`crust:<id>` for profile v1 to v4, `exa:<id>` for v5). The overlay leaves
   * it raw so it stays idempotent; a release writes it only through
   * `pseudonymizeTrainingDatasetEmployerKeys`. It is null whenever the
   * employer's name was scrubbed, so a key never survives its own name.
   */
  employerKey: string | null;
  employerName: string | null;
  endDate: PartialCalendarDate | null;
  startDate: PartialCalendarDate | null;
  title: string | null;
}>;

export type TrainingDatasetSchool = Readonly<{
  degree: string | null;
  endDate: PartialCalendarDate | null;
  name: string | null;
  startDate: PartialCalendarDate | null;
}>;

export type TrainingDatasetProfile = Readonly<{
  countryCode: string | null;
  currentCompanyName: string | null;
  currentEmployment: readonly TrainingDatasetEmployment[];
  currentTitle: string | null;
  pastEmployment: readonly TrainingDatasetEmployment[];
  schools: readonly TrainingDatasetSchool[];
}>;

export type TrainingDatasetProfileOverlay = Readonly<{
  profile: TrainingDatasetProfile;
  /** Employer, school, degree and title values nulled by the free-text scrub. */
  scrubbedFieldCount: number;
}>;

const countryCodePattern = /^[A-Z]{2}$/u;
const oldestSupportedProfileSchemaVersion = 1;
const newestSupportedProfileSchemaVersion = 5;
const profileEntryLimit = 10;
const profileTextLimit = 300;
const employerKeyLimit = 200;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function boundedText(value: unknown): string | null {
  return typeof value === "string" && value.length <= profileTextLimit
    ? value
    : null;
}

function partialDate(value: unknown): PartialCalendarDate | null {
  if (!isRecord(value) || typeof value.value !== "string") return null;
  if (
    value.precision !== "day" &&
    value.precision !== "month" &&
    value.precision !== "year"
  ) {
    return null;
  }
  return coarsenPartialDateToMonth({
    precision: value.precision,
    value: value.value,
  });
}

function yearAsPartialDate(value: unknown): PartialCalendarDate | null {
  return typeof value === "number" && Number.isSafeInteger(value)
    ? partialDate({ precision: "year", value: String(value) })
    : null;
}

/**
 * The employer's id as namespaced text. A Crust id is a positive integer, an
 * Exa id an opaque non-empty string; `employerKey` is the overlay's own output
 * name and is read back as is so the overlay is idempotent.
 */
function employerKeyOf(entry: Record<string, unknown>): string | null {
  const { companyId, employerKey, providerCompanyId } = entry;
  if (
    typeof companyId === "number" &&
    Number.isSafeInteger(companyId) &&
    companyId > 0
  ) {
    return `crust:${String(companyId)}`;
  }
  if (isBoundedKey(providerCompanyId)) return `exa:${providerCompanyId}`;
  return isBoundedKey(employerKey) ? employerKey : null;
}

function isBoundedKey(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value !== "" &&
    value.length <= employerKeyLimit
  );
}

function profileEntries(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value)
    ? value.slice(0, profileEntryLimit).filter(isRecord)
    : [];
}

function profileSchemaVersionOf(stored: Record<string, unknown>): number {
  const version =
    stored.schemaVersion === undefined
      ? oldestSupportedProfileSchemaVersion
      : stored.schemaVersion;
  if (
    typeof version !== "number" ||
    !Number.isInteger(version) ||
    version < oldestSupportedProfileSchemaVersion ||
    version > newestSupportedProfileSchemaVersion
  ) {
    throw new TypeError("unrecognized_profile_schema");
  }
  return version;
}

/**
 * Applies the export overlay to a stored `person_profile_snapshots.profile_json`
 * (schema version 1 to 5): reads employers, schools and titles through a local
 * provider-neutral reader, drops everything else (headline, location, name,
 * links, photo), adds the snapshot's `countryCode`, coarsens every employment
 * and education date to month, normalises titles, and keeps employer names,
 * the employer's provider id as `employerKey`, school names and degrees (Q3).
 * Each kept string still passes the free-text scrub, so a self-named employer
 * or a title carrying the subject's name becomes null. A schema version this
 * reader does not know throws `unrecognized_profile_schema` rather than
 * exporting nulls, which would train the judge on an empty profile.
 *
 * The reader is deliberately separate from the judge's `toModelPreviewSample`
 * projection (`@provena/application`): that projection is versioned for the
 * model and carries only an integer company id, so it cannot carry an Exa
 * employer. Its bounds (ten entries, 300 characters) are repeated here.
 */
export function overlayTrainingDatasetProfile(
  stored: unknown,
  countryCode: string | null,
  terms: readonly string[],
): TrainingDatasetProfileOverlay {
  const source = isRecord(stored) ? stored : {};
  if (isRecord(stored)) profileSchemaVersionOf(stored);
  let scrubbedFieldCount = 0;
  const scrub = (value: string | null): string | null => {
    const result = scrubTrainingDatasetFreeText(value, terms);
    if (result.reason !== null) scrubbedFieldCount += 1;
    return result.value;
  };
  const employment = (value: unknown): TrainingDatasetEmployment[] =>
    profileEntries(value).map((entry) => {
      const employerName = scrub(boundedText(entry.employerName));
      return Object.freeze({
        // Dropped with a scrubbed name: the id of a one-person company would
        // tie the row to the person the scrub protected.
        employerKey:
          employerName === null && typeof entry.employerName === "string"
            ? null
            : employerKeyOf(entry),
        employerName,
        endDate: partialDate(entry.endDate),
        startDate: partialDate(entry.startDate),
        title: scrub(normalizeTrainingDatasetTitle(boundedText(entry.title))),
      });
    });
  const schools = profileEntries(source.schools).flatMap((entry) => {
    // A null name is the overlay's own scrubbed output, kept so a second pass
    // changes nothing; stored schools always carry a name.
    const name =
      entry.name === null ? null : boundedText(entry.name ?? entry.school);
    if (name === null && entry.name !== null) return [];
    return [
      Object.freeze({
        degree: scrub(boundedText(entry.degree)),
        endDate: partialDate(entry.endDate) ?? yearAsPartialDate(entry.endYear),
        name: scrub(name),
        startDate:
          partialDate(entry.startDate) ?? yearAsPartialDate(entry.startYear),
      }),
    ];
  });
  const profile: TrainingDatasetProfile = Object.freeze({
    countryCode:
      countryCode !== null && countryCodePattern.test(countryCode)
        ? countryCode
        : null,
    currentCompanyName: scrub(boundedText(source.currentCompanyName)),
    currentEmployment: Object.freeze(employment(source.currentEmployment)),
    currentTitle: scrub(
      normalizeTrainingDatasetTitle(boundedText(source.currentTitle)),
    ),
    pastEmployment: Object.freeze(employment(source.pastEmployment)),
    schools: Object.freeze(schools),
  });
  return Object.freeze({ profile, scrubbedFieldCount });
}

export type TrainingDatasetTitleSubject = Readonly<{
  profile: TrainingDatasetProfile;
  /** The person's pseudonym, so several snapshots of one person count once. */
  subject: string;
}>;

export type TrainingDatasetTitleGeneralization = Readonly<{
  /** The input profiles, in input order, with rare titles replaced. */
  profiles: readonly TrainingDatasetProfile[];
  /** Past-employment titles below k, dropped (design §12). */
  pastTitlesSuppressed: number;
  /** Current titles below k, replaced by `seniority:<class>`. */
  titlesGeneralized: number;
}>;

function tupleKey(employer: string | null, title: string): string {
  return `${foldTokens(employer ?? "").join(" ")}\u0000${title}`;
}

/**
 * k-anonymity on `(employer, title)` over the whole exported population
 * (design §12): a tuple held by fewer than `k` distinct people has its current
 * title generalised to a seniority class and its past-employment title
 * dropped. Employer names stay (legal decision Q3).
 */
export function generalizeRareTrainingDatasetTitles(
  subjects: readonly TrainingDatasetTitleSubject[],
  k = 5,
): TrainingDatasetTitleGeneralization {
  if (!Number.isInteger(k) || k < 1) {
    throw new RangeError("invalid_k");
  }
  const holders = new Map<string, Set<string>>();
  const count = (
    subject: string,
    employer: string | null,
    title: string | null,
  ) => {
    if (title === null) return;
    const key = tupleKey(employer, title);
    const people = holders.get(key) ?? new Set<string>();
    people.add(subject);
    holders.set(key, people);
  };
  for (const { profile, subject } of subjects) {
    count(subject, profile.currentCompanyName, profile.currentTitle);
    for (const stint of [
      ...profile.currentEmployment,
      ...profile.pastEmployment,
    ]) {
      count(subject, stint.employerName, stint.title);
    }
  }
  const isRare = (employer: string | null, title: string): boolean =>
    (holders.get(tupleKey(employer, title))?.size ?? 0) < k;

  let titlesGeneralized = 0;
  let pastTitlesSuppressed = 0;
  const generalize = (employer: string | null, title: string | null) => {
    if (title === null || !isRare(employer, title)) return title;
    const generalized = `${generalizedTitlePrefix}${trainingDatasetSeniorityClass(title)}`;
    if (generalized !== title) titlesGeneralized += 1;
    return generalized;
  };
  const profiles = subjects.map(({ profile }) =>
    Object.freeze({
      ...profile,
      currentEmployment: Object.freeze(
        profile.currentEmployment.map((stint) =>
          Object.freeze({
            ...stint,
            title: generalize(stint.employerName, stint.title),
          }),
        ),
      ),
      currentTitle: generalize(
        profile.currentCompanyName,
        profile.currentTitle,
      ),
      pastEmployment: Object.freeze(
        profile.pastEmployment.map((stint) => {
          if (
            stint.title === null ||
            !isRare(stint.employerName, stint.title)
          ) {
            return stint;
          }
          pastTitlesSuppressed += 1;
          return Object.freeze({ ...stint, title: null });
        }),
      ),
    }),
  );
  return Object.freeze({
    pastTitlesSuppressed,
    profiles: Object.freeze(profiles),
    titlesGeneralized,
  });
}

/**
 * Replaces every employer key with `hex(HMAC(key, 'employer:text:' || key))`
 * cut to 32 characters, under the release's key, so the model still sees one
 * stable identity per employer within a release while no provider id leaves.
 * A provider id is opaque text, so it may be shaped like a phone number or a
 * UUID, and a raw one would also tie a row to a company the scrub protected.
 * The `text:` infix keeps these messages apart from the uuid pseudonyms.
 */
export function pseudonymizeTrainingDatasetEmployerKeys(
  profile: TrainingDatasetProfile,
  hmac: HmacSha256Hex,
): TrainingDatasetProfile {
  const memo = new Map<string, string>();
  const pseudonym = (key: string | null): string | null => {
    if (key === null) return null;
    const known = memo.get(key);
    if (known !== undefined) return known;
    const value = requireDigest(hmac, `employer:text:${key}`).slice(
      0,
      pseudonymLength,
    );
    memo.set(key, value);
    return value;
  };
  const stints = (list: readonly TrainingDatasetEmployment[]) =>
    Object.freeze(
      list.map((stint) =>
        Object.freeze({ ...stint, employerKey: pseudonym(stint.employerKey) }),
      ),
    );
  return Object.freeze({
    ...profile,
    currentEmployment: stints(profile.currentEmployment),
    pastEmployment: stints(profile.pastEmployment),
  });
}

// ---------------------------------------------------------------------------
// Protected-attribute audit partition (design §9, legal decision Q4)
// ---------------------------------------------------------------------------

/** Rule kinds whose rules and evidence never become features. */
export const trainingDatasetProtectedRuleKinds = Object.freeze([
  "inferred_gender",
  "estimated_age",
  "years_since_graduation",
] as const);

/** Evidence detail keys that are audit-only on every requirement. */
export const trainingDatasetProtectedEvidenceKeys = Object.freeze([
  "inferredGender",
  "estimatedAge",
  "ageBasis",
  "graduationYear",
] as const);

function mapRecord(
  record: Record<string, unknown>,
  project: (key: string, value: unknown) => unknown,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(record).map(([key, value]) => [key, project(key, value)]),
  );
}

function cloneJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(cloneJson);
  if (isRecord(value)) {
    return mapRecord(value, (_key, member) => cloneJson(member));
  }
  return value;
}

/**
 * Leaf predicate kinds of a checklist rule, descending `group` rules. A local
 * twin of `forEachSourcingChecklistPredicate` (`@provena/contracts`, which this
 * package may not import) and of the SQL
 * `private.strategy_version_checklist_rule_kinds`, over untrusted JSON.
 */
function checklistRuleLeafKinds(rule: unknown, kinds: Set<string>): void {
  if (!isRecord(rule) || typeof rule.kind !== "string") return;
  if (rule.kind !== "group") {
    kinds.add(rule.kind);
    return;
  }
  if (Array.isArray(rule.rules)) {
    for (const child of rule.rules) checklistRuleLeafKinds(child, kinds);
  }
}

function isProtectedKind(kind: string): boolean {
  return (trainingDatasetProtectedRuleKinds as readonly string[]).includes(
    kind,
  );
}

/**
 * The feature-side id of the n-th protected requirement. A requirement id is
 * an authored slug ("female-only", "under-35"), so a protected requirement's
 * own id would leak the rule into features.
 */
function protectedRequirementAlias(index: number): string {
  return `protected-${String(index + 1)}`;
}

export type TrainingDatasetProtectedRule = Readonly<{
  alias: string;
  allowance: unknown;
  label: string | null;
  requirementId: string;
  rule: unknown;
  ruleKinds: readonly string[];
}>;

/**
 * What an Exa strategy version's query plan reveals without its text. The
 * variant queries are free text a Member wrote or approved and are not
 * granted to the dataset reader, so only the plan's shape is kept for audit.
 */
export type TrainingDatasetQueryPlanStructure = Readonly<{
  numResults: readonly number[];
  variantCount: number;
}>;

export type TrainingDatasetStrategyFiltersPartition = Readonly<{
  audit: Readonly<{
    derivedFilters: readonly unknown[];
    /** Null for a spec without a query plan (legacy and checklist v1). */
    queryPlan: TrainingDatasetQueryPlanStructure | null;
    /** Pass to `partitionTrainingDatasetEvidence` for this strategy version. */
    requirementIds: readonly string[];
    rules: readonly TrainingDatasetProtectedRule[];
  }>;
  features: unknown;
  /** Free-text values (labels, judgement text, notes, names) nulled or removed. */
  freeTextDropped: number;
}>;

const legacyStrategyFilterKeys: ReadonlySet<string> = new Set([
  "filters",
  "ranking",
  "sort",
]);
const checklistV1StrategyFilterKeys: ReadonlySet<string> = new Set([
  "kind",
  "schemaVersion",
  "filters",
  "ranking",
  "sort",
  "requirements",
  "definitions",
  "notes",
]);
const checklistV2StrategyFilterKeys: ReadonlySet<string> = new Set([
  "kind",
  "schemaVersion",
  "queryPlan",
  "ranking",
  "requirements",
  "definitions",
  "notes",
]);

/**
 * The closed top-level key set of the spec this `filters_json` declares: the
 * legacy spec (no `kind`), checklist v1 or checklist v2. Any other declared
 * shape, or a key outside its set, would otherwise be cloned into features
 * unscrubbed, so it fails the export.
 */
function requireKnownStrategyFilterShape(
  filtersJson: Record<string, unknown>,
): void {
  const { kind, schemaVersion } = filtersJson;
  const keys =
    kind === undefined && schemaVersion === undefined
      ? legacyStrategyFilterKeys
      : kind === "checklist" && schemaVersion === 1
        ? checklistV1StrategyFilterKeys
        : kind === "checklist" && schemaVersion === 2
          ? checklistV2StrategyFilterKeys
          : null;
  if (
    keys === null ||
    !Object.keys(filtersJson).every((key) => keys.has(key))
  ) {
    throw new TypeError("unrecognized_strategy_filters");
  }
}

function queryPlanStructure(
  queryPlan: unknown,
): TrainingDatasetQueryPlanStructure | null {
  if (queryPlan === undefined || queryPlan === null) return null;
  if (!isRecord(queryPlan) || !Array.isArray(queryPlan.variants)) {
    throw new TypeError("unrecognized_strategy_filters");
  }
  const numResults = queryPlan.variants.map((variant): number => {
    if (
      !isRecord(variant) ||
      typeof variant.numResults !== "number" ||
      !Number.isSafeInteger(variant.numResults)
    ) {
      throw new TypeError("unrecognized_strategy_filters");
    }
    return variant.numResults;
  });
  return Object.freeze({
    numResults: Object.freeze(numResults),
    variantCount: numResults.length,
  });
}

/**
 * Splits a `strategy_versions.filters_json` into feature and audit parts. A
 * requirement whose rule uses a protected kind anywhere in its tree keeps only
 * an alias id and its origin in features; its label, rule and allowance go to
 * audit, as do derived pool filters computed from it. Every remaining free
 * text (requirement labels, judgement texts, ranking texts, notes, definition
 * names) passes the free-text scrub. A legacy spec has no requirements and
 * only its ranking texts are scrubbed. A spec v2 query plan never becomes a
 * feature: its structure goes to `audit.queryPlan`. Only the three known spec
 * shapes are accepted, each with its closed top-level keys.
 */
export function partitionTrainingDatasetStrategyFilters(
  filtersJson: unknown,
  terms: readonly string[],
): TrainingDatasetStrategyFiltersPartition {
  if (filtersJson === null) {
    return Object.freeze({
      audit: Object.freeze({
        derivedFilters: Object.freeze([]),
        queryPlan: null,
        requirementIds: Object.freeze([]),
        rules: Object.freeze([]),
      }),
      features: null,
      freeTextDropped: 0,
    });
  }
  if (!isRecord(filtersJson)) {
    throw new TypeError("unrecognized_strategy_filters");
  }
  requireKnownStrategyFilterShape(filtersJson);
  const queryPlan = queryPlanStructure(filtersJson.queryPlan);
  let freeTextDropped = 0;
  const scrubText = (value: string | null): string | null => {
    const result = scrubTrainingDatasetFreeText(value, terms);
    if (result.reason !== null) freeTextDropped += 1;
    return result.value;
  };
  const scrub = (value: unknown): unknown =>
    typeof value === "string" ? scrubText(value) : cloneJson(value);
  const scrubFields = (value: unknown, fields: readonly string[]): unknown =>
    isRecord(value)
      ? mapRecord(value, (key, member) =>
          fields.includes(key) ? scrub(member) : cloneJson(member),
        )
      : cloneJson(value);

  const requirementIds: string[] = [];
  const rules: TrainingDatasetProtectedRule[] = [];
  const requirements = Array.isArray(filtersJson.requirements)
    ? filtersJson.requirements.map((requirement): unknown => {
        if (!isRecord(requirement)) return cloneJson(requirement);
        const kinds = new Set<string>();
        checklistRuleLeafKinds(requirement.rule, kinds);
        if (![...kinds].some(isProtectedKind)) {
          return mapRecord(requirement, (key, value) =>
            key === "label"
              ? scrub(value)
              : key === "rule" && isRecord(value) && value.kind === "judgement"
                ? scrubFields(value, ["text"])
                : cloneJson(value),
          );
        }
        if (typeof requirement.id !== "string") {
          throw new TypeError("unrecognized_strategy_filters");
        }
        const alias = protectedRequirementAlias(requirementIds.length);
        requirementIds.push(requirement.id);
        rules.push(
          Object.freeze({
            alias,
            allowance: cloneJson(requirement.allowance ?? null),
            label: scrubText(stringOrNull(requirement.label)),
            requirementId: requirement.id,
            rule: cloneJson(requirement.rule),
            ruleKinds: Object.freeze([...kinds].sort()),
          }),
        );
        return mapRecord(requirement, (key, value) =>
          key === "id"
            ? alias
            : key === "label" || key === "rule" || key === "allowance"
              ? null
              : cloneJson(value),
        );
      })
    : undefined;

  const protectedIds = new Set(requirementIds);
  const derivedFilters: unknown[] = [];
  const filters = Array.isArray(filtersJson.filters)
    ? filtersJson.filters.filter((filter) => {
        const sources =
          isRecord(filter) &&
          isRecord(filter.derived) &&
          Array.isArray(filter.derived.fromRequirementIds)
            ? filter.derived.fromRequirementIds
            : [];
        if (
          sources.some((id) => typeof id === "string" && protectedIds.has(id))
        ) {
          derivedFilters.push(cloneJson(filter));
          return false;
        }
        return true;
      })
    : undefined;

  const features = mapRecord(filtersJson, (key, value) => {
    if (key === "requirements" && requirements !== undefined) {
      return requirements;
    }
    if (key === "filters" && filters !== undefined) {
      return filters.map(cloneJson);
    }
    if (key === "queryPlan") return null;
    if (key === "ranking" && Array.isArray(value)) {
      return value.map((criterion) => scrubFields(criterion, ["text"]));
    }
    if (key === "definitions" && Array.isArray(value)) {
      return value.map((definition) => scrubFields(definition, ["name"]));
    }
    if (key === "notes" && isRecord(value)) {
      return mapRecord(value, (_field, member) =>
        Array.isArray(member)
          ? member.map(scrub).filter((note) => note !== null)
          : scrub(member),
      );
    }
    return cloneJson(value);
  });

  return Object.freeze({
    audit: Object.freeze({
      derivedFilters: Object.freeze(derivedFilters),
      queryPlan,
      requirementIds: Object.freeze(requirementIds),
      rules: Object.freeze(rules),
    }),
    features,
    freeTextDropped,
  });
}

export type TrainingDatasetProtectedEvidence = Readonly<{
  ageBasis: unknown;
  closeness: unknown;
  estimatedAge: unknown;
  graduationYear: unknown;
  inferredGender: unknown;
  /** The profile provider (v7 evidence only), so an audit reads per provider. */
  provider: string | null;
  requirementId: string;
  status: unknown;
}>;

export type TrainingDatasetEvidencePartition = Readonly<{
  audit: readonly TrainingDatasetProtectedEvidence[];
  features: unknown;
  /** Judge explanations nulled by the free-text scrub. */
  freeTextDropped: number;
}>;

const newestChecklistEvidenceVersion = 7;
const evidenceProviders: readonly string[] = ["crust", "exa", "import"];
const newestEvidenceProfileSchemaVersion = 5;

/**
 * Envelope versions 1 to 6 carry no provider. Version 7 names the provider
 * that produced the profile and the profile schema it was read from; both are
 * mirrored from the database check, and a v7 envelope without them is not one
 * this export can describe.
 */
function evidenceProviderOf(evidenceJson: Record<string, unknown>) {
  if (evidenceJson.schemaVersion !== newestChecklistEvidenceVersion) {
    return null;
  }
  const { profileSchemaVersion, provider } = evidenceJson;
  if (
    typeof provider !== "string" ||
    !evidenceProviders.includes(provider) ||
    typeof profileSchemaVersion !== "number" ||
    !Number.isInteger(profileSchemaVersion) ||
    profileSchemaVersion < 1 ||
    profileSchemaVersion > newestEvidenceProfileSchemaVersion
  ) {
    throw new TypeError("unrecognized_checklist_evidence");
  }
  return provider;
}

/**
 * Splits checklist evidence (any of envelope versions 1 to 7) into feature
 * and audit parts. The protected detail keys are nulled on every requirement;
 * a protected requirement (from `partitionTrainingDatasetStrategyFilters`'s
 * `audit.requirementIds`, in that order) also loses its status, closeness and
 * whole detail and takes the same alias id. Every requirement that is
 * protected or carries a protected value gets an audit row. Judge
 * explanations pass the free-text scrub. In a v7 envelope `provider` and
 * `profileSchemaVersion` stay in features and `provider` also marks each audit
 * row; v8 and above, and a v7 with an unknown provider or profile schema,
 * throw `unrecognized_checklist_evidence`.
 */
export function partitionTrainingDatasetEvidence(
  evidenceJson: unknown,
  protectedRequirementIds: readonly string[],
  terms: readonly string[],
): TrainingDatasetEvidencePartition {
  if (evidenceJson === null) {
    return Object.freeze({
      audit: Object.freeze([]),
      features: null,
      freeTextDropped: 0,
    });
  }
  if (
    !isRecord(evidenceJson) ||
    typeof evidenceJson.schemaVersion !== "number" ||
    !Number.isInteger(evidenceJson.schemaVersion) ||
    evidenceJson.schemaVersion < 1 ||
    evidenceJson.schemaVersion > newestChecklistEvidenceVersion ||
    !Array.isArray(evidenceJson.requirements)
  ) {
    throw new TypeError("unrecognized_checklist_evidence");
  }
  const provider = evidenceProviderOf(evidenceJson);
  let freeTextDropped = 0;
  const audit: TrainingDatasetProtectedEvidence[] = [];
  const requirements = evidenceJson.requirements.map((entry): unknown => {
    if (!isRecord(entry) || typeof entry.id !== "string") {
      throw new TypeError("unrecognized_checklist_evidence");
    }
    const detail = isRecord(entry.evidence) ? entry.evidence : {};
    const protectedIndex = protectedRequirementIds.indexOf(entry.id);
    const isProtected = protectedIndex >= 0;
    const protectedValues = Object.fromEntries(
      trainingDatasetProtectedEvidenceKeys.map((key) => [
        key,
        detail[key] ?? null,
      ]),
    );
    if (
      isProtected ||
      Object.values(protectedValues).some((value) => value !== null)
    ) {
      audit.push(
        Object.freeze({
          ageBasis: protectedValues.ageBasis,
          closeness: entry.closeness ?? null,
          estimatedAge: protectedValues.estimatedAge,
          graduationYear: protectedValues.graduationYear,
          inferredGender: protectedValues.inferredGender,
          provider,
          requirementId: entry.id,
          status: entry.status ?? null,
        }),
      );
    }
    const featureDetail = mapRecord(detail, (key, value) =>
      isProtected ||
      (trainingDatasetProtectedEvidenceKeys as readonly string[]).includes(key)
        ? null
        : cloneJson(value),
    );
    return mapRecord(entry, (key, value) => {
      if (key === "evidence") return featureDetail;
      if (isProtected && key === "id") {
        return protectedRequirementAlias(protectedIndex);
      }
      if (isProtected && (key === "status" || key === "closeness")) {
        return null;
      }
      if (key === "judgement" && isRecord(value)) {
        return mapRecord(value, (field, member) => {
          if (field !== "explanation") return cloneJson(member);
          const explanation = scrubTrainingDatasetFreeText(
            stringOrNull(member),
            terms,
          );
          if (explanation.reason !== null) freeTextDropped += 1;
          return explanation.value;
        });
      }
      return cloneJson(value);
    });
  });
  const features = mapRecord(evidenceJson, (key, value) =>
    key === "requirements" ? requirements : cloneJson(value),
  );
  return Object.freeze({
    audit: Object.freeze(audit),
    features,
    freeTextDropped,
  });
}

// ---------------------------------------------------------------------------
// Closed-key projections
// ---------------------------------------------------------------------------

const decisionContextKeysV1 = Object.freeze([
  "schemaVersion",
  "band",
  "review",
  "tier",
  "score",
  "company",
  "view",
  "page",
  "pageSize",
  "ordinalOnPage",
  "dwellMs",
] as const);
const decisionContextKeysV2 = Object.freeze([
  ...decisionContextKeysV1,
  "firstReasonCode",
  "dialogOpenMs",
] as const);

const decisionContextKeysV3 = Object.freeze([
  "schemaVersion",
  "view",
  "turnId",
  "cardOrdinal",
  "cardsShown",
  "band",
  "promptVersionId",
  "dwellMs",
  "dialogOpenMs",
  "firstReasonCode",
] as const);

/** Version 3, 4 and 5 ids that are pseudonymised, and the scope each belongs to. */
const decisionContextPseudonymScopesV3: Readonly<
  Record<string, TrainingDatasetEntityScope>
> = Object.freeze({ promptVersionId: "prompt_version", turnId: "turn" });

/**
 * Version 4 adds where the decision came from to the version 3 shape. Neither
 * key is exported: which proposal a Member confirmed links a label to the
 * agent's own proposal rows, and the source is not a feature of the decision.
 * They are still checked, so a version 4 value of a shape this export has not
 * learned fails instead of being exported as if it were version 3.
 */
function hasKnownDecisionProvenanceV4(json: Record<string, unknown>): boolean {
  const { source, proposedActionId } = json;
  if (source === "agent_proposal")
    return (
      typeof proposedActionId === "string" && uuidPattern.test(proposedActionId)
    );
  return source === "member" && proposedActionId === null;
}

/**
 * Version 5 (the pack panel) adds the conversation and the tool call to the
 * version 4 shape. Like the proposal id, neither is exported: they link a label
 * to the chat's own rows. They are still checked, so a version 5 value of a
 * shape this export has not learned fails instead of being exported as if it
 * were version 3.
 */
function hasKnownDecisionProvenanceV5(json: Record<string, unknown>): boolean {
  const { conversationId, toolCallId } = json;
  return (
    hasKnownDecisionProvenanceV4(json) &&
    typeof conversationId === "string" &&
    uuidPattern.test(conversationId) &&
    typeof toolCallId === "string" &&
    uuidPattern.test(toolCallId)
  );
}

function isScalar(value: unknown): value is string | number | null {
  return (
    value === null ||
    typeof value === "string" ||
    (typeof value === "number" && Number.isFinite(value))
  );
}

/**
 * `review_actions.decision_context_json` reduced to its closed v1 (11 keys),
 * v2 (13 keys) or v3 (10 keys, the chat) shape. A v4 context (the chat, with
 * its source and proposal) exports as the v3 keys with its own
 * `schemaVersion`, and drops `source` and `proposedActionId`. A v5 context
 * (the pack panel) exports the same way with `view: "pack_panel"` kept, and
 * also drops `conversationId` and `toolCallId`. A v3, v4 or v5 `turnId` and
 * `promptVersionId` are pseudonymised under the `turn` and `prompt_version`
 * scopes. A missing context stays null. Anything else, an unknown
 * `schemaVersion`, a missing key or a known key holding a non-scalar, throws
 * `unrecognized_decision_context`: the database check makes that unreachable,
 * so a hit means a new shape this export has not learned, and exporting it as
 * null would silently drop the context. `company` is a candidate-employer
 * filter token and is kept with employer names (Q3).
 */
export function filterTrainingDatasetDecisionContext(
  json: unknown,
  pseudonymize: TrainingDatasetPseudonymizer,
): Readonly<Record<string, string | number | null>> | null {
  if (json === null || json === undefined) return null;
  if (!isRecord(json)) throw new TypeError("unrecognized_decision_context");
  const keys =
    json.schemaVersion === 1
      ? decisionContextKeysV1
      : json.schemaVersion === 2
        ? decisionContextKeysV2
        : json.schemaVersion === 3
          ? decisionContextKeysV3
          : json.schemaVersion === 4 && hasKnownDecisionProvenanceV4(json)
            ? decisionContextKeysV3
            : json.schemaVersion === 5 && hasKnownDecisionProvenanceV5(json)
              ? decisionContextKeysV3
              : null;
  if (keys === null) throw new TypeError("unrecognized_decision_context");
  const context: Record<string, string | number | null> = {};
  for (const key of keys) {
    const value = json[key];
    if (!(key in json) || !isScalar(value)) {
      throw new TypeError("unrecognized_decision_context");
    }
    const scope =
      json.schemaVersion === 3 ||
      json.schemaVersion === 4 ||
      json.schemaVersion === 5
        ? decisionContextPseudonymScopesV3[key]
        : undefined;
    if (scope === undefined) {
      context[key] = value;
    } else if (typeof value === "string" && uuidPattern.test(value)) {
      context[key] = pseudonymize(scope, value);
    } else {
      throw new TypeError("unrecognized_decision_context");
    }
  }
  return Object.freeze(context);
}

const feedbackCodePattern = /^[a-z][a-z0-9_]{0,63}$/u;

function feedbackCode(value: unknown): string | null {
  return typeof value === "string" && feedbackCodePattern.test(value)
    ? value
    : null;
}

function feedbackCodes(value: unknown): readonly string[] | null {
  if (!Array.isArray(value)) return null;
  return Object.freeze(
    value.map(feedbackCode).filter((code): code is string => code !== null),
  );
}

function positiveInteger(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0
    ? value
    : null;
}

/**
 * `feedback_events.structured_feedback_json` reduced to codes and ids:
 * `schemaVersion, sourceKind, sourceCode, sourceCatalogVersion, sourceItemId,
 * sourceVersionId, reasons, tags, reasonCodes`, each present only when the
 * source carries it. `reasons`, the picks of a version 2 rejection in pick
 * order, keeps each pick's `kind, code, catalogVersion, itemId, versionId`.
 * Brain item and version ids are pseudonymised, in `reasons` as at the top
 * level; `sourceText`, `note`, `sourceStableKey`, `reasonLabels`, a pick's
 * `stableKey` and `text`, and any other key are dropped, and a value that is
 * not a code is nulled.
 */
export function filterTrainingDatasetStructuredFeedback(
  json: unknown,
  pseudonymize: TrainingDatasetPseudonymizer,
): Readonly<Record<string, unknown>> | null {
  if (!isRecord(json)) return null;
  const projected: Record<string, unknown> = {};
  const pseudonymOrNull = (
    scope: TrainingDatasetEntityScope,
    value: unknown,
  ): string | null =>
    typeof value === "string" && uuidPattern.test(value)
      ? pseudonymize(scope, value)
      : null;
  const reasonPicks = (value: unknown): readonly unknown[] | null => {
    if (!Array.isArray(value)) return null;
    return Object.freeze(
      value.filter(isRecord).map((pick) =>
        Object.freeze({
          kind: feedbackCode(pick.kind),
          code: feedbackCode(pick.code),
          catalogVersion: positiveInteger(pick.catalogVersion),
          itemId: pseudonymOrNull("brain_item", pick.itemId),
          versionId: pseudonymOrNull("brain_version", pick.versionId),
        }),
      ),
    );
  };
  const projections: readonly (readonly [
    string,
    (value: unknown) => unknown,
  ])[] = [
    ["schemaVersion", positiveInteger],
    ["sourceKind", feedbackCode],
    ["sourceCode", feedbackCode],
    ["sourceCatalogVersion", positiveInteger],
    ["sourceItemId", (value) => pseudonymOrNull("brain_item", value)],
    ["sourceVersionId", (value) => pseudonymOrNull("brain_version", value)],
    ["reasons", reasonPicks],
    ["tags", feedbackCodes],
    ["reasonCodes", feedbackCodes],
  ];
  for (const [key, project] of projections) {
    if (key in json) projected[key] = project(json[key]);
  }
  return Object.freeze(projected);
}

export type TrainingDatasetJudgeOutput = Readonly<{
  projectionVersion: number | null;
  settlementHash: string | null;
}>;

/** Judge `ai_runs.output_json` without its diagnostics. */
export function projectTrainingDatasetJudgeOutput(
  outputJson: unknown,
): TrainingDatasetJudgeOutput {
  const source = isRecord(outputJson) ? outputJson : {};
  return Object.freeze({
    projectionVersion: positiveInteger(source.projectionVersion),
    settlementHash:
      typeof source.settlementHash === "string" &&
      sha256HexPattern.test(source.settlementHash)
        ? source.settlementHash
        : null,
  });
}

// ---------------------------------------------------------------------------
// Output canary
// ---------------------------------------------------------------------------

export type TrainingDatasetPersonalDataFinding = Readonly<{
  kind: PersonalDataKind;
  /** Dotted path to the offending key or value. Never the value itself. */
  path: string;
}>;

/**
 * Value shapes the export itself writes whose digit runs read as phone
 * numbers to `findPersonalDataMatches`: pseudonyms, checksums, days, months.
 * Only an exact match is exempt.
 */
function isExportedIdentifierShape(value: string): boolean {
  return (
    pseudonymPattern.test(value) ||
    sha256HexPattern.test(value) ||
    isValidIsoDay(value) ||
    isoMonthPattern.test(value)
  );
}

/**
 * Every personal-data shape in an exported JSON value's keys and string
 * leaves. The release must produce none; a finding names the path only.
 */
export function findTrainingDatasetPersonalData(
  value: unknown,
): readonly TrainingDatasetPersonalDataFinding[] {
  const findings: TrainingDatasetPersonalDataFinding[] = [];
  const scan = (text: string, path: string) => {
    if (isExportedIdentifierShape(text)) return;
    for (const match of findPersonalDataMatches(text)) {
      findings.push(Object.freeze({ kind: match.kind, path }));
    }
  };
  const visit = (member: unknown, path: string) => {
    if (typeof member === "string") {
      scan(member, path);
    } else if (Array.isArray(member)) {
      member.forEach((element, index) =>
        visit(
          element,
          path === "" ? String(index) : `${path}.${String(index)}`,
        ),
      );
    } else if (isRecord(member)) {
      for (const [key, element] of Object.entries(member)) {
        const memberPath = path === "" ? key : `${path}.${key}`;
        scan(key, memberPath);
        visit(element, memberPath);
      }
    }
  };
  visit(value, "");
  return Object.freeze(findings);
}
