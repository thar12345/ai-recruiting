/**
 * Whether a company is stronger than the client a Role hires for. People leave a
 * company for a better one, so autonomous sourcing searches only companies that
 * are smaller than the client or growing more slowly. The rule runs twice, over
 * each target company before it is planned and over the current employer of each
 * person a search found, because a search of one company finds people who now
 * work somewhere else.
 *
 * A company is above the client when its headcount is larger and its headcount
 * growth is at least the client's. A larger company whose growth, or the client's,
 * is unknown counts as above: a company that cannot be shown to be weaker is not
 * searched. Round and funding decide only when a headcount is missing on either
 * side: a later round is above, and an equal or unknown round compares the total
 * funding. With nothing to compare the verdict is `stage_unknown`, and the company
 * is held for a lookup instead of being searched.
 *
 * The rule is integer arithmetic and has no floor, so PostgreSQL and TypeScript
 * cannot round differently. `private.autonomous_sourcing_stage_verdict` runs the
 * same rule in SQL, and `company-stage.vectors.json` is executed by both.
 * `scripts/database/autonomous-sourcing-company-stage-catalogue.test.ts` fails when
 * a literal differs from the values here.
 */

/** What is known about a company's size and funding. Every field may be missing. */
export type AutonomousSourcingCompanyStage = Readonly<{
  headcount: number | null;
  /** Twelve-month headcount growth in basis points: 180% is 18000. */
  growthBasisPoints: number | null;
  /** A round token such as `series_b`, as `exaRoundToken` writes it. */
  latestRound: string | null;
  fundingTotalUsd: number | null;
}>;

/**
 * The funding rounds that can be compared, earliest first. A round outside the
 * list (a grant, private equity, an IPO, `series_unknown`) has no place in the
 * order and is read as an unknown round.
 */
export const autonomousSourcingStageRoundOrder = Object.freeze([
  "pre_seed",
  "angel",
  "seed",
  "series_a",
  "series_b",
  "series_c",
  "series_d",
  "series_e",
  "series_f",
  "series_g",
  "series_h",
  "series_i",
  "series_j",
] as const);

/** The place of a round in the order, or null when it has none. */
export function autonomousSourcingStageRoundRank(
  round: string | null,
): number | null {
  if (round === null) return null;
  const index = (
    autonomousSourcingStageRoundOrder as readonly string[]
  ).indexOf(round);
  return index < 0 ? null : index;
}

/**
 * The verdicts, which are also the reasons a target company is left out. `below`
 * is the only one that lets a company through.
 */
export const autonomousSourcingStageVerdicts = Object.freeze([
  "below",
  "above_client",
  "above_client_growth_unknown",
  "above_client_by_funding",
  "stage_unknown",
] as const);
export type AutonomousSourcingStageVerdict =
  (typeof autonomousSourcingStageVerdicts)[number];

/** The verdicts that leave a company out as stronger than the client. */
export const autonomousSourcingAboveStageVerdicts = Object.freeze([
  "above_client",
  "above_client_growth_unknown",
  "above_client_by_funding",
] as const satisfies readonly AutonomousSourcingStageVerdict[]);

export function isAutonomousSourcingStageAbove(
  verdict: AutonomousSourcingStageVerdict,
): boolean {
  return (autonomousSourcingAboveStageVerdicts as readonly string[]).includes(
    verdict,
  );
}

/**
 * The client's stage counts as known when it has a headcount or, with none, a
 * round or a total funding. Growth is optional: a client with unknown growth
 * makes every larger company above.
 */
export function isAutonomousSourcingClientStageKnown(
  client: AutonomousSourcingCompanyStage,
): boolean {
  return (
    client.headcount !== null ||
    client.latestRound !== null ||
    client.fundingTotalUsd !== null
  );
}

export function autonomousSourcingStageVerdict(
  client: AutonomousSourcingCompanyStage,
  target: AutonomousSourcingCompanyStage,
): AutonomousSourcingStageVerdict {
  if (client.headcount !== null && target.headcount !== null) {
    if (target.headcount <= client.headcount) return "below";
    if (
      client.growthBasisPoints === null ||
      target.growthBasisPoints === null
    ) {
      return "above_client_growth_unknown";
    }
    return target.growthBasisPoints >= client.growthBasisPoints
      ? "above_client"
      : "below";
  }
  const clientRank = autonomousSourcingStageRoundRank(client.latestRound);
  const targetRank = autonomousSourcingStageRoundRank(target.latestRound);
  if (clientRank !== null && targetRank !== null && clientRank !== targetRank) {
    return targetRank > clientRank ? "above_client_by_funding" : "below";
  }
  if (client.fundingTotalUsd !== null && target.fundingTotalUsd !== null) {
    return target.fundingTotalUsd > client.fundingTotalUsd
      ? "above_client_by_funding"
      : "below";
  }
  return "stage_unknown";
}

/**
 * Whether a company's growth is worth a paid lookup: both headcounts are known,
 * the company is the larger, the client's growth is known, and the company's is
 * not. With the client's growth unknown the company is above whatever its growth
 * is, and a company that is not larger needs no growth.
 */
export function autonomousSourcingStageNeedsGrowth(
  client: AutonomousSourcingCompanyStage,
  target: AutonomousSourcingCompanyStage,
): boolean {
  return (
    client.headcount !== null &&
    target.headcount !== null &&
    target.headcount > client.headcount &&
    client.growthBasisPoints !== null &&
    target.growthBasisPoints === null
  );
}
