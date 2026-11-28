import type {
  LinkedInStagePreparationPort,
  LinkedInStageClaim,
  LinkedInStageRequestResult,
  LinkedInPreparationState,
  LinkedInPreparationOperation,
} from "@provena/application";

type Execute = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const states: readonly LinkedInPreparationState[] = [
  "requested",
  "preparing",
  "unknown",
  "blocked",
  "blocked_schedule_verification",
  "failed",
  "prepared",
];
const operations: readonly LinkedInPreparationOperation[] = [
  "list_create",
  "campaign_create",
  "sequence",
  "settings",
  "schedule",
];
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function object(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) throw new Error("Invalid stage result.");
  return value;
}
function exact(
  value: unknown,
  keys: readonly string[],
): Record<string, unknown> {
  const row = object(value);
  if (
    Object.keys(row).length !== keys.length ||
    keys.some((key) => !(key in row))
  )
    throw new Error("Invalid stage shape.");
  return row;
}
function text(value: unknown, max = 10000): string {
  if (typeof value !== "string" || value.length > max)
    throw new Error("Invalid stage text.");
  return value;
}
function id(value: unknown): string {
  const result = text(value, 36);
  if (!uuid.test(result)) throw new Error("Invalid stage identifier.");
  return result;
}
function providerId(value: unknown): string {
  const result = text(value, 19);
  if (!/^[1-9][0-9]{0,18}$/u.test(result))
    throw new Error("Invalid provider identifier.");
  return result;
}
function integer(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1)
    throw new Error("Invalid stage generation.");
  return value;
}
function state(value: unknown): LinkedInPreparationState {
  const result = states.find((item) => item === value);
  if (result === undefined) throw new Error("Invalid stage state.");
  return result;
}
function response(value: unknown): unknown {
  if (!Array.isArray(value) || value.length !== 1)
    throw new Error("Invalid stage response.");
  return exact(value[0], ["result"]).result;
}
function refusal<T extends string>(
  value: unknown,
  allowed: readonly T[],
): Readonly<{ outcome: T }> {
  const row = exact(value, ["outcome"]);
  const result = allowed.find((item) => item === row.outcome);
  if (result === undefined) throw new Error("Invalid stage outcome.");
  return { outcome: result };
}
function requestResult(value: unknown): LinkedInStageRequestResult {
  const row = object(value);
  if (row.outcome !== "accepted")
    return refusal(value, [
      "actor_forbidden",
      "not_found",
      "invalid_request",
      "conflict",
      "not_ready",
    ]);
  exact(row, ["outcome", "stageId", "state", "outboxEventId"]);
  return {
    outcome: "accepted",
    stageId: id(row.stageId),
    state: state(row.state),
    outboxEventId: id(row.outboxEventId),
  };
}
function claim(
  value: unknown,
):
  | LinkedInStageClaim
  | Readonly<{ outcome: "unavailable" | "busy" | "terminal" }> {
  const row = object(value);
  if (row.outcome !== "claimed")
    return refusal(row, ["unavailable", "busy", "terminal"]);
  exact(row, [
    "outcome",
    "stageId",
    "claimToken",
    "generation",
    "companyId",
    "roleId",
    "versionId",
    "senderContextId",
    "reviewId",
    "senderAccountId",
    "physicalSenderId",
    "providerConnectionId",
    "workspaceId",
    "providerAccountId",
    "renderingFingerprint",
    "stage",
    "listName",
    "campaignName",
    "externalReference",
    "providerListId",
    "providerCampaignId",
    "connectionNote",
    "recruitingMessage",
    "senderFirstName",
    "senderTitle",
    "roleTitle",
    "companyName",
    "effects",
  ]);
  const effect = exact(row.effects, operations);
  if (row.stage !== "invite" && row.stage !== "message")
    throw new Error("Invalid stage kind.");
  const fingerprint = text(row.renderingFingerprint, 64);
  if (!/^[0-9a-f]{64}$/u.test(fingerprint))
    throw new Error("Invalid stage fingerprint.");
  return {
    outcome: "claimed",
    stageId: id(row.stageId),
    claimToken: id(row.claimToken),
    generation: integer(row.generation),
    companyId: id(row.companyId),
    roleId: id(row.roleId),
    versionId: id(row.versionId),
    senderContextId: id(row.senderContextId),
    reviewId: id(row.reviewId),
    senderAccountId: id(row.senderAccountId),
    physicalSenderId: id(row.physicalSenderId),
    providerConnectionId: id(row.providerConnectionId),
    workspaceId: providerId(row.workspaceId),
    providerAccountId: providerId(row.providerAccountId),
    renderingFingerprint: fingerprint,
    stage: row.stage,
    listName: text(row.listName, 50),
    campaignName: text(row.campaignName, 50),
    externalReference: id(row.externalReference),
    providerListId:
      row.providerListId === null ? null : providerId(row.providerListId),
    providerCampaignId:
      row.providerCampaignId === null
        ? null
        : providerId(row.providerCampaignId),
    connectionNote: text(row.connectionNote, 300),
    recruitingMessage: text(row.recruitingMessage, 8000),
    senderFirstName:
      row.senderFirstName === null ? null : text(row.senderFirstName, 200),
    senderTitle: row.senderTitle === null ? null : text(row.senderTitle, 200),
    roleTitle: text(row.roleTitle, 1000),
    companyName: text(row.companyName, 1000),
    effects: {
      list_create: id(effect.list_create),
      campaign_create: id(effect.campaign_create),
      sequence: id(effect.sequence),
      settings: id(effect.settings),
      schedule: id(effect.schedule),
    },
  };
}
export function createLinkedInStageRepository(
  execute: Execute,
  createError: () => Error,
): LinkedInStagePreparationPort {
  async function run<T>(
    callback: () => Promise<unknown>,
    parse: (value: unknown) => T,
  ): Promise<T> {
    try {
      return parse(response(await callback()));
    } catch {
      throw createError();
    }
  }
  return {
    listPendingLinkedInStageRequests(command) {
      return run(
        () =>
          execute`select private.list_pending_linkedin_stage_requests(${command.limit}::integer) as result`,
        (value) => {
          if (!Array.isArray(value) || value.length > 100)
            throw new Error("Invalid pending stage requests.");
          return value.map(id);
        },
      );
    },
    loadLinkedInStagePreparations(actor, command) {
      return run(
        () =>
          execute`select private.load_linkedin_stage_preparations(${id(actor.actorMemberId)}::uuid,${id(actor.actorAuthUserId)}::uuid,${id(command.companyId)}::uuid,${id(command.roleId)}::uuid) as result`,
        (value) => {
          const row = object(value);
          if (row.outcome !== "loaded")
            return refusal(row, ["actor_forbidden", "not_found"]);
          exact(row, ["outcome", "stages", "hasMore"]);
          if (
            !Array.isArray(row.stages) ||
            row.stages.length > 50 ||
            typeof row.hasMore !== "boolean"
          )
            throw new Error("Invalid stage summary.");
          return {
            outcome: "loaded",
            hasMore: row.hasMore,
            stages: row.stages.map((item) => {
              const r = exact(item, [
                "stageId",
                "versionId",
                "senderAccountId",
                "stage",
                "state",
                "reasonCode",
              ]);
              if (r.stage !== "invite" && r.stage !== "message")
                throw new Error("Invalid stage kind.");
              return {
                stageId: id(r.stageId),
                versionId: id(r.versionId),
                senderAccountId: id(r.senderAccountId),
                stage: r.stage,
                state: state(r.state),
                reasonCode:
                  r.reasonCode === null ? null : text(r.reasonCode, 80),
              };
            }),
          };
        },
      );
    },
    requestLinkedInStagePreparation(actor, command) {
      return run(
        () =>
          execute`select private.request_linkedin_stage_preparation(${id(actor.actorMemberId)}::uuid,${id(actor.actorAuthUserId)}::uuid,${JSON.stringify({ ...command, expectedLockVersion: command.expectedLockVersion.toString() })}::jsonb) as result`,
        requestResult,
      );
    },
    requestLinkedInStageForEnrollment(command) {
      return run(
        () =>
          execute`select private.request_linkedin_stage_for_enrollment(${id(command.enrollmentId)}::uuid,${command.stage}::text,${id(command.correlationId)}::uuid) as result`,
        requestResult,
      );
    },
    claimLinkedInStagePreparation(command) {
      return run(
        () =>
          execute`select private.claim_linkedin_stage_preparation(${id(command.stageId)}::uuid) as result`,
        claim,
      );
    },
    authorizeLinkedInStageEffect(command) {
      return run(
        () =>
          execute`select private.authorize_linkedin_stage_effect(${id(command.stageId)}::uuid,${id(command.claimToken)}::uuid,${integer(command.generation)}::bigint,${command.operation}::text) as result`,
        (value) => refusal(value, ["authorized", "stale", "held"]),
      );
    },
    recordLinkedInStageEffect(command) {
      return run(
        () =>
          execute`select private.record_linkedin_stage_effect(${id(command.stageId)}::uuid,${id(command.claimToken)}::uuid,${integer(command.generation)}::bigint,${command.operation}::text,${command.externalId === null ? null : providerId(command.externalId)}::text) as result`,
        (value) => refusal(value, ["recorded", "stale", "conflict"]),
      );
    },
    settleLinkedInStagePreparation(command) {
      return run(
        () =>
          execute`select private.settle_linkedin_stage_preparation(${id(command.stageId)}::uuid,${id(command.claimToken)}::uuid,${integer(command.generation)}::bigint,${command.state}::text,${command.reasonCode}::text) as result`,
        (value) => refusal(value, ["settled", "stale"]),
      );
    },
    recoverLinkedInStagePreparations(command) {
      return run(
        () =>
          execute`select private.recover_linkedin_stage_preparations(${command.limit}::integer) as result`,
        (value) => {
          if (!Array.isArray(value) || value.length > 2)
            throw new Error("Invalid recovery result.");
          return value.map((item) => {
            const row = exact(item, ["stageId", "companyId", "roleId"]);
            return {
              stageId: id(row.stageId),
              companyId: id(row.companyId),
              roleId: id(row.roleId),
            };
          });
        },
      );
    },
  };
}
