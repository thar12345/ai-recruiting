import { createHash } from "node:crypto";

import {
  executeEmployerFactsCall,
  type EmployerFactSettlement,
  type EmployerFactsPort,
  type EmployerFactsStore,
} from "@provena/application";
import { employerFactsPolicyV1 } from "@provena/contracts";
import { canonicalStrategyJson } from "@provena/domain";

import type { ObservedHttp } from "./a5-strategy-pacing-canary-core.ts";

export type A5EmployerFactsPacingCanaryCase =
  "employer_facts_enrich_back_to_back";

export const a5EmployerFactsPacingCanaryCases: readonly A5EmployerFactsPacingCanaryCase[] =
  ["employer_facts_enrich_back_to_back"];

const apiVersion = "2025-11-01" as const;
const enrichCalls = 2;
/** Stop before any call whose reserved liability would pass five credits. */
const cumulativeMilliCreditCeiling = 5_000;
const reserveCredits = 200;
/** The fixed Company Enrich spacing admission applies at 15 rpm. */
const enrichSpacingMs = 4_000;

const syntheticCommand = Object.freeze({
  correlationId: "a5205000-0000-4000-8000-000000000002",
  expectedGeneration: 1,
  sourcingRunId: "a5205000-0000-4000-8000-000000000001",
});

function isOk(value: unknown): value is { ok: true; value: unknown } {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { ok?: unknown }).ok === true
  );
}

/**
 * Fixed, reviewable packet: two Company Enrich requests the production adapter
 * would send, back to back. The company identifiers stay in the operator's
 * command and preview; the execution report carries none.
 */
export function a5EmployerFactsPacingCanaryPlan(
  caseId: A5EmployerFactsPacingCanaryCase,
  providerCompanyIds: readonly number[],
  parseEnrich: (input: unknown) => unknown,
) {
  if (
    providerCompanyIds.length !== enrichCalls ||
    new Set(providerCompanyIds).size !== enrichCalls ||
    providerCompanyIds.some((id) => !Number.isSafeInteger(id) || id < 1)
  )
    return null;
  const requests: unknown[] = [];
  for (const providerCompanyId of providerCompanyIds) {
    const parsed = parseEnrich({ providerCompanyId });
    if (!isOk(parsed)) return null;
    requests.push(parsed.value);
  }
  const packet = {
    apiVersion,
    calls: enrichCalls,
    purpose: "employer_facts_enrich_without_false_cooldown",
    requests,
    spacing: "back_to_back",
  } as const;
  return Object.freeze({
    ...packet,
    caseId,
    cumulativeMilliCreditCeiling,
    estimatedMaximumMilliCredits:
      enrichCalls * employerFactsPolicyV1.enrichMilliCreditsPerCall,
    providerCompanyIds: Object.freeze([...providerCompanyIds]),
    requestChecksum: createHash("sha256")
      .update(canonicalStrategyJson(packet))
      .digest("hex"),
    reserveCredits,
  });
}

export type A5EmployerFactsPacingAccountRead = Readonly<{
  credits: number | null;
  http: readonly ObservedHttp[];
}>;

export type A5EmployerFactsPacingCanaryDependencies = Readonly<{
  now: () => number;
  /** Must durably commit an exclusive, non-reusable attempt before returning. */
  claim: (
    input: Readonly<{
      caseId: string;
      requestChecksum: string;
      sourceSha: string;
    }>,
  ) => Promise<boolean>;
  /** Free account reads: remaining credits and each answer's rate headers. */
  readAccount: () => Promise<A5EmployerFactsPacingAccountRead>;
  /** The reviewed employer-facts adapter, reporting every HTTP response. */
  createEmployerFacts: (
    observe: (http: ObservedHttp) => void,
  ) => Promise<EmployerFactsPort>;
}>;

/**
 * Two paid Company Enrich calls through the production adapter and the
 * production use case against an in-memory store. The report is an aggregate
 * allowlist: no company identifier, fact, request id or credential crosses.
 */
export async function executeA5EmployerFactsPacingCanary(
  command: Readonly<{
    caseId: A5EmployerFactsPacingCanaryCase;
    providerCompanyIds: readonly number[];
    authorizedRequestChecksum: string;
    expectedSourceSha: string;
    sourceSha: string;
  }>,
  parseEnrich: (input: unknown) => unknown,
  dependencies: A5EmployerFactsPacingCanaryDependencies,
) {
  const plan = a5EmployerFactsPacingCanaryPlan(
    command.caseId,
    command.providerCompanyIds,
    parseEnrich,
  );
  const base = {
    schemaVersion: 1,
    observedAt: new Date(dependencies.now()).toISOString(),
    caseId: command.caseId,
    sourceSha: command.sourceSha,
    requestChecksum: plan?.requestChecksum ?? null,
    apiVersion,
  } as const;
  if (
    plan === null ||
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
  const before = await dependencies.readAccount();
  if (
    before.credits === null ||
    before.credits - plan.estimatedMaximumMilliCredits / 1000 < reserveCredits
  )
    return {
      ...base,
      outcome: "reserve_protected",
      accountCreditsBefore: before.credits,
      accountHttpBefore: before.http,
    } as const;

  let lastHttp: ObservedHttp | null = null;
  const provider = await dependencies.createEmployerFacts((http) => {
    lastHttp = http;
  });
  const calls: Record<string, unknown>[] = [];
  const reportedCooldownsMs: number[] = [];
  let acceptedCalls = 0;
  let spentMilli = 0;
  const startedAt = dependencies.now();
  let previousEnd: number | null = null;
  for (let index = 0; index < plan.calls; index += 1) {
    const liability = employerFactsPolicyV1.enrichMilliCreditsPerCall;
    const providerCompanyId = plan.providerCompanyIds[index];
    if (
      providerCompanyId === undefined ||
      spentMilli + liability > cumulativeMilliCreditCeiling
    )
      break;
    let settlement: EmployerFactSettlement | null = null;
    const began = dependencies.now();
    const store: EmployerFactsStore = {
      registerEmployerFactRequests: async () => {
        throw new Error("Canary store has no registration.");
      },
      admitEmployerFactCall: async () => ({
        schemaVersion: 1,
        attemptId: `a5205000-0000-4000-8000-00000000010${index}`,
        claimToken: `a5205000-0000-4000-8000-00000000020${index}`,
        leaseExpiresAt: new Date(began + 120_000).toISOString(),
        maxCreditsMilli: liability,
        outcome: "calling",
        providerCompanyIds: [providerCompanyId],
        requestHash: plan.requestChecksum,
        tier: "enrich",
      }),
      settleEmployerFactCall: async ({ result }) => {
        settlement = result;
        return {
          schemaVersion: 1,
          attemptState:
            result.outcome === "accepted"
              ? "succeeded"
              : result.outcome === "ambiguous"
                ? "unknown"
                : result.dispatched
                  ? "refused"
                  : "failed_before_dispatch",
          loadedCount: result.observations.length,
          notFoundCount: 1 - result.observations.length,
          outcome: "settled",
        };
      },
    };
    lastHttp = null;
    const useCase = await executeEmployerFactsCall(
      { provider, store },
      syntheticCommand,
      { now: () => new Date(dependencies.now()) },
    );
    const ended = dependencies.now();
    const settled = settlement as EmployerFactSettlement | null;
    const http = lastHttp as ObservedHttp | null;
    const accepted = settled?.outcome === "accepted";
    if (accepted) acceptedCalls += 1;
    if (settled?.retryAfterMs !== null && settled?.retryAfterMs !== undefined)
      reportedCooldownsMs.push(settled.retryAfterMs);
    calls.push({
      id: `enrich_${index + 1}`,
      endpoint: "company_enrich_adapter",
      startedAfterMs: began - startedAt,
      gapAfterPreviousMs: previousEnd === null ? null : began - previousEnd,
      durationMs: ended - began,
      http,
      useCaseOutcome: useCase.outcome,
      providerOutcome: settled?.outcome ?? null,
      providerErrorCode: settled?.errorCode ?? null,
      observedCompanies: settled?.observations.length ?? null,
      creditsMilli: settled?.creditsUsedMilli ?? null,
      adapterRetryAfterMs: settled?.retryAfterMs ?? null,
    });
    previousEnd = ended;
    spentMilli += settled?.creditsUsedMilli ?? liability;
    if (!accepted) break;
  }
  const after = await dependencies.readAccount();
  // Settlement holds the company gates for any cooldown the adapter reports;
  // otherwise the workflow's next admission waits only the fixed spacing.
  const nextAdmissionWaitMs = Math.max(enrichSpacingMs, ...reportedCooldownsMs);
  return {
    ...base,
    outcome: "operator_review_required",
    accountCreditsBefore: before.credits,
    accountCreditsAfter: after.credits,
    accountHttpBefore: before.http,
    accountHttpAfter: after.http,
    calls,
    spentMilli,
    backToBackWithoutCooldown:
      acceptedCalls === plan.calls && reportedCooldownsMs.length === 0,
    nextAdmissionWaitMs,
    resolvesWithoutDeferral:
      acceptedCalls === plan.calls && nextAdmissionWaitMs <= enrichSpacingMs,
  } as const;
}
