import type {
  SendingCampaignPort,
  SendingLeadSnapshot,
} from "./sending-campaign-port.ts";
import {
  admitSendingReleaseEffect,
  type SendingReleaseEffectAdmissionPort,
} from "./sending-release-effect-admission.ts";

export type EnrollmentControlClaim =
  | Readonly<{
      outcome:
        | "already_settled"
        | "in_flight"
        | "ineligible"
        | "not_found"
        | "operator_required"
        | "predecessor_unresolved"
        | "retry"
        | "scope_unavailable";
    }>
  | Readonly<{
      cause: string;
      claimMode: "perform" | "reconcile";
      controlGeneration: number;
      controlRequestId: string;
      correlationId: string;
      effectClaimToken: string;
      effectGeneration: number;
      kind: "resume" | "stop";
      leadEmail: string;
      outcome: "claimed";
      ownerGeneration: number;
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

export type EnrollmentControlRecovery = Readonly<{
  recoveryKind: "process";
  transitionId: string;
}>;

export type EnrollmentControlOperatorAttention = Readonly<{
  transitionId: string;
}>;

export interface EnrollmentControlStore extends SendingReleaseEffectAdmissionPort {
  claimEnrollmentControl(
    command: Readonly<{
      claimToken: string;
      effectToken: string;
      leaseSeconds: number;
      transitionId: string;
      workerId: string;
    }>,
  ): Promise<EnrollmentControlClaim>;
  listEnrollmentControlRecovery(
    limit: number,
  ): Promise<readonly EnrollmentControlRecovery[]>;
  listEnrollmentControlOperatorAttention(
    limit: number,
  ): Promise<readonly EnrollmentControlOperatorAttention[]>;
  markEnrollmentControlDispatched(
    command: Readonly<{
      claimToken: string;
      transitionId: string;
    }>,
  ): Promise<"dispatched" | "ineligible" | "stale_claim">;
  recordEnrollmentControlFailure(
    command: Readonly<{
      claimToken: string;
      errorCode: string;
      permanent: boolean;
      transitionId: string;
    }>,
  ): Promise<
    | "invalid_request"
    | "not_found"
    | "operator_required"
    | "retry"
    | "stale_claim"
  >;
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
    provider: EnrollmentControlProvider | null;
    store: EnrollmentControlStore;
  }>,
  command: Readonly<{
    claimToken: string;
    effectToken: string;
    now: Date;
    transitionId: string;
    workerId: string;
  }>,
): Promise<ProcessEnrollmentControlResult> {
  if (ports.provider === null) {
    return Object.freeze({
      outcome: "unavailable",
      reasonCode: "provider_not_configured",
    });
  }

  const claim = await ports.store.claimEnrollmentControl({
    claimToken: command.claimToken,
    effectToken: command.effectToken,
    leaseSeconds: 120,
    transitionId: command.transitionId,
    workerId: command.workerId,
  });
  if (claim.outcome !== "claimed") {
    const blocked =
      claim.outcome === "scope_unavailable" ||
      claim.outcome === "ineligible" ||
      claim.outcome === "operator_required";
    const retry =
      claim.outcome === "predecessor_unresolved" || claim.outcome === "retry";
    return Object.freeze({
      outcome: blocked ? "blocked" : retry ? "retry" : claim.outcome,
      reasonCode: blocked || retry ? claim.outcome : null,
    });
  }

  const context = {
    correlationId: claim.correlationId,
    deadline: new Date(command.now.getTime() + 30_000),
    idempotencyKey: `v1|instantly_lead_${claim.kind}|${claim.transitionId}`,
    providerConnectionId: claim.providerConnectionId,
    reconciliationTag: `pvna1.instantly_lead_${claim.kind}.${claim.transitionId}`,
  };

  if (claim.claimMode === "perform") {
    if (claim.kind === "resume") {
      const admission = await admitSendingReleaseEffect(ports.store, {
        operation: "lead_resume",
        providerConnectionId: claim.providerConnectionId,
        controlRequestId: claim.controlRequestId,
        effectSubjectId: claim.transitionId,
        effectKey: `v1|instantly_lead_resume|${claim.transitionId}`,
        ownerToken: command.claimToken,
        ownerGeneration: claim.ownerGeneration,
        effectToken: claim.effectClaimToken,
        effectGeneration: claim.effectGeneration,
        correlationId: claim.correlationId,
      });
      if (admission.outcome === "refused") {
        const released = await ports.store.releaseEnrollmentControlClaim({
          claimToken: command.claimToken,
          transitionId: claim.transitionId,
        });
        return Object.freeze({
          outcome: released === "released" ? "blocked" : "retry",
          reasonCode:
            released === "released" ? admission.reason : "stale_claim",
        });
      }
    }
    const marked = await ports.store.markEnrollmentControlDispatched({
      claimToken: command.claimToken,
      transitionId: claim.transitionId,
    });
    if (marked !== "dispatched") {
      if (marked !== "ineligible")
        await ports.store.recordEnrollmentControlFailure({
          claimToken: command.claimToken,
          errorCode: "claim_lost",
          permanent: false,
          transitionId: claim.transitionId,
        });
      return Object.freeze({
        outcome: marked === "ineligible" ? "blocked" : "retry",
        reasonCode: marked,
      });
    }
    const result =
      claim.kind === "stop"
        ? await ports.provider.stopLead(
            {
              campaignId: claim.providerCampaignExternalId,
              email: claim.leadEmail,
            },
            context,
          )
        : await ports.provider.resumeLead(
            {
              campaignId: claim.providerCampaignExternalId,
              email: claim.leadEmail,
            },
            context,
          );
    if (result.outcome === "rejected") {
      if (result.retryable) {
        await ports.store.releaseEnrollmentControlClaim({
          claimToken: command.claimToken,
          transitionId: claim.transitionId,
        });
        return Object.freeze({
          outcome: "retry",
          reasonCode: "provider_rejected_retryable",
        });
      }
      const failure = await ports.store.recordEnrollmentControlFailure({
        claimToken: command.claimToken,
        errorCode: "provider_rejected_permanently",
        permanent: true,
        transitionId: claim.transitionId,
      });
      return Object.freeze({
        outcome: failure === "operator_required" ? "blocked" : "retry",
        reasonCode: failure,
      });
    }
  }

  const observed = await readLead(ports.provider, claim, context);
  if (observed === "unavailable") {
    await ports.store.recordEnrollmentControlFailure({
      claimToken: command.claimToken,
      errorCode: "lead_read_unavailable",
      permanent: false,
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
  return Object.freeze({
    outcome:
      settled.outcome === "stopped" || settled.outcome === "resumed"
        ? "settled"
        : "retry",
    reasonCode: settled.outcome,
  });
}
