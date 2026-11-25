import type {
  AutonomousSourcingOutcomeEngine,
  AutonomousSourcingOutcomeFigures,
  AutonomousSourcingOutcomeMetricsView,
} from "@provena/application";
import {
  autonomousSourcingOutcomeOrigins,
  describeAutonomousSourcingCostPerApproved,
  describeAutonomousSourcingOutcomeRate,
  type AutonomousSourcingCostPart,
  type AutonomousSourcingOutcomeCounts,
  type AutonomousSourcingReviewMetricsWindow,
  type CandidacyOrigin,
} from "@provena/domain";

import type {
  AutonomousSourcingCostPerApprovedView,
  AutonomousSourcingOutcomeChatView,
  AutonomousSourcingOutcomeEngineView,
  AutonomousSourcingOutcomeOriginView,
  AutonomousSourcingOutcomeRateView,
  AutonomousSourcingOutcomeView,
} from "./autonomous-sourcing-metrics-state";

const microUsdPerUsd = 1_000_000;

function usd(microUsd: number): number {
  return microUsd / microUsdPerUsd;
}

/** The smallest amount the page writes as money: a cost per approved candidate is shown in whole cents. */
export const autonomousSourcingOutcomeCentUsd = 0.01;

/** An amount above nothing and under one cent, which whole cents would write as nothing. */
export function isUnderOneCent(amountUsd: number): boolean {
  return amountUsd > 0 && amountUsd < autonomousSourcingOutcomeCentUsd;
}

/**
 * A cost part the headline divides: what is known, with what was counted for it kept at least as large
 * so the domain's check that a known cost is part of a counted one holds.
 */
function part(
  knownMicroUsd: number,
  unknownCount: number,
  chargedMicroUsd = knownMicroUsd,
): AutonomousSourcingCostPart {
  return { chargedMicroUsd, knownMicroUsd, unknownCount };
}

/** A cost per approved candidate as the page draws it, from the domain's description of it. */
export function toAutonomousSourcingCostPerApprovedView(
  cost: AutonomousSourcingCostPart,
  approved: number,
): AutonomousSourcingCostPerApprovedView {
  const description = describeAutonomousSourcingCostPerApproved(cost, approved);
  switch (description.kind) {
    case "no_approvals":
      return Object.freeze({ kind: "no_approvals" });
    case "unknown":
      return Object.freeze({
        approved: description.approved,
        kind: "unknown",
        unknownCount: description.unknownCount,
      });
    case "amount":
      return Object.freeze({
        approved: description.approved,
        fewApprovals: description.fewApprovals,
        kind: "amount",
        knownUsd: usd(description.knownMicroUsd),
        perApprovedUsd: usd(description.perApprovedMicroUsd),
        unknownCount: description.unknownCount,
      });
    case "not_comparable":
      return Object.freeze({ kind: "not_comparable", reason: "mixed" });
  }
}

function sumParts(
  parts: readonly AutonomousSourcingCostPart[],
): AutonomousSourcingCostPart {
  return {
    chargedMicroUsd: parts.reduce((sum, item) => sum + item.chargedMicroUsd, 0),
    knownMicroUsd: parts.reduce((sum, item) => sum + item.knownMicroUsd, 0),
    unknownCount: parts.reduce((sum, item) => sum + item.unknownCount, 0),
  };
}

/** Search and judging of the cycles: what the engine spent finding and judging, per approval. */
function cyclesPart(engine: AutonomousSourcingOutcomeEngine) {
  const { cycles } = engine;
  return {
    chargedMicroUsd: cycles.exa.chargedMicroUsd + cycles.ai.chargedMicroUsd,
    knownMicroUsd: cycles.exa.knownMicroUsd + cycles.ai.knownMicroUsd,
    // A call whose cost is not recorded yet is an unknown cost.
    unknownCount:
      cycles.exa.unknownCount + cycles.ai.unknownCount + cycles.callsInFlight,
  } satisfies AutonomousSourcingCostPart;
}

function toEngineView(
  engine: AutonomousSourcingOutcomeEngine,
): AutonomousSourcingOutcomeEngineView {
  const approved = engine.cycles.approved;
  const cycles = cyclesPart(engine);
  const outside = sumParts([
    engine.outsideCycles.targetListBuilds.exa,
    engine.outsideCycles.targetListBuilds.ai,
    engine.outsideCycles.companyChecks.exa,
    engine.outsideCycles.learningRuns.ai,
  ]);
  const counted = describeAutonomousSourcingCostPerApproved(
    part(cycles.chargedMicroUsd, 0),
    approved,
  );
  const replay = engine.replay.ai;
  return Object.freeze({
    approved,
    countedAgainstCapUsd:
      counted.kind === "amount" ? usd(counted.perApprovedMicroUsd) : null,
    includingSetUp: toAutonomousSourcingCostPerApprovedView(
      sumParts([cycles, outside]),
      approved,
    ),
    replay: Object.freeze({
      count: engine.replay.count,
      knownUsd: usd(replay.knownMicroUsd),
      unknownCount: replay.unknownCount,
    }),
    searchAndJudging: toAutonomousSourcingCostPerApprovedView(cycles, approved),
  });
}

function notComparable(
  roleCounts: AutonomousSourcingOutcomeFigures["chat"]["roleCounts"],
  needsExaOnly: boolean,
): AutonomousSourcingCostPerApprovedView | null {
  const withExa = needsExaOnly
    ? roleCounts.exa_only
    : roleCounts.exa_only + roleCounts.partly_crustdata;
  if (withExa > 0) return null;
  if (needsExaOnly && roleCounts.partly_crustdata > 0) {
    return Object.freeze({ kind: "not_comparable", reason: "mixed" });
  }
  if (roleCounts.crustdata_only + roleCounts.partly_crustdata > 0) {
    return Object.freeze({ kind: "not_comparable", reason: "crustdata" });
  }
  return Object.freeze({ kind: "no_chat_runs" });
}

function toChatView(
  chat: AutonomousSourcingOutcomeFigures["chat"],
): AutonomousSourcingOutcomeChatView {
  const conversation = chat.conversation;
  // The search and the judge of every Exa run, per approval on those runs.
  const searchAndJudging =
    notComparable(chat.roleCounts, false) ??
    toAutonomousSourcingCostPerApprovedView(
      part(
        chat.search.storedMicroUsd + chat.judge.knownMicroUsd,
        chat.judge.unknownCount,
      ),
      chat.approved,
    );
  // The conversation is counted for Roles that chatted on Exa only: the same Roles' search and judge,
  // their conversation, and their own approvals.
  const includingConversation =
    notComparable(chat.roleCounts, true) ??
    toAutonomousSourcingCostPerApprovedView(
      part(
        conversation.search.storedMicroUsd +
          conversation.judge.knownMicroUsd +
          conversation.ai.knownMicroUsd +
          conversation.providerLookups.knownMicroUsd,
        conversation.judge.unknownCount +
          conversation.ai.unknownCount +
          conversation.providerLookups.unknownCount,
      ),
      conversation.approved,
    );
  return Object.freeze({
    approved: chat.approved,
    approvedOnCrustdataRuns: chat.approvedOnCrustdataRuns,
    comparability: chat.comparability,
    conversationApproved: conversation.approved,
    crustRuns: chat.crustRuns,
    exaRuns: chat.exaRuns,
    includingConversation,
    roleCounts: chat.roleCounts,
    searchAndJudging,
    unattributedAgentTurns: conversation.unattributedAgentTurns,
  });
}

/** A rate only from the minimum sample; below it the counts alone. */
export function toAutonomousSourcingOutcomeRateView(
  numerator: number,
  denominator: number,
): AutonomousSourcingOutcomeRateView {
  const description = describeAutonomousSourcingOutcomeRate(
    numerator,
    denominator,
  );
  if (description.kind === "too_few") {
    return Object.freeze({
      denominator: description.denominator,
      kind: "too_few",
      needed: description.needed,
      numerator: description.numerator,
    });
  }
  return Object.freeze({
    denominator: description.denominator,
    fraction: description.numerator / description.denominator,
    kind: "rate",
    numerator: description.numerator,
  });
}

function toOriginView(
  origin: CandidacyOrigin,
  counts: AutonomousSourcingOutcomeCounts,
): AutonomousSourcingOutcomeOriginView {
  return Object.freeze({
    contacted: toAutonomousSourcingOutcomeRateView(
      counts.contacted,
      counts.approved,
    ),
    counts,
    interested: toAutonomousSourcingOutcomeRateView(
      counts.interested,
      counts.contacted,
    ),
    origin,
    replied: toAutonomousSourcingOutcomeRateView(
      counts.replied,
      counts.contacted,
    ),
  });
}

/**
 * The figures as the page draws them. `roleTitles` names the active Roles the cross-Role table can
 * link; a Role it does not name is a Role not listed. Pass null when the titles could not be read.
 */
export function toAutonomousSourcingOutcomeMetricsView(
  window: AutonomousSourcingReviewMetricsWindow,
  view: AutonomousSourcingOutcomeMetricsView,
  roleTitles: ReadonlyMap<string, string> | null,
): AutonomousSourcingOutcomeView {
  return Object.freeze({
    asOf: view.scope.asOf.toISOString(),
    chat: toChatView(view.chat),
    engine: toEngineView(view.engine),
    origins: Object.freeze(
      autonomousSourcingOutcomeOrigins.map((origin) =>
        toOriginView(origin, view.outcomes[origin]),
      ),
    ),
    perRole:
      view.perRole === null
        ? null
        : Object.freeze(
            view.perRole.map((row) => {
              const chat = toChatView(row.chat);
              return Object.freeze({
                approved: row.engine.cycles.approved,
                chat: chat.searchAndJudging,
                engine: toEngineView(row.engine).searchAndJudging,
                roleId: row.roleId,
                roleTitle: roleTitles?.get(row.roleId) ?? null,
              });
            }),
          ),
    perRoleTruncated: view.perRoleTruncated ?? false,
    roleId: view.scope.roleId,
    rolesIncluded: view.scope.rolesIncluded,
    window,
  });
}
