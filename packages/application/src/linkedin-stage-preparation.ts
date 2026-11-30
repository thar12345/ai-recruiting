import { resolveCampaignText } from "./campaign-copy-resolution.ts";
import { validateLinkedInSequenceCopy } from "@provena/domain";
import type {
  ProviderEffectIdentity,
  ProviderReconciliationOutcome,
} from "@provena/domain";
import {
  executeProviderEffect,
  type ProviderIdempotencyPort,
} from "./provider-effects.ts";
import type {
  HeyReachCampaignPort,
  HeyReachCampaignStage,
  HeyReachDraftSpecification,
} from "./heyreach-campaign-port.ts";
import type {
  ProviderCallContext,
  ProviderCallOutcome,
} from "./outreach-ports.ts";
import type { OutreachActor } from "./outreach-sending.ts";

/** Five effects plus final readback; adapter methods have no retries and each
 * performs at most the documented bounded reads before one mutation. */
export const linkedInStagePreparationMaximumHttpCalls = 20;

export type LinkedInPreparationOperation =
  "list_create" | "campaign_create" | "sequence" | "settings" | "schedule";
export type LinkedInPreparationState =
  | "requested"
  | "preparing"
  | "unknown"
  | "blocked"
  | "blocked_schedule_verification"
  | "failed"
  | "prepared";
export type LinkedInStageIdentity = Readonly<{
  stageId: string;
  claimToken: string;
  generation: number;
}>;
export type LinkedInStageClaim = LinkedInStageIdentity &
  Readonly<{
    outcome: "claimed";
    companyId: string;
    roleId: string;
    versionId: string;
    senderContextId: string;
    reviewId: string;
    senderAccountId: string;
    physicalSenderId: string;
    providerConnectionId: string;
    workspaceId: string;
    providerAccountId: string;
    renderingFingerprint: string;
    stage: HeyReachCampaignStage;
    listName: string;
    campaignName: string;
    externalReference: string;
    providerListId: string | null;
    providerCampaignId: string | null;
    connectionNote: string;
    recruitingMessage: string;
    senderFirstName: string | null;
    senderTitle: string | null;
    roleTitle: string;
    companyName: string;
    effects: Readonly<Record<LinkedInPreparationOperation, string>>;
  }>;
export type LinkedInStageRequest = Readonly<{
  companyId: string;
  roleId: string;
  versionId: string;
  senderContextId: string;
  enrollmentId: string | null;
  stage: HeyReachCampaignStage;
  expectedLockVersion: bigint;
  idempotencyKey: string;
  correlationId: string;
}>;
export type LinkedInStageRequestResult =
  | Readonly<{
      outcome: "accepted";
      stageId: string;
      state: LinkedInPreparationState;
      outboxEventId: string;
    }>
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "not_found"
        | "invalid_request"
        | "conflict"
        | "not_ready";
    }>;
export type LinkedInStageSummary = Readonly<{
  stageId: string;
  versionId: string;
  senderAccountId: string;
  stage: HeyReachCampaignStage;
  state: LinkedInPreparationState;
  reasonCode: string | null;
}>;
export interface LinkedInStagePreparationPort {
  listPendingLinkedInStageRequests(
    command: Readonly<{ limit: number }>,
  ): Promise<readonly string[]>;
  loadLinkedInStagePreparations(
    actor: OutreachActor,
    command: Readonly<{ companyId: string; roleId: string }>,
  ): Promise<
    | Readonly<{
        outcome: "loaded";
        stages: readonly LinkedInStageSummary[];
        hasMore: boolean;
      }>
    | Readonly<{ outcome: "actor_forbidden" | "not_found" }>
  >;
  requestLinkedInStagePreparation(
    actor: OutreachActor,
    command: LinkedInStageRequest,
  ): Promise<LinkedInStageRequestResult>;
  requestLinkedInStageForEnrollment(
    command: Readonly<{
      enrollmentId: string;
      stage: HeyReachCampaignStage;
      correlationId: string;
    }>,
  ): Promise<LinkedInStageRequestResult>;
  claimLinkedInStagePreparation(
    command: Readonly<{ stageId: string }>,
  ): Promise<
    | LinkedInStageClaim
    | Readonly<{ outcome: "unavailable" | "busy" | "terminal" }>
  >;
  authorizeLinkedInStageEffect(
    command: LinkedInStageIdentity &
      Readonly<{ operation: LinkedInPreparationOperation }>,
  ): Promise<Readonly<{ outcome: "authorized" | "stale" | "held" }>>;
  recordLinkedInStageEffect(
    command: LinkedInStageIdentity &
      Readonly<{
        operation: LinkedInPreparationOperation;
        externalId: string | null;
      }>,
  ): Promise<Readonly<{ outcome: "recorded" | "stale" | "conflict" }>>;
  settleLinkedInStagePreparation(
    command: LinkedInStageIdentity &
      Readonly<{
        state: Exclude<LinkedInPreparationState, "requested" | "preparing">;
        reasonCode: string;
      }>,
  ): Promise<Readonly<{ outcome: "settled" | "stale" }>>;
  recoverLinkedInStagePreparations(
    command: Readonly<{ limit: number }>,
  ): Promise<
    readonly Readonly<{ stageId: string; companyId: string; roleId: string }>[]
  >;
}
export type LinkedInStagePreparationResult = Readonly<{
  stageId: string;
  outcome:
    | "prepared"
    | "blocked"
    | "unknown"
    | "retry"
    | "failed"
    | "stale"
    | "unavailable";
}>;

/** Reviewed stage fields that fully determine the provider specification. A
 * stage claim and a remote-control execution both supply them unchanged. */
export type LinkedInStageSpecificationInputs = Readonly<{
  workspaceId: string;
  providerAccountId: string;
  stage: HeyReachCampaignStage;
  campaignName: string;
  externalReference: string;
  connectionNote: string;
  recruitingMessage: string;
  senderFirstName: string | null;
  senderTitle: string | null;
  roleTitle: string;
  companyName: string;
}>;

/** Null means the reviewed copy cannot be rendered safely for the provider. */
export function renderLinkedInStageProviderText(
  inputs: LinkedInStageSpecificationInputs,
): string | null {
  if (validateLinkedInSequenceCopy(inputs).length > 0) return null;
  const values = {
    "{first_name}": "{FIRST_NAME}",
    "{sender_first_name}": inputs.senderFirstName ?? "",
    "{sender_title}": inputs.senderTitle ?? "",
    "{role_title}": inputs.roleTitle,
    "{company_name}": inputs.companyName,
  };
  const template =
    inputs.stage === "invite"
      ? inputs.connectionNote
      : inputs.recruitingMessage;
  for (const [token, value] of Object.entries(values)) {
    if (token === "{first_name}" || !template.includes(token)) continue;
    if (!value.trim() || /[{}]/u.test(value)) return null;
  }
  const rendered = resolveCampaignText(template, values);
  if (
    !rendered.trim() ||
    rendered.length > (inputs.stage === "invite" ? 300 : 8000) ||
    /<\/?[a-z][^>]*>|<!--[\s\S]*?-->/iu.test(rendered)
  )
    return null;
  return rendered;
}

/** Null until the stage's provider list exists. */
export function buildLinkedInStageSpecification(
  inputs: LinkedInStageSpecificationInputs,
  providerText: string,
  listId: string | null,
): HeyReachDraftSpecification | null {
  if (listId === null) return null;
  return {
    workspaceId: inputs.workspaceId,
    name: inputs.campaignName,
    listId,
    senderAccountId: inputs.providerAccountId,
    stage: inputs.stage,
    externalReference: inputs.externalReference,
    providerText,
    exclusions: {
      excludeContactedFromOtherCampaigns: inputs.stage === "invite",
      excludeHasOtherAccConversations: inputs.stage === "invite",
      excludeContactedFromSenderInOtherCampaign: inputs.stage === "invite",
      excludeFromLeadBlacklist: true,
      excludeFromCompanyBlacklist: true,
      excludeListId: null,
    },
  };
}

/** Runs inside one private worker step. Only the returned IDs/status may leave
 * that step. Every provider call follows both the stage fence and generic effect
 * claim. Calendar uncertainty cannot produce a prepared stage. */
export async function prepareLinkedInStage(
  ports: Readonly<{
    repository: LinkedInStagePreparationPort;
    idempotency: ProviderIdempotencyPort;
    provider: HeyReachCampaignPort;
    workspaceId: string;
  }>,
  command: Readonly<{ stageId: string; correlationId: string }>,
  options: Readonly<{ now?: () => Date; deadline?: Date }> = {},
): Promise<LinkedInStagePreparationResult> {
  const now = options.now ?? (() => new Date());
  const deadline = options.deadline ?? new Date(now().getTime() + 180000);
  const loaded = await ports.repository.claimLinkedInStagePreparation({
    stageId: command.stageId,
  });
  if (loaded.outcome !== "claimed")
    return {
      stageId: command.stageId,
      outcome: loaded.outcome === "busy" ? "retry" : "unavailable",
    };
  const claim = loaded,
    identity = {
      stageId: claim.stageId,
      claimToken: claim.claimToken,
      generation: claim.generation,
    };
  async function finish(
    state: Exclude<LinkedInPreparationState, "requested" | "preparing">,
    reasonCode: string,
  ): Promise<LinkedInStagePreparationResult> {
    const result = await ports.repository.settleLinkedInStagePreparation({
      ...identity,
      state,
      reasonCode,
    });
    return {
      stageId: claim.stageId,
      outcome:
        result.outcome === "stale"
          ? "stale"
          : state === "prepared"
            ? "prepared"
            : state === "failed"
              ? "failed"
              : state === "unknown"
                ? "unknown"
                : "blocked",
    };
  }
  if (claim.workspaceId !== ports.workspaceId)
    return finish("blocked", "workspace_unavailable");
  const renderedCopy = renderLinkedInStageProviderText(claim);
  if (renderedCopy === null) return finish("blocked", "copy_invalid");
  const providerText: string = renderedCopy;
  let listId = claim.providerListId,
    campaignId = claim.providerCampaignId;
  function specification(text: string): HeyReachDraftSpecification | null {
    return buildLinkedInStageSpecification(claim, text, listId);
  }
  const operations: readonly LinkedInPreparationOperation[] = [
    "list_create",
    "campaign_create",
    "sequence",
    "settings",
    "schedule",
  ];
  for (const operation of operations) {
    if (now().getTime() >= deadline.getTime())
      return finish("unknown", "preparation_time_budget");
    const effectSubject = claim.effects[operation];
    function context(
      effectIdentity: ProviderEffectIdentity,
    ): ProviderCallContext {
      return {
        correlationId: command.correlationId,
        idempotencyKey: effectIdentity.idempotencyKey,
        providerConnectionId: claim.providerConnectionId,
        reconciliationTag: claim.externalReference,
        deadline: new Date(
          Math.min(deadline.getTime(), now().getTime() + 20000),
        ),
      };
    }
    async function authorized(): Promise<boolean> {
      return (
        (
          await ports.repository.authorizeLinkedInStageEffect({
            ...identity,
            operation,
          })
        ).outcome === "authorized"
      );
    }
    async function perform(
      effectIdentity: ProviderEffectIdentity,
    ): Promise<ProviderCallOutcome> {
      if (!(await authorized()))
        return {
          outcome: "rejected",
          errorCode: "linkedin_stage_authority_lost",
          kind: "transient",
          retryable: true,
        };
      if (operation === "list_create")
        return ports.provider.createEmptyList(
          { workspaceId: claim.workspaceId, name: claim.listName },
          context(effectIdentity),
        );
      const spec = specification(providerText);
      if (spec === null)
        return {
          outcome: "rejected",
          errorCode: "linkedin_stage_list_missing",
          kind: "conflict",
          retryable: false,
        };
      if (operation === "campaign_create")
        return ports.provider.createDraft(spec, context(effectIdentity));
      if (campaignId === null)
        return {
          outcome: "rejected",
          errorCode: "linkedin_stage_campaign_missing",
          kind: "conflict",
          retryable: false,
        };
      if (operation === "sequence") {
        const observed = await ports.provider.inspectDraft(
          { campaignId, specification: spec, part: "sequence" },
          context(effectIdentity),
        );
        if (observed.outcome === "matched")
          return { outcome: "accepted", externalId: campaignId };
        return ports.provider.writeSequence(
          { campaignId, specification: spec },
          context(effectIdentity),
        );
      }
      if (operation === "settings")
        return ports.provider.writeSettings(
          { campaignId, specification: spec },
          context(effectIdentity),
        );
      return ports.provider.writeSchedule(
        { campaignId, specification: spec },
        context(effectIdentity),
      );
    }
    async function reconcile(
      effectIdentity: ProviderEffectIdentity,
    ): Promise<ProviderReconciliationOutcome> {
      if (!(await authorized()))
        return {
          state: "indeterminate",
          reasonCode: "linkedin_stage_authority_lost",
        };
      if (operation === "list_create")
        return {
          state: "indeterminate",
          reasonCode: "linkedin_stage_list_identity_unknown",
        };
      const spec = specification(providerText);
      if (spec === null)
        return {
          state: "indeterminate",
          reasonCode: "linkedin_stage_list_missing",
        };
      if (operation === "campaign_create")
        return ports.provider.findCreatedDraft(spec, context(effectIdentity));
      if (campaignId === null)
        return {
          state: "indeterminate",
          reasonCode: "linkedin_stage_campaign_missing",
        };
      const inspected = await ports.provider.inspectDraft(
        { campaignId, specification: spec, part: operation },
        context(effectIdentity),
      );
      if (
        inspected.outcome === "matched" &&
        (operation !== "schedule" ||
          inspected.scheduleVerification === "verified")
      )
        return {
          state: "confirmed",
          externalId: campaignId,
          observedAt: now(),
        };
      return {
        state: "indeterminate",
        reasonCode: "linkedin_stage_configuration_unknown",
      };
    }
    const effect = await executeProviderEffect(
      { idempotency: ports.idempotency },
      {
        fingerprint: {
          provider: "heyreach",
          effectName: `linkedin_stage_${operation}`,
          subjectId: effectSubject,
        },
        requestFingerprintToken: claim.stageId,
        resourceType: "linkedin_campaign_stage",
        perform,
        reconcile,
      },
      { leaseSeconds: 300, now: now() },
    );
    if (effect.outcome !== "accepted" && effect.outcome !== "confirmed") {
      if (
        effect.outcome === "in_flight" ||
        effect.outcome === "reconciled_absent"
      )
        return finish("unknown", "effect_pending");
      if (effect.outcome === "failed" && effect.retryable)
        return finish("unknown", "provider_deferred");
      return finish(
        effect.outcome === "failed" ? "failed" : "unknown",
        "provider_effect_unresolved",
      );
    }
    if (effect.externalId === null)
      return finish("unknown", "provider_resource_missing");
    const recorded = await ports.repository.recordLinkedInStageEffect({
      ...identity,
      operation,
      externalId: effect.externalId,
    });
    if (recorded.outcome !== "recorded")
      return {
        stageId: claim.stageId,
        outcome: recorded.outcome === "stale" ? "stale" : "unknown",
      };
    if (operation === "list_create") listId = effect.externalId;
    if (operation === "campaign_create") campaignId = effect.externalId;
  }
  const spec = specification(providerText);
  if (spec === null || campaignId === null)
    return finish("unknown", "provider_resources_missing");
  if (
    (
      await ports.repository.authorizeLinkedInStageEffect({
        ...identity,
        operation: "schedule",
      })
    ).outcome !== "authorized"
  )
    return finish("blocked", "stage_authority_lost");
  const verification = await ports.provider.inspectDraft(
    { campaignId, specification: spec },
    {
      correlationId: command.correlationId,
      idempotencyKey: claim.stageId,
      providerConnectionId: claim.providerConnectionId,
      reconciliationTag: claim.externalReference,
      deadline: new Date(Math.min(deadline.getTime(), now().getTime() + 20000)),
    },
  );
  if (verification.outcome !== "matched")
    return finish("unknown", "draft_configuration_unverified");
  // HeyReach's campaign read omits the schedule. The owner accepted the
  // acknowledged Toronto schedule write plus Provena's own send window in place
  // of readback (PRO-609 T6); a schedule that is read back must still match.
  return finish(
    "prepared",
    verification.scheduleVerification === "verified"
      ? "configuration_verified"
      : "configuration_verified_schedule_unread",
  );
}
