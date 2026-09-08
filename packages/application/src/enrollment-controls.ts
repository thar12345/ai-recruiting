import { executeProviderEffect } from "./provider-effects.ts";
import type { ProviderIdempotencyPort } from "./provider-effects.ts";
import type {
  SendingCampaignPort,
  SendingLeadSnapshot,
} from "./sending-campaign-port.ts";

export type EnrollmentControlClaim =
  | Readonly<{
      outcome:
        | "already_settled"
        | "in_flight"
        | "ineligible"
        | "not_found"
        | "scope_unavailable";
    }>
  | Readonly<{
      cause: string;
      controlGeneration: number;
      correlationId: string;
      kind: "resume" | "stop";
      leadEmail: string;
      outcome: "claimed";
      providerCampaignExternalId: string;
      providerCampaignId: string;
      providerConnectionId: string;
      transitionId: string;
    }>;

export type EnrollmentControlReadback = Readonly<{
  leadInterestStatus: number | null;
  leadState: "active" | "completed" | "missing" | "paused" | "stopped";
  observedAt: Date;
  providerCampaignId: string;
  scope: "lead";
}>;

export interface EnrollmentControlStore {
  claimEnrollmentControl(
    command: Readonly<{
      claimToken: string;
      leaseSeconds: number;
      transitionId: string;
      workerId: string;
    }>,
  ): Promise<EnrollmentControlClaim>;
  markEnrollmentControlDispatched(
    command: Readonly<{
      claimToken: string;
      transitionId: string;
    }>,
  ): Promise<"dispatched" | "stale_claim">;
  releaseEnrollmentControlClaim(
    command: Readonly<{
      claimToken: string;
      transitionId: string;
    }>,
  ): Promise<"released" | "stale_claim">;
  settleEnrollmentControl(
    command: Readonly<{
      claimToken: string;
      controlGeneration: number;
      kind: "resume" | "stop";
      readback: EnrollmentControlReadback;
      transitionId: string;
    }>,
  ): Promise<Readonly<{ outcome: string; unconfirmedAttempts: number }>>;
}

export type ProcessEnrollmentControlResult = Readonly<{
  outcome:
    | "already_settled"
    | "blocked"
    | "in_flight"
    | "not_found"
    | "retry"
    | "settled"
    | "unavailable";
  reasonCode: string | null;
}>;

function leadState(
  lead: SendingLeadSnapshot | null,
): EnrollmentControlReadback["leadState"] {
  if (lead === null) return "missing";
  if (lead.interestStatus === -1 || lead.status === "unsubscribed")
    return "stopped";
  if (lead.status === "completed") return "completed";
  if (lead.status === "paused") return "paused";
  return "active";
}

export type EnrollmentControlProvider = Pick<
  SendingCampaignPort,
  "listLeads" | "resumeLead" | "stopLead"
>;

async function readLead(
  provider: EnrollmentControlProvider,
  claim: Extract<EnrollmentControlClaim, { outcome: "claimed" }>,
  context: Parameters<SendingCampaignPort["listLeads"]>[1],
): Promise<SendingLeadSnapshot | null | "unavailable"> {
  let cursor: string | null = null;
  const previousCursors: string[] = [];
  for (let page = 0; page < 100; page += 1) {
    const result = await provider.listLeads(
      {
        campaignId: claim.providerCampaignExternalId,
        cursor,
        emails: [claim.leadEmail],
        limit: 100,
        previousCursors,
      },
      context,
    );
    if (result.outcome !== "accepted") return "unavailable";
    const match = result.value.items.find(
      (item) => item.email?.toLowerCase() === claim.leadEmail.toLowerCase(),
    );
    if (match !== undefined) return match;
    if (result.value.pagination === "exhausted") return null;
    if (
      result.value.nextCursor === null ||
      previousCursors.includes(result.value.nextCursor)
    ) {
      return "unavailable";
    }
    previousCursors.push(result.value.nextCursor);
    cursor = result.value.nextCursor;
  }
  return "unavailable";
}

export async function processEnrollmentControl(
  ports: Readonly<{
    clock: Readonly<{ now: () => Date }>;
    idempotency: ProviderIdempotencyPort;
    provider: EnrollmentControlProvider | null;
    store: EnrollmentControlStore;
  }>,
  command: Readonly<{
    claimToken: string;
    now: Date;
    transitionId: string;
    workerId: string;
  }>,
): Promise<ProcessEnrollmentControlResult> {
  const claim = await ports.store.claimEnrollmentControl({
    claimToken: command.claimToken,
    leaseSeconds: 120,
    transitionId: command.transitionId,
    workerId: command.workerId,
  });
  if (claim.outcome !== "claimed") {
    return Object.freeze({
      outcome:
        claim.outcome === "scope_unavailable" || claim.outcome === "ineligible"
          ? "blocked"
          : claim.outcome,
      reasonCode:
        claim.outcome === "scope_unavailable" || claim.outcome === "ineligible"
          ? claim.outcome
          : null,
    });
  }
  if (ports.provider === null) {
    await ports.store.releaseEnrollmentControlClaim({
      claimToken: command.claimToken,
      transitionId: claim.transitionId,
    });
    return Object.freeze({
      outcome: "unavailable",
      reasonCode: "provider_not_configured",
    });
  }

  const context = {
    correlationId: claim.correlationId,
    deadline: new Date(command.now.getTime() + 30_000),
    idempotencyKey: `v1|instantly_lead_${claim.kind}|${claim.transitionId}`,
    providerConnectionId: claim.providerConnectionId,
    reconciliationTag: `pvna1.instantly_lead_${claim.kind}.${claim.transitionId}`,
  };
  const effect = await executeProviderEffect(
    { idempotency: ports.idempotency },
    {
      fingerprint: {
        effectName: `instantly_lead_${claim.kind}`,
        provider: "instantly",
        subjectId: claim.transitionId,
      },
      perform: async (identity) => {
        const marked = await ports.store.markEnrollmentControlDispatched({
          claimToken: command.claimToken,
          transitionId: claim.transitionId,
        });
        if (marked !== "dispatched") {
          return {
            errorCode: "stale_claim",
            kind: "conflict",
            outcome: "rejected",
            retryable: true,
          };
        }
        const callContext = {
          ...context,
          idempotencyKey: identity.idempotencyKey,
          reconciliationTag: identity.reconciliationTag,
        };
        const result =
          claim.kind === "stop"
            ? await ports.provider!.stopLead(
                {
                  campaignId: claim.providerCampaignExternalId,
                  email: claim.leadEmail,
                },
                callContext,
              )
            : await ports.provider!.resumeLead(
                {
                  campaignId: claim.providerCampaignExternalId,
                  email: claim.leadEmail,
                },
                callContext,
              );
        return result.outcome === "accepted"
          ? { externalId: null, outcome: "accepted" }
          : result;
      },
      reconcile: async (identity) => {
        const observed = await readLead(ports.provider!, claim, {
          ...context,
          idempotencyKey: identity.idempotencyKey,
          reconciliationTag: identity.reconciliationTag,
        });
        if (observed === "unavailable")
          return {
            reasonCode: "lead_read_unavailable",
            state: "indeterminate",
          };
        const targetReached =
          claim.kind === "stop"
            ? observed !== null &&
              (observed.interestStatus === -1 ||
                leadState(observed) === "stopped")
            : observed !== null &&
              observed.interestStatus === null &&
              leadState(observed) === "active";
        return targetReached
          ? {
              externalId: observed?.id ?? null,
              observedAt: command.now,
              state: "confirmed",
            }
          : { observedAt: command.now, state: "absent" };
      },
      resourceType: "sequence_enrollment",
    },
    { leaseSeconds: 120, now: command.now },
  );

  if (!["accepted", "confirmed"].includes(effect.outcome)) {
    await ports.store.releaseEnrollmentControlClaim({
      claimToken: command.claimToken,
      transitionId: claim.transitionId,
    });
    return Object.freeze({
      outcome: effect.outcome === "in_flight" ? "in_flight" : "retry",
      reasonCode: effect.outcome,
    });
  }
  const observed = await readLead(ports.provider, claim, context);
  if (observed === "unavailable") {
    await ports.store.releaseEnrollmentControlClaim({
      claimToken: command.claimToken,
      transitionId: claim.transitionId,
    });
    return Object.freeze({
      outcome: "retry",
      reasonCode: "lead_read_unavailable",
    });
  }
  const settled = await ports.store.settleEnrollmentControl({
    claimToken: command.claimToken,
    controlGeneration: claim.controlGeneration,
    kind: claim.kind,
    readback: {
      leadInterestStatus: observed?.interestStatus ?? null,
      leadState: leadState(observed),
      observedAt: ports.clock.now(),
      providerCampaignId: claim.providerCampaignId,
      scope: "lead",
    },
    transitionId: claim.transitionId,
  });
  if (settled.outcome !== "stopped" && settled.outcome !== "resumed") {
    await ports.store.releaseEnrollmentControlClaim({
      claimToken: command.claimToken,
      transitionId: claim.transitionId,
    });
  }
  return Object.freeze({
    outcome:
      settled.outcome === "stopped" || settled.outcome === "resumed"
        ? "settled"
        : "retry",
    reasonCode: settled.outcome,
  });
}
