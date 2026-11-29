/**
 * The function (team) a Role belongs to, as talent intelligence reads it. The list is closed. Rules
 * read the Role's title and never guess: a title no rule matches has no function until a Member
 * chooses one. Only a Member can choose `other`.
 */

export const talentFunctionKeys = [
  "sales",
  "engineering",
  "product",
  "marketing",
  "customer_success",
  "operations",
  "finance",
  "people",
  "design",
  "legal",
  "research",
  "consulting",
  "other",
] as const;

export type TalentFunctionKey = (typeof talentFunctionKeys)[number];

export function isTalentFunctionKey(
  value: unknown,
): value is TalentFunctionKey {
  return (
    typeof value === "string" &&
    (talentFunctionKeys as readonly string[]).includes(value)
  );
}

/**
 * The one place the mapping to Crustdata's `function_category` labels is written down. The labels are
 * the twelve the account returned (`sourcingFunctionVocabulary` in `@provena/contracts`, which a test
 * in `@provena/application` checks this table against). `other` has no label. The names of a company
 * enrichment's headcount by function are read through the same labels, normalised by
 * `talentFunctionKeyForCrustdataLabel`: a name no label matches is `other` with the name kept.
 */
export const talentFunctionCrustdataLabels: Readonly<
  Record<TalentFunctionKey, string | null>
> = Object.freeze({
  consulting: "Consulting",
  customer_success: "Customer Success and Support",
  design: "Arts and Design",
  engineering: "Engineering",
  finance: "Finance",
  legal: "Legal",
  marketing: "Marketing",
  operations: "Operations",
  other: null,
  people: "Human Resources",
  product: "Product Management",
  research: "Research",
  sales: "Sales",
});

function normalizeCrustdataLabel(label: string): string {
  return label
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "_")
    .replace(/^_+|_+$/gu, "");
}

const functionKeysByNormalizedLabel: ReadonlyMap<string, TalentFunctionKey> =
  new Map(
    talentFunctionKeys.flatMap((key): [string, TalentFunctionKey][] => {
      const label = talentFunctionCrustdataLabels[key];
      return label === null ? [] : [[normalizeCrustdataLabel(label), key]];
    }),
  );

/**
 * The function of a name Crustdata gave a team, and the name as it will be kept. Case, spacing and
 * punctuation are ignored ("Customer Success and Support" and `customer_success_and_support` are one
 * label). A name no label matches is `other`: it is kept as given, trimmed, and never guessed into a team.
 */
export function talentFunctionKeyForCrustdataLabel(
  label: string,
): Readonly<{ functionKey: TalentFunctionKey; providerLabel: string }> {
  return Object.freeze({
    functionKey:
      functionKeysByNormalizedLabel.get(normalizeCrustdataLabel(label)) ??
      "other",
    providerLabel: label.trim(),
  });
}

export type TalentFunctionTitleRule = Readonly<{
  functionKey: Exclude<TalentFunctionKey, "other">;
  pattern: RegExp;
}>;

function titleRule(
  functionKey: TalentFunctionTitleRule["functionKey"],
  phrases: string,
): TalentFunctionTitleRule {
  return Object.freeze({
    functionKey,
    pattern: new RegExp(
      `(?<![\\p{L}\\p{N}])(?:${phrases})(?![\\p{L}\\p{N}])`,
      "iu",
    ),
  });
}

/**
 * Ordered: the first rule that matches wins, so a narrow phrase sits above the broad word it contains
 * ("product designer" above "product"). Phrases match whole words of a title normalised by
 * `normalizeTalentRoleTitle`.
 */
export const talentFunctionTitleRules: readonly TalentFunctionTitleRule[] =
  Object.freeze([
    // Three engineer titles belong to the team that sells or supports, not to engineering: a sales or
    // solutions engineer sells, and a support, success or implementation engineer serves customers.
    // Every other title with the word engineer, engineering or developer is an engineering title, whatever
    // follows it ("Software Engineer, Customer Support Tools"), so these rules come first.
    titleRule("sales", "sales engineer(?:ing)?|solutions? engineer(?:ing)?"),
    titleRule(
      "customer_success",
      "(?:customer (?:success|support)|technical support|support|implementation|onboarding) engineer",
    ),
    titleRule(
      "engineering",
      "engineer(?:ing)?|developer|programmer|devops|sre|site reliability",
    ),
    titleRule(
      "operations",
      "(?:revenue|sales|business|rev|biz) ?op(?:eration)?s",
    ),
    titleRule(
      "marketing",
      "product marketing|marketing|demand gen|growth (?:lead|manager|marketer)|head of growth|content (?:marketing|strategist|writer)|seo|brand (?:manager|marketing)|communications|public relations|cmo",
    ),
    titleRule(
      "design",
      "product design(?:er)?|ux|ui|user experience|designer|creative director|head of design",
    ),
    titleRule(
      "customer_success",
      "customer success|customer support|technical support|support (?:engineer|specialist|manager)|customer experience|implementation (?:manager|specialist|consultant|engineer)|onboarding (?:manager|specialist)",
    ),
    titleRule(
      "sales",
      "sales engineer|solutions? (?:engineer|consultant)|pre ?sales|account (?:executive|manager|director)|sales development|business development|sdr|bdr|sales|chief revenue officer|cro|partnerships?",
    ),
    titleRule(
      "people",
      "recruit(?:er|ing|ment)|talent acquisition|talent partner|people (?:partner|operations|ops|team)|human resources|hr|hrbp|chief people officer|head of people",
    ),
    titleRule("legal", "counsel|attorney|lawyer|paralegal|legal|compliance"),
    titleRule(
      "finance",
      "finance|financial|accountant|accounting|controller|fp a|cfo|treasury|tax|payroll|bookkeeper",
    ),
    titleRule(
      "product",
      "product (?:manager|owner|lead|management)|head of product|(?:vp|director) of product|vp product|chief product officer|cpo",
    ),
    titleRule("research", "research scientist|researcher|research"),
    titleRule(
      "engineering",
      "software|architect|cto|machine learning|ml|data scien(?:ce|tist)|qa|quality assurance|infrastructure|firmware|hardware|tech(?:nical)? lead",
    ),
    titleRule("consulting", "consultant|consulting"),
    titleRule(
      "operations",
      "operations|supply chain|logistics|procurement|coo|chief operating officer|chief of staff|office manager",
    ),
  ]);

/**
 * NFKC, lower case, and `&`, `/`, `,` and `-` read as spaces, so "FP&A", "Sales/Marketing" and
 * "Vice-President" split into words the rules match.
 */
export function normalizeTalentRoleTitle(title: string): string {
  return title
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[&/,-]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

/** The function a title rule gives, or null when no rule matches. Never `other`. */
export function classifyTalentRoleFunction(
  title: string,
): Exclude<TalentFunctionKey, "other"> | null {
  const normalized = normalizeTalentRoleTitle(title);
  if (normalized === "") return null;
  for (const rule of talentFunctionTitleRules) {
    if (rule.pattern.test(normalized)) return rule.functionKey;
  }
  return null;
}
