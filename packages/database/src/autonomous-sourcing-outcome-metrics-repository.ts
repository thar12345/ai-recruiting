import {
  autonomousSourcingChatComparabilities,
  autonomousSourcingChatComparabilityOf,
  autonomousSourcingOutcomeOrigins,
  isAutonomousSourcingOutcomeCountsValid,
  type AutonomousSourcingChatComparability,
  type AutonomousSourcingCostPart,
  type AutonomousSourcingOutcomeCounts,
  type CandidacyOrigin,
} from "@provena/domain";
import {
  isValidAutonomousSourcingOutcomeMetricsQuery,
  type AutonomousSourcingActor,
  type AutonomousSourcingOutcomeChat,
  type AutonomousSourcingOutcomeEngine,
  type AutonomousSourcingOutcomeFigures,
  type AutonomousSourcingOutcomeKnownCost,
  type AutonomousSourcingOutcomeMetricsPort,
  type AutonomousSourcingOutcomeMetricsQuery,
  type AutonomousSourcingOutcomeMetricsView,
  type AutonomousSourcingOutcomeRoleRow,
  type LoadAutonomousSourcingOutcomeMetricsPortResult,
} from "@provena/application";

import {
  normalizeUuidInput,
  readBoolean,
  readInteger,
  readNullableMember,
  readNullableTimestampText,
  readNullableUuid,
  readRecord,
  readSingleRow,
  readTimestampText,
  readUuid,
  type TriageErrorFactory,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";

export type AutonomousSourcingOutcomeMetricsQueryExecutor = TriageQueryExecutor;

/*
 * Every result is read with exact keys and closed vocabularies, so a database revision this
 * adapter was not written for is refused instead of half-read. The arithmetic the page relies
 * on is checked too: a known cost is never more than the cost counted for it, a count of
 * cycles that is none has no cost and no approval, each origin's outcome counts are a chain of
 * subsets with exact label splits, a Role's comparability agrees with the kinds of run it had,
 * the Roles' comparabilities add up to the Roles in scope, nothing is compared where no Exa run
 * exists, the conversation is that of the Exa-only Roles and no larger than the figures of the
 * Roles with Exa runs, and across Roles the figures of the listed Roles add up to the totals
 * (or fall short of them when the list was cut). A result that breaks one of them is a failed
 * read, which the page draws as unavailable and never as a smaller number. Identifiers are
 * normalized before any query. A row is never logged or echoed.
 */

const maximumRoleRows = 500;
const millisecondsPerDay = 86_400_000;

const loadKeys = ["outcome", "metricsJson"] as const;
const metricsKeys = [
  "scope",
  "engine",
  "chat",
  "outcomes",
  "perRole",
  "perRoleTruncated",
] as const;
const scopeKeys = [
  "roleId",
  "asOf",
  "windowStartsAt",
  "rolesIncluded",
] as const;
const costKeys = ["chargedMicroUsd", "knownMicroUsd", "unknownCount"] as const;
const knownCostKeys = ["knownMicroUsd", "unknownCount"] as const;
const engineKeys = ["cycles", "outsideCycles", "replay"] as const;
const cycleKeys = ["count", "approved", "callsInFlight", "exa", "ai"] as const;
const outsideKeys = [
  "targetListBuilds",
  "companyChecks",
  "learningRuns",
] as const;
const buildKeys = ["count", "exa", "ai"] as const;
const checkKeys = ["count", "exa"] as const;
const learningKeys = ["count", "ai"] as const;
const replayKeys = ["count", "ai"] as const;
const chatKeys = [
  "comparability",
  "roleCounts",
  "exaRuns",
  "crustRuns",
  "approved",
  "approvedOnCrustdataRuns",
  "search",
  "judge",
  "conversation",
] as const;
const searchKeys = ["storedMicroUsd"] as const;
const conversationKeys = [
  "includedRoles",
  "approved",
  "search",
  "judge",
  "legacyTurns",
  "agentTurns",
  "unattributedAgentTurns",
  "ai",
  "providerLookups",
] as const;
const outcomeCountKeys = [
  "approved",
  "contacted",
  "replied",
  "interested",
  "labelledByAi",
  "labelledByMember",
  "unlabelled",
  "interestedByAi",
  "interestedByMember",
] as const;
const outcomesKeys = [...autonomousSourcingOutcomeOrigins] as const;
const roleRowKeys = ["roleId", "engine", "chat", "outcomes"] as const;

function fail(): never {
  throw new Error(
    "Invalid autonomous sourcing outcome metrics database result.",
  );
}

function readCost(value: unknown): AutonomousSourcingCostPart {
  const record = readRecord(value, costKeys);
  const cost = {
    chargedMicroUsd: readInteger(record.chargedMicroUsd, 0),
    knownMicroUsd: readInteger(record.knownMicroUsd, 0),
    unknownCount: readInteger(record.unknownCount, 0),
  };
  // What is known is a part of what was counted for it, never more.
  if (cost.knownMicroUsd > cost.chargedMicroUsd) fail();
  return Object.freeze(cost);
}

function readKnownCost(value: unknown): AutonomousSourcingOutcomeKnownCost {
  const record = readRecord(value, knownCostKeys);
  return Object.freeze({
    knownMicroUsd: readInteger(record.knownMicroUsd, 0),
    unknownCount: readInteger(record.unknownCount, 0),
  });
}

function readStored(value: unknown): Readonly<{ storedMicroUsd: number }> {
  const record = readRecord(value, searchKeys);
  return Object.freeze({
    storedMicroUsd: readInteger(record.storedMicroUsd, 0),
  });
}

function isZeroCost(cost: AutonomousSourcingCostPart): boolean {
  return (
    cost.chargedMicroUsd === 0 &&
    cost.knownMicroUsd === 0 &&
    cost.unknownCount === 0
  );
}

function readEngine(value: unknown): AutonomousSourcingOutcomeEngine {
  const record = readRecord(value, engineKeys);

  const cycleRecord = readRecord(record.cycles, cycleKeys);
  const cycles = {
    ai: readCost(cycleRecord.ai),
    approved: readInteger(cycleRecord.approved, 0),
    callsInFlight: readInteger(cycleRecord.callsInFlight, 0),
    count: readInteger(cycleRecord.count, 0),
    exa: readCost(cycleRecord.exa),
  };
  // No cycle in scope means no cost, no call in flight and no approval.
  if (
    cycles.count === 0 &&
    (cycles.approved !== 0 ||
      cycles.callsInFlight !== 0 ||
      !isZeroCost(cycles.exa) ||
      !isZeroCost(cycles.ai))
  ) {
    fail();
  }

  const outsideRecord = readRecord(record.outsideCycles, outsideKeys);
  const buildRecord = readRecord(outsideRecord.targetListBuilds, buildKeys);
  const checkRecord = readRecord(outsideRecord.companyChecks, checkKeys);
  const learningRecord = readRecord(outsideRecord.learningRuns, learningKeys);
  const outsideCycles = {
    companyChecks: Object.freeze({
      count: readInteger(checkRecord.count, 0),
      exa: readCost(checkRecord.exa),
    }),
    learningRuns: Object.freeze({
      ai: readCost(learningRecord.ai),
      count: readInteger(learningRecord.count, 0),
    }),
    targetListBuilds: Object.freeze({
      ai: readCost(buildRecord.ai),
      count: readInteger(buildRecord.count, 0),
      exa: readCost(buildRecord.exa),
    }),
  };
  // A source with no item has no cost.
  if (
    (outsideCycles.targetListBuilds.count === 0 &&
      (!isZeroCost(outsideCycles.targetListBuilds.ai) ||
        !isZeroCost(outsideCycles.targetListBuilds.exa))) ||
    (outsideCycles.companyChecks.count === 0 &&
      !isZeroCost(outsideCycles.companyChecks.exa)) ||
    (outsideCycles.learningRuns.count === 0 &&
      !isZeroCost(outsideCycles.learningRuns.ai))
  ) {
    fail();
  }

  const replayRecord = readRecord(record.replay, replayKeys);
  const replay = {
    ai: readCost(replayRecord.ai),
    count: readInteger(replayRecord.count, 0),
  };
  if (replay.count === 0 && !isZeroCost(replay.ai)) fail();

  return Object.freeze({
    cycles: Object.freeze(cycles),
    outsideCycles: Object.freeze({
      companyChecks: outsideCycles.companyChecks,
      learningRuns: outsideCycles.learningRuns,
      targetListBuilds: outsideCycles.targetListBuilds,
    }),
    replay: Object.freeze(replay),
  });
}

function readChat(
  value: unknown,
  rolesInScope: number,
  scopedToRole: boolean,
): AutonomousSourcingOutcomeChat {
  const record = readRecord(value, chatKeys);
  const comparability = readNullableMember(
    record.comparability,
    autonomousSourcingChatComparabilities,
  );
  const counts = readRecord(
    record.roleCounts,
    autonomousSourcingChatComparabilities,
  );
  const roleCounts = {
    crustdata_only: readInteger(counts.crustdata_only, 0),
    exa_only: readInteger(counts.exa_only, 0),
    no_chat_runs: readInteger(counts.no_chat_runs, 0),
    partly_crustdata: readInteger(counts.partly_crustdata, 0),
  } satisfies Record<AutonomousSourcingChatComparability, number>;
  const exaRuns = readInteger(record.exaRuns, 0);
  const crustRuns = readInteger(record.crustRuns, 0);
  const approved = readInteger(record.approved, 0);
  const approvedOnCrustdataRuns = readInteger(
    record.approvedOnCrustdataRuns,
    0,
  );
  const search = readStored(record.search);
  const judge = readKnownCost(record.judge);

  const conversationRecord = readRecord(record.conversation, conversationKeys);
  const conversation = {
    agentTurns: readInteger(conversationRecord.agentTurns, 0),
    ai: readKnownCost(conversationRecord.ai),
    approved: readInteger(conversationRecord.approved, 0),
    includedRoles: readInteger(conversationRecord.includedRoles, 0),
    judge: readKnownCost(conversationRecord.judge),
    legacyTurns: readInteger(conversationRecord.legacyTurns, 0),
    providerLookups: readKnownCost(conversationRecord.providerLookups),
    search: readStored(conversationRecord.search),
    unattributedAgentTurns: readInteger(
      conversationRecord.unattributedAgentTurns,
      0,
    ),
  };

  const rolesCounted =
    roleCounts.exa_only +
    roleCounts.partly_crustdata +
    roleCounts.crustdata_only +
    roleCounts.no_chat_runs;
  const rolesWithExa = roleCounts.exa_only + roleCounts.partly_crustdata;
  const rolesWithCrust =
    roleCounts.crustdata_only + roleCounts.partly_crustdata;
  if (rolesCounted !== rolesInScope) fail();
  if (scopedToRole) {
    // One Role is in exactly one of the four, and it is the one the kinds of its runs give.
    if (
      comparability === null ||
      roleCounts[comparability] !== 1 ||
      comparability !==
        autonomousSourcingChatComparabilityOf({ crustRuns, exaRuns })
    ) {
      fail();
    }
  } else if (comparability !== null) {
    fail();
  }
  // A Role has a run of each kind it is counted for, and no run of a kind it is not.
  if (
    exaRuns < rolesWithExa ||
    (rolesWithExa === 0 && exaRuns !== 0) ||
    crustRuns < rolesWithCrust ||
    (rolesWithCrust === 0 && crustRuns !== 0)
  ) {
    fail();
  }
  // Nothing is approved on, paid for or judged in a run that does not exist.
  if (
    exaRuns === 0 &&
    (approved !== 0 ||
      search.storedMicroUsd !== 0 ||
      judge.knownMicroUsd !== 0 ||
      judge.unknownCount !== 0)
  ) {
    fail();
  }
  if (rolesWithCrust === 0 && approvedOnCrustdataRuns !== 0) fail();
  // The conversation is the Exa-only Roles' and a part of those Roles' own figures.
  if (
    conversation.includedRoles !== roleCounts.exa_only ||
    conversation.approved > approved ||
    conversation.search.storedMicroUsd > search.storedMicroUsd ||
    conversation.judge.knownMicroUsd > judge.knownMicroUsd ||
    conversation.judge.unknownCount > judge.unknownCount
  ) {
    fail();
  }
  if (
    conversation.includedRoles === 0 &&
    (conversation.approved !== 0 ||
      conversation.search.storedMicroUsd !== 0 ||
      conversation.judge.knownMicroUsd !== 0 ||
      conversation.judge.unknownCount !== 0 ||
      conversation.legacyTurns !== 0 ||
      conversation.agentTurns !== 0 ||
      conversation.unattributedAgentTurns !== 0 ||
      conversation.ai.knownMicroUsd !== 0 ||
      conversation.ai.unknownCount !== 0 ||
      conversation.providerLookups.knownMicroUsd !== 0 ||
      conversation.providerLookups.unknownCount !== 0)
  ) {
    fail();
  }
  // An AI run is a turn's, so no more AI costs are unknown than turns were counted.
  if (
    conversation.ai.unknownCount >
    conversation.legacyTurns + conversation.agentTurns
  ) {
    fail();
  }

  return Object.freeze({
    approved,
    approvedOnCrustdataRuns,
    comparability,
    conversation: Object.freeze(conversation),
    crustRuns,
    exaRuns,
    judge,
    roleCounts: Object.freeze(roleCounts),
    search,
  });
}

function readOutcomes(
  value: unknown,
): Readonly<Record<CandidacyOrigin, AutonomousSourcingOutcomeCounts>> {
  const record = readRecord(value, outcomesKeys);
  const read = (origin: CandidacyOrigin): AutonomousSourcingOutcomeCounts => {
    const counts = readRecord(record[origin], outcomeCountKeys);
    const read = {
      approved: readInteger(counts.approved, 0),
      contacted: readInteger(counts.contacted, 0),
      interested: readInteger(counts.interested, 0),
      interestedByAi: readInteger(counts.interestedByAi, 0),
      interestedByMember: readInteger(counts.interestedByMember, 0),
      labelledByAi: readInteger(counts.labelledByAi, 0),
      labelledByMember: readInteger(counts.labelledByMember, 0),
      replied: readInteger(counts.replied, 0),
      unlabelled: readInteger(counts.unlabelled, 0),
    };
    if (!isAutonomousSourcingOutcomeCountsValid(read)) fail();
    return Object.freeze(read);
  };
  return Object.freeze({
    autonomous_sourcing: read("autonomous_sourcing"),
    sourcing: read("sourcing"),
  });
}

function readFigures(
  record: Readonly<Record<string, unknown>>,
  rolesInScope: number,
  scopedToRole: boolean,
): AutonomousSourcingOutcomeFigures {
  const engine = readEngine(record.engine);
  // Every Role in scope has a cycle across Roles, so no more Roles than cycles.
  if (!scopedToRole && rolesInScope > engine.cycles.count) fail();
  return Object.freeze({
    chat: readChat(record.chat, rolesInScope, scopedToRole),
    engine,
    outcomes: readOutcomes(record.outcomes),
  });
}

/** Every additive number of the figures, in a fixed order, so two sets can be added and compared. */
function additiveNumbers(figures: AutonomousSourcingOutcomeFigures): number[] {
  const cost = (part: AutonomousSourcingCostPart) => [
    part.chargedMicroUsd,
    part.knownMicroUsd,
    part.unknownCount,
  ];
  const known = (part: AutonomousSourcingOutcomeKnownCost) => [
    part.knownMicroUsd,
    part.unknownCount,
  ];
  const { chat, engine, outcomes } = figures;
  return [
    engine.cycles.count,
    engine.cycles.approved,
    engine.cycles.callsInFlight,
    ...cost(engine.cycles.exa),
    ...cost(engine.cycles.ai),
    engine.outsideCycles.targetListBuilds.count,
    ...cost(engine.outsideCycles.targetListBuilds.exa),
    ...cost(engine.outsideCycles.targetListBuilds.ai),
    engine.outsideCycles.companyChecks.count,
    ...cost(engine.outsideCycles.companyChecks.exa),
    engine.outsideCycles.learningRuns.count,
    ...cost(engine.outsideCycles.learningRuns.ai),
    engine.replay.count,
    ...cost(engine.replay.ai),
    chat.roleCounts.exa_only,
    chat.roleCounts.partly_crustdata,
    chat.roleCounts.crustdata_only,
    chat.roleCounts.no_chat_runs,
    chat.exaRuns,
    chat.crustRuns,
    chat.approved,
    chat.approvedOnCrustdataRuns,
    chat.search.storedMicroUsd,
    ...known(chat.judge),
    chat.conversation.includedRoles,
    chat.conversation.approved,
    chat.conversation.search.storedMicroUsd,
    ...known(chat.conversation.judge),
    chat.conversation.legacyTurns,
    chat.conversation.agentTurns,
    chat.conversation.unattributedAgentTurns,
    ...known(chat.conversation.ai),
    ...known(chat.conversation.providerLookups),
    ...autonomousSourcingOutcomeOrigins.flatMap((origin) =>
      outcomeCountKeys.map((key) => outcomes[origin][key]),
    ),
  ];
}

function readRoleRow(value: unknown): AutonomousSourcingOutcomeRoleRow {
  const record = readRecord(value, roleRowKeys);
  return Object.freeze({
    ...readFigures(record, 1, true),
    roleId: readUuid(record.roleId),
  });
}

function readView(
  value: unknown,
  query: AutonomousSourcingOutcomeMetricsQuery,
): AutonomousSourcingOutcomeMetricsView {
  const record = readRecord(value, metricsKeys);
  const scope = readRecord(record.scope, scopeKeys);

  const roleId = readNullableUuid(scope.roleId);
  const asOf = new Date(readTimestampText(scope.asOf));
  const windowStartsAtText = readNullableTimestampText(scope.windowStartsAt);
  const windowStartsAt =
    windowStartsAtText === null ? null : new Date(windowStartsAtText);
  const rolesIncluded = readInteger(scope.rolesIncluded, 0);
  // The read answers the question that was asked, the window starts that many whole days
  // before the as-of time, and one Role is one Role in scope.
  if (
    roleId !== query.roleId ||
    asOf.getTime() !== query.asOf.getTime() ||
    (windowStartsAt === null) !== (query.windowDays === null) ||
    (windowStartsAt !== null &&
      query.windowDays !== null &&
      windowStartsAt.getTime() !==
        asOf.getTime() - query.windowDays * millisecondsPerDay) ||
    (roleId !== null && rolesIncluded !== 1)
  ) {
    fail();
  }

  const scopedToRole = roleId !== null;
  const figures = readFigures(record, rolesIncluded, scopedToRole);

  let perRole: readonly AutonomousSourcingOutcomeRoleRow[] | null = null;
  let perRoleTruncated: boolean | null = null;
  if (scopedToRole) {
    if (record.perRole !== null || record.perRoleTruncated !== null) fail();
  } else {
    if (
      !Array.isArray(record.perRole) ||
      record.perRole.length > maximumRoleRows
    ) {
      fail();
    }
    perRoleTruncated = readBoolean(record.perRoleTruncated);
    if (perRoleTruncated && record.perRole.length !== maximumRoleRows) fail();
    const rows = record.perRole.map(readRoleRow);
    // Most approved first, then by identifier, each Role once.
    if (new Set(rows.map((row) => row.roleId)).size !== rows.length) fail();
    if (
      rows.some(
        (row, index) =>
          index > 0 &&
          (row.engine.cycles.approved >
            rows[index - 1]!.engine.cycles.approved ||
            (row.engine.cycles.approved ===
              rows[index - 1]!.engine.cycles.approved &&
              row.roleId <= rows[index - 1]!.roleId)),
      )
    ) {
      fail();
    }
    const totals = additiveNumbers(figures);
    const listed = rows.map(additiveNumbers);
    const summed = totals.map((_total, position) =>
      listed.reduce((sum, row) => sum + row[position]!, 0),
    );
    if (!perRoleTruncated) {
      // Every Role in scope is listed, and the Roles add up to the totals exactly.
      if (rows.length !== rolesIncluded) fail();
      if (totals.some((total, position) => total !== summed[position])) fail();
    } else {
      if (rows.length > rolesIncluded) fail();
      if (totals.some((total, position) => total < summed[position]!)) fail();
    }
    perRole = Object.freeze(rows);
  }

  return Object.freeze({
    ...figures,
    perRole,
    perRoleTruncated,
    scope: Object.freeze({ asOf, roleId, rolesIncluded, windowStartsAt }),
  });
}

/** The web door: what an approved candidate cost and what came of it, for one Role or every Role. */
export function createAutonomousSourcingOutcomeMetricsRepository(
  execute: AutonomousSourcingOutcomeMetricsQueryExecutor,
  createError: TriageErrorFactory,
): AutonomousSourcingOutcomeMetricsPort {
  return Object.freeze({
    async loadAutonomousSourcingOutcomeMetrics(
      actor: AutonomousSourcingActor,
      query: AutonomousSourcingOutcomeMetricsQuery,
    ): Promise<LoadAutonomousSourcingOutcomeMetricsPortResult> {
      try {
        const memberId = normalizeUuidInput(actor.actorMemberId);
        const authUserId = normalizeUuidInput(actor.actorAuthUserId);
        const roleId =
          query.roleId === null ? null : normalizeUuidInput(query.roleId);
        if (
          memberId === null ||
          authUserId === null ||
          (query.roleId !== null && roleId === null) ||
          !isValidAutonomousSourcingOutcomeMetricsQuery(query)
        ) {
          throw new Error();
        }
        const asked: AutonomousSourcingOutcomeMetricsQuery = Object.freeze({
          ...query,
          roleId,
        });
        const rows = await execute`
          select loaded.outcome,
            loaded.metrics_json as "metricsJson"
          from private.load_autonomous_sourcing_outcome_metrics(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid, ${asked.asOf.toISOString()}::pg_catalog.timestamptz,
            ${asked.windowDays}::pg_catalog.int4) as loaded
        `;
        const row = readSingleRow(rows, loadKeys);
        if (
          row.outcome === "actor_forbidden" ||
          row.outcome === "invalid_request" ||
          row.outcome === "role_not_found"
        ) {
          if (row.metricsJson !== null) throw new Error();
          return Object.freeze({ outcome: row.outcome });
        }
        if (row.outcome !== "loaded") throw new Error();
        return Object.freeze({
          outcome: "loaded" as const,
          view: readView(row.metricsJson, asked),
        });
      } catch {
        throw createError();
      }
    },
  });
}
