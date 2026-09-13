/**
 * Deterministic classification of which professional evidence could resolve a
 * Strategy criterion. It is pinned per Sourcing Run by the database, whose
 * `private.classify_strategy_criterion_evidence` (v1),
 * `private.classify_strategy_criterion_evidence_v2` and
 * `private.classify_strategy_criterion_evidence_v3` mirror these exact tables;
 * changing a keyword requires a new classifier version on both sides.
 */
export const strategyCriterionEvidenceClassifierVersionV1 =
  "strategy-criterion-evidence-v1" as const;
export const strategyCriterionEvidenceClassifierVersionV2 =
  "strategy-criterion-evidence-v2" as const;
export const strategyCriterionEvidenceClassifierVersionV3 =
  "strategy-criterion-evidence-v3" as const;
export const strategyCriterionEvidenceClassifierVersionV4 =
  "strategy-criterion-evidence-v4" as const;
/** New Runs pin this version; earlier Runs keep the version they pinned. */
export const strategyCriterionEvidenceClassifierVersion =
  strategyCriterionEvidenceClassifierVersionV4;
export const strategyCriterionEvidenceClassifierVersions = Object.freeze([
  strategyCriterionEvidenceClassifierVersionV1,
  strategyCriterionEvidenceClassifierVersionV2,
  strategyCriterionEvidenceClassifierVersionV3,
  strategyCriterionEvidenceClassifierVersionV4,
] as const);

export type StrategyCriterionEvidenceClassifierVersion =
  (typeof strategyCriterionEvidenceClassifierVersions)[number];

/**
 * `relocation` is appended after the alphabetical v1 kinds, so every pinned v1
 * kind list keeps its canonical order. It marks a location criterion that a
 * relocation or remote alternative can also satisfy: Search location can
 * confirm the boundary but never refute the alternative.
 */
export const strategyCriterionEvidenceKinds = Object.freeze([
  "company_size",
  "company_status",
  "education",
  "industry",
  "location",
  "prose",
  "seniority",
  "tenure",
  "title",
  "relocation",
] as const);

export type StrategyCriterionEvidenceKind =
  (typeof strategyCriterionEvidenceKinds)[number];

export type StrategyCriterionEvidenceProfile = Readonly<{
  evidenceKinds: readonly StrategyCriterionEvidenceKind[];
  resolvableOnSearch: boolean;
}>;

/**
 * Keywords are compared as whole normalized tokens: ASCII letters are
 * lowercased and every other run of characters becomes one space. `prose`
 * names evidence that only descriptions, summaries or skills can supply, which
 * the observed Search entitlement never returns.
 */
export const strategyCriterionEvidenceKeywordsV1: Readonly<
  Record<
    Exclude<StrategyCriterionEvidenceKind, "relocation">,
    readonly string[]
  >
> = Object.freeze({
  company_size: Object.freeze([
    "big tech",
    "company size",
    "early stage",
    "employees",
    "enterprise",
    "headcount",
    "large company",
    "scale up",
    "scaleup",
    "seed stage",
    "series a",
    "series b",
    "small companies",
    "small company",
    "start up",
    "startup",
    "startups",
  ]),
  company_status: Object.freeze([
    "acquired",
    "acquisition",
    "bankrupt",
    "bankruptcy",
    "defunct",
    "laid off",
    "layoff",
    "layoffs",
    "shut down",
    "shutdown",
  ]),
  education: Object.freeze([
    "bachelor",
    "bachelors",
    "bootcamp",
    "college",
    "degree",
    "degrees",
    "doctorate",
    "education",
    "graduate",
    "master",
    "masters",
    "phd",
    "school",
    "university",
  ]),
  industry: Object.freeze(["industries", "industry", "sector", "vertical"]),
  location: Object.freeze([
    "based in",
    "city",
    "commute",
    "country",
    "hybrid",
    "live in",
    "lives",
    "located",
    "location",
    "metro",
    "metropolitan",
    "nyc",
    "on site",
    "onsite",
    "region",
    "relocate",
    "relocating",
    "relocation",
    "remote",
    "time zone",
    "timezone",
  ]),
  prose: Object.freeze([
    "agency",
    "ai",
    "ambiguity",
    "autonomous",
    "autonomy",
    "aws",
    "azure",
    "build",
    "building",
    "builds",
    "built",
    "code",
    "code review",
    "coding",
    "collaborate",
    "collaborates",
    "collaboration",
    "collaborative",
    "communicates",
    "communication",
    "consulting",
    "customer",
    "customers",
    "decisions",
    "deliver",
    "delivered",
    "delivers",
    "delivery",
    "distributed systems",
    "end to end",
    "experience with",
    "expert",
    "expertise",
    "familiar",
    "familiarity",
    "gcp",
    "golang",
    "hands on",
    "impact",
    "independent",
    "independently",
    "infrastructure",
    "java",
    "javascript",
    "judgement",
    "judgment",
    "knowledge",
    "kubernetes",
    "launch",
    "launched",
    "leadership",
    "machine learning",
    "mentor",
    "mentoring",
    "mentors",
    "mentorship",
    "ml",
    "own",
    "owned",
    "owner",
    "ownership",
    "owning",
    "owns",
    "performance",
    "problem solving",
    "product sense",
    "production",
    "proficiency",
    "proficient",
    "python",
    "quality",
    "react",
    "reliability",
    "responsibilities",
    "responsibility",
    "responsible",
    "rust",
    "scalable",
    "scale",
    "scaling",
    "ship",
    "shipped",
    "ships",
    "skill",
    "skills",
    "sql",
    "stack",
    "system design",
    "systems design",
    "technologies",
    "technology",
    "typescript",
  ]),
  seniority: Object.freeze([
    "entry level",
    "junior",
    "lead",
    "mid level",
    "principal",
    "senior",
    "seniority",
    "staff",
  ]),
  tenure: Object.freeze([
    "job hopper",
    "job hopping",
    "months at",
    "recently joined",
    "recently left",
    "recently started",
    "stayed",
    "tenure",
    "time at",
    "years at",
  ]),
  title: Object.freeze([
    "architect",
    "ceo",
    "cfo",
    "chief",
    "co founder",
    "cofounder",
    "coo",
    "cto",
    "developer",
    "developers",
    "director",
    "directors",
    "engineer",
    "engineering manager",
    "engineers",
    "executive",
    "founder",
    "founders",
    "head of",
    "ic",
    "individual contributor",
    "job title",
    "management",
    "manager",
    "managers",
    "title",
    "titles",
    "vice president",
    "vp",
  ]),
});

/** Version 2 keeps every v1 keyword and adds the relocation clause kind. */
export const strategyCriterionEvidenceKeywordsV2: Readonly<
  Record<StrategyCriterionEvidenceKind, readonly string[]>
> = Object.freeze({
  ...strategyCriterionEvidenceKeywordsV1,
  relocation: Object.freeze([
    "relocate",
    "relocating",
    "relocation",
    "remote",
    "remotely",
    "willing to move",
  ]),
});

/**
 * Version 3 keeps every v2 keyword and kind and adds phrasings that snapshot v2
 * fields settle but v2 filed as prose: an employment's company_status
 * ("company status"), its function_category ("job function", read with titles
 * under the scorer's seniority and individual-contributor guidance), and
 * tenure stated as time in a role or as years of professional experience,
 * which employment dates and derived tenure settle.
 */
export const strategyCriterionEvidenceKeywordsV3: Readonly<
  Record<StrategyCriterionEvidenceKind, readonly string[]>
> = Object.freeze({
  ...strategyCriterionEvidenceKeywordsV2,
  company_status: Object.freeze([
    "acquired",
    "acquisition",
    "bankrupt",
    "bankruptcy",
    "company status",
    "defunct",
    "employer status",
    "laid off",
    "layoff",
    "layoffs",
    "operating status",
    "shut down",
    "shutdown",
  ]),
  tenure: Object.freeze([
    "job hopper",
    "job hopping",
    "months at",
    "months in",
    "recently joined",
    "recently left",
    "recently started",
    "stayed",
    "tenure",
    "time at",
    "years at",
    "years experience",
    "years in",
    "years of experience as",
    "years of professional experience",
    "years of work experience",
  ]),
  title: Object.freeze([
    "architect",
    "ceo",
    "cfo",
    "chief",
    "co founder",
    "cofounder",
    "coo",
    "cto",
    "developer",
    "developers",
    "director",
    "directors",
    "engineer",
    "engineering function",
    "engineering manager",
    "engineers",
    "executive",
    "founder",
    "founders",
    "function category",
    "functional area",
    "head of",
    "ic",
    "individual contributor",
    "job function",
    "job functions",
    "job title",
    "management",
    "manager",
    "managers",
    "title",
    "titles",
    "vice president",
    "vp",
  ]),
});

/**
 * Version 4 keeps every v3 keyword and kind. Before prose keywords are
 * matched it masks structured phrases whose words are also prose keywords, so
 * a structured fact stated in the Search vocabulary resolves on Search:
 *
 * - a title-family run, the modifiers immediately before an engineer or
 *   developer head ("infrastructure, data or full stack engineer"), which the
 *   title field settles. A technology such as Python is a skill, never a
 *   modifier, and a modifier that never reaches a head stays prose.
 * - an exact Crust industry or seniority label containing a prose word.
 *
 * Every other kind still matches the unmasked text.
 */
export const strategyCriterionTitleFamilyHeadsV4 = Object.freeze([
  "developer",
  "developers",
  "engineer",
  "engineers",
] as const);

export const strategyCriterionTitleFamilyModifiersV4 = Object.freeze([
  "a",
  "ai",
  "an",
  "and",
  "api",
  "application",
  "applications",
  "backend",
  "cloud",
  "data",
  "devops",
  "distributed",
  "frontend",
  "full",
  "fullstack",
  "infrastructure",
  "learning",
  "machine",
  "ml",
  "mobile",
  "or",
  "performance",
  "platform",
  "product",
  "production",
  "quality",
  "reliability",
  "security",
  "site",
  "software",
  "stack",
  "systems",
  "web",
] as const);

export const strategyCriterionStructuredLabelPhrasesV4 = Object.freeze([
  "it services and it consulting",
  "owner partner",
  "technology information and internet",
] as const);

const titleFamilyHeadsV4: ReadonlySet<string> = new Set(
  strategyCriterionTitleFamilyHeadsV4,
);
const titleFamilyModifiersV4: ReadonlySet<string> = new Set(
  strategyCriterionTitleFamilyModifiersV4,
);

/** The ` normalized ` text with v4 structured phrases replaced by `0` tokens. */
function proseMatchingTextV4(paddedText: string): string {
  const tokens = paddedText.trim().split(" ");
  const masked = [...tokens];
  tokens.forEach((token, index) => {
    if (!titleFamilyHeadsV4.has(token)) return;
    for (
      let prior = index - 1;
      prior >= 0 && titleFamilyModifiersV4.has(tokens[prior]!);
      prior -= 1
    )
      masked[prior] = "0";
  });
  let result = ` ${masked.join(" ")} `;
  for (const phrase of strategyCriterionStructuredLabelPhrasesV4)
    result = result.replaceAll(
      ` ${phrase} `,
      ` ${phrase.replace(/[a-z0-9]+/gu, "0")} `,
    );
  return result;
}

/** Lowercase ASCII only and collapse everything else, so SQL can mirror it exactly. */
export function normalizeStrategyCriterionEvidenceText(value: string): string {
  return value
    .replace(/[A-Z]/gu, (letter) => letter.toLowerCase())
    .replace(/[^a-z0-9]+/gu, " ")
    .trim();
}

export function classifyStrategyCriterionEvidence(
  criterion: Readonly<{ description: string; label: string }>,
  version: StrategyCriterionEvidenceClassifierVersion = strategyCriterionEvidenceClassifierVersion,
): StrategyCriterionEvidenceProfile {
  const keywords: Readonly<
    Partial<Record<StrategyCriterionEvidenceKind, readonly string[]>>
  > =
    version === strategyCriterionEvidenceClassifierVersionV1
      ? strategyCriterionEvidenceKeywordsV1
      : version === strategyCriterionEvidenceClassifierVersionV2
        ? strategyCriterionEvidenceKeywordsV2
        : strategyCriterionEvidenceKeywordsV3;
  const text = ` ${normalizeStrategyCriterionEvidenceText(
    `${criterion.label} ${criterion.description}`,
  )} `;
  const proseText =
    version === strategyCriterionEvidenceClassifierVersionV4
      ? proseMatchingTextV4(text)
      : text;
  const matched = strategyCriterionEvidenceKinds.filter((kind) =>
    (keywords[kind] ?? []).some((keyword) =>
      (kind === "prose" ? proseText : text).includes(` ${keyword} `),
    ),
  );
  // Text naming no recognizable evidence cannot be proven from structured
  // Search fields, so it is classified with the prose it must be judged from.
  const evidenceKinds: readonly StrategyCriterionEvidenceKind[] =
    matched.length === 0 ? ["prose"] : matched;
  return Object.freeze({
    evidenceKinds: Object.freeze([...evidenceKinds]),
    resolvableOnSearch: !evidenceKinds.includes("prose"),
  });
}

export function isStrategyCriterionEvidenceClassifierVersion(
  value: unknown,
): value is StrategyCriterionEvidenceClassifierVersion {
  return strategyCriterionEvidenceClassifierVersions.includes(
    value as StrategyCriterionEvidenceClassifierVersion,
  );
}

export function isStrategyCriterionEvidenceKinds(
  value: unknown,
): value is readonly StrategyCriterionEvidenceKind[] {
  if (!Array.isArray(value) || value.length < 1) return false;
  let previous = -1;
  for (const item of value) {
    const index = strategyCriterionEvidenceKinds.indexOf(
      item as StrategyCriterionEvidenceKind,
    );
    if (index <= previous) return false;
    previous = index;
  }
  return true;
}
