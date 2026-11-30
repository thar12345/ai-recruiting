import type {
  OutcomeCompanyOutcomes,
  OutcomeCompanyOutcomesMemberResult,
  OutcomeCompanyOutcomesPortResult,
  OutcomeCompanyOutcomesQuery,
  OutcomeFunnel,
  OutcomeFunnelGroup,
  OutcomeFunnelGroupKey,
  OutcomeFunnelMemberResult,
  OutcomeFunnelPortResult,
  OutcomeFunnelQuery,
  OutcomeNamedShare,
  OutcomeReasonCount,
  OutcomeRejectReasons,
  OutcomeRejectReasonsMemberResult,
  OutcomeRejectReasonsPortResult,
  OutcomeRejectReasonsQuery,
  OutcomeSaidVersusDid,
  OutcomeSaidVersusDidMemberResult,
  OutcomeSaidVersusDidPortResult,
  OutcomeSaidVersusDidQuery,
  OutcomeStatsHeader,
  OutcomeStatsMemberPort,
  OutcomeStatsWorkerPort,
  RecordTalentRoleKindsPortResult,
  TalentIntelligenceActor,
  TalentRoleKindInput,
  TalentRoleKindInputsPortResult,
  TalentRoleKindWrite,
} from "@provena/application";
import {
  careerSeniorityValues,
  isOutcomeReasonCode,
  isTalentFunctionKey,
  isValidRoleBrainSeniorityBand,
  outcomeClientPassReasonLists,
  outcomeCompanyQuestionMaximum,
  outcomeEmployerKeys,
  outcomeFunnelGroupMaximum,
  outcomeFunnelGroupings,
  outcomeFunnelSteps,
  outcomeFunnelThisClientOnlyGroupings,
  outcomeReasonTopMaximum,
  outcomeRejectReasonLists,
  outcomeSaidVersusDidGroups,
  outcomeSaidVersusDidSteps,
  outcomeSourceGroupKeys,
  outcomeStatsKindBases,
  outcomeStatsScopes,
  outcomeStepRateBasisPoints,
  roleBrainSeniorityLevelRank,
  roleBrainSeniorityLevels,
  talentRoleKindPageMaximum,
  type OutcomeFunnelGrouping,
  type OutcomeFunnelStep,
  type OutcomeFunnelStepCounts,
  type OutcomeStatsScope,
  type RoleBrainSeniorityLevel,
  type TalentFunctionKey,
} from "@provena/domain";

import {
  isRecord,
  normalizeUuidInput,
  readInteger,
  readMember,
  readNull,
  readNullableInteger,
  readNullableString,
  readRecord,
  readSingleRow,
  readString,
  readTimestampText,
  readUuid,
} from "../triage-repository-values.ts";

export type OutcomeStatsQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

/*
 * Every answer is read with exact keys and closed vocabularies, and the arithmetic of a figure must be the
 * database's own: each rate must equal the domain's rate of the counts beside it, so a database revision
 * this adapter was not written for, or a figure that is not what it claims, is refused instead of passed
 * on. An extra key anywhere, a person id or a name included, is a key the readers do not know and refuses
 * the answer. Nothing here logs or echoes a row.
 */

function fail(): never {
  throw new Error("Invalid outcome stats database result.");
}

const loadKeys = ["outcome", "statsJson"] as const;
const headerKeys = [
  "roleId",
  "scope",
  "kindBasis",
  "functionKey",
  "seniorityMin",
  "seniorityMax",
  "windowMonths",
  "windowStart",
  "asOf",
  "minimumSample",
  "policyVersion",
] as const;
const stepKeys = ["step", "reached", "continued", "rateBasisPoints"] as const;
const funnelKeys = [
  "header",
  "unitCount",
  "totals",
  "grouping",
  "groups",
  "hiddenGroupCount",
] as const;
const groupKeys = ["key", "steps"] as const;
const companiesKeys = ["header", "companies"] as const;
const companyKeys = ["marketCompanyId", "steps"] as const;
const reasonsKeys = ["header", "cplRejections", "clientPasses"] as const;
const cplSideKeys = ["rejectedCount", "reasons", "hiddenReasonCount"] as const;
const passSideKeys = ["passedCount", "reasons", "hiddenReasonCount"] as const;
const reasonKeys = ["reasonList", "code", "count", "shareBasisPoints"] as const;
const saidKeys = [
  "header",
  "groups",
  "namedShareOfCplApproved",
  "namedShareOfClientApproved",
] as const;
const saidGroupKeys = ["group", "steps"] as const;
const shareKeys = ["named", "total", "shareBasisPoints"] as const;
const kindsLoadKeys = ["outcome", "rolesJson"] as const;
const kindInputKeys = [
  "roleId",
  "roleTitle",
  "functionCorrection",
  "seniorityBand",
] as const;
const recordKeys = [
  "outcome",
  "recordedCount",
  "removedCount",
  "unchangedCount",
  "missingCount",
] as const;

const maximumSignalKindCharacters = 200;
/** A target company name is at most 300 characters after trimming; the stored text may hold padding. */
const maximumTargetNameCharacters = 1000;
const maximumGroupsPerAnswer = outcomeFunnelGroupMaximum;
const maximumPolicyMonths = 120;
const maximumMinimumSample = 10_000;
const maximumInt4 = 2_147_483_647;

function readLevel(value: unknown): RoleBrainSeniorityLevel {
  return readMember(value, roleBrainSeniorityLevels);
}

function readNullableLevel(value: unknown): RoleBrainSeniorityLevel | null {
  return value === null ? null : readLevel(value);
}

function readNullableFunctionKey(value: unknown): TalentFunctionKey | null {
  if (value === null) return null;
  if (!isTalentFunctionKey(value)) fail();
  return value;
}

function readHeader(
  value: unknown,
  expected: Readonly<{ roleId: string; scope: OutcomeStatsScope }>,
): OutcomeStatsHeader {
  const record = readRecord(value, headerKeys);
  const roleId = readUuid(record.roleId);
  const scope = readMember(record.scope, outcomeStatsScopes);
  const kindBasis = readMember(record.kindBasis, outcomeStatsKindBases);
  const functionKey = readNullableFunctionKey(record.functionKey);
  const seniorityMin = readNullableLevel(record.seniorityMin);
  const seniorityMax = readNullableLevel(record.seniorityMax);
  if (roleId !== expected.roleId || scope !== expected.scope) fail();
  if (kindBasis === "role_kind") {
    if (
      functionKey === null ||
      functionKey === "other" ||
      seniorityMin === null ||
      seniorityMax === null ||
      roleBrainSeniorityLevelRank(seniorityMin) >
        roleBrainSeniorityLevelRank(seniorityMax)
    ) {
      fail();
    }
  } else if (
    scope === "pooled" ||
    functionKey !== null ||
    seniorityMin !== null ||
    seniorityMax !== null
  ) {
    // Only a Role with a kind has a pooled answer, and a Role with none names no kind.
    fail();
  }
  const windowStart = new Date(readTimestampText(record.windowStart));
  const asOf = new Date(readTimestampText(record.asOf));
  if (windowStart.getTime() >= asOf.getTime()) fail();
  return Object.freeze({
    asOf,
    functionKey,
    kindBasis,
    minimumSample: readInteger(record.minimumSample, 10, maximumMinimumSample),
    policyVersion: readInteger(record.policyVersion, 1, maximumInt4),
    roleId,
    scope,
    seniorityMax,
    seniorityMin,
    windowMonths: readInteger(record.windowMonths, 1, maximumPolicyMonths),
    windowStart,
  });
}

/** The nine steps in order, every rate the domain's rate of the counts beside it. */
function readSteps(
  value: unknown,
  minimumSample: number,
  unitCount: number | null,
): readonly OutcomeFunnelStepCounts[] {
  if (!Array.isArray(value) || value.length !== outcomeFunnelSteps.length) {
    fail();
  }
  const steps: OutcomeFunnelStepCounts[] = [];
  outcomeFunnelSteps.forEach((expectedStep, index) => {
    const record = readRecord(value[index], stepKeys);
    const step = readMember(record.step, [expectedStep] as const);
    const reached = readInteger(record.reached, 0, unitCount ?? undefined);
    if (index === 0) {
      readNull(record.continued);
      readNull(record.rateBasisPoints);
      steps.push(
        Object.freeze({
          continued: null,
          rateBasisPoints: null,
          reached,
          step,
        }),
      );
      return;
    }
    const previousReached = steps[index - 1]!.reached;
    const continued = readInteger(
      record.continued,
      0,
      Math.min(reached, previousReached),
    );
    const rateBasisPoints = readNullableInteger(
      record.rateBasisPoints,
      0,
      10_000,
    );
    if (
      rateBasisPoints !==
      outcomeStepRateBasisPoints(continued, previousReached, minimumSample)
    ) {
      fail();
    }
    steps.push(Object.freeze({ continued, rateBasisPoints, reached, step }));
  });
  return Object.freeze(steps);
}

function readEmployerBackgroundLevel(value: unknown): string | null {
  return value === null ? null : readMember(value, careerSeniorityValues);
}

function readGroupKey(
  value: unknown,
  grouping: OutcomeFunnelGrouping,
): OutcomeFunnelGroupKey {
  switch (grouping) {
    case "employer": {
      const record = readRecord(value, ["employer", "marketCompanyId"]);
      const employer = readMember(record.employer, outcomeEmployerKeys);
      if (employer === "tracked") {
        return Object.freeze({
          employer,
          marketCompanyId: readUuid(record.marketCompanyId),
        });
      }
      readNull(record.marketCompanyId);
      return Object.freeze({ employer, marketCompanyId: null });
    }
    case "employer_background": {
      const record = readRecord(value, [
        "functionKey",
        "seniorityMin",
        "seniorityMax",
      ]);
      const functionKey = readNullableFunctionKey(record.functionKey);
      const seniorityMin = readEmployerBackgroundLevel(record.seniorityMin);
      const seniorityMax = readEmployerBackgroundLevel(record.seniorityMax);
      if (
        (functionKey === null) !== (seniorityMin === null) ||
        (seniorityMin === null) !== (seniorityMax === null)
      ) {
        fail();
      }
      return Object.freeze({ functionKey, seniorityMax, seniorityMin });
    }
    case "source_group": {
      const record = readRecord(value, ["sourceGroup"]);
      return Object.freeze({
        sourceGroup: readMember(record.sourceGroup, outcomeSourceGroupKeys),
      });
    }
    case "market_signal": {
      const record = readRecord(value, ["signalKind"]);
      const signalKind = readString(record.signalKind);
      if (
        signalKind === "" ||
        [...signalKind].length > maximumSignalKindCharacters
      ) {
        fail();
      }
      return Object.freeze({ signalKind });
    }
    case "target_company": {
      const record = readRecord(value, ["targetName"]);
      const targetName = readNullableString(record.targetName);
      if (
        targetName !== null &&
        (targetName === "" ||
          [...targetName].length > maximumTargetNameCharacters)
      ) {
        fail();
      }
      return Object.freeze({ targetName });
    }
    case "role": {
      const record = readRecord(value, ["roleId"]);
      return Object.freeze({ roleId: readUuid(record.roleId) });
    }
    case "none":
      return fail();
  }
}

function readFunnel(
  value: unknown,
  expected: Readonly<{
    roleId: string;
    scope: OutcomeStatsScope;
    grouping: OutcomeFunnelGrouping;
  }>,
): OutcomeFunnel {
  const record = readRecord(value, funnelKeys);
  const header = readHeader(record.header, expected);
  const grouping = readMember(record.grouping, outcomeFunnelGroupings);
  if (grouping !== expected.grouping) fail();
  if (
    expected.scope === "pooled" &&
    (outcomeFunnelThisClientOnlyGroupings as readonly string[]).includes(
      grouping,
    )
  ) {
    fail();
  }
  const unitCount = readInteger(record.unitCount, 0);
  const totals = readSteps(record.totals, header.minimumSample, unitCount);
  const rawGroups = record.groups;
  if (!Array.isArray(rawGroups) || rawGroups.length > maximumGroupsPerAnswer) {
    fail();
  }
  const hiddenGroupCount = readInteger(record.hiddenGroupCount, 0);
  if (
    grouping === "none" &&
    (rawGroups.length !== 0 || hiddenGroupCount !== 0)
  ) {
    fail();
  }
  if (hiddenGroupCount > 0 && rawGroups.length !== maximumGroupsPerAnswer) {
    fail();
  }
  const seen = new Set<string>();
  let previousReviewed = Number.MAX_SAFE_INTEGER;
  const groups: OutcomeFunnelGroup[] = rawGroups.map((entry) => {
    const group = readRecord(entry, groupKeys);
    const key = readGroupKey(group.key, grouping);
    const identity = JSON.stringify(key);
    if (seen.has(identity)) fail();
    seen.add(identity);
    const steps = readSteps(group.steps, header.minimumSample, unitCount);
    const reviewed = steps[0]!.reached;
    // Most people reviewed first.
    if (reviewed > previousReviewed) fail();
    previousReviewed = reviewed;
    return Object.freeze({ key, steps });
  });
  return Object.freeze({
    groups: Object.freeze(groups),
    grouping,
    header,
    hiddenGroupCount,
    totals,
    unitCount,
  });
}

function readCompanyOutcomes(
  value: unknown,
  expected: Readonly<{
    roleId: string;
    scope: OutcomeStatsScope;
    marketCompanyIds: readonly string[];
  }>,
): OutcomeCompanyOutcomes {
  const record = readRecord(value, companiesKeys);
  const header = readHeader(record.header, expected);
  const rows = record.companies;
  if (
    !Array.isArray(rows) ||
    rows.length !== expected.marketCompanyIds.length
  ) {
    fail();
  }
  return Object.freeze({
    companies: Object.freeze(
      rows.map((entry, index) => {
        const company = readRecord(entry, companyKeys);
        const marketCompanyId = readUuid(company.marketCompanyId);
        // The companies come back in the order they were asked.
        if (marketCompanyId !== expected.marketCompanyIds[index]) fail();
        return Object.freeze({
          marketCompanyId,
          steps: readSteps(company.steps, header.minimumSample, null),
        });
      }),
    ),
    header,
  });
}

function readReasonSide(
  value: unknown,
  keys: readonly string[],
  totalKey: string,
  lists: readonly string[],
  minimumSample: number,
): {
  total: number;
  reasons: readonly OutcomeReasonCount[];
  hiddenReasonCount: number;
} {
  const record = readRecord(value, keys);
  const total = readInteger(record[totalKey], 0);
  const rows = record.reasons;
  if (!Array.isArray(rows) || rows.length > outcomeReasonTopMaximum) fail();
  const hiddenReasonCount = readInteger(record.hiddenReasonCount, 0);
  if (hiddenReasonCount > 0 && rows.length !== outcomeReasonTopMaximum) fail();
  const seen = new Set<string>();
  let previousCount = Number.MAX_SAFE_INTEGER;
  const reasons = rows.map((entry) => {
    const reason = readRecord(entry, reasonKeys);
    const reasonList = readMember(reason.reasonList, lists);
    const code = readString(reason.code);
    if (!isOutcomeReasonCode(code)) fail();
    const count = readInteger(reason.count, 1, total);
    const shareBasisPoints = readNullableInteger(
      reason.shareBasisPoints,
      0,
      10_000,
    );
    if (
      shareBasisPoints !==
      outcomeStepRateBasisPoints(count, total, minimumSample)
    ) {
      fail();
    }
    // Most common first, and a reason once.
    if (count > previousCount || seen.has(`${reasonList}:${code}`)) fail();
    previousCount = count;
    seen.add(`${reasonList}:${code}`);
    return Object.freeze({ code, count, reasonList, shareBasisPoints });
  });
  return { hiddenReasonCount, reasons: Object.freeze(reasons), total };
}

function readRejectReasons(
  value: unknown,
  expected: Readonly<{ roleId: string; scope: OutcomeStatsScope }>,
): OutcomeRejectReasons {
  const record = readRecord(value, reasonsKeys);
  const header = readHeader(record.header, expected);
  const cpl = readReasonSide(
    record.cplRejections,
    cplSideKeys,
    "rejectedCount",
    outcomeRejectReasonLists,
    header.minimumSample,
  );
  const pass = readReasonSide(
    record.clientPasses,
    passSideKeys,
    "passedCount",
    outcomeClientPassReasonLists,
    header.minimumSample,
  );
  return Object.freeze({
    clientPasses: Object.freeze({
      hiddenReasonCount: pass.hiddenReasonCount,
      passedCount: pass.total,
      reasons: pass.reasons,
    }),
    cplRejections: Object.freeze({
      hiddenReasonCount: cpl.hiddenReasonCount,
      reasons: cpl.reasons,
      rejectedCount: cpl.total,
    }),
    header,
  });
}

function readNamedShare(
  value: unknown,
  minimumSample: number,
): OutcomeNamedShare {
  const record = readRecord(value, shareKeys);
  const total = readInteger(record.total, 0);
  const named = readInteger(record.named, 0, total);
  const shareBasisPoints = readNullableInteger(
    record.shareBasisPoints,
    0,
    10_000,
  );
  if (
    shareBasisPoints !== outcomeStepRateBasisPoints(named, total, minimumSample)
  ) {
    fail();
  }
  return Object.freeze({ named, shareBasisPoints, total });
}

/**
 * The four steps a group of said versus did shows. Their previous steps in the funnel are not all among
 * them, so a rate is checked where its previous step is present and held to a share where it is not.
 */
function readSaidSteps(
  value: unknown,
  minimumSample: number,
): readonly OutcomeFunnelStepCounts[] {
  if (
    !Array.isArray(value) ||
    value.length !== outcomeSaidVersusDidSteps.length
  ) {
    fail();
  }
  const steps: OutcomeFunnelStepCounts[] = [];
  const funnelIndex = (step: OutcomeFunnelStep) =>
    outcomeFunnelSteps.indexOf(step);
  outcomeSaidVersusDidSteps.forEach((expectedStep, index) => {
    const record = readRecord(value[index], stepKeys);
    const step = readMember(record.step, [expectedStep] as const);
    const reached = readInteger(record.reached, 0);
    if (funnelIndex(step) === 0) {
      readNull(record.continued);
      readNull(record.rateBasisPoints);
      steps.push(
        Object.freeze({
          continued: null,
          rateBasisPoints: null,
          reached,
          step,
        }),
      );
      return;
    }
    const previous = steps[index - 1];
    const previousIsTheFunnelsPrevious =
      previous !== undefined &&
      funnelIndex(previous.step) === funnelIndex(step) - 1;
    const continued = readInteger(
      record.continued,
      0,
      previousIsTheFunnelsPrevious
        ? Math.min(reached, previous.reached)
        : reached,
    );
    const rateBasisPoints = readNullableInteger(
      record.rateBasisPoints,
      0,
      10_000,
    );
    if (previousIsTheFunnelsPrevious) {
      if (
        rateBasisPoints !==
        outcomeStepRateBasisPoints(continued, previous.reached, minimumSample)
      ) {
        fail();
      }
    } else if (rateBasisPoints === 0 && continued !== 0) {
      fail();
    }
    steps.push(Object.freeze({ continued, rateBasisPoints, reached, step }));
  });
  return Object.freeze(steps);
}

function readSaidVersusDid(
  value: unknown,
  expected: Readonly<{ roleId: string }>,
): OutcomeSaidVersusDid {
  const record = readRecord(value, saidKeys);
  const header = readHeader(record.header, {
    roleId: expected.roleId,
    scope: "this_client",
  });
  const rows = record.groups;
  if (
    !Array.isArray(rows) ||
    rows.length !== outcomeSaidVersusDidGroups.length
  ) {
    fail();
  }
  return Object.freeze({
    groups: Object.freeze(
      outcomeSaidVersusDidGroups.map((expectedGroup, index) => {
        const group = readRecord(rows[index], saidGroupKeys);
        return Object.freeze({
          group: readMember(group.group, [expectedGroup] as const),
          steps: readSaidSteps(group.steps, header.minimumSample),
        });
      }),
    ),
    header,
    namedShareOfClientApproved: readNamedShare(
      record.namedShareOfClientApproved,
      header.minimumSample,
    ),
    namedShareOfCplApproved: readNamedShare(
      record.namedShareOfCplApproved,
      header.minimumSample,
    ),
  });
}

function readKindInputs(
  value: unknown,
  afterRoleId: string | null,
  limit: number,
): readonly TalentRoleKindInput[] {
  if (!Array.isArray(value) || value.length > limit) fail();
  let previous = afterRoleId;
  return Object.freeze(
    value.map((entry) => {
      const record = readRecord(entry, kindInputKeys);
      const roleId = readUuid(record.roleId);
      // By key, after the cursor, each Role once.
      if (previous !== null && roleId <= previous) fail();
      previous = roleId;
      const roleTitle = readString(record.roleTitle);
      // The table only refuses a title of nothing but spaces.
      if (roleTitle === "" || /^ +$/u.test(roleTitle)) fail();
      const band = record.seniorityBand;
      if (band !== null && !isValidRoleBrainSeniorityBand(band)) fail();
      return Object.freeze({
        functionCorrection: readNullableFunctionKey(record.functionCorrection),
        roleId,
        roleTitle,
        seniorityBand: band === null ? null : Object.freeze({ ...band }),
      });
    }),
  );
}

function kindWriteJson(write: TalentRoleKindWrite): unknown {
  const roleId = normalizeUuidInput(write.roleId);
  if (roleId === null || !isRecord(write)) throw new Error();
  if (write.kind === null) return { kind: null, roleId };
  const kind = write.kind;
  if (
    !isTalentFunctionKey(kind.functionKey) ||
    !(roleBrainSeniorityLevels as readonly string[]).includes(
      kind.seniorityMin,
    ) ||
    !(roleBrainSeniorityLevels as readonly string[]).includes(
      kind.seniorityMax,
    ) ||
    roleBrainSeniorityLevelRank(kind.seniorityMin) >
      roleBrainSeniorityLevelRank(kind.seniorityMax)
  ) {
    throw new Error();
  }
  return {
    kind: {
      functionKey: kind.functionKey,
      seniorityMax: kind.seniorityMax,
      seniorityMin: kind.seniorityMin,
    },
    roleId,
  };
}

function readRecorded(
  value: unknown,
  requested: number,
): RecordTalentRoleKindsPortResult {
  const row = readSingleRow(value, recordKeys);
  if (row.outcome === "invalid_request") {
    readNull(row.recordedCount);
    readNull(row.removedCount);
    readNull(row.unchangedCount);
    readNull(row.missingCount);
    return Object.freeze({ outcome: "invalid_request" as const });
  }
  if (row.outcome !== "recorded") fail();
  const recordedCount = readInteger(row.recordedCount, 0, requested);
  const removedCount = readInteger(row.removedCount, 0, requested);
  const unchangedCount = readInteger(row.unchangedCount, 0, requested);
  const missingCount = readInteger(row.missingCount, 0, requested);
  // Every Role of the page is exactly one of the four.
  if (
    recordedCount + removedCount + unchangedCount + missingCount !==
    requested
  ) {
    fail();
  }
  return Object.freeze({
    missingCount,
    outcome: "recorded" as const,
    recordedCount,
    removedCount,
    unchangedCount,
  });
}

type Refusal = "pooled_unavailable" | "invalid_request" | "role_not_found";

/** A refusal carries no figures; a load carries a document. */
function readLoad<Document, Result>(
  row: Readonly<Record<string, unknown>>,
  refusals: readonly (Refusal | "actor_forbidden")[],
  read: (document: unknown) => Document,
  loaded: (document: Document) => Result,
): Result | Readonly<{ outcome: Refusal | "actor_forbidden" }> {
  if (row.outcome === "loaded") return loaded(read(row.statsJson));
  const outcome = readMember(row.outcome, refusals);
  readNull(row.statsJson);
  return Object.freeze({ outcome });
}

const workerRefusals = [
  "pooled_unavailable",
  "invalid_request",
  "role_not_found",
] as const;
const memberRefusals = [...workerRefusals, "actor_forbidden"] as const;
const saidRefusals = ["invalid_request", "role_not_found"] as const;
const saidMemberRefusals = [...saidRefusals, "actor_forbidden"] as const;

function memberIds(actor: TalentIntelligenceActor) {
  const memberId = normalizeUuidInput(actor.actorMemberId);
  const authUserId = normalizeUuidInput(actor.actorAuthUserId);
  if (memberId === null || authUserId === null) throw new Error();
  return { authUserId, memberId };
}

function funnelRequest(query: OutcomeFunnelQuery) {
  const roleId = normalizeUuidInput(query.roleId);
  const scope = readMember(query.scope, outcomeStatsScopes);
  const grouping = readMember(query.grouping, outcomeFunnelGroupings);
  if (
    roleId === null ||
    (scope === "pooled" &&
      (outcomeFunnelThisClientOnlyGroupings as readonly string[]).includes(
        grouping,
      ))
  ) {
    throw new Error();
  }
  return { grouping, roleId, scope };
}

function companiesRequest(query: OutcomeCompanyOutcomesQuery) {
  const roleId = normalizeUuidInput(query.roleId);
  const scope = readMember(query.scope, outcomeStatsScopes);
  const ids = query.marketCompanyIds.map((id) => normalizeUuidInput(id));
  if (
    roleId === null ||
    ids.length < 1 ||
    ids.length > outcomeCompanyQuestionMaximum ||
    ids.some((id) => id === null) ||
    new Set(ids).size !== ids.length
  ) {
    throw new Error();
  }
  return { ids: ids as string[], roleId, scope };
}

export function createOutcomeStatsRepository(
  execute: OutcomeStatsQueryExecutor,
  createError: () => Error,
): OutcomeStatsWorkerPort & OutcomeStatsMemberPort {
  const run = async <T>(operation: () => Promise<T>): Promise<T> => {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  };

  return Object.freeze({
    loadOutcomeFunnelForRole: (query: OutcomeFunnelQuery) =>
      run(async (): Promise<OutcomeFunnelPortResult> => {
        const request = funnelRequest(query);
        const rows = await execute`
          select answer.outcome, answer.stats_json as "statsJson"
          from private.load_outcome_funnel_for_role(
            ${request.roleId}::pg_catalog.uuid, ${request.scope}::pg_catalog.text,
            ${request.grouping}::pg_catalog.text) as answer
        `;
        return readLoad(
          readSingleRow(rows, loadKeys),
          workerRefusals,
          (document) => readFunnel(document, request),
          (funnel) => Object.freeze({ funnel, outcome: "loaded" as const }),
        ) as OutcomeFunnelPortResult;
      }),

    loadOutcomeFunnelForRoleForMember: (
      actor: TalentIntelligenceActor,
      query: OutcomeFunnelQuery,
    ) =>
      run(async (): Promise<OutcomeFunnelMemberResult> => {
        const { authUserId, memberId } = memberIds(actor);
        const request = funnelRequest(query);
        const rows = await execute`
          select answer.outcome, answer.stats_json as "statsJson"
          from private.load_outcome_funnel_for_role_for_member(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${request.roleId}::pg_catalog.uuid, ${request.scope}::pg_catalog.text,
            ${request.grouping}::pg_catalog.text) as answer
        `;
        return readLoad(
          readSingleRow(rows, loadKeys),
          memberRefusals,
          (document) => readFunnel(document, request),
          (funnel) => Object.freeze({ funnel, outcome: "loaded" as const }),
        ) as OutcomeFunnelMemberResult;
      }),

    loadCompanyOutcomesForRole: (query: OutcomeCompanyOutcomesQuery) =>
      run(async (): Promise<OutcomeCompanyOutcomesPortResult> => {
        const request = companiesRequest(query);
        const rows = await execute`
          select answer.outcome, answer.stats_json as "statsJson"
          from private.load_company_outcomes_for_role(
            ${request.roleId}::pg_catalog.uuid, ${request.scope}::pg_catalog.text,
            ${request.ids}::pg_catalog.uuid[]) as answer
        `;
        return readLoad(
          readSingleRow(rows, loadKeys),
          workerRefusals,
          (document) =>
            readCompanyOutcomes(document, {
              marketCompanyIds: request.ids,
              roleId: request.roleId,
              scope: request.scope,
            }),
          (companyOutcomes) =>
            Object.freeze({ companyOutcomes, outcome: "loaded" as const }),
        ) as OutcomeCompanyOutcomesPortResult;
      }),

    loadCompanyOutcomesForRoleForMember: (
      actor: TalentIntelligenceActor,
      query: OutcomeCompanyOutcomesQuery,
    ) =>
      run(async (): Promise<OutcomeCompanyOutcomesMemberResult> => {
        const { authUserId, memberId } = memberIds(actor);
        const request = companiesRequest(query);
        const rows = await execute`
          select answer.outcome, answer.stats_json as "statsJson"
          from private.load_company_outcomes_for_role_for_member(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${request.roleId}::pg_catalog.uuid, ${request.scope}::pg_catalog.text,
            ${request.ids}::pg_catalog.uuid[]) as answer
        `;
        return readLoad(
          readSingleRow(rows, loadKeys),
          memberRefusals,
          (document) =>
            readCompanyOutcomes(document, {
              marketCompanyIds: request.ids,
              roleId: request.roleId,
              scope: request.scope,
            }),
          (companyOutcomes) =>
            Object.freeze({ companyOutcomes, outcome: "loaded" as const }),
        ) as OutcomeCompanyOutcomesMemberResult;
      }),

    loadRejectReasonsForRole: (query: OutcomeRejectReasonsQuery) =>
      run(async (): Promise<OutcomeRejectReasonsPortResult> => {
        const roleId = normalizeUuidInput(query.roleId);
        const scope = readMember(query.scope, outcomeStatsScopes);
        if (roleId === null) throw new Error();
        const rows = await execute`
          select answer.outcome, answer.stats_json as "statsJson"
          from private.load_reject_reasons_for_role(
            ${roleId}::pg_catalog.uuid, ${scope}::pg_catalog.text) as answer
        `;
        return readLoad(
          readSingleRow(rows, loadKeys),
          workerRefusals,
          (document) => readRejectReasons(document, { roleId, scope }),
          (rejectReasons) =>
            Object.freeze({ outcome: "loaded" as const, rejectReasons }),
        ) as OutcomeRejectReasonsPortResult;
      }),

    loadRejectReasonsForRoleForMember: (
      actor: TalentIntelligenceActor,
      query: OutcomeRejectReasonsQuery,
    ) =>
      run(async (): Promise<OutcomeRejectReasonsMemberResult> => {
        const { authUserId, memberId } = memberIds(actor);
        const roleId = normalizeUuidInput(query.roleId);
        const scope = readMember(query.scope, outcomeStatsScopes);
        if (roleId === null) throw new Error();
        const rows = await execute`
          select answer.outcome, answer.stats_json as "statsJson"
          from private.load_reject_reasons_for_role_for_member(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid, ${scope}::pg_catalog.text) as answer
        `;
        return readLoad(
          readSingleRow(rows, loadKeys),
          memberRefusals,
          (document) => readRejectReasons(document, { roleId, scope }),
          (rejectReasons) =>
            Object.freeze({ outcome: "loaded" as const, rejectReasons }),
        ) as OutcomeRejectReasonsMemberResult;
      }),

    loadClientSaidVersusDid: (query: OutcomeSaidVersusDidQuery) =>
      run(async (): Promise<OutcomeSaidVersusDidPortResult> => {
        const roleId = normalizeUuidInput(query.roleId);
        if (roleId === null) throw new Error();
        const rows = await execute`
          select answer.outcome, answer.stats_json as "statsJson"
          from private.load_client_said_versus_did(
            ${roleId}::pg_catalog.uuid) as answer
        `;
        return readLoad(
          readSingleRow(rows, loadKeys),
          saidRefusals,
          (document) => readSaidVersusDid(document, { roleId }),
          (saidVersusDid) =>
            Object.freeze({ outcome: "loaded" as const, saidVersusDid }),
        ) as OutcomeSaidVersusDidPortResult;
      }),

    loadClientSaidVersusDidForMember: (
      actor: TalentIntelligenceActor,
      query: OutcomeSaidVersusDidQuery,
    ) =>
      run(async (): Promise<OutcomeSaidVersusDidMemberResult> => {
        const { authUserId, memberId } = memberIds(actor);
        const roleId = normalizeUuidInput(query.roleId);
        if (roleId === null) throw new Error();
        const rows = await execute`
          select answer.outcome, answer.stats_json as "statsJson"
          from private.load_client_said_versus_did_for_member(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid) as answer
        `;
        return readLoad(
          readSingleRow(rows, loadKeys),
          saidMemberRefusals,
          (document) => readSaidVersusDid(document, { roleId }),
          (saidVersusDid) =>
            Object.freeze({ outcome: "loaded" as const, saidVersusDid }),
        ) as OutcomeSaidVersusDidMemberResult;
      }),

    loadTalentRoleKindInputs: (
      query: Readonly<{ afterRoleId: string | null; limit: number }>,
    ) =>
      run(async (): Promise<TalentRoleKindInputsPortResult> => {
        const afterRoleId =
          query.afterRoleId === null
            ? null
            : normalizeUuidInput(query.afterRoleId);
        if (query.afterRoleId !== null && afterRoleId === null) {
          throw new Error();
        }
        const limit = readInteger(query.limit, 1, talentRoleKindPageMaximum);
        const rows = await execute`
          select answer.outcome, answer.roles_json as "rolesJson"
          from private.load_talent_role_kind_inputs(
            ${afterRoleId}::pg_catalog.uuid, ${limit}::pg_catalog.int4) as answer
        `;
        const row = readSingleRow(rows, kindsLoadKeys);
        if (row.outcome === "invalid_request") {
          readNull(row.rolesJson);
          return Object.freeze({ outcome: "invalid_request" as const });
        }
        if (row.outcome !== "loaded") fail();
        return Object.freeze({
          outcome: "loaded" as const,
          roles: readKindInputs(row.rolesJson, afterRoleId, limit),
        });
      }),

    recordTalentRoleKinds: (
      command: Readonly<{ kinds: readonly TalentRoleKindWrite[] }>,
    ) =>
      run(async (): Promise<RecordTalentRoleKindsPortResult> => {
        if (
          command.kinds.length < 1 ||
          command.kinds.length > talentRoleKindPageMaximum
        ) {
          throw new Error();
        }
        const kinds = command.kinds.map(kindWriteJson);
        const ids = new Set(
          kinds.map((kind) => (kind as { roleId: string }).roleId),
        );
        if (ids.size !== kinds.length) throw new Error();
        const rows = await execute`
          select answer.outcome, answer.recorded_count as "recordedCount",
            answer.removed_count as "removedCount",
            answer.unchanged_count as "unchangedCount",
            answer.missing_count as "missingCount"
          from private.record_talent_role_kinds(
            ${JSON.stringify(kinds)}::pg_catalog.jsonb) as answer
        `;
        return readRecorded(rows, kinds.length);
      }),
  });
}
