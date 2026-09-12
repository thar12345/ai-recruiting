import {
  sourcingDevPlatformEvidenceValueSchema,
  type SourcingDevPlatformEvidenceValue,
  type SourcingProfessionalProfileSnapshotRecord,
} from "@provena/contracts";

import { normalizeProfessionalProfileRow } from "./sourcing-search-normalizer.ts";

/** The stored GitHub evidence field of a profile-enrich snapshot. */
export type SourcingDevPlatformEvidence = Readonly<{
  availability: "present" | "absent";
  sourceFieldId: "basic_profile.dev_platform";
  truncation: null;
  value: SourcingDevPlatformEvidenceValue | null;
}>;

export type NormalizeSourcingEnrichedProfileResult =
  | Readonly<{ ok: true; record: SourcingProfessionalProfileSnapshotRecord }>
  | Readonly<{ ok: false; errorCode: "provider_response_malformed" }>;

export type NormalizeSourcingDevPlatformEvidenceResult =
  | Readonly<{ ok: true; evidence: SourcingDevPlatformEvidence }>
  | Readonly<{ ok: false; errorCode: "provider_response_malformed" }>;

const malformed = Object.freeze({
  ok: false as const,
  errorCode: "provider_response_malformed" as const,
});

/**
 * Normalize one matched Person Enrich `person_data` into a professional
 * snapshot schema 2 record with evidence scope `profile_enrich`. Contact data
 * is never read or retained: only the reviewed professional fields are copied.
 */
export async function normalizeSourcingEnrichedProfile(
  personData: unknown,
  input: Readonly<{ observedAt: string }>,
): Promise<NormalizeSourcingEnrichedProfileResult> {
  const result = await normalizeProfessionalProfileRow(personData, {
    evidenceScope: "profile_enrich",
    inputOrdinal: 0,
    observedAt: input.observedAt,
    profileSchemaVersion: 2,
  });
  return result.ok
    ? Object.freeze({ ok: true as const, record: result.value.record })
    : malformed;
}

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const controlPattern = /[\p{Cc}\p{Cs}]/gu;

function cleanText(value: unknown, maximum: number): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value
    .normalize("NFC")
    .replace(controlPattern, " ")
    .replace(/\s+/gu, " ")
    .trim();
  if (cleaned === "") return null;
  return [...cleaned].slice(0, maximum).join("").trim() || null;
}

function count(value: unknown): number | null {
  return typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= 100_000_000
    ? value
    : null;
}

function isoDate(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = /^(\d{4}-\d{2}-\d{2})(?:$|[T ])/u.exec(value.trim());
  if (!match?.[1]) return null;
  const parsed = new Date(`${match[1]}T00:00:00.000Z`);
  return Number.isFinite(parsed.valueOf()) &&
    parsed.toISOString().slice(0, 10) === match[1]
    ? match[1]
    : null;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

/** Owner logins and names found anywhere in the profile, lower-cased. */
function identityTokens(profile: JsonRecord): readonly string[] {
  const tokens = new Set<string>();
  const add = (value: unknown) => {
    const text = cleanText(value, 200);
    if (text !== null && text.length >= 3)
      tokens.add(text.toLocaleLowerCase("en-US"));
  };
  for (const key of ["login", "username", "handle"]) add(profile[key]);
  for (const key of ["profile_url", "html_url", "website_url"]) {
    const url = cleanText(profile[key], 2_048);
    const segment = url
      ?.replace(/^https?:\/\/(?:www\.)?github\.com\//iu, "")
      .split(/[/?#]/u)[0];
    if (url !== null && segment !== undefined && segment !== url) add(segment);
  }
  const name = cleanText(profile.name, 200);
  if (name !== null) {
    add(name);
    for (const word of name.split(/\s+/u)) if ([...word].length >= 3) add(word);
  }
  const repos = Array.isArray(profile.repos) ? profile.repos : [];
  for (const repo of repos.slice(0, 500)) {
    if (!isRecord(repo)) continue;
    const fullName = cleanText(repo.full_name, 300);
    if (fullName?.includes("/")) add(fullName.split("/")[0]);
    if (isRecord(repo.owner)) add(repo.owner.login);
    else add(repo.owner);
  }
  return Object.freeze([...tokens]);
}

/**
 * Strip links, addresses, @handles, GitHub paths and the profile's own
 * identity tokens from free text before it is stored or shown to a model.
 */
function redactDescription(
  value: unknown,
  tokens: readonly string[],
): string | null {
  let text = cleanText(value, 2_000);
  if (text === null) return null;
  text = text
    .replace(/https?:\/\/\S+/giu, " ")
    .replace(/\bwww\.\S+/giu, " ")
    .replace(/\bgithub\.com\/\S*/giu, " ")
    .replace(/\S+@\S+\.\S+/gu, " ")
    .replace(/(^|[^\w])@[\w-]{1,64}/gu, "$1 ");
  for (const token of tokens)
    text = text.replace(
      new RegExp(
        `(^|[^\\p{L}\\p{N}_-])${escapeRegExp(token)}(?=$|[^\\p{L}\\p{N}_-])`,
        "giu",
      ),
      "$1 ",
    );
  return cleanText(text, 300);
}

function pickProfile(value: unknown): JsonRecord | null {
  if (isRecord(value)) return value;
  if (!Array.isArray(value)) return null;
  const profiles = value.filter(isRecord);
  if (profiles.length === 0) return null;
  // Several linked accounts: the most confident one, then provider order.
  return [...profiles].sort(
    (left, right) =>
      (typeof right.confidence_score === "number"
        ? right.confidence_score
        : 0) -
      (typeof left.confidence_score === "number" ? left.confidence_score : 0),
  )[0]!;
}

function languageNames(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const name = cleanText(
      isRecord(item) ? (item.language ?? item.name) : item,
      50,
    );
    return name === null ? [] : [name];
  });
}

/**
 * Project a matched Person Enrich `dev_platform_profiles` answer into bounded,
 * identity-free GitHub evidence; no GitHub profile is absent evidence.
 */
export function normalizeSourcingDevPlatformEvidence(
  personData: unknown,
): NormalizeSourcingDevPlatformEvidenceResult {
  if (!isRecord(personData)) return malformed;
  const raw = personData.dev_platform_profiles;
  const absent = Object.freeze({
    ok: true as const,
    evidence: Object.freeze({
      availability: "absent" as const,
      sourceFieldId: "basic_profile.dev_platform" as const,
      truncation: null,
      value: null,
    }),
  });
  if (
    raw === null ||
    raw === undefined ||
    (Array.isArray(raw) && raw.length === 0)
  )
    return absent;
  const profile = pickProfile(raw);
  if (profile === null) return malformed;
  const tokens = identityTokens(profile);
  const repos = (Array.isArray(profile.repos) ? profile.repos : [])
    .slice(0, 1_000)
    .filter(isRecord);
  const ownRepos = repos.filter(
    (repo) => repo.is_fork !== true && repo.archived !== true,
  );

  const languageCounts = new Map<string, number>();
  for (const repo of ownRepos) {
    const language = cleanText(repo.primary_language, 50);
    if (language !== null)
      languageCounts.set(language, (languageCounts.get(language) ?? 0) + 1);
  }
  const fromRepos = [...languageCounts.entries()]
    .sort(
      ([leftName, leftCount], [rightName, rightCount]) =>
        rightCount - leftCount || leftName.localeCompare(rightName),
    )
    .map(([name]) => name);
  const primaryLanguages = [
    ...new Set([...fromRepos, ...languageNames(profile.all_languages)]),
  ].slice(0, 5);

  const stars = repos
    .map((repo) => count(repo.stars))
    .filter((value): value is number => value !== null);
  const pushed = repos
    .map((repo) => isoDate(repo.github_pushed_at))
    .filter((value): value is string => value !== null)
    .sort();
  const topRepositories = [...ownRepos]
    .sort(
      (left, right) =>
        (count(right.stars) ?? 0) - (count(left.stars) ?? 0) ||
        (isoDate(right.github_pushed_at) ?? "").localeCompare(
          isoDate(left.github_pushed_at) ?? "",
        ),
    )
    .slice(0, 5)
    .map((repo) =>
      Object.freeze({
        description: redactDescription(repo.description, tokens),
        language: cleanText(repo.primary_language, 50),
        stars: count(repo.stars),
        topics: Object.freeze(
          [
            ...new Set(
              (Array.isArray(repo.topics) ? repo.topics : []).flatMap(
                (topic) => {
                  const text = cleanText(topic, 50);
                  return text === null ||
                    tokens.includes(text.toLocaleLowerCase("en-US"))
                    ? []
                    : [text];
                },
              ),
            ),
          ].slice(0, 10),
        ),
      }),
    );

  const candidate = {
    lastPushedOn: pushed.at(-1) ?? null,
    maximumRepositoryStars:
      count(profile.max_stars) ??
      (stars.length > 0 ? Math.max(...stars) : null),
    platform: "github" as const,
    primaryLanguages,
    repositoryCount:
      count(profile.total_repos) ??
      count(profile.public_repo_count) ??
      (repos.length > 0 ? repos.length : null),
    topRepositories,
    totalStars:
      count(profile.total_stars) ??
      (stars.length > 0 ? stars.reduce((sum, value) => sum + value, 0) : null),
  };
  const parsed = sourcingDevPlatformEvidenceValueSchema.safeParse(candidate);
  if (!parsed.success) return malformed;
  return Object.freeze({
    ok: true as const,
    evidence: Object.freeze({
      availability: "present" as const,
      sourceFieldId: "basic_profile.dev_platform" as const,
      truncation: null,
      value: parsed.data,
    }),
  });
}
