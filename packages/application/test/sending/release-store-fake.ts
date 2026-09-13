import type {
  FrozenReleaseBatch,
  FrozenReleaseMember,
  LeadsAddClaim,
  OpenReleaseBatch,
  ReleaseCampaign,
  SendingReleaseMembersResult,
  ReleaseOpening,
  ReleaseSafetyCheck,
  SendingReleaseStore,
  SettleLeadsAddCommand,
  SettlePendingEnrollmentsCommand,
} from "../../src/sending/release-port.ts";

/**
 * An in-memory `SendingReleaseStore` that records what it was asked to do.
 *
 * Like the provider fake, this exists so a negative assertion can be written as
 * two halves. Every command appends to `calls`, so a test can say the handler
 * reached the settlement decision *and* chose not to settle — which is a
 * different fact from the handler never getting there.
 *
 * The state it keeps is deliberately thin. It is not a PostgreSQL simulator and
 * must never become one: the real fences live in SQL and are proven by pgTAP.
 * What it models is only what the orchestration branches on.
 */

export type FakeStoreCall = Readonly<{
  command: keyof SendingReleaseStore;
  batchId: string | null;
  detail: Readonly<Record<string, unknown>>;
}>;

export type FakeReleaseStoreOptions = Readonly<{
  batches?: readonly FrozenReleaseBatch[];
  open?: readonly OpenReleaseBatch[];
  openPages?: readonly (readonly OpenReleaseBatch[])[];
  /** Consumed one per call, so a test can refuse before the call and clear
   * after it — the suppression-during-HTTP shape. */
  safety?: readonly ReleaseSafetyCheck[];
  claim?: readonly LeadsAddClaim[];
  settleLeadsAdd?: readonly Readonly<{
    outcome: "settled" | "stale" | "missing" | "unavailable";
    projection: "current" | "evidence_only" | null;
  }>[];
  retryLeadsAdd?: readonly Readonly<{
    outcome: "released" | "stale" | "missing" | "unavailable";
  }>[];
  settleNotDispatched?: readonly Readonly<{
    outcome: "settled" | "stale" | "missing";
  }>[];
  markLeadsAdd?: readonly Readonly<{
    outcome: "marked" | "already_marked" | "stale";
  }>[];
  settlePendingUnavailable?: boolean;
  campaigns?: readonly ReleaseCampaign[];
  campaignPages?: readonly (readonly ReleaseCampaign[])[];
  openings?: Readonly<Record<string, ReleaseOpening>>;
  releaseMembers?: readonly SendingReleaseMembersResult[];
}>;

export type FakeReleaseStore = Readonly<{
  store: SendingReleaseStore;
  calls: readonly FakeStoreCall[];
  callsTo: (command: keyof SendingReleaseStore) => readonly FakeStoreCall[];
  settlements: readonly SettleLeadsAddCommand[];
  enrollmentSettlements: readonly SettlePendingEnrollmentsCommand[];
  /** Mutates the batch in place, for use inside the provider's in-flight hook. */
  suppress: (batchId: string, enrollmentIds: readonly string[]) => void;
}>;

export function member(
  overrides: Partial<FrozenReleaseMember> &
    Readonly<{ sequenceEnrollmentId: string; normalizedEmail: string }>,
): FrozenReleaseMember {
  return {
    campaignMembershipId: `membership-${overrides.sequenceEnrollmentId}`,
    frozenFirstName: "Sample",
    frozenLastName: null,
    outcome: "not_observed",
    ...overrides,
  };
}

export function batch(
  overrides: Partial<FrozenReleaseBatch> & Readonly<{ batchId: string }>,
): FrozenReleaseBatch {
  return {
    requestHash: "a".repeat(64),
    providerCampaignId: "provider-campaign-one",
    providerCampaignExternalId: "instantly-campaign-one",
    providerConnectionId: "connection-one",
    sendingInboxId: "mailbox-one",
    ledgerDay: "2026-09-14",
    state: "prepared",
    desiredGeneration: 4,
    members: [
      member({
        sequenceEnrollmentId: "enrollment-a",
        normalizedEmail: "a@example.test",
      }),
      member({
        sequenceEnrollmentId: "enrollment-b",
        normalizedEmail: "b@example.test",
      }),
    ],
    ...overrides,
  };
}

export function opening(
  overrides: Partial<ReleaseOpening> = {},
): ReleaseOpening {
  return {
    providerCampaignId: "provider-campaign-one",
    sendingInboxId: "mailbox-one",
    outstandingFollowUps: 0,
    queuedEligible: 2,
    remainingCapacity: 10,
    currentLedgerDay: "2026-09-14",
    dayAuthorized: true,
    openingState: "open",
    candidateMemberIds: ["membership-a", "membership-b"],
    ...overrides,
  };
}

export const claimed = (
  mode: "perform" | "reconcile" = "perform",
): LeadsAddClaim => ({
  outcome: "claimed",
  mode,
  ownerToken: "owner-token-one",
  ownerGeneration: 7,
  effectToken: "effect-token-one",
  effectGeneration: 2,
  expiresAt: "2026-09-14T15:05:00Z",
});

export function createFakeReleaseStore(
  options: FakeReleaseStoreOptions = {},
): FakeReleaseStore {
  const calls: FakeStoreCall[] = [];
  const settlements: SettleLeadsAddCommand[] = [];
  const enrollmentSettlements: SettlePendingEnrollmentsCommand[] = [];
  const batches = new Map(
    (options.batches ?? []).map((entry) => [entry.batchId, entry]),
  );
  const suppressed = new Map<string, readonly string[]>();
  const consumed = new Map<string, number>();

  function take<T>(key: string, values: readonly T[] | undefined): T | null {
    const index = consumed.get(key) ?? 0;
    consumed.set(key, index + 1);
    if (values === undefined) return null;
    // The last scripted value stands for every later call, so a test scripts
    // only the transitions it cares about. Running past the end of an empty
    // script is a programmer error rather than a default success.
    return values[Math.min(index, values.length - 1)] ?? null;
  }

  function record(
    command: keyof SendingReleaseStore,
    batchId: string | null,
    detail: Readonly<Record<string, unknown>> = {},
  ): void {
    calls.push({ command, batchId, detail });
  }

  const store: SendingReleaseStore = {
    admit: async () => ({ outcome: "admitted", admissionId: "admission-one" }),
    listReleaseCampaigns: async (limit) => {
      record("listReleaseCampaigns", null, { limit });
      return (
        take("campaignPages", options.campaignPages) ?? options.campaigns ?? []
      );
    },
    listOpenReleaseBatches: async (limit) => {
      record("listOpenReleaseBatches", null, { limit });
      return take("openPages", options.openPages) ?? options.open ?? [];
    },
    loadReleaseBatch: async (batchId) => {
      record("loadReleaseBatch", batchId);
      return batches.get(batchId) ?? null;
    },
    loadReleaseOpening: async (providerCampaignId) => {
      record("loadReleaseOpening", null, { providerCampaignId });
      return options.openings?.[providerCampaignId] ?? null;
    },
    checkReleaseSafety: async ({ batchId }) => {
      record("checkReleaseSafety", batchId);
      const scripted = take("safety", options.safety);
      if (scripted !== null) return scripted;
      return {
        reason:
          (suppressed.get(batchId) ?? []).length === 0
            ? "clear"
            : "suppression_found",
      };
    },
    releaseMembers: async (command) => {
      record("releaseMembers", null, {
        slotKey: command.slotKey,
        runId: command.runId,
        sendingInboxId: command.sendingInboxId,
        candidateCount: command.candidateMemberIds.length,
      });
      return (
        take("releaseMembers", options.releaseMembers) ?? {
          outcome: "nothing_released",
          batchId: null,
          releasedCount: 0,
          ledgerDay: null,
        }
      );
    },
    requestDayAuthorization: async (input) => {
      record("requestDayAuthorization", null, input);
      return { outcome: "requested", transitionId: "transition-one" };
    },
    enqueueLeadsAddControl: async (input) => {
      record("enqueueLeadsAddControl", input.batchId, {
        requestId: input.requestId,
        requestHash: input.requestHash,
      });
      return { outcome: "enqueued", controlOrdinal: 1 };
    },
    claimLeadsAddControl: async (input) => {
      record("claimLeadsAddControl", null, { requestId: input.requestId });
      return take("claim", options.claim) ?? claimed("perform");
    },
    recoverPreDispatchLeadsAddControl: async (input) => {
      record("recoverPreDispatchLeadsAddControl", null, input);
      return { outcome: "not_recoverable" };
    },
    markLeadsAddDispatched: async (input) => {
      record("markLeadsAddDispatched", null, input);
      return (
        take("markLeadsAdd", options.markLeadsAdd) ?? { outcome: "marked" }
      );
    },
    settleLeadsAddControl: async (command) => {
      record("settleLeadsAddControl", null, {
        resolution: command.resolution,
        reason: command.reason,
      });
      settlements.push(command);
      return (
        take("settleLeadsAdd", options.settleLeadsAdd) ?? {
          outcome: "settled",
          projection: "current",
        }
      );
    },
    retryLeadsAddControl: async (command) => {
      record("retryLeadsAddControl", null, {
        requestId: command.requestId,
        ownerGeneration: command.ownerGeneration,
        effectGeneration: command.effectGeneration,
      });
      return (
        take("retryLeadsAdd", options.retryLeadsAdd) ?? {
          outcome: "released",
        }
      );
    },
    settleNotDispatchedLeadsAdd: async (command) => {
      record("settleNotDispatchedLeadsAdd", command.releaseBatchId, {
        requestId: command.requestId,
        ownerToken: command.ownerToken,
        ownerGeneration: command.ownerGeneration,
        effectToken: command.effectToken,
        effectGeneration: command.effectGeneration,
      });
      return (
        take("settleNotDispatched", options.settleNotDispatched) ?? {
          outcome: "settled",
        }
      );
    },
    settleTerminalLeadsAddFailure: async (command) => {
      record("settleTerminalLeadsAddFailure", command.releaseBatchId, {
        kind: command.kind,
        errorCode: command.errorCode,
      });
      return { outcome: "settled" };
    },
    settleLeadsAddBatch: async (command) => {
      record("settleLeadsAddBatch", command.releaseBatchId, {
        resolution: command.resolution,
        listingComplete: command.listingComplete,
      });
      settlements.push(command);
      enrollmentSettlements.push(command);
      const control = take("settleLeadsAdd", options.settleLeadsAdd) ?? {
        outcome: "settled" as const,
        projection: "current" as const,
      };
      if (control.outcome !== "settled") return { ...control, settled: [] };
      if (options.settlePendingUnavailable === true) return null;
      return {
        ...control,
        settled: command.items.map((item) => ({
          sequenceEnrollmentId: item.sequenceEnrollmentId,
          outcome:
            item.outcome === "accepted"
              ? ("accepted" as const)
              : item.outcome === "definitely_refused"
                ? ("definitely_refused" as const)
                : ("pending_evidence" as const),
        })),
      };
    },
    settlePendingEnrollments: async (command) => {
      record("settlePendingEnrollments", command.releaseBatchId, {
        evidenceKind: command.evidenceKind,
        listingComplete: command.listingComplete,
      });
      enrollmentSettlements.push(command);
      if (options.settlePendingUnavailable === true) return null;
      return {
        settled: command.items.map((item) => ({
          sequenceEnrollmentId: item.sequenceEnrollmentId,
          outcome:
            item.outcome === "accepted"
              ? ("accepted" as const)
              : item.outcome === "definitely_refused"
                ? ("definitely_refused" as const)
                : ("pending_evidence" as const),
        })),
      };
    },
  };

  return {
    store,
    get calls() {
      return calls;
    },
    callsTo: (command) => calls.filter((call) => call.command === command),
    get settlements() {
      return settlements;
    },
    get enrollmentSettlements() {
      return enrollmentSettlements;
    },
    suppress: (batchId, enrollmentIds) => {
      suppressed.set(batchId, enrollmentIds);
    },
  };
}
