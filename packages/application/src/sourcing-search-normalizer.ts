import {
  sourcingCrustResponseAliasManifestV2,
  sourcingProfessionalProfileSnapshotRecordSchema,
  type SourcingProfessionalProfileSnapshotRecord,
} from "@provena/contracts";
import {
  canonicalStrategyJson,
  normalizeSuppressionLinkedInUrl,
} from "@provena/domain";

export type ProfessionalSearchQuarantineReason =
  | "invalid_row_shape"
  | "structural_limit_exceeded"
  | "missing_identity"
  | "invalid_identity"
  | "invalid_professional_profile"
  | "identity_conflict"
  | "duplicate_identity";

export type ProfessionalSearchStructuralEvidence = Readonly<{
  valueKind:
    "array" | "boolean" | "null" | "number" | "object" | "other" | "string";
  topLevelKeyCount: number | null;
  topLevelArrayLength: number | null;
  nodeCountCapped: number;
  maximumDepthCapped: number;
}>;

export type ProfessionalSearchQuarantine = Readonly<{
  inputOrdinal: number;
  reason: ProfessionalSearchQuarantineReason;
  evidence: ProfessionalSearchStructuralEvidence;
}>;

export type ProfessionalSearchNormalizedProfile = Readonly<{
  inputOrdinal: number;
  identity: Readonly<{
    canonicalKey: string;
    identityChecksum: string;
    professionalNetworkProfileUrl: string | null;
    providerPersonId: number | null;
  }>;
  record: SourcingProfessionalProfileSnapshotRecord;
}>;

type NormalizedResult =
  | Readonly<{ ok: true; value: ProfessionalSearchNormalizedProfile }>
  | Readonly<{ ok: false; quarantine: ProfessionalSearchQuarantine }>;

type JsonRecord = Record<string, unknown>;

const maximumNodes = 10_000;
const maximumDepth = 24;
const controlPattern = /[\p{Cc}\p{Cs}]/u;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function structuralEvidence(
  value: unknown,
): ProfessionalSearchStructuralEvidence {
  let nodes = 0;
  let deepest = 0;
  const pending: Array<readonly [unknown, number]> = [[value, 0]];
  while (pending.length > 0 && nodes < maximumNodes) {
    const [current, depth] = pending.pop() ?? [null, 0];
    nodes += 1;
    deepest = Math.max(deepest, Math.min(depth, maximumDepth));
    if (
      depth >= maximumDepth ||
      current === null ||
      typeof current !== "object"
    )
      continue;
    const children = Array.isArray(current)
      ? current
      : Object.values(current as JsonRecord);
    for (
      let index = 0;
      index < children.length && nodes + pending.length < maximumNodes;
      index += 1
    )
      pending.push([children[index], depth + 1]);
  }
  const rawKind =
    value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
  const valueKind = [
    "null",
    "array",
    "boolean",
    "number",
    "object",
    "string",
  ].includes(rawKind)
    ? rawKind
    : "other";
  return Object.freeze({
    valueKind: valueKind as ProfessionalSearchStructuralEvidence["valueKind"],
    topLevelKeyCount: isRecord(value)
      ? Math.min(Object.keys(value).length, 10_000)
      : null,
    topLevelArrayLength: Array.isArray(value)
      ? Math.min(value.length, 10_000)
      : null,
    nodeCountCapped: nodes,
    maximumDepthCapped: deepest,
  });
}

function withinStructuralBounds(value: unknown): boolean {
  const evidence = structuralEvidence(value);
  return (
    evidence.nodeCountCapped < maximumNodes &&
    evidence.maximumDepthCapped < maximumDepth
  );
}

function quarantine(
  row: unknown,
  inputOrdinal: number,
  reason: ProfessionalSearchQuarantineReason,
): NormalizedResult {
  return {
    ok: false,
    quarantine: Object.freeze({
      inputOrdinal,
      reason,
      evidence: structuralEvidence(row),
    }),
  };
}

function nested(record: JsonRecord, ...path: readonly string[]): unknown {
  let value: unknown = record;
  for (const part of path) {
    if (!isRecord(value)) return undefined;
    value = value[part];
  }
  return value;
}

function textValue(
  value: unknown,
  maximum: number,
): {
  value: string;
  truncation: { retainedCodePoints: number; originalCodePoints: number } | null;
} | null {
  if (typeof value !== "string") return null;
  const normalized = value
    .replace(/[\r\n\t]+/gu, " ")
    .trim()
    .normalize("NFC");
  if (normalized === "" || controlPattern.test(normalized)) return null;
  const points = [...normalized];
  const retained = points.slice(0, maximum).join("").trimEnd();
  if (retained === "") return null;
  return {
    value: retained,
    truncation:
      points.length > maximum
        ? {
            retainedCodePoints: [...retained].length,
            originalCodePoints: points.length,
          }
        : null,
  };
}

function textEvidence(value: unknown, sourceFieldId: string, maximum: number) {
  if (
    value === null ||
    value === undefined ||
    (typeof value === "string" && value.trim() === "")
  )
    return {
      availability: "absent" as const,
      sourceFieldId,
      truncation: null,
      value: null,
    };
  const normalized = textValue(value, maximum);
  if (normalized === null) throw new TypeError("invalid text");
  return {
    availability: "present" as const,
    sourceFieldId,
    truncation: normalized.truncation,
    value: normalized.value,
  };
}

function unavailableEvidence(
  sourceFieldId: string,
  availability:
    "absent" | "not_entitled" | "not_requested" | "unsupported" = "absent",
) {
  return {
    availability,
    sourceFieldId,
    truncation: null,
    value: null,
  } as const;
}

function scalarEvidence<T>(value: T | null | undefined, sourceFieldId: string) {
  return value === null || value === undefined
    ? unavailableEvidence(sourceFieldId)
    : {
        availability: "present" as const,
        sourceFieldId,
        truncation: null,
        value,
      };
}

function professionalUrl(value: unknown, allowHttp = false): string | null {
  if (
    value === null ||
    value === undefined ||
    (typeof value === "string" && value.trim() === "")
  )
    return null;
  if (typeof value !== "string" || value.length > 2_048)
    throw new TypeError("invalid url");
  // Search sometimes supplies a bare employer domain. Only this optional
  // company-website field permits that form; identity and image URLs do not.
  const bareDomain =
    allowHttp &&
    /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(?:\/[^\s]*)?$/iu.test(
      value,
    );
  const parsed = new URL(bareDomain ? `https://${value}` : value);
  if (
    (parsed.protocol !== "https:" &&
      !(allowHttp && parsed.protocol === "http:")) ||
    parsed.username !== "" ||
    parsed.password !== ""
  )
    throw new TypeError("invalid url");
  return parsed.toString();
}

function partialDate(
  value: unknown,
): { precision: "year" | "month" | "day"; value: string } | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string") throw new TypeError("invalid date");
  if (/^\d{4}$/u.test(value)) return { precision: "year", value };
  if (/^\d{4}-(?:0[1-9]|1[0-2])$/u.test(value))
    return { precision: "month", value };
  if (/^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/u.test(value))
    return { precision: "day", value };
  // Search serializes calendar dates as timestamps, including unzoned midnight.
  const timestamp =
    /^(\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01]))T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?$/u.exec(
      value,
    );
  if (timestamp?.[1]) return { precision: "day", value: timestamp[1] };
  throw new TypeError("invalid date");
}

function educationYear(value: unknown): string | null {
  if (value === null || value === undefined || value === 0 || value === "")
    return null;
  if (typeof value === "string" && /^\d{4}$/u.test(value)) return value;
  if (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 1000 &&
    value <= 9999
  )
    return String(value);
  throw new TypeError("invalid education year");
}

function positionIdentifier(value: unknown): unknown {
  if (value === 0) return null;
  if (typeof value !== "number") return value;
  const identifier = positiveInteger(value);
  return identifier === null ? null : String(identifier);
}

function booleanValue(value: unknown): boolean | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "boolean") throw new TypeError("invalid boolean");
  return value;
}

function nonnegativeInteger(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (!Number.isSafeInteger(value) || (value as number) < 0)
    throw new TypeError("invalid integer");
  return value as number;
}

function positiveInteger(value: unknown): number | null {
  const parsed = nonnegativeInteger(value);
  if (parsed === 0) throw new TypeError("invalid integer");
  return parsed;
}

function stringArray(
  value: unknown,
  maximumItems: number,
  maximumText: number,
): readonly string[] {
  if (value === null || value === undefined) return [];
  if (!Array.isArray(value)) throw new TypeError("invalid array");
  return Object.freeze(
    value.slice(0, maximumItems).flatMap((item) => {
      if (typeof item === "string" && item.trim() === "") return [];
      const normalized = textValue(item, maximumText);
      if (normalized === null) throw new TypeError("invalid array item");
      return [normalized.value];
    }),
  );
}

function blank(value: unknown): boolean {
  return (
    value === null ||
    value === undefined ||
    (typeof value === "string" && value.trim() === "")
  );
}

/*
 * Snapshot V2 facts are additive evidence. An unexpected wire type records the
 * single field as unsupported instead of quarantining an otherwise valid row:
 * one unfamiliar optional value must never discard a whole Search response.
 */
function additiveTextEvidence(
  value: unknown,
  sourceFieldId: string,
  maximum: number,
) {
  if (blank(value)) return unavailableEvidence(sourceFieldId);
  const normalized = textValue(value, maximum);
  return normalized === null
    ? unavailableEvidence(sourceFieldId, "unsupported")
    : {
        availability: "present" as const,
        sourceFieldId,
        truncation: normalized.truncation,
        value: normalized.value,
      };
}

function additiveNumberEvidence(
  value: unknown,
  sourceFieldId: string,
  minimum: number,
  maximum: number,
) {
  if (value === null || value === undefined)
    return unavailableEvidence(sourceFieldId);
  return typeof value === "number" &&
    Number.isFinite(value) &&
    value >= minimum &&
    value <= maximum
    ? scalarEvidence(Object.is(value, -0) ? 0 : value, sourceFieldId)
    : unavailableEvidence(sourceFieldId, "unsupported");
}

function additiveBooleanEvidence(value: unknown, sourceFieldId: string) {
  if (value === null || value === undefined)
    return unavailableEvidence(sourceFieldId);
  return typeof value === "boolean"
    ? scalarEvidence(value, sourceFieldId)
    : unavailableEvidence(sourceFieldId, "unsupported");
}

function additiveDateEvidence(value: unknown, sourceFieldId: string) {
  if (blank(value)) return unavailableEvidence(sourceFieldId);
  try {
    return scalarEvidence(partialDate(value), sourceFieldId);
  } catch {
    return unavailableEvidence(sourceFieldId, "unsupported");
  }
}

function aliasValue(record: JsonRecord, alias: string): unknown {
  return nested(record, ...alias.split("."));
}

function rows(value: unknown): readonly unknown[] {
  if (value === null || value === undefined) return [];
  if (!Array.isArray(value)) throw new TypeError("invalid collection");
  return value;
}

function employmentFactsV2(entry: JsonRecord, prefix: string) {
  const facts = sourcingCrustResponseAliasManifestV2.employmentFacts;
  const location = aliasValue(entry, facts.location);
  return {
    seniorityLevel: additiveTextEvidence(
      aliasValue(entry, facts.seniorityLevel),
      `${prefix}.seniority_level`,
      200,
    ),
    functionCategory: additiveTextEvidence(
      aliasValue(entry, facts.functionCategory),
      `${prefix}.function_category`,
      200,
    ),
    yearsAtCompanyRaw: additiveNumberEvidence(
      aliasValue(entry, facts.yearsAtCompanyRaw),
      `${prefix}.years_at_company_raw`,
      0,
      100,
    ),
    companyStatus: additiveTextEvidence(
      aliasValue(entry, facts.companyStatus),
      `${prefix}.company_status`,
      100,
    ),
    companyHeadcountRange: additiveTextEvidence(
      aliasValue(entry, facts.companyHeadcountRange),
      `${prefix}.company_headcount_range`,
      100,
    ),
    employmentType: additiveTextEvidence(
      aliasValue(entry, facts.employmentType),
      `${prefix}.employment_type`,
      100,
    ),
    isDefault: additiveBooleanEvidence(
      aliasValue(entry, facts.isDefault),
      `${prefix}.is_default`,
    ),
    location: additiveTextEvidence(
      isRecord(location) ? location.raw : location,
      `${prefix}.location`,
      500,
    ),
  };
}

function employment(
  raw: readonly unknown[],
  scope: "current" | "past",
  maximum: number,
  profileSchemaVersion: 1 | 2,
  fallbackCurrentTitle?: unknown,
): readonly unknown[] {
  const fallbackTitle =
    scope === "current" && textValue(fallbackCurrentTitle, 500) !== null
      ? fallbackCurrentTitle
      : undefined;
  const sourceRows =
    raw.length === 0 && fallbackTitle !== undefined ? [{}] : raw;
  return Object.freeze(
    sourceRows.slice(0, maximum).map((entry, ordinal) => {
      if (!isRecord(entry)) throw new TypeError("invalid employment");
      const prefix = `employment.${scope}.${ordinal}`;
      const industries = stringArray(entry.company_industries, 50, 200);
      const website = professionalUrl(entry.company_website, true);
      const logo = professionalUrl(entry.company_profile_picture_permalink);
      // Zero is Search's unknown-employer sentinel; it is never a Person ID.
      const companyProviderId =
        entry.crustdata_company_id === 0
          ? null
          : positiveInteger(entry.crustdata_company_id);
      const headcount = nonnegativeInteger(entry.company_headcount_latest);
      const startDate = partialDate(entry.start_date);
      const endDate = partialDate(entry.end_date);
      const isPrimary = booleanValue(entry.is_primary);
      return {
        ordinal,
        scope,
        positionId: textEvidence(
          positionIdentifier(entry.position_id),
          `${prefix}.position_id`,
          200,
        ),
        companyProviderId: scalarEvidence(
          companyProviderId,
          `${prefix}.company_provider_id`,
        ),
        companyName: textEvidence(entry.name, `${prefix}.company_name`, 500),
        companyProfessionalNetworkId: textEvidence(
          entry.professional_network_id ??
            entry.company_professional_network_id,
          `${prefix}.company_professional_network_id`,
          300,
        ),
        companyWebsite: scalarEvidence(website, `${prefix}.company_website`),
        companyLogoUrl: scalarEvidence(logo, `${prefix}.company_logo_url`),
        title:
          scope === "current" &&
          ordinal === 0 &&
          textValue(entry.title, 500) === null &&
          fallbackTitle !== undefined
            ? textEvidence(fallbackTitle, "basic_profile.current_title", 500)
            : textEvidence(entry.title, `${prefix}.title`, 500),
        description: textEvidence(
          entry.description,
          `${prefix}.description`,
          10_000,
        ),
        startDate: scalarEvidence(startDate, `${prefix}.start_date`),
        endDate: scalarEvidence(endDate, `${prefix}.end_date`),
        isPrimary: scalarEvidence(isPrimary, `${prefix}.is_primary`),
        industries:
          entry.company_industries === null ||
          entry.company_industries === undefined
            ? unavailableEvidence(`${prefix}.industries`)
            : {
                availability: "present" as const,
                sourceFieldId: `${prefix}.industries`,
                truncation: null,
                value: industries,
              },
        companyType: textEvidence(
          entry.company_type,
          `${prefix}.company_type`,
          200,
        ),
        companyHeadcount: scalarEvidence(
          headcount,
          `${prefix}.company_headcount`,
        ),
        ...(profileSchemaVersion === 2 ? employmentFactsV2(entry, prefix) : {}),
      };
    }),
  );
}

function education(raw: readonly unknown[]): readonly unknown[] {
  return Object.freeze(
    raw.slice(0, 50).map((entry, ordinal) => {
      if (!isRecord(entry)) throw new TypeError("invalid education");
      const prefix = `education.${ordinal}`;
      return {
        ordinal,
        school: textEvidence(entry.school, `${prefix}.school`, 500),
        degree: textEvidence(entry.degree, `${prefix}.degree`, 500),
        fieldOfStudy: textEvidence(
          entry.field_of_study,
          `${prefix}.field_of_study`,
          500,
        ),
        description: textEvidence(
          entry.description,
          `${prefix}.description`,
          5_000,
        ),
        startDate: scalarEvidence(
          partialDate(entry.start_date ?? educationYear(entry.start_year)),
          `${prefix}.start_date`,
        ),
        endDate: scalarEvidence(
          partialDate(entry.end_date ?? educationYear(entry.end_year)),
          `${prefix}.end_date`,
        ),
        logoUrl: scalarEvidence(
          professionalUrl(entry.institute_logo_permalink),
          `${prefix}.logo_url`,
        ),
      };
    }),
  );
}

async function sha256(value: unknown): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(canonicalStrategyJson(value)),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

/**
 * Person Enrich returns the professional groups Search withholds. Each fact is
 * additive evidence: a missing value is absent and an unfamiliar wire type is
 * one unsupported field, never a failed profile. Certifications are disabled on
 * the reviewed account and are recorded as not entitled.
 */
function enrichedProfileFacts(row: JsonRecord, basicRecord: JsonRecord) {
  const listEvidence = (
    value: unknown,
    sourceFieldId: string,
    maximumItems: number,
    project: (item: unknown) => string | null,
  ) => {
    if (value === null || value === undefined)
      return unavailableEvidence(sourceFieldId);
    if (!Array.isArray(value))
      return unavailableEvidence(sourceFieldId, "unsupported");
    const items: string[] = [];
    for (const item of value) {
      const projected = project(item);
      if (projected !== null && !items.includes(projected))
        items.push(projected);
      if (items.length === maximumItems) break;
    }
    return items.length === 0
      ? unavailableEvidence(sourceFieldId)
      : {
          availability: "present" as const,
          sourceFieldId,
          truncation: null,
          value: Object.freeze(items),
        };
  };
  const skills = isRecord(row.skills)
    ? row.skills.professional_network_skills
    : row.skills;
  const ranking = row.profile_ranking;
  return {
    profileSummary: additiveTextEvidence(
      basicRecord.summary,
      "basic_profile.summary",
      10_000,
    ),
    skills: listEvidence(
      skills,
      "basic_profile.skills",
      500,
      (item) => textValue(item, 300)?.value ?? null,
    ),
    honors: listEvidence(row.honors, "basic_profile.honors", 100, (item) => {
      if (!isRecord(item)) return textValue(item, 1_000)?.value ?? null;
      const title = textValue(item.title, 500)?.value ?? null;
      if (title === null) return null;
      const issuer = textValue(item.issuer, 300)?.value ?? null;
      const description = textValue(item.description, 1_000)?.value ?? null;
      return (
        textValue(
          `${title}${issuer === null ? "" : `, ${issuer}`}${description === null ? "" : `: ${description}`}`,
          1_000,
        )?.value ?? null
      );
    }),
    certifications: unavailableEvidence(
      "basic_profile.certifications",
      "not_entitled",
    ),
    profileRanking: additiveNumberEvidence(
      isRecord(ranking) ? ranking.profile_rank : ranking,
      "basic_profile.profile_ranking",
      -1_000_000_000,
      1_000_000_000,
    ),
  };
}

/**
 * Normalize one raw Search row without ever copying unsolicited contact data.
 * The snapshot schema follows the exact request projection: V1 requests keep
 * producing byte-identical version-1 snapshots, V2 requests produce version 2.
 */
export async function normalizeProfessionalSearchProfile(
  row: unknown,
  input: Readonly<{
    inputOrdinal: number;
    observedAt: string;
    profileSchemaVersion?: 1 | 2;
  }>,
): Promise<NormalizedResult> {
  return normalizeProfessionalProfileRow(row, {
    ...input,
    evidenceScope: "search",
  });
}

/**
 * Package-internal: Search and Person Enrich share one professional
 * projection; only the enriched facts and the evidence scope differ.
 */
export async function normalizeProfessionalProfileRow(
  row: unknown,
  input: Readonly<{
    evidenceScope: "search" | "profile_enrich";
    inputOrdinal: number;
    observedAt: string;
    profileSchemaVersion?: 1 | 2;
  }>,
): Promise<NormalizedResult> {
  const profileSchemaVersion = input.profileSchemaVersion ?? 1;
  const enriched = input.evidenceScope === "profile_enrich";
  if (
    (profileSchemaVersion !== 1 && profileSchemaVersion !== 2) ||
    (enriched && profileSchemaVersion !== 2) ||
    !Number.isSafeInteger(input.inputOrdinal) ||
    input.inputOrdinal < 0 ||
    !Number.isFinite(Date.parse(input.observedAt))
  )
    return quarantine(
      row,
      Math.max(
        0,
        Number.isSafeInteger(input.inputOrdinal) ? input.inputOrdinal : 0,
      ),
      "invalid_row_shape",
    );
  if (!isRecord(row))
    return quarantine(row, input.inputOrdinal, "invalid_row_shape");
  if (!withinStructuralBounds(row))
    return quarantine(row, input.inputOrdinal, "structural_limit_exceeded");

  const rawProviderPersonId = row.crustdata_person_id;
  let providerPersonId: number | null;
  let profileUrl: string | null = null;
  try {
    providerPersonId = positiveInteger(rawProviderPersonId);
    const socialHandles = row.social_handles;
    if (
      socialHandles !== null &&
      socialHandles !== undefined &&
      !isRecord(socialHandles)
    )
      throw new TypeError("invalid identity group");
    const professionalIdentifier = isRecord(socialHandles)
      ? socialHandles.professional_network_identifier
      : undefined;
    if (
      professionalIdentifier !== null &&
      professionalIdentifier !== undefined &&
      !isRecord(professionalIdentifier)
    )
      throw new TypeError("invalid identity group");
    const rawProfileUrl = nested(
      row,
      "social_handles",
      "professional_network_identifier",
      "profile_url",
    );
    if (rawProfileUrl !== null && rawProfileUrl !== undefined) {
      const normalized = normalizeSuppressionLinkedInUrl(rawProfileUrl);
      if (!normalized.ok)
        return quarantine(row, input.inputOrdinal, "invalid_identity");
      profileUrl = `https://www.${normalized.value.normalizedValue}`;
    }
  } catch {
    return quarantine(row, input.inputOrdinal, "invalid_identity");
  }
  if (providerPersonId === null && profileUrl === null)
    return quarantine(row, input.inputOrdinal, "missing_identity");

  try {
    const basic = row.basic_profile;
    const network = row.professional_network;
    const experienceRoot = row.experience;
    const educationRoot = row.education;
    if (
      (basic !== null && basic !== undefined && !isRecord(basic)) ||
      (network !== null && network !== undefined && !isRecord(network)) ||
      (experienceRoot !== null &&
        experienceRoot !== undefined &&
        !isRecord(experienceRoot)) ||
      (educationRoot !== null &&
        educationRoot !== undefined &&
        !isRecord(educationRoot))
    )
      throw new TypeError("invalid group");
    const basicRecord = isRecord(basic) ? basic : {};
    const networkRecord = isRecord(network) ? network : {};
    const locationValue = basicRecord.location;
    if (
      locationValue !== null &&
      locationValue !== undefined &&
      !isRecord(locationValue)
    )
      throw new TypeError("invalid location");
    const location = isRecord(locationValue) ? locationValue : {};
    const employmentRoot = isRecord(experienceRoot)
      ? experienceRoot.employment_details
      : undefined;
    if (
      employmentRoot !== null &&
      employmentRoot !== undefined &&
      !isRecord(employmentRoot)
    )
      throw new TypeError("invalid employment group");
    const currentRaw = rows(
      isRecord(employmentRoot) ? employmentRoot.current : undefined,
    );
    const pastRaw = rows(
      isRecord(employmentRoot) ? employmentRoot.past : undefined,
    );
    const educationRaw = rows(
      isRecord(educationRoot) ? educationRoot.schools : undefined,
    );
    const currentEmployment = employment(
      currentRaw,
      "current",
      50,
      profileSchemaVersion,
      basicRecord.current_title,
    );
    const pastEmployment = employment(
      pastRaw,
      "past",
      100,
      profileSchemaVersion,
    );
    const enrichedFacts = enriched
      ? enrichedProfileFacts(row, basicRecord)
      : null;
    const profileAliases = sourcingCrustResponseAliasManifestV2.profile;
    // Observed Search returns normalized_title as an object whose matched_title
    // is the comparable title (2026-09-11 live V2 canary).
    const normalizedTitleRaw = aliasValue(row, profileAliases.normalizedTitle);
    const profileFactsV2 =
      profileSchemaVersion === 2
        ? {
            profileUpdatedAt: additiveDateEvidence(
              aliasValue(row, profileAliases.profileUpdatedAt),
              "basic_profile.profile_updated_at",
            ),
            profileRanking:
              enrichedFacts?.profileRanking ??
              additiveNumberEvidence(
                aliasValue(row, profileAliases.profileRanking),
                "basic_profile.profile_ranking",
                -1_000_000_000,
                1_000_000_000,
              ),
            normalizedTitle: additiveTextEvidence(
              isRecord(normalizedTitleRaw)
                ? normalizedTitleRaw.matched_title
                : normalizedTitleRaw,
              "basic_profile.normalized_title",
              500,
            ),
          }
        : {};
    const educationRows = education(educationRaw);
    // Current Search returns this in basic_profile; retain older receipt support.
    const photoUrl = professionalUrl(
      basicRecord.profile_picture_permalink ??
        networkRecord.profile_picture_permalink,
    );
    const snapshotCandidate = {
      schemaVersion: profileSchemaVersion,
      apiVersion: "2025-11-01",
      evidenceScope: input.evidenceScope,
      // A5-01 evidence IDs currently require a group prefix even though the
      // provider's identity value is top-level. The canonical identity below
      // retains the exact provider value independently.
      providerPersonId: scalarEvidence(
        providerPersonId,
        "basic_profile.crustdata_person_id",
      ),
      professionalNetworkProfileUrl: scalarEvidence(
        profileUrl,
        "social_handles.profile_url",
      ),
      fullName: textEvidence(basicRecord.name, "basic_profile.name", 500),
      firstName: unavailableEvidence(
        "basic_profile.first_name",
        "not_requested",
      ),
      lastName: unavailableEvidence("basic_profile.last_name", "not_requested"),
      headline: textEvidence(
        basicRecord.headline,
        "basic_profile.headline",
        1_000,
      ),
      profileSummary:
        enrichedFacts?.profileSummary ??
        unavailableEvidence("basic_profile.summary", "not_requested"),
      photoUrl: scalarEvidence(
        photoUrl,
        "professional_network.profile_picture_permalink",
      ),
      location: {
        raw: textEvidence(location.raw, "basic_profile.location_raw", 500),
        city: textEvidence(location.city, "basic_profile.location_city", 200),
        region: textEvidence(
          location.state ?? location.region,
          "basic_profile.location_region",
          200,
        ),
        country: textEvidence(
          location.country,
          "basic_profile.location_country",
          200,
        ),
      },
      currentEmployment,
      pastEmployment,
      education: educationRows,
      collectionEvidence: {
        currentEmployment: {
          originalCount:
            currentRaw.length === 0 && currentEmployment.length === 1
              ? 1
              : currentRaw.length,
          retainedCount: currentEmployment.length,
          truncated: currentRaw.length > currentEmployment.length,
        },
        pastEmployment: {
          originalCount: pastRaw.length,
          retainedCount: pastEmployment.length,
          truncated: pastRaw.length > pastEmployment.length,
        },
        education: {
          originalCount: educationRaw.length,
          retainedCount: educationRows.length,
          truncated: educationRaw.length > educationRows.length,
        },
      },
      skills:
        enrichedFacts?.skills ??
        unavailableEvidence("basic_profile.skills", "not_requested"),
      honors:
        enrichedFacts?.honors ??
        unavailableEvidence("basic_profile.honors", "not_requested"),
      certifications:
        enrichedFacts?.certifications ??
        unavailableEvidence("basic_profile.certifications", "not_requested"),
      ...profileFactsV2,
    };
    const parsedSnapshot =
      sourcingProfessionalProfileSnapshotRecordSchema.shape.snapshot.safeParse(
        snapshotCandidate,
      );
    if (!parsedSnapshot.success)
      return quarantine(
        row,
        input.inputOrdinal,
        "invalid_professional_profile",
      );
    const identity = {
      canonicalKey:
        providerPersonId === null
          ? `linkedin:${profileUrl?.slice("https://www.".length)}`
          : `crust:${providerPersonId}`,
      providerPersonId,
      professionalNetworkProfileUrl: profileUrl,
    };
    const recordCandidate = {
      observedAt: new Date(input.observedAt).toISOString(),
      snapshot: parsedSnapshot.data,
      contentChecksum: await sha256(parsedSnapshot.data),
    };
    const record =
      sourcingProfessionalProfileSnapshotRecordSchema.parse(recordCandidate);
    return {
      ok: true,
      value: Object.freeze({
        inputOrdinal: input.inputOrdinal,
        identity: Object.freeze({
          ...identity,
          identityChecksum: await sha256(identity),
        }),
        record,
      }),
    };
  } catch {
    return quarantine(row, input.inputOrdinal, "invalid_professional_profile");
  }
}

/** Normalize an entire bounded receipt while retaining good rows independently. */
export async function normalizeProfessionalSearchReceiptRows(
  rows: readonly unknown[],
  input: Readonly<{
    observedAt: string;
    profileSchemaVersion?: 1 | 2;
    startingOrdinal?: number;
  }>,
): Promise<
  Readonly<{
    accepted: readonly ProfessionalSearchNormalizedProfile[];
    quarantined: readonly ProfessionalSearchQuarantine[];
  }>
> {
  const startingOrdinal = input.startingOrdinal ?? 0;
  const normalized = await Promise.all(
    rows.map((row, index) =>
      normalizeProfessionalSearchProfile(row, {
        inputOrdinal: startingOrdinal + index,
        observedAt: input.observedAt,
        ...(input.profileSchemaVersion === undefined
          ? {}
          : { profileSchemaVersion: input.profileSchemaVersion }),
      }),
    ),
  );
  const accepted = normalized.flatMap((result) =>
    result.ok ? [result.value] : [],
  );
  const quarantined = normalized.flatMap((result) =>
    result.ok ? [] : [result.quarantine],
  );
  const conflicts = new Set<number>();
  for (let leftIndex = 0; leftIndex < accepted.length; leftIndex += 1) {
    const left = accepted[leftIndex];
    if (!left) continue;
    for (
      let rightIndex = leftIndex + 1;
      rightIndex < accepted.length;
      rightIndex += 1
    ) {
      const right = accepted[rightIndex];
      if (!right) continue;
      const sameProvider =
        left.identity.providerPersonId !== null &&
        left.identity.providerPersonId === right.identity.providerPersonId;
      const sameProfile =
        left.identity.professionalNetworkProfileUrl !== null &&
        left.identity.professionalNetworkProfileUrl ===
          right.identity.professionalNetworkProfileUrl;
      const providerConflict =
        sameProvider &&
        left.identity.professionalNetworkProfileUrl !== null &&
        right.identity.professionalNetworkProfileUrl !== null &&
        !sameProfile;
      const profileConflict =
        sameProfile &&
        left.identity.providerPersonId !== null &&
        right.identity.providerPersonId !== null &&
        !sameProvider;
      if (providerConflict || profileConflict) {
        conflicts.add(left.inputOrdinal);
        conflicts.add(right.inputOrdinal);
      }
    }
  }
  const seenProviders = new Set<number>();
  const seenProfiles = new Set<string>();
  const finalAccepted: ProfessionalSearchNormalizedProfile[] = [];
  for (const value of accepted) {
    if (conflicts.has(value.inputOrdinal)) {
      quarantined.push({
        inputOrdinal: value.inputOrdinal,
        reason: "identity_conflict",
        evidence: structuralEvidence(
          rows[value.inputOrdinal - startingOrdinal],
        ),
      });
      continue;
    }
    const duplicate =
      (value.identity.providerPersonId !== null &&
        seenProviders.has(value.identity.providerPersonId)) ||
      (value.identity.professionalNetworkProfileUrl !== null &&
        seenProfiles.has(value.identity.professionalNetworkProfileUrl));
    if (duplicate) {
      quarantined.push({
        inputOrdinal: value.inputOrdinal,
        reason: "duplicate_identity",
        evidence: structuralEvidence(
          rows[value.inputOrdinal - startingOrdinal],
        ),
      });
      continue;
    }
    if (value.identity.providerPersonId !== null)
      seenProviders.add(value.identity.providerPersonId);
    if (value.identity.professionalNetworkProfileUrl !== null)
      seenProfiles.add(value.identity.professionalNetworkProfileUrl);
    finalAccepted.push(value);
  }
  return Object.freeze({
    accepted: Object.freeze(finalAccepted),
    quarantined: Object.freeze(
      quarantined.sort((left, right) => left.inputOrdinal - right.inputOrdinal),
    ),
  });
}
