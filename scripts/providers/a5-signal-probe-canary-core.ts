import { createHash } from "node:crypto";

import {
  normalizeProfessionalSearchReceiptRows,
  type ProfessionalSearchPort,
  type SourcingSignalProbeOutcome,
  type SourcingSignalProbePort,
} from "@provena/application";
import {
  buildSourcingSignalProbeWireRequest,
  sourcingCrustSearchTransportRequestSchema,
  sourcingProfessionalSearchProjectionV1,
  sourcingSignalProbeFlags,
  type SourcingSignalProbeFlag,
} from "@provena/contracts";
import { canonicalStrategyJson } from "@provena/domain";

export type A5SignalProbeCanaryCase = "signal_probe_in_filter";

/**
 * A broad reviewed current-title group supplies at most five accepted
 * identities. They stay in memory and are used only as the probes' `in` list.
 */
const seedFilters = Object.freeze({
  op: "and",
  conditions: [
    {
      op: "or",
      conditions: [
        {
          field: "experience.employment_details.current.title",
          type: "[.]",
          value: "Software Engineer",
        },
      ],
    },
  ],
});

/** A structural placeholder: the probe identities are only known after the seed. */
const probeTemplateIds = Object.freeze([1, 2, 3, 4, 5]);

/**
 * Fixed, reviewable plan: one five-row seed Search, then one identity-only probe
 * per flag. The checksum pins the seed request and both probe templates.
 */
export function a5SignalProbeCanaryPlan(
  caseId: A5SignalProbeCanaryCase = "signal_probe_in_filter",
) {
  const seedRequest = sourcingCrustSearchTransportRequestSchema.parse({
    fields: [...sourcingProfessionalSearchProjectionV1],
    filters: seedFilters,
    limit: 5,
    sorts: [{ field: "crustdata_person_id", order: "asc" }],
  });
  const probeTemplates = sourcingSignalProbeFlags.map((flag) =>
    buildSourcingSignalProbeWireRequest(flag, probeTemplateIds),
  );
  const requestChecksum = createHash("sha256")
    .update(canonicalStrategyJson({ probeTemplates, seedRequest }))
    .digest("hex");
  return Object.freeze({
    apiVersion: "2025-11-01" as const,
    caseId,
    maximumCalls: 3 as const,
    // Seed: five rows at 30 milli-credits; each probe at most five matches.
    maximumMilliCredits: 450 as const,
    minimumCreditsRemaining: 200,
    probeFlags: sourcingSignalProbeFlags,
    probeTemplates,
    requestChecksum,
    seedRequest,
  });
}

/** Field names only, recorded from each raw response by the operator command. */
export type A5SignalProbeRawShape = Readonly<{
  profileKeys: readonly string[];
  topLevelKeys: readonly string[];
}>;

export type A5SignalProbeCanaryDependencies = Readonly<{
  now: () => number;
  /** Must durably commit an exclusive, non-reusable attempt before returning. */
  claim: (
    input: Readonly<{
      caseId: A5SignalProbeCanaryCase;
      requestChecksum: string;
      sourceSha: string;
    }>,
  ) => Promise<boolean>;
  /**
   * Free account preflight, called only after authorization and a durable
   * claim. It must refuse when the balance is below the plan's reserve.
   */
  openAccount: () => Promise<
    Readonly<{
      creditsRemaining: number | null;
      probe: SourcingSignalProbePort;
      readBalanceAfter: () => Promise<number | null>;
      /** The raw shape of the most recent response; keys only. */
      readLastRawShape: () => A5SignalProbeRawShape | null;
      search: ProfessionalSearchPort;
    }>
  >;
}>;

function billing(actualMilliCredits: number | null, expected: number) {
  return actualMilliCredits === null
    ? ("unknown" as const)
    : actualMilliCredits === expected
      ? ("reconciled" as const)
      : ("mismatch" as const);
}

function probeReport(
  flag: SourcingSignalProbeFlag,
  requestedCount: number,
  result: SourcingSignalProbeOutcome | null,
  rawShape: A5SignalProbeRawShape | null,
) {
  if (result === null)
    return {
      flag,
      requestedCount,
      outcome: "dispatch_or_configuration_unknown" as const,
    };
  const actualMilliCredits = result.metadata.creditsUsedMilli;
  if (result.outcome !== "accepted")
    return {
      flag,
      requestedCount,
      outcome: result.outcome,
      dispatched: result.dispatched,
      errorCode: result.errorCode,
      actualMilliCredits,
      rawShape,
    };
  const matched = result.value.matchedProviderPersonIds.length;
  return {
    flag,
    requestedCount,
    outcome: "accepted" as const,
    dispatched: true,
    matchedCount: matched,
    // The adapter refuses a response naming any identity outside the request.
    everyReturnedIdentityRequested: true,
    actualMilliCredits,
    billing: billing(actualMilliCredits, matched * 30),
    rawShape,
  };
}

/**
 * A manual canary is not business Run intent. A crashed or uncertain canary
 * retains its journal and cannot be replayed into a second paid operation.
 */
export async function executeA5SignalProbeCanary(
  command: Readonly<{
    authorizedRequestChecksum: string;
    caseId?: A5SignalProbeCanaryCase;
    expectedSourceSha: string;
    sourceSha: string;
  }>,
  dependencies: A5SignalProbeCanaryDependencies,
) {
  const plan = a5SignalProbeCanaryPlan(command.caseId);
  const base = {
    schemaVersion: 1,
    observedAt: new Date(dependencies.now()).toISOString(),
    caseId: plan.caseId,
    sourceSha: command.sourceSha,
    requestChecksum: plan.requestChecksum,
    maximumCalls: plan.maximumCalls,
    estimatedMaximumMilliCredits: plan.maximumMilliCredits,
    minimumCreditsRemaining: plan.minimumCreditsRemaining,
    apiVersion: plan.apiVersion,
  } as const;
  if (
    !/^[0-9a-f]{40}$/u.test(command.sourceSha) ||
    command.expectedSourceSha !== command.sourceSha ||
    command.authorizedRequestChecksum !== plan.requestChecksum
  )
    return { ...base, outcome: "authorization_mismatch", calls: 0 } as const;
  if (
    !(await dependencies.claim({
      caseId: plan.caseId,
      requestChecksum: plan.requestChecksum,
      sourceSha: command.sourceSha,
    }))
  )
    return { ...base, outcome: "attempt_already_retained", calls: 0 } as const;

  let account;
  try {
    account = await dependencies.openAccount();
  } catch {
    return {
      ...base,
      outcome: "account_preflight_refused_no_paid_call",
      calls: 0,
    } as const;
  }
  const balances = { creditsRemainingBefore: account.creditsRemaining };
  const deadline = () => new Date(dependencies.now() + 30_000);

  let seed;
  try {
    seed = await account.search.search(plan.seedRequest, {
      correlationId: "a5-canary-signal-probe-seed",
      deadline: deadline(),
    });
  } catch {
    return {
      ...base,
      ...balances,
      outcome: "dispatch_or_configuration_unknown",
      calls: null,
    } as const;
  }
  const seedMilliCredits = seed.metadata.creditsUsedMilli;
  if (seed.outcome !== "accepted") {
    return {
      ...base,
      ...balances,
      creditsRemainingAfter: await account.readBalanceAfter().catch(() => null),
      outcome: "seed_did_not_complete",
      calls: seed.dispatched ? 1 : 0,
      seed: {
        providerOutcome: seed.outcome,
        errorCode: seed.errorCode,
        actualMilliCredits: seedMilliCredits,
      },
    } as const;
  }
  const normalized = await normalizeProfessionalSearchReceiptRows(
    seed.value.profiles,
    { observedAt: base.observedAt },
  );
  // Identities stay in this scope; the report carries counts only.
  const identities = [
    ...new Set(
      normalized.accepted.flatMap((row) =>
        row.record.snapshot.providerPersonId.availability === "present" &&
        typeof row.record.snapshot.providerPersonId.value === "number"
          ? [row.record.snapshot.providerPersonId.value]
          : [],
      ),
    ),
  ].sort((left, right) => left - right);
  const seedReport = {
    returned: seed.value.profiles.length,
    identities: identities.length,
    quarantined: normalized.quarantined.length,
    actualMilliCredits: seedMilliCredits,
    billing: billing(seedMilliCredits, seed.value.profiles.length * 30),
  };
  if (identities.length === 0)
    return {
      ...base,
      ...balances,
      creditsRemainingAfter: await account.readBalanceAfter().catch(() => null),
      outcome: "acceptance_blocked_no_seed_identities",
      calls: 1,
      seed: seedReport,
    } as const;

  const probes = [];
  let calls = 1;
  for (const flag of plan.probeFlags) {
    let result: SourcingSignalProbeOutcome | null;
    try {
      result = await account.probe.probe(
        { flag, providerPersonIds: identities },
        {
          correlationId: `a5-canary-signal-probe-${flag}`,
          deadline: deadline(),
        },
      );
      if (result.dispatched) calls += 1;
    } catch {
      result = null;
    }
    probes.push(
      probeReport(flag, identities.length, result, account.readLastRawShape()),
    );
    if (result === null) break;
  }
  const creditsRemainingAfter = await account
    .readBalanceAfter()
    .catch(() => null);
  const blocked =
    seedReport.billing !== "reconciled" ||
    probes.length !== plan.probeFlags.length ||
    probes.some(
      (probe) =>
        probe.outcome !== "accepted" ||
        !("billing" in probe) ||
        probe.billing !== "reconciled",
    );
  return {
    ...base,
    ...balances,
    creditsRemainingAfter,
    outcome: blocked ? "acceptance_blocked" : "operator_shape_review_required",
    calls,
    seed: seedReport,
    probes,
    sourcePiiRetention: "memory_only_identities_never_reported",
  } as const;
}

/**
 * Keys only: the top-level envelope keys and the union of object keys found in
 * `profiles`. No value, identity or request identifier leaves this function.
 */
export function inspectA5SignalProbeRawShape(
  body: unknown,
): A5SignalProbeRawShape {
  const keyPattern = /^[a-z][a-z0-9_]{0,63}$/u;
  if (typeof body !== "object" || body === null || Array.isArray(body))
    return Object.freeze({ profileKeys: [], topLevelKeys: [] });
  const topLevelKeys = Object.keys(body)
    .filter((key) => keyPattern.test(key))
    .sort();
  const profileKeys = new Set<string>();
  const profiles = (body as { profiles?: unknown }).profiles;
  if (Array.isArray(profiles))
    for (const profile of profiles)
      if (
        typeof profile === "object" &&
        profile !== null &&
        !Array.isArray(profile)
      )
        for (const key of Object.keys(profile))
          if (keyPattern.test(key)) profileKeys.add(key);
  return Object.freeze({
    profileKeys: Object.freeze([...profileKeys].sort()),
    topLevelKeys: Object.freeze(topLevelKeys),
  });
}
