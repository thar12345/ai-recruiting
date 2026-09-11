/**
 * Deterministic classification of which professional evidence could resolve a
 * Strategy criterion. It is pinned per Sourcing Run by the database, whose
 * `private.classify_strategy_criterion_evidence` mirrors this exact table;
 * changing a keyword requires a new classifier version on both sides.
 */
export const strategyCriterionEvidenceClassifierVersion =
  "strategy-criterion-evidence-v1" as const;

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
  Record<StrategyCriterionEvidenceKind, readonly string[]>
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

/** Lowercase ASCII only and collapse everything else, so SQL can mirror it exactly. */
export function normalizeStrategyCriterionEvidenceText(value: string): string {
  return value
    .replace(/[A-Z]/gu, (letter) => letter.toLowerCase())
    .replace(/[^a-z0-9]+/gu, " ")
    .trim();
}

export function classifyStrategyCriterionEvidence(
  criterion: Readonly<{ description: string; label: string }>,
): StrategyCriterionEvidenceProfile {
  const text = ` ${normalizeStrategyCriterionEvidenceText(
    `${criterion.label} ${criterion.description}`,
  )} `;
  const matched = strategyCriterionEvidenceKinds.filter((kind) =>
    strategyCriterionEvidenceKeywordsV1[kind].some((keyword) =>
      text.includes(` ${keyword} `),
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
