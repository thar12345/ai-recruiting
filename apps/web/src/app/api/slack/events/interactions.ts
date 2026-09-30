import {
  verifyActionReference,
  type AuthorizeSlackActionResult,
  type SlackDecisionIngressPort,
} from "@provena/application";
import {
  slackPassReasonsBlockId,
  slackApproveModalCallbackId,
  slackApproveNoteBlockId,
  type SlackBlockActions,
  type SlackViewSubmission,
} from "@provena/contracts";
import {
  composeSlackModalMetadata,
  parseSlackButtonIntent,
  parseSlackViewIntent,
  type SlackInteractionIntent,
} from "@provena/integrations/slack/ingress";
import {
  composeAlreadyDecidedReply,
  composeApproveView,
  composeCouldNotRecordReply,
  composePassView,
  composeProvenaMemberRefusedReply,
  composeWithdrawnReply,
  slackWindowCopy,
  type SlackInteractive,
} from "@provena/integrations/slack/interactive";

export type SlackDecisionStore = SlackDecisionIngressPort &
  Readonly<{ close: () => Promise<void> }>;
export type InteractionLogFields = Readonly<{
  elapsed_ms: number;
  event_type: string | null;
  outcome: string;
  reason: string | null;
}>;
export type SlackInteractionDependencies = Readonly<{
  createDecisionStore: (databaseUrl: string) => SlackDecisionStore;
  createInteractive: (
    botToken: string,
    timeoutMs?: number,
  ) => Pick<SlackInteractive, "openView" | "postEphemeral">;
  now: () => Date;
  randomId: () => string;
  schedule: (task: () => Promise<void>) => void;
  /** Schedules an IDs-only dispatcher wake after the response. Never publishes the business event. */
  scheduleOutboxWake: (
    wake: Readonly<{ correlationId: string; outboxEventId: string }>,
  ) => void;
  log: (fields: InteractionLogFields) => void;
}>;
export type SlackInteractionConfig = Readonly<{
  databaseUrl: string;
  slackSigningSecret?: string | undefined;
  slackBotToken?: string | undefined;
}>;
const headers = { "Cache-Control": "no-store" };
function result(
  kind: string,
  outcome: string,
  reason: string | null = null,
  response = new Response(null, { status: 200, headers }),
) {
  return { eventType: kind, outcome, reason, response };
}
function fieldError(kind: string, field: string, text: string) {
  return result(
    kind,
    "interaction_invalid",
    field,
    Response.json(
      { response_action: "errors", errors: { [field]: text } },
      { status: 200, headers },
    ),
  );
}
async function postReply(
  deps: SlackInteractionDependencies,
  config: SlackInteractionConfig,
  kind: string,
  target: { channelId: string | null; userId: string },
  text: string,
) {
  const token = config.slackBotToken;
  if (!token || target.channelId === null) return;
  const channelId = target.channelId;
  const start = deps.now().getTime();
  let outcome = "ephemeral_posted",
    reason: string | null = null;
  try {
    const response = await deps
      .createInteractive(token, 1000)
      .postEphemeral({ channelId, userId: target.userId, text });
    if (!response.ok) {
      outcome = "ephemeral_refused";
      reason = /^[a-z][a-z0-9_]{0,63}$/u.test(response.error)
        ? response.error
        : "provider_refused";
    }
  } catch {
    outcome = "ephemeral_failed";
    reason = "post_threw";
  }
  deps.log({
    elapsed_ms: deps.now().getTime() - start,
    event_type: kind,
    outcome,
    reason,
  });
}
function reply(
  deps: SlackInteractionDependencies,
  config: SlackInteractionConfig,
  kind: string,
  target: { channelId: string | null; userId: string },
  text: string,
) {
  deps.schedule(() => postReply(deps, config, kind, target, text));
}
function refusedText(authorization: AuthorizeSlackActionResult): string {
  switch (authorization.outcome) {
    case "provena_member":
      return composeProvenaMemberRefusedReply(authorization.companyName);
    case "withdrawn":
      return composeWithdrawnReply(authorization.candidateName);
    case "not_pending":
      return authorization.decision === null
        ? composeCouldNotRecordReply()
        : composeAlreadyDecidedReply({
            candidateName: authorization.candidateName,
            decision: authorization.decision.decision,
            decidedByName: authorization.decision.actorName,
          });
    default:
      return composeCouldNotRecordReply();
  }
}
function closeAfter(
  deps: SlackInteractionDependencies,
  store: SlackDecisionStore,
) {
  deps.schedule(async () => {
    await store.close().catch(() => undefined);
  });
}
async function verified(
  intent: SlackInteractionIntent,
  config: SlackInteractionConfig,
  deps: SlackInteractionDependencies,
) {
  if (!config.slackSigningSecret) return null;
  const checked = await verifyActionReference(
    intent.reference,
    config.slackSigningSecret,
    deps.now(),
  );
  return checked.ok
    ? {
        submissionId: checked.submissionId,
        actionNonce: checked.nonce,
        channelId: intent.channelId,
        teamId: intent.teamId,
        userId: intent.userId,
      }
    : null;
}

export async function handleSlackButton(
  payload: SlackBlockActions,
  config: SlackInteractionConfig,
  deps: SlackInteractionDependencies,
  started = deps.now().getTime(),
) {
  const kind = "block_actions";
  const intent = parseSlackButtonIntent(payload);
  const target = {
    channelId: payload.channel?.id ?? null,
    userId: payload.user.id,
  };
  if (!intent || !config.slackBotToken) {
    reply(deps, config, kind, target, composeCouldNotRecordReply());
    return result(kind, "interaction_refused", "invalid_interaction");
  }
  const command = await verified(intent, config, deps);
  if (!command) {
    reply(deps, config, kind, target, composeCouldNotRecordReply());
    return result(kind, "interaction_refused", "bad_reference");
  }
  // Reserve the profile's maximum connection + server transaction duration.
  // Never abandon a background decision write to manufacture a fast ACK.
  if (deps.now().getTime() - started > 500) {
    reply(deps, config, kind, intent, composeCouldNotRecordReply());
    return result(kind, "interaction_refused", "interaction_deadline");
  }
  let store: SlackDecisionStore | undefined;
  try {
    store = deps.createDecisionStore(config.databaseUrl);
    const authorization = await store.authorizeSlackAction(command);
    if (authorization.outcome !== "ok") {
      reply(deps, config, kind, intent, refusedText(authorization));
      return result(kind, "interaction_refused", authorization.outcome);
    }
    const remaining = 2500 - (deps.now().getTime() - started);
    if (remaining <= 0) throw new Error("interaction_deadline");
    const metadata = composeSlackModalMetadata(intent);
    const view =
      intent.decision === "approve"
        ? composeApproveView(metadata, {
            candidateName: authorization.candidateName,
            roleTitle: authorization.roleTitle,
            cplFirstName: authorization.cplFirstName,
          })
        : composePassView(metadata, {
            candidateName: authorization.candidateName,
            brainAntiPatterns: authorization.antiPatterns,
          });
    const opened = await deps
      .createInteractive(config.slackBotToken, Math.min(1000, remaining))
      .openView({ triggerId: payload.trigger_id, view });
    if (!opened.ok) {
      reply(deps, config, kind, intent, composeCouldNotRecordReply());
      return result(kind, "interaction_refused", "view_open_failed");
    }
    return result(kind, "view_opened");
  } catch {
    reply(deps, config, kind, intent, composeCouldNotRecordReply());
    return result(kind, "interaction_refused", "interaction_unavailable");
  } finally {
    if (store) closeAfter(deps, store);
  }
}

export async function handleSlackView(
  payload: SlackViewSubmission,
  config: SlackInteractionConfig,
  deps: SlackInteractionDependencies,
  started = deps.now().getTime(),
) {
  const kind = "view_submission";
  const intent = parseSlackViewIntent(payload);
  if (!intent || !config.slackBotToken)
    return fieldError(
      kind,
      payload.view.callback_id === slackApproveModalCallbackId
        ? slackApproveNoteBlockId
        : slackPassReasonsBlockId,
      composeCouldNotRecordReply(),
    );
  const command = await verified(intent, config, deps);
  if (!command) {
    reply(deps, config, kind, intent, composeCouldNotRecordReply());
    return result(kind, "interaction_refused", "bad_reference");
  }
  if (intent.invalidField)
    return fieldError(
      kind,
      intent.invalidField,
      slackWindowCopy.invalidInputError,
    );
  if (
    intent.decision === "pass" &&
    intent.reasonCodes.length === 0 &&
    intent.noteText === null
  )
    return fieldError(
      kind,
      slackPassReasonsBlockId,
      slackWindowCopy.emptyPassError,
    );
  // Reserve the profile's maximum connection + server transaction duration.
  // Never abandon a background decision write to manufacture a fast ACK.
  if (deps.now().getTime() - started > 500) {
    reply(deps, config, kind, intent, composeCouldNotRecordReply());
    return result(kind, "interaction_refused", "interaction_deadline");
  }
  let store: SlackDecisionStore | undefined;
  let cleanupDeferred = false;
  try {
    store = deps.createDecisionStore(config.databaseUrl);
    // One protected command commits before the ACK. It validates the same pin
    // and actor as authorization; no extra preflight adds latency or bypasses replay.
    const correlationId = deps.randomId();
    const recorded = await store.recordSubmissionDecision({
      ...command,
      triggerId: intent.triggerId,
      displayName: intent.displayName,
      decision: intent.decision,
      reasonCodes: intent.reasonCodes,
      noteText: intent.noteText,
      correlationId,
    });
    if (recorded.outcome === "recorded" || recorded.outcome === "replayed") {
      if (recorded.outboxEventId !== null) {
        try {
          deps.scheduleOutboxWake({
            correlationId,
            outboxEventId: recorded.outboxEventId,
          });
        } catch {
          // The committed row and scheduled sweep own recovery if the latency
          // optimization cannot be scheduled. Never turn a commit into a refusal.
          deps.log({
            elapsed_ms: deps.now().getTime() - started,
            event_type: kind,
            outcome: "outbox_wake_not_scheduled",
            reason: "wake_unavailable",
          });
        }
      }
      return result(kind, "decision_committed", recorded.outcome);
    }
    if (recorded.outcome === "empty_pass")
      return fieldError(
        kind,
        slackPassReasonsBlockId,
        slackWindowCopy.emptyPassError,
      );
    if (recorded.outcome === "invalid_reason")
      return fieldError(
        kind,
        slackPassReasonsBlockId,
        slackWindowCopy.invalidInputError,
      );
    // Refusal identity is fetched after the ACK, still through the protected
    // Slack door. The immutable card is not updated in this web request.
    cleanupDeferred = true;
    const refusedStore = store;
    deps.schedule(async () => {
      try {
        let identity: AuthorizeSlackActionResult | undefined;
        try {
          identity = await refusedStore.authorizeSlackAction(command);
        } catch {
          /* safe generic reply */
        }
        await postReply(
          deps,
          config,
          kind,
          intent,
          identity ? refusedText(identity) : composeCouldNotRecordReply(),
        );
      } finally {
        await refusedStore.close().catch(() => undefined);
      }
    });
    return result(kind, "interaction_refused", recorded.outcome);
  } catch {
    reply(deps, config, kind, intent, composeCouldNotRecordReply());
    return result(kind, "interaction_refused", "decision_unavailable");
  } finally {
    if (store && !cleanupDeferred) closeAfter(deps, store);
  }
}
