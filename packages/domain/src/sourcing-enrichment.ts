/**
 * A5-21 Stage-2 selection and follow-up rules. Pure integer arithmetic and
 * deterministic token tables; each function has a SQL mirror that the
 * database uses when it spends, so a change is a new version, never an edit.
 */

export const sourcingEnrichmentRankingVersion =
  "sourcing-enrichment-rank-v1" as const;
export const roleEngineeringClassifierVersion =
  "role-engineering-classifier-v1" as const;

export const sourcingEnrichmentQuadrantRanks = Object.freeze({
  strong_fit_likely_to_move: 0,
  strong_fit_less_likely: 1,
  weaker_fit_likely_to_move: 2,
  weaker_fit_less_likely: 3,
  unscored: 4,
} as const);
export type SourcingEnrichmentQuadrant =
  keyof typeof sourcingEnrichmentQuadrantRanks;

/**
 * A stored four-decimal score (0–100) in basis points, rounded half up once.
 * Anything that is not a canonical non-negative decimal is refused.
 */
export function sourcingScoreBasisPoints(score: string): number | null {
  const match = /^(\d{1,3})(?:\.(\d{1,4}))?$/u.exec(score);
  if (match === null) return null;
  const whole = Number(match[1]);
  const fraction = (match[2] ?? "").padEnd(4, "0");
  const tenThousandths = whole * 10_000 + Number(fraction);
  if (!Number.isSafeInteger(tenThousandths) || tenThousandths > 1_000_000)
    return null;
  return Math.floor((tenThousandths + 50) / 100);
}

/** score_bp × (5000 + receptivity_bp / 2); both operands are whole basis points. */
export function sourcingEnrichmentRankValue(
  scoreBp: number,
  receptivityBp: number | null,
): number | null {
  const receptivity = receptivityBp ?? 0;
  if (
    !Number.isSafeInteger(scoreBp) ||
    scoreBp < 0 ||
    scoreBp > 10_000 ||
    !Number.isSafeInteger(receptivity) ||
    receptivity < 0 ||
    receptivity > 10_000 ||
    receptivity % 2 !== 0
  )
    return null;
  return scoreBp * (5_000 + receptivity / 2);
}

export type SourcingEnrichmentCandidate = Readonly<{
  providerRank: number | null;
  quadrant: SourcingEnrichmentQuadrant;
  /** The receptivity score (0–100) times one hundred, or null without signals. */
  receptivityBp: number | null;
  resultId: string;
  scoreBp: number;
}>;

/**
 * Quadrant first, then the rank value, then provider order and identity so
 * the order is total. Invalid candidates are refused rather than reordered.
 */
export function rankSourcingEnrichmentCandidates(
  candidates: readonly SourcingEnrichmentCandidate[],
  limit: number,
): readonly SourcingEnrichmentCandidate[] | null {
  if (!Number.isSafeInteger(limit) || limit < 0) return null;
  const valued: Array<
    Readonly<{ candidate: SourcingEnrichmentCandidate; value: number }>
  > = [];
  for (const candidate of candidates) {
    const value = sourcingEnrichmentRankValue(
      candidate.scoreBp,
      candidate.receptivityBp,
    );
    if (
      value === null ||
      !Object.hasOwn(sourcingEnrichmentQuadrantRanks, candidate.quadrant) ||
      (candidate.providerRank !== null &&
        (!Number.isSafeInteger(candidate.providerRank) ||
          candidate.providerRank < 1))
    )
      return null;
    valued.push(Object.freeze({ candidate, value }));
  }
  valued.sort((left, right) => {
    const quadrant =
      sourcingEnrichmentQuadrantRanks[left.candidate.quadrant] -
      sourcingEnrichmentQuadrantRanks[right.candidate.quadrant];
    if (quadrant !== 0) return quadrant;
    if (left.value !== right.value) return right.value - left.value;
    const leftRank = left.candidate.providerRank;
    const rightRank = right.candidate.providerRank;
    if (leftRank !== rightRank) {
      if (leftRank === null) return 1;
      if (rightRank === null) return -1;
      return leftRank - rightRank;
    }
    return left.candidate.resultId < right.candidate.resultId
      ? -1
      : left.candidate.resultId > right.candidate.resultId
        ? 1
        : 0;
  });
  return Object.freeze(valued.slice(0, limit).map((entry) => entry.candidate));
}

export const sourcingThinDescriptionMaximumCodePoints = 200;

/**
 * A description says more than one sentence when it is longer than the
 * reviewed bound or a sentence terminator (optionally closed by a quote or
 * bracket) is followed by a space and more text. Stored text is canonical, so
 * the space is the only separator to consider.
 */
export function sourcingDescriptionExceedsOneSentence(text: string): boolean {
  const trimmed = text.trim();
  return (
    [...trimmed].length > sourcingThinDescriptionMaximumCodePoints ||
    /[.!?]["')\]]* +[^ ]/u.test(trimmed)
  );
}

type PresentText = Readonly<{ availability: string; value: unknown }>;

function presentText(evidence: PresentText | undefined): string | null {
  return evidence !== undefined &&
    evidence.availability === "present" &&
    typeof evidence.value === "string" &&
    evidence.value.trim() !== ""
    ? evidence.value
    : null;
}

export type SourcingThinProfileSubject = Readonly<{
  currentEmployment: readonly Readonly<{ description: PresentText }>[];
  pastEmployment: readonly Readonly<{ description: PresentText }>[];
  profileSummary: PresentText;
}>;

/** No summary and no role description longer than a sentence. */
export function sourcingEnrichedProfileIsThin(
  snapshot: SourcingThinProfileSubject,
): boolean {
  if (presentText(snapshot.profileSummary) !== null) return false;
  return ![...snapshot.currentEmployment, ...snapshot.pastEmployment].some(
    (employment) => {
      const description = presentText(employment.description);
      return (
        description !== null &&
        sourcingDescriptionExceedsOneSentence(description)
      );
    },
  );
}

const engineeringTokens = new Set([
  "developer",
  "developers",
  "devops",
  "engineer",
  "engineering",
  "engineers",
  "programmer",
  "programmers",
  "software",
  "sre",
  "swe",
]);

/** Sections whose items describe the work itself rather than pay or place. */
export const roleEngineeringSections = Object.freeze([
  "must_have",
  "seniority",
  "target_background",
] as const);

export type RoleEngineeringInput = Readonly<{
  roleBrainItems: readonly Readonly<{ section: string; text: string }>[];
  roleTitle: string;
}>;

function tokens(text: string): readonly string[] {
  return text
    .normalize("NFC")
    .toLowerCase()
    .split(/[^a-z0-9]+/u)
    .filter((token) => token !== "");
}

/**
 * Whether the Role is engineering: a whole engineering token in the Role title
 * or in a must-have, seniority or target-background Role Brain item.
 */
export function roleMarksEngineering(input: RoleEngineeringInput): boolean {
  const texts = [
    input.roleTitle,
    ...input.roleBrainItems
      .filter((item) =>
        (roleEngineeringSections as readonly string[]).includes(item.section),
      )
      .map((item) => item.text),
  ];
  return texts.some((text) =>
    tokens(text).some((token) => engineeringTokens.has(token)),
  );
}
