/**
 * PRO-781. The brief: the one picture of a Role that personas, the judge and the learning agent read
 * for a round. It is built once from the Role Brain, the Company Brain and the client's stage,
 * screened once, and then saved as an immutable snapshot, so a round reads its snapshot and never
 * the Brains.
 *
 * The builder is pure and answers `not_ready` with every missing part, never a guess. Per section it
 * trims, drops empty items, drops an item the protected attribute screen flags (and counts it),
 * replaces career-stage phrases with an experience range from a closed table, keeps the first 20 by
 * ordinal and cuts each item to 1,000 characters; only then are the ids `m1`, `n1` and `a1` handed
 * out, so a dropped item leaves no hole. The screen lives in the contracts package, so it is passed
 * in as a predicate. `brief.vectors.json` pins every rule and the SQL twin of the validator is
 * `private.autonomous_sourcing_brief_json_is_valid`.
 *
 * The fingerprint is SHA-256 over the canonical JSON of the brief. The screening counts are not part
 * of the brief, so they do not move the fingerprint. Changing the phrase table or the screen changes
 * every fingerprint once.
 */

import {
  isValidRoleBrainSeniorityBand,
  type RoleBrainSeniorityBand,
} from "../role-brain-seniority-band.ts";

export const autonomousSourcingBriefSchemaVersion = 1 as const;

export const autonomousSourcingBriefLimits = Object.freeze({
  itemLength: 1000,
  itemsPerSection: 20,
  roleTitleLength: 200,
  sourceKeyLength: 200,
});

export const autonomousSourcingBriefSourceKinds = ["role_brain"] as const;
export type AutonomousSourcingBriefSourceKind =
  (typeof autonomousSourcingBriefSourceKinds)[number];

/** Engine codes where the engine already has one; listed in this order when several are missing. */
export const autonomousSourcingBriefMissingParts = [
  "role_brain_not_approved",
  "company_brain_missing",
  "seniority_band_missing",
  "client_stage_unknown",
  "role_title_screened",
] as const;
export type AutonomousSourcingBriefMissingPart =
  (typeof autonomousSourcingBriefMissingParts)[number];

export const autonomousSourcingBriefRoleBrainSections = [
  "must_have",
  "nice_to_have",
  "anti_pattern",
  "target_background",
  "seniority",
  "location_rule",
  "target_company",
] as const;
export type AutonomousSourcingBriefRoleBrainSection =
  (typeof autonomousSourcingBriefRoleBrainSections)[number];

export const autonomousSourcingBriefCompanyBrainSections = [
  "what_they_do",
  "customers_and_business_model",
  "stage_and_funding",
  "growth_and_momentum",
] as const;
export type AutonomousSourcingBriefCompanyBrainSection =
  (typeof autonomousSourcingBriefCompanyBrainSections)[number];

export const autonomousSourcingBriefRoleBrainStates = [
  "approved",
  "not_approved",
  "missing",
] as const;
export type AutonomousSourcingBriefRoleBrainState =
  (typeof autonomousSourcingBriefRoleBrainStates)[number];

type CareerStagePhrase = Readonly<{
  maximumYears: number;
  minimumYears: number;
  pattern: RegExp;
}>;

// `\b` only knows ASCII letters; these lookarounds use Unicode letters and digits, as the
// protected attribute word lists do.
const wordStart = String.raw`(?<![\p{L}\p{N}_])`;
const wordEnd = String.raw`(?![\p{L}\p{N}_])`;

function phrasePattern(source: string): RegExp {
  return new RegExp(`${wordStart}(?:${source})${wordEnd}`, "giu");
}

/**
 * The closed table of career-stage phrases and the experience range each stands for. A phrase that
 * is not here is left alone. When two rows match overlapping text, the earlier row wins.
 */
export const autonomousSourcingCareerStagePhrases: readonly CareerStagePhrase[] =
  Object.freeze([
    Object.freeze({
      maximumYears: 2,
      minimumYears: 0,
      pattern: phrasePattern(
        String.raw`(?:just|fresh|straight|right)\s+out\s+of\s+(?:college|school|university|uni)`,
      ),
    }),
    Object.freeze({
      maximumYears: 2,
      minimumYears: 0,
      pattern: phrasePattern(
        String.raw`(?:recent|new)\s+(?:(?:college|university)\s+)?grad(?:uate)?s?`,
      ),
    }),
    Object.freeze({
      maximumYears: 3,
      minimumYears: 0,
      pattern: phrasePattern(
        String.raw`early[\s-]career|early\s+in\s+(?:their|the)\s+career`,
      ),
    }),
    Object.freeze({
      maximumYears: 12,
      minimumYears: 5,
      pattern: phrasePattern(String.raw`mid[\s-]career`),
    }),
    Object.freeze({
      maximumYears: 40,
      minimumYears: 15,
      pattern: phrasePattern(String.raw`late[\s-]career`),
    }),
  ]);

export function replaceAutonomousSourcingCareerStagePhrases(
  text: string,
): Readonly<{ replaced: number; text: string }> {
  const accepted: { end: number; replacement: string; start: number }[] = [];
  for (const phrase of autonomousSourcingCareerStagePhrases) {
    for (const match of text.matchAll(phrase.pattern)) {
      const start = match.index;
      const end = start + match[0].length;
      if (accepted.some((taken) => start < taken.end && taken.start < end)) {
        continue;
      }
      accepted.push({
        end,
        replacement: `${phrase.minimumYears} to ${phrase.maximumYears} years of experience`,
        start,
      });
    }
  }
  accepted.sort((left, right) => left.start - right.start);
  let result = "";
  let cursor = 0;
  for (const piece of accepted) {
    result += text.slice(cursor, piece.start) + piece.replacement;
    cursor = piece.end;
  }
  result += text.slice(cursor);
  return Object.freeze({ replaced: accepted.length, text: result });
}

export type AutonomousSourcingBriefRoleBrainItem = Readonly<{
  ordinal: number;
  section: string;
  sourceKey: string;
  text: string;
}>;

export type AutonomousSourcingBriefCompanyBrainItem = Readonly<{
  ordinal: number;
  section: string;
  text: string;
}>;

/** What an adapter reads, in neutral terms. Nothing here says where it came from. */
export type AutonomousSourcingBriefInputs = Readonly<{
  clientStage: Readonly<{
    fundingTotalUsd: number | null;
    growthBasisPoints: number | null;
    headcount: number | null;
    latestRound: string | null;
    lockVersion: number;
  }> | null;
  companyBrain: Readonly<{
    items: readonly AutonomousSourcingBriefCompanyBrainItem[];
    versionId: string;
  }> | null;
  role: Readonly<{ companyId: string; id: string; title: string }>;
  roleBrain: Readonly<{
    items: readonly AutonomousSourcingBriefRoleBrainItem[];
    seniorityBand: RoleBrainSeniorityBand | null;
    state: AutonomousSourcingBriefRoleBrainState;
    versionId: string | null;
  }>;
}>;

export type AutonomousSourcingBriefKeyedText = Readonly<{
  sourceKey: string;
  text: string;
}>;
export type AutonomousSourcingBriefIdentifiedText = Readonly<{
  id: string;
  sourceKey: string;
  text: string;
}>;
export type AutonomousSourcingBriefText = Readonly<{ text: string }>;

export type AutonomousSourcingBrief = Readonly<{
  company: Readonly<{
    growth: readonly AutonomousSourcingBriefText[];
    sellsTo: readonly AutonomousSourcingBriefText[];
    stage: Readonly<{
      fundingTotalUsd: number | null;
      growthBasisPoints: number | null;
      headcount: number | null;
      latestRound: string | null;
    }>;
    stageAndFunding: readonly AutonomousSourcingBriefText[];
    whatTheyDo: readonly AutonomousSourcingBriefText[];
  }>;
  antiPatterns: readonly AutonomousSourcingBriefIdentifiedText[];
  locationRule: readonly AutonomousSourcingBriefKeyedText[];
  mustHaves: readonly AutonomousSourcingBriefIdentifiedText[];
  namedCompanies: readonly AutonomousSourcingBriefKeyedText[];
  niceToHaves: readonly AutonomousSourcingBriefIdentifiedText[];
  role: Readonly<{ companyId: string; id: string; title: string }>;
  schemaVersion: typeof autonomousSourcingBriefSchemaVersion;
  seniority: Readonly<{
    band: RoleBrainSeniorityBand;
    texts: readonly AutonomousSourcingBriefKeyedText[];
  }>;
  targetBackgrounds: readonly AutonomousSourcingBriefKeyedText[];
}>;

/** The Brain versions and stage the brief was read from. Stored beside the brief, not in it. */
export type AutonomousSourcingBriefSourcePointer = Readonly<{
  clientStageLockVersion: number;
  companyBrainVersionId: string;
  kind: AutonomousSourcingBriefSourceKind;
  roleBrainVersionId: string;
}>;

export type AutonomousSourcingBriefScreening = Readonly<{
  careerStagePhrasesReplaced: number;
  itemsOverLimit: number;
  protectedItemsDropped: number;
}>;

export type AutonomousSourcingBriefBuild =
  | Readonly<{
      brief: AutonomousSourcingBrief;
      outcome: "ready";
      screening: AutonomousSourcingBriefScreening;
      source: AutonomousSourcingBriefSourcePointer;
    }>
  | Readonly<{
      missing: readonly AutonomousSourcingBriefMissingPart[];
      outcome: "not_ready";
    }>;

type Counters = {
  careerStagePhrasesReplaced: number;
  itemsOverLimit: number;
  protectedItemsDropped: number;
};

function cutToCodePoints(text: string, length: number): string {
  const points = Array.from(text);
  return points.length <= length ? text : points.slice(0, length).join("");
}

function sectionOf<
  Item extends Readonly<{ ordinal: number; section: string; text: string }>,
>(
  items: readonly Item[],
  section: string,
  mentionsProtectedAttribute: (text: string) => boolean,
  counters: Counters,
): readonly Item[] {
  const kept: Item[] = [];
  const ordered = items
    .map((item, index) => ({ index, item }))
    .filter(({ item }) => item.section === section)
    .sort(
      (left, right) =>
        left.item.ordinal - right.item.ordinal || left.index - right.index,
    );
  for (const { item } of ordered) {
    const trimmed = item.text.trim();
    if (trimmed === "") continue;
    if (mentionsProtectedAttribute(trimmed)) {
      counters.protectedItemsDropped += 1;
      continue;
    }
    const replaced = replaceAutonomousSourcingCareerStagePhrases(trimmed);
    counters.careerStagePhrasesReplaced += replaced.replaced;
    if (kept.length >= autonomousSourcingBriefLimits.itemsPerSection) {
      counters.itemsOverLimit += 1;
      continue;
    }
    kept.push({
      ...item,
      text: cutToCodePoints(
        replaced.text,
        autonomousSourcingBriefLimits.itemLength,
      ),
    });
  }
  return kept;
}

function deepFreeze<Value>(value: Value): Value {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    for (const nested of Object.values(value)) deepFreeze(nested);
    Object.freeze(value);
  }
  return value;
}

export function buildAutonomousSourcingBrief(
  inputs: AutonomousSourcingBriefInputs,
  options: Readonly<{
    mentionsProtectedAttribute: (text: string) => boolean;
  }>,
): AutonomousSourcingBriefBuild {
  const { mentionsProtectedAttribute } = options;
  const { clientStage, companyBrain, role, roleBrain } = inputs;
  const title = cutToCodePoints(
    role.title.trim(),
    autonomousSourcingBriefLimits.roleTitleLength,
  );
  const approved =
    roleBrain.state === "approved" && roleBrain.versionId !== null;
  const band = approved ? roleBrain.seniorityBand : null;
  const missingSet = new Set<AutonomousSourcingBriefMissingPart>();
  if (!approved) missingSet.add("role_brain_not_approved");
  if (companyBrain === null) missingSet.add("company_brain_missing");
  if (approved && !isValidRoleBrainSeniorityBand(band)) {
    missingSet.add("seniority_band_missing");
  }
  if (clientStage === null) missingSet.add("client_stage_unknown");
  if (title === "" || mentionsProtectedAttribute(title)) {
    missingSet.add("role_title_screened");
  }
  const missing = autonomousSourcingBriefMissingParts.filter((part) =>
    missingSet.has(part),
  );
  if (
    missing.length > 0 ||
    !approved ||
    companyBrain === null ||
    clientStage === null ||
    band === null ||
    !isValidRoleBrainSeniorityBand(band)
  ) {
    return deepFreeze({ missing, outcome: "not_ready" as const });
  }

  const counters: Counters = {
    careerStagePhrasesReplaced: 0,
    itemsOverLimit: 0,
    protectedItemsDropped: 0,
  };
  const roleItems = (section: AutonomousSourcingBriefRoleBrainSection) =>
    sectionOf(roleBrain.items, section, mentionsProtectedAttribute, counters);
  const companyItems = (section: AutonomousSourcingBriefCompanyBrainSection) =>
    sectionOf(
      companyBrain.items,
      section,
      mentionsProtectedAttribute,
      counters,
    );
  const identified = (
    prefix: "a" | "m" | "n",
    items: readonly AutonomousSourcingBriefRoleBrainItem[],
  ): readonly AutonomousSourcingBriefIdentifiedText[] =>
    items.map((item, index) => ({
      id: `${prefix}${index + 1}`,
      sourceKey: item.sourceKey,
      text: item.text,
    }));
  const keyed = (
    items: readonly AutonomousSourcingBriefRoleBrainItem[],
  ): readonly AutonomousSourcingBriefKeyedText[] =>
    items.map((item) => ({ sourceKey: item.sourceKey, text: item.text }));
  const plain = (
    items: readonly AutonomousSourcingBriefCompanyBrainItem[],
  ): readonly AutonomousSourcingBriefText[] =>
    items.map((item) => ({ text: item.text }));

  const brief: AutonomousSourcingBrief = {
    antiPatterns: identified("a", roleItems("anti_pattern")),
    company: {
      growth: plain(companyItems("growth_and_momentum")),
      sellsTo: plain(companyItems("customers_and_business_model")),
      stage: {
        fundingTotalUsd: clientStage.fundingTotalUsd,
        growthBasisPoints: clientStage.growthBasisPoints,
        headcount: clientStage.headcount,
        latestRound: clientStage.latestRound,
      },
      stageAndFunding: plain(companyItems("stage_and_funding")),
      whatTheyDo: plain(companyItems("what_they_do")),
    },
    locationRule: keyed(roleItems("location_rule")),
    mustHaves: identified("m", roleItems("must_have")),
    namedCompanies: keyed(roleItems("target_company")),
    niceToHaves: identified("n", roleItems("nice_to_have")),
    role: { companyId: role.companyId, id: role.id, title },
    schemaVersion: autonomousSourcingBriefSchemaVersion,
    seniority: {
      band: {
        levelMax: band.levelMax,
        levelMin: band.levelMin,
        yearsMax: band.yearsMax,
        yearsMin: band.yearsMin,
      },
      texts: keyed(roleItems("seniority")),
    },
    targetBackgrounds: keyed(roleItems("target_background")),
  };
  return deepFreeze({
    brief,
    outcome: "ready" as const,
    screening: { ...counters },
    source: {
      clientStageLockVersion: clientStage.lockVersion,
      companyBrainVersionId: companyBrain.versionId,
      kind: "role_brain" as const,
      roleBrainVersionId: roleBrain.versionId,
    },
  });
}

function canonicalValue(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return `[${value.map(canonicalValue).join(",")}]`;
  if (typeof value === "object") {
    const record = value as Readonly<Record<string, unknown>>;
    const keys = Object.keys(record).sort();
    return `{${keys
      .map((key) => `${JSON.stringify(key)}:${canonicalValue(record[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

/** Keys sorted at every level, arrays in order, no whitespace. */
export function canonicalAutonomousSourcingBriefJson(
  brief: AutonomousSourcingBrief,
): string {
  return canonicalValue(brief);
}

/** Lowercase hex SHA-256 of the canonical JSON's UTF-8 bytes. */
export async function autonomousSourcingBriefFingerprint(
  brief: AutonomousSourcingBrief,
): Promise<string> {
  const bytes = new TextEncoder().encode(
    canonicalAutonomousSourcingBriefJson(brief),
  );
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    Uint8Array.from(bytes).buffer,
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

function isPlainRecord(
  value: unknown,
): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(
  value: Readonly<Record<string, unknown>>,
  keys: readonly string[],
): boolean {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return (
    actual.length === expected.length &&
    actual.every((key, index) => key === expected[index])
  );
}

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const roundPattern = /^[a-z0-9][a-z0-9_]{0,79}$/u;

function isText(value: unknown, maximum: number): value is string {
  if (typeof value !== "string" || value === "") return false;
  return Array.from(value).length <= maximum;
}

function isNullableInteger(value: unknown, minimum: number): boolean {
  return (
    value === null ||
    (typeof value === "number" &&
      Number.isSafeInteger(value) &&
      value >= minimum)
  );
}

function isList(
  value: unknown,
  isEntry: (entry: Readonly<Record<string, unknown>>, index: number) => boolean,
): boolean {
  return (
    Array.isArray(value) &&
    value.length <= autonomousSourcingBriefLimits.itemsPerSection &&
    value.every(
      (entry: unknown, index) => isPlainRecord(entry) && isEntry(entry, index),
    )
  );
}

function isItemText(entry: Readonly<Record<string, unknown>>): boolean {
  return isText(entry.text, autonomousSourcingBriefLimits.itemLength);
}

function isSourceKey(entry: Readonly<Record<string, unknown>>): boolean {
  return isText(entry.sourceKey, autonomousSourcingBriefLimits.sourceKeyLength);
}

const keyedKeys = ["sourceKey", "text"] as const;
const identifiedKeys = ["id", "sourceKey", "text"] as const;

function isKeyedList(value: unknown): boolean {
  return isList(
    value,
    (entry) =>
      hasExactKeys(entry, keyedKeys) && isSourceKey(entry) && isItemText(entry),
  );
}

function isIdentifiedList(value: unknown, prefix: string): boolean {
  return isList(
    value,
    (entry, index) =>
      hasExactKeys(entry, identifiedKeys) &&
      entry.id === `${prefix}${index + 1}` &&
      isSourceKey(entry) &&
      isItemText(entry),
  );
}

function isPlainTextList(value: unknown): boolean {
  return isList(
    value,
    (entry) => hasExactKeys(entry, ["text"]) && isItemText(entry),
  );
}

/**
 * True when the value is a brief of schema version 1 with exactly the keys, the limits, the
 * sequential ids and the valid band this module builds. Mirrors
 * `private.autonomous_sourcing_brief_json_is_valid`.
 */
export function isAutonomousSourcingBrief(
  value: unknown,
): value is AutonomousSourcingBrief {
  if (
    !isPlainRecord(value) ||
    !hasExactKeys(value, [
      "antiPatterns",
      "company",
      "locationRule",
      "mustHaves",
      "namedCompanies",
      "niceToHaves",
      "role",
      "schemaVersion",
      "seniority",
      "targetBackgrounds",
    ]) ||
    value.schemaVersion !== autonomousSourcingBriefSchemaVersion
  ) {
    return false;
  }
  const { company, role, seniority } = value;
  if (
    !isPlainRecord(role) ||
    !hasExactKeys(role, ["companyId", "id", "title"]) ||
    typeof role.companyId !== "string" ||
    !uuidPattern.test(role.companyId) ||
    typeof role.id !== "string" ||
    !uuidPattern.test(role.id) ||
    !isText(role.title, autonomousSourcingBriefLimits.roleTitleLength)
  ) {
    return false;
  }
  if (
    !isPlainRecord(seniority) ||
    !hasExactKeys(seniority, ["band", "texts"]) ||
    !isValidRoleBrainSeniorityBand(seniority.band) ||
    !isKeyedList(seniority.texts)
  ) {
    return false;
  }
  if (
    !isPlainRecord(company) ||
    !hasExactKeys(company, [
      "growth",
      "sellsTo",
      "stage",
      "stageAndFunding",
      "whatTheyDo",
    ]) ||
    !isPlainTextList(company.growth) ||
    !isPlainTextList(company.sellsTo) ||
    !isPlainTextList(company.stageAndFunding) ||
    !isPlainTextList(company.whatTheyDo)
  ) {
    return false;
  }
  const { stage } = company;
  if (
    !isPlainRecord(stage) ||
    !hasExactKeys(stage, [
      "fundingTotalUsd",
      "growthBasisPoints",
      "headcount",
      "latestRound",
    ]) ||
    !isNullableInteger(stage.fundingTotalUsd, 0) ||
    !isNullableInteger(stage.headcount, 0) ||
    !(
      stage.growthBasisPoints === null ||
      (typeof stage.growthBasisPoints === "number" &&
        Number.isSafeInteger(stage.growthBasisPoints))
    ) ||
    !(
      stage.latestRound === null ||
      (typeof stage.latestRound === "string" &&
        roundPattern.test(stage.latestRound))
    )
  ) {
    return false;
  }
  return (
    isIdentifiedList(value.mustHaves, "m") &&
    isIdentifiedList(value.niceToHaves, "n") &&
    isIdentifiedList(value.antiPatterns, "a") &&
    isKeyedList(value.targetBackgrounds) &&
    isKeyedList(value.locationRule) &&
    isKeyedList(value.namedCompanies)
  );
}
