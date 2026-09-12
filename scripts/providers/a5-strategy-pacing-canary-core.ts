import { createHash } from "node:crypto";

import {
  buildStrategyPoolProbeRequest,
  checkStrategyIndexedValues,
  compileStrategyCrustdataFilters,
  compileStrategyCrustdataRoutes,
  type StrategyAutocompletePort,
  type StrategyIndexedPreflightStore,
  type StrategyPoolProbePort,
} from "@provena/application";
import {
  strategyCrustdataMappingContractIdV3,
  strategyIndexedPreflightPolicyV1,
} from "@provena/contracts";
import { canonicalStrategyJson } from "@provena/domain";

const asOfDateUtc = "2026-09-12";
/** Stop before any further request once reported spend reaches this ceiling. */
const cumulativeMilliCreditCeiling = 300;
const reserveCredits = 200;
const regions = ["New York", "New Jersey", "Connecticut"] as const;
const syntheticUuid = (n: number) =>
  `a5184000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/**
 * The first pair recorded pacing through the adapters as reviewed; the recheck
 * pair repeats it after the adapters stopped reporting an open rate window's
 * reset as a cooldown.
 */
export type A5StrategyPacingCanaryCase =
  | "strategy_pacing_region_autocomplete"
  | "strategy_pacing_region_autocomplete_recheck"
  | "strategy_pacing_route_probes"
  | "strategy_pacing_route_probes_recheck";

export const a5StrategyPacingCanaryCases: readonly A5StrategyPacingCanaryCase[] =
  [
    "strategy_pacing_route_probes",
    "strategy_pacing_region_autocomplete",
    "strategy_pacing_route_probes_recheck",
    "strategy_pacing_region_autocomplete_recheck",
  ];

const recheckPurpose = "rate_window_reset_is_not_a_cooldown";

/** Closed numeric rate headers only; no request identifier crosses. */
export type ObservedHttp = Readonly<{
  status: number;
  rateLimitLimit: number | null;
  rateLimitRemaining: number | null;
  rateLimitReset: number | null;
  retryAfter: number | null;
}>;

function numericHeader(headers: Headers, name: string): number | null {
  const raw = headers.get(name);
  if (raw === null || !/^\d{1,9}(?:\.\d{1,6})?$/u.test(raw)) return null;
  return Number(raw);
}

export function observeHttp(status: number, headers: Headers): ObservedHttp {
  return Object.freeze({
    status,
    rateLimitLimit: numericHeader(headers, "x-ratelimit-limit"),
    rateLimitRemaining: numericHeader(headers, "x-ratelimit-remaining"),
    rateLimitReset: numericHeader(headers, "x-ratelimit-reset"),
    retryAfter: numericHeader(headers, "retry-after"),
  });
}

/**
 * The PRO-182 String AI route shape with synthetic literals: three regional
 * routes over the same individual-contributor titles.
 */
function regionalRouteFilters() {
  const titles = {
    field: "current_title",
    kind: "set",
    polarity: "include",
    values: ["Backend Engineer", "Software Engineer"],
  } as const;
  const route = (id: string, region: string) => ({
    children: [
      {
        field: "person_region",
        id: `${id}_region`,
        kind: "set",
        polarity: "include",
        values: [region],
      },
      { ...titles, id: `${id}_titles` },
    ],
    id,
    kind: "all",
  });
  return {
    hardConstraints: [
      {
        field: "current_title",
        id: "exclude_founder",
        kind: "text",
        match: "phrase",
        polarity: "exclude",
        value: "Founder",
      },
    ],
    root: {
      children: [
        route("new_york", "New York"),
        route("new_jersey", "New Jersey"),
        route("connecticut", "Connecticut"),
      ],
      id: "regional_routes",
      kind: "any",
    },
    routes: [
      {
        childId: "new_york",
        intent: "New York engineers",
        kind: "filtered",
        share: 40,
        sort: "profile_updated",
      },
      {
        childId: "new_jersey",
        intent: "New Jersey engineers",
        kind: "filtered",
        share: 30,
        sort: "profile_updated",
      },
      {
        childId: "connecticut",
        intent: "Connecticut engineers",
        kind: "filtered",
        share: 30,
        sort: "role_started",
      },
    ],
    schemaVersion: 3,
  };
}

function checksum(packet: unknown): string {
  return createHash("sha256")
    .update(canonicalStrategyJson(packet))
    .digest("hex");
}

async function routeProbesPlan(
  caseId:
    "strategy_pacing_route_probes" | "strategy_pacing_route_probes_recheck",
) {
  const filters = regionalRouteFilters() as Parameters<
    typeof compileStrategyCrustdataFilters
  >[0]["filters"];
  const compiled = await compileStrategyCrustdataFilters({
    asOfDateUtc,
    filters,
    mappingContractId: strategyCrustdataMappingContractIdV3,
  });
  if (!compiled.ok)
    throw new Error("The reviewed canary Strategy did not compile.");
  const routes = await compileStrategyCrustdataRoutes({
    compiled: compiled.value,
    filters: filters as Parameters<
      typeof compileStrategyCrustdataRoutes
    >[0]["filters"],
  });
  if (!routes.ok || routes.value.length !== 3)
    throw new Error("The reviewed canary routes did not compile.");
  const probes = [];
  for (const route of routes.value) {
    probes.push({
      id: `probe_${route.childId}`,
      request: (
        await buildStrategyPoolProbeRequest({
          ...compiled.value,
          wireFilter: route.wireFilter,
        })
      ).request,
    });
  }
  const packet = {
    apiVersion: "2025-11-01",
    asOfDateUtc,
    probes,
    spacing: "back_to_back",
    ...(caseId === "strategy_pacing_route_probes_recheck"
      ? { purpose: recheckPurpose }
      : {}),
  };
  return Object.freeze({
    ...packet,
    caseId,
    cumulativeMilliCreditCeiling,
    estimatedMaximumMilliCredits: probes.length * 30,
    maximumReturnedProfiles: probes.length,
    requestChecksum: checksum(packet),
    reserveCredits,
  });
}

function regionAutocompletePlan(
  caseId:
    | "strategy_pacing_region_autocomplete"
    | "strategy_pacing_region_autocomplete_recheck",
) {
  const packet = {
    apiVersion: "2025-11-01",
    field: "person_region",
    policy: strategyIndexedPreflightPolicyV1,
    values: regions,
    insideCooldownRecheck: true,
    ...(caseId === "strategy_pacing_region_autocomplete_recheck"
      ? { purpose: recheckPurpose }
      : {}),
  };
  return Object.freeze({
    ...packet,
    caseId,
    cumulativeMilliCreditCeiling: 0,
    estimatedMaximumMilliCredits: 0,
    maximumReturnedProfiles: 0,
    requestChecksum: checksum(packet),
    reserveCredits,
  });
}

/** Fixed, reviewable request packet. Nothing here pages, retries or replaces. */
export async function a5StrategyPacingCanaryPlan(
  caseId: A5StrategyPacingCanaryCase,
) {
  return caseId === "strategy_pacing_route_probes" ||
    caseId === "strategy_pacing_route_probes_recheck"
    ? routeProbesPlan(caseId)
    : regionAutocompletePlan(caseId);
}

export type A5StrategyPacingCanaryDependencies = Readonly<{
  now: () => number;
  sleep: (milliseconds: number) => Promise<void>;
  /** Must durably commit an exclusive, non-reusable attempt before returning. */
  claim: (
    input: Readonly<{
      caseId: string;
      requestChecksum: string;
      sourceSha: string;
    }>,
  ) => Promise<boolean>;
  /** Free account read; returns remaining credits or null when unknown. */
  readCredits: () => Promise<number | null>;
  /** The reviewed adapters, each reporting every HTTP response it receives. */
  createPoolProbe: (
    observe: (http: ObservedHttp) => void,
  ) => Promise<StrategyPoolProbePort>;
  createAutocomplete: (
    observe: (http: ObservedHttp) => void,
  ) => Promise<StrategyAutocompletePort>;
}>;

async function executeRouteProbes(
  dependencies: A5StrategyPacingCanaryDependencies,
  plan: Awaited<ReturnType<typeof routeProbesPlan>>,
) {
  const calls: Record<string, unknown>[] = [];
  let spentMilli = 0;
  let lastHttp: ObservedHttp | null = null;
  const probe = await dependencies.createPoolProbe((http) => {
    lastHttp = http;
  });
  const startedAt = dependencies.now();
  let previousEnd: number | null = null;
  for (const item of plan.probes) {
    if (spentMilli >= cumulativeMilliCreditCeiling) break;
    lastHttp = null;
    const began = dependencies.now();
    const observation = await probe.probe(item.request);
    const ended = dependencies.now();
    calls.push({
      id: item.id,
      endpoint: "search_pool_probe_adapter",
      startedAfterMs: began - startedAt,
      gapAfterPreviousMs: previousEnd === null ? null : began - previousEnd,
      durationMs: ended - began,
      http: lastHttp,
      providerDispatched: observation.providerDispatched,
      providerOutcome: observation.providerOutcome,
      providerErrorCode: observation.providerErrorCode,
      totalCount: observation.totalCount,
      creditsMilli: observation.creditsUsedMilli,
      usageOutcome: observation.usageOutcome,
      adapterRetryAfterMs: observation.retryAfterMs,
    });
    previousEnd = ended;
    spentMilli += observation.creditsUsedMilli ?? 0;
    const status = (lastHttp as ObservedHttp | null)?.status;
    if (status === 401 || status === 403) break;
  }
  return { calls, spentMilli };
}

/**
 * The application preflight over three region literals, with an in-memory
 * gate that mirrors the reviewed admission: 1,334 ms spacing and a cooldown
 * from each settled observation. The provider and every wait are real.
 */
async function executeRegionAutocomplete(
  dependencies: A5StrategyPacingCanaryDependencies,
) {
  const events: Record<string, unknown>[] = [];
  let lastHttp: ObservedHttp | null = null;
  const port = await dependencies.createAutocomplete((http) => {
    lastHttp = http;
  });
  const startedAt = dependencies.now();
  const at = () => dependencies.now() - startedAt;
  const checked = new Map<string, "exact" | "other">();
  const gate = { nextAllowedAt: 0, cooldownUntil: 0 };
  let claim: Readonly<{ token: string; value: string }> | null = null;
  let valueOrdinal = 0;
  const store: StrategyIndexedPreflightStore = {
    admitStrategyIndexedPreflight: async ({ claimToken }) => {
      const now = dependencies.now();
      const remaining = regions.filter((value) => !checked.has(value));
      if (remaining.length === 0) {
        events.push({ kind: "admission", atMs: at(), outcome: "complete" });
        return { outcome: "complete" };
      }
      const busyUntil = Math.max(gate.nextAllowedAt, gate.cooldownUntil);
      if (busyUntil > now) {
        const retryAfterMs = Math.ceil(busyUntil - now);
        events.push({
          kind: "admission",
          atMs: at(),
          outcome: "waiting",
          remainingCount: remaining.length,
          retryAfterMs,
        });
        return {
          outcome: "waiting",
          remainingCount: remaining.length,
          retryAfterMs,
        };
      }
      claim = Object.freeze({ token: claimToken, value: remaining[0]! });
      gate.nextAllowedAt =
        now + strategyIndexedPreflightPolicyV1.spacingMilliseconds;
      events.push({
        kind: "admission",
        atMs: at(),
        outcome: "admitted",
        remainingCount: remaining.length,
      });
      return {
        outcome: "admitted",
        checkId: syntheticUuid(1),
        claimToken,
        field: "person_region",
        requestedValue: remaining[0]!,
        remainingCount: remaining.length,
      };
    },
    settleStrategyIndexedPreflight: async ({ claimToken, observation }) => {
      if (claim === null || claim.token !== claimToken) return "stale";
      checked.set(
        claim.value,
        observation.suggestions.includes(claim.value) ? "exact" : "other",
      );
      if ((observation.retryAfterMs ?? 0) > 0) {
        gate.cooldownUntil = Math.max(
          gate.cooldownUntil,
          dependencies.now() + (observation.retryAfterMs ?? 0),
        );
      }
      claim = null;
      return "recorded";
    },
  };
  const provider: StrategyAutocompletePort = {
    check: async (input) => {
      lastHttp = null;
      const began = at();
      const observation = await port.check(input);
      events.push({
        kind: "autocomplete",
        valueOrdinal: (valueOrdinal += 1),
        atMs: began,
        durationMs: at() - began,
        http: lastHttp,
        outcome: observation.outcome,
        suggestionCount: observation.suggestions.length,
        exactValueSuggested: observation.suggestions.includes(
          input.requestedValue,
        ),
        creditsUsedMilli: observation.creditsUsedMilli,
        adapterRetryAfterMs: observation.retryAfterMs,
      });
      return observation;
    },
  };
  let tokens = 10;
  const response = await checkStrategyIndexedValues(
    {
      actorAuthUserId: syntheticUuid(2),
      actorMemberId: syntheticUuid(3),
      correlationId: syntheticUuid(4),
      roleId: syntheticUuid(5),
      strategyVersionId: syntheticUuid(6),
    },
    {
      newClaimToken: () => syntheticUuid((tokens += 1)),
      now: dependencies.now,
      provider,
      store,
      wait: async (milliseconds) => {
        events.push({ kind: "wait", atMs: at(), milliseconds });
        await dependencies.sleep(milliseconds);
      },
    },
  );
  // One free recheck while the last reported cooldown should still hold shows
  // whether the provider enforces it or only reports its rate window.
  let insideCooldownRecheck: Record<string, unknown> | null = null;
  if (gate.cooldownUntil > dependencies.now()) {
    lastHttp = null;
    const remainingCooldownMs = Math.ceil(
      gate.cooldownUntil - dependencies.now(),
    );
    const observation = await port.check({
      field: "person_region",
      requestedValue: regions[0],
    });
    insideCooldownRecheck = {
      atMs: at(),
      remainingCooldownMs,
      http: lastHttp,
      outcome: observation.outcome,
      suggestionCount: observation.suggestions.length,
      creditsUsedMilli: observation.creditsUsedMilli,
      adapterRetryAfterMs: observation.retryAfterMs,
    };
  }
  return {
    events,
    response,
    insideCooldownRecheck,
    exactValues: [...checked.values()].filter((status) => status === "exact")
      .length,
    elapsedMs: at(),
  };
}

/**
 * A manual canary is not business intent. Output is an aggregate allowlist:
 * no person identifier, profile field, suggestion text, request id or
 * credential crosses.
 */
export async function executeA5StrategyPacingCanary(
  command: Readonly<{
    caseId: A5StrategyPacingCanaryCase;
    authorizedRequestChecksum: string;
    expectedSourceSha: string;
    sourceSha: string;
  }>,
  dependencies: A5StrategyPacingCanaryDependencies,
) {
  const plan = await a5StrategyPacingCanaryPlan(command.caseId);
  const base = {
    schemaVersion: 1,
    observedAt: new Date(dependencies.now()).toISOString(),
    caseId: plan.caseId,
    sourceSha: command.sourceSha,
    requestChecksum: plan.requestChecksum,
    apiVersion: plan.apiVersion,
  } as const;
  if (
    !/^[0-9a-f]{40}$/u.test(command.sourceSha) ||
    command.expectedSourceSha !== command.sourceSha ||
    command.authorizedRequestChecksum !== plan.requestChecksum
  )
    return { ...base, outcome: "authorization_mismatch" } as const;
  if (
    !(await dependencies.claim({
      caseId: plan.caseId,
      requestChecksum: plan.requestChecksum,
      sourceSha: command.sourceSha,
    }))
  )
    return { ...base, outcome: "attempt_already_retained" } as const;
  const accountCreditsBefore = await dependencies.readCredits();
  if (accountCreditsBefore === null || accountCreditsBefore < reserveCredits)
    return {
      ...base,
      outcome: "reserve_protected",
      accountCreditsBefore,
    } as const;
  const observed =
    "probes" in plan
      ? await executeRouteProbes(dependencies, plan)
      : await executeRegionAutocomplete(dependencies);
  const accountCreditsAfter = await dependencies.readCredits();
  return {
    ...base,
    outcome: "operator_review_required",
    accountCreditsBefore,
    accountCreditsAfter,
    ...observed,
  } as const;
}
