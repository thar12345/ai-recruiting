import {
  deriveEffectSubject,
  provenaEffectSubjectNamespace,
  type ProviderReconciliationOutcome,
} from "@provena/domain";
import {
  executeProviderEffect,
  type ProviderIdempotencyPort,
  type ExecuteProviderEffectResult,
} from "./provider-effects.ts";
import { signActionReference } from "./slack-action-reference.ts";
import {
  isRetryableSlackError,
  safeSlackCode,
} from "./slack-channel-provisioning.ts";
import type { SlackMessageMetadata, SlackPort } from "./slack-port.ts";
import type {
  SlackSubmissionDelivery,
  SlackSubmissionWorkerStore,
} from "./slack-submission-store.ts";
import type { ProviderCallOutcome } from "./outreach-ports.ts";

export type SlackSubmissionMessage = Readonly<{
  text: string;
  blocks?: readonly unknown[];
  metadata?: SlackMessageMetadata;
}>;
export interface SlackSubmissionComposer {
  card(
    state: SlackSubmissionDelivery,
    actionReference: string,
  ): SlackSubmissionMessage;
  transcript(
    state: SlackSubmissionDelivery,
  ): readonly (string | SlackSubmissionMessage)[];
  withdrawnCard(state: SlackSubmissionDelivery): SlackSubmissionMessage;
  withdrawnNotice(): string;
}
export type SlackSubmissionPorts = Readonly<{
  store: SlackSubmissionWorkerStore;
  slack: SlackPort;
  idempotency: ProviderIdempotencyPort;
  composer: SlackSubmissionComposer;
  signingSecret: string;
  enabled: boolean;
  now: () => Date;
  claimToken: () => string;
  observeFailure: (channelId: string) => Promise<void>;
}>;
export type SlackSubmissionResult = Readonly<{
  outcome:
    | "posted"
    | "updated"
    | "held"
    | "failed"
    | "retry"
    | "not_found"
    | "settled";
  reasonCode: string | null;
  retryAfterSeconds?: number | null;
}>;
const result = (
  outcome: SlackSubmissionResult["outcome"],
  reasonCode: string | null = null,
): SlackSubmissionResult => ({ outcome, reasonCode });
const leaseSeconds = 300;
const maximumHistoryPages = 100;
const transcriptMetadataType = "provena_submission_transcript";
const withdrawalMetadataType = "provena_submission_withdrawn";

export function deferred(
  state: SlackSubmissionDelivery,
  now: Date,
): SlackSubmissionResult | null {
  const remaining =
    state.resumeAfter === null
      ? 0
      : Math.ceil((Date.parse(state.resumeAfter) - now.getTime()) / 1000);
  return remaining > 0
    ? {
        outcome: "retry",
        reasonCode: "provider_rate_limited",
        retryAfterSeconds: remaining,
      }
    : null;
}

/** An empty listing cannot prove an uncertain POST absent: Slack may not expose it yet. */
async function reconcileMessage(
  slack: SlackPort,
  channelId: string,
  metadata: SlackMessageMetadata,
  threadTs?: string,
  recordWait?: (seconds: number) => void,
): Promise<ProviderReconciliationOutcome> {
  const seen = new Set<string>();
  let cursor: string | undefined;
  let found: string | null = null;
  for (let pageNumber = 0; pageNumber < maximumHistoryPages; pageNumber += 1) {
    let page;
    try {
      page =
        threadTs === undefined
          ? await slack.listChannelHistory({
              channelId,
              ...(cursor === undefined ? {} : { cursor }),
            })
          : await slack.listThreadReplies({
              channelId,
              threadTs,
              ...(cursor === undefined ? {} : { cursor }),
            });
    } catch {
      return { state: "indeterminate", reasonCode: "history_unavailable" };
    }
    if (!page.ok) {
      if (page.retryAfterSeconds !== undefined)
        recordWait?.(page.retryAfterSeconds);
      return { state: "indeterminate", reasonCode: "history_unavailable" };
    }
    for (const message of page.value.messages) {
      if (
        message.botId === null ||
        message.metadata?.eventType !== metadata.eventType ||
        !Object.entries(metadata.eventPayload).every(
          ([key, value]) => message.metadata?.eventPayload[key] === value,
        )
      )
        continue;
      if (found !== null && found !== message.ts)
        return {
          state: "indeterminate",
          reasonCode: "duplicate_message_metadata",
        };
      found = message.ts;
    }
    const next = page.value.nextCursor;
    if (next === null) {
      if (page.value.hasMore === true)
        return { state: "indeterminate", reasonCode: "history_incomplete" };
      return found === null
        ? { state: "indeterminate", reasonCode: "message_not_yet_observed" }
        : { state: "confirmed", externalId: found, observedAt: new Date() };
    }
    if (seen.has(next))
      return { state: "indeterminate", reasonCode: "history_incomplete" };
    seen.add(next);
    cursor = next;
  }
  return { state: "indeterminate", reasonCode: "history_incomplete" };
}

export async function postCall(
  run: () => ReturnType<SlackPort["postMessage"]>,
  recordWait?: (seconds: number) => void,
): Promise<ProviderCallOutcome> {
  try {
    const posted = await run();
    if (posted.ok) return { outcome: "accepted", externalId: posted.value.ts };
    if (posted.retryAfterSeconds !== undefined)
      recordWait?.(posted.retryAfterSeconds);
    const code = safeSlackCode(posted.error, "provider_error");
    if (
      [
        "response_malformed",
        "response_not_json",
        "request_timeout",
        "internal_error",
        "fatal_error",
        "service_unavailable",
      ].includes(code)
    )
      return { outcome: "ambiguous", reasonCode: code };
    // A definite refusal releases the effect, even when the delivery itself fails.
    // An explicit Member retry can then repair configuration without changing identity.
    return {
      outcome: "rejected",
      errorCode: code,
      kind: "transient",
      retryable: true,
    };
  } catch {
    return { outcome: "ambiguous", reasonCode: "transport_failed" };
  }
}
/**
 * The delivery with its photo and employer logo dropped, or null when it has
 * neither. Slack downloads every image URL when it accepts a card and answers
 * `invalid_blocks` for the whole message if one does not load, and the favicon
 * service answers 404 for a domain it has no icon for.
 */
export function withoutImages(
  state: SlackSubmissionDelivery,
): SlackSubmissionDelivery | null {
  const presentation = state.presentation;
  if (
    presentation === null ||
    presentation === undefined ||
    (presentation.photoUrl === null && presentation.employerLogoUrl === null)
  )
    return null;
  return {
    ...state,
    presentation: { ...presentation, photoUrl: null, employerLogoUrl: null },
  };
}

/**
 * Sends a card, and when Slack refuses it with `invalid_blocks` sends the
 * image-free card once. A definite refusal created or changed nothing, so the
 * second call belongs to the same provider effect. Any other outcome, including
 * an ambiguous one, is returned untouched.
 */
export async function postCardCall(
  send: (
    message: SlackSubmissionMessage,
  ) => ReturnType<SlackPort["postMessage"]>,
  card: SlackSubmissionMessage,
  imageless: SlackSubmissionMessage | null,
  recordWait?: (seconds: number) => void,
): Promise<ProviderCallOutcome> {
  const called = await postCall(() => send(card), recordWait);
  if (
    called.outcome !== "rejected" ||
    called.errorCode !== "invalid_blocks" ||
    imageless === null
  )
    return called;
  return postCall(() => send(imageless), recordWait);
}
export function effectReason(effect: ExecuteProviderEffectResult): string {
  if (effect.outcome === "failed") return effect.errorCode;
  if (effect.outcome === "ambiguous") return effect.reasonCode;
  if (effect.outcome === "blocked") return effect.reason;
  return "effect_in_flight";
}
export function completedTs(
  effect: ExecuteProviderEffectResult,
): string | null {
  return effect.outcome === "accepted" || effect.outcome === "confirmed"
    ? effect.externalId
    : null;
}
export async function postEffect(
  ports: SlackSubmissionPorts,
  state: SlackSubmissionDelivery,
  input: Readonly<{
    effectName: string;
    subjectId: string;
    metadata: SlackMessageMetadata;
    message: SlackSubmissionMessage;
    /** The same message without images, sent once if Slack answers `invalid_blocks`. */
    imageless?: SlackSubmissionMessage;
    threadTs?: string;
    plainText?: boolean;
    root?: boolean;
    retryDefiniteRejection?: boolean;
  }>,
): Promise<
  ExecuteProviderEffectResult & Readonly<{ retryAfterSeconds: number | null }>
> {
  const channelId = state.channelExternalId;
  if (channelId === null) throw new Error("submission_channel_missing");
  let retryAfterSeconds: number | null = null;
  const effect = await executeProviderEffect(
    ports,
    {
      fingerprint: {
        effectName: input.effectName,
        subjectId: input.subjectId,
        provider: "slack",
      },
      requestFingerprintToken: state.actionNonce,
      resourceType: "slack_message",
      perform: async () => {
        if (input.root || input.effectName === "slack_submission_transcript") {
          const current = await ports.store.loadSubmissionDelivery(
            state.submissionId,
          );
          if (
            current === null ||
            current.status === "withdrawn" ||
            (input.root && !current.channelReady) ||
            current.channelExternalId !== channelId
          ) {
            return {
              outcome: "rejected",
              errorCode:
                current?.status === "withdrawn"
                  ? "submission_withdrawn"
                  : "channel_unhealthy",
              kind: "transient",
              retryable: true,
            };
          }
        }
        const called = await postCardCall(
          (message) =>
            ports.slack.postMessage({
              channelId,
              ...message,
              metadata: input.metadata,
              ...(input.threadTs === undefined
                ? {}
                : { threadTs: input.threadTs }),
              ...(input.plainText === undefined
                ? {}
                : { plainText: input.plainText }),
            }),
          input.message,
          input.imageless ?? null,
          (seconds) => {
            retryAfterSeconds = seconds;
          },
        );
        return called.outcome === "rejected" && input.retryDefiniteRejection
          ? { ...called, retryable: true }
          : called;
      },
      reconcile: () =>
        reconcileMessage(
          ports.slack,
          channelId,
          input.metadata,
          input.threadTs,
          (seconds) => {
            retryAfterSeconds = seconds;
          },
        ),
    },
    { leaseSeconds, now: ports.now() },
  );
  if (retryAfterSeconds !== null && retryAfterSeconds > 0) {
    await ports.store.deferSubmissionDelivery({
      submissionId: state.submissionId,
      retryAfterSeconds,
      now: ports.now(),
    });
  }
  if (
    completedTs(effect) === null &&
    effect.outcome !== "in_flight" &&
    state.channelId !== null
  )
    await ports.observeFailure(state.channelId);
  return { ...effect, retryAfterSeconds };
}

async function ensurePermalink(
  ports: SlackSubmissionPorts,
  state: SlackSubmissionDelivery,
): Promise<SlackSubmissionResult | null> {
  if (
    state.cardUrl !== null ||
    state.cardMessageTs === null ||
    state.channelExternalId === null
  )
    return null;
  let response;
  try {
    response = await ports.slack.getPermalink({
      channelId: state.channelExternalId,
      ts: state.cardMessageTs,
    });
  } catch {
    return result("retry", "permalink_unavailable");
  }
  if (!response.ok) {
    if (response.retryAfterSeconds !== undefined)
      await ports.store.deferSubmissionDelivery({
        submissionId: state.submissionId,
        retryAfterSeconds: response.retryAfterSeconds,
        now: ports.now(),
      });
    return {
      ...result("retry", "permalink_unavailable"),
      retryAfterSeconds: response.retryAfterSeconds ?? null,
    };
  }
  const receipt = await ports.store.recordSubmissionCardPermalink({
    submissionId: state.submissionId,
    cardMessageTs: state.cardMessageTs,
    permalink: response.value.permalink,
  });
  return ["recorded", "replayed"].includes(receipt.outcome)
    ? null
    : result("retry", "permalink_receipt_refused");
}

/** Claim, all personal content, provider calls and settlement stay inside one sensitive step. */
export async function postSubmissionCard(
  ports: SlackSubmissionPorts,
  submissionId: string,
  correlationId: string,
): Promise<SlackSubmissionResult> {
  let state = await ports.store.loadSubmissionDelivery(submissionId);
  if (state === null) return result("not_found");
  const enabled = ports.enabled && ports.signingSecret !== "";
  const wait = deferred(state, ports.now());
  if (enabled && wait !== null) return wait;
  if (!enabled || state.cardMessageTs === null) {
    const claim = await ports.store.claimSubmissionDelivery({
      submissionId,
      workerId: "post-submission-card-v1",
      claimToken: ports.claimToken(),
      leaseSeconds,
      now: ports.now(),
      gateEnabled: enabled,
    });
    if (!enabled) return result("held", "gate_off");
    if (claim.outcome === "held") return result("held", claim.holdReason);
    if (claim.outcome === "already_claimed")
      return result("retry", "claim_busy");
    if (claim.outcome === "not_found") return result("not_found");
    if (claim.outcome !== "claimed") return result("settled");
    state = await ports.store.loadSubmissionDelivery(submissionId);
    if (state === null) return result("not_found");
  }
  if (state.channelExternalId === null || state.claimToken === null)
    return result("settled");
  if (state.cardMessageTs === null) {
    const reference = await signActionReference(
      {
        submissionId,
        nonce: state.actionNonce,
        expiresAt: new Date(
          Date.parse(state.postRequestedAt) + 365 * 24 * 60 * 60 * 1000,
        ),
      },
      ports.signingSecret,
    );
    const metadata = {
      eventType: "provena_submission",
      eventPayload: { nonce: state.actionNonce },
    };
    const bare = withoutImages(state);
    const effect = await postEffect(ports, state, {
      effectName: "slack_submission_card",
      subjectId: submissionId,
      message: ports.composer.card(state, reference),
      ...(bare === null
        ? {}
        : { imageless: ports.composer.card(bare, reference) }),
      metadata,
      root: true,
      plainText: true,
    });
    const ts = completedTs(effect);
    if (ts === null) {
      const reason = effectReason(effect);
      if (reason === "submission_withdrawn") return result("settled");
      if (effect.outcome === "in_flight") return result("retry", reason);
      const retryable =
        effect.outcome === "failed" &&
        (isRetryableSlackError(reason) || reason === "channel_unhealthy");
      const settled = await ports.store.settleSubmissionDelivery({
        submissionId,
        claimToken: state.claimToken,
        outcome: retryable ? "retry" : "failed",
        messageTs: null,
        channelExternalId: state.channelExternalId,
        errorCode: reason,
        now: ports.now(),
        correlationId,
        retryAfterSeconds: effect.retryAfterSeconds,
      });
      return {
        ...result(
          settled.outcome === "retry_requested" ? "retry" : "failed",
          reason,
        ),
        retryAfterSeconds: effect.retryAfterSeconds,
      };
    }
    const settled = await ports.store.settleSubmissionDelivery({
      submissionId,
      claimToken: state.claimToken,
      outcome: "posted",
      messageTs: ts,
      channelExternalId: state.channelExternalId,
      errorCode: null,
      now: ports.now(),
      correlationId,
    });
    if (settled.outcome === "claim_lost") return result("retry", "claim_lost");
    state = await ports.store.loadSubmissionDelivery(submissionId);
    if (state === null) return result("not_found");
  }
  const permalinkResult = await ensurePermalink(ports, state);
  if (permalinkResult !== null && (permalinkResult.retryAfterSeconds ?? 0) > 0)
    return permalinkResult;
  if (state.status === "withdrawn") {
    const updated = await updateSubmissionCard(ports, submissionId);
    return updated.outcome === "updated" || updated.outcome === "settled"
      ? (permalinkResult ?? updated)
      : updated;
  }
  if (state.cardMessageTs === null || state.claimToken === null)
    return result("retry", "card_unsettled");
  if (state.transcriptPostedAt !== null)
    return permalinkResult ?? result("settled");
  const texts = ports.composer.transcript(state);
  const chunks: { ts: string; text: string }[] = [];
  for (const [ordinal, chunk] of texts.entries()) {
    const message = typeof chunk === "string" ? { text: chunk } : chunk;
    const text = message.text;
    const stored = state.postedTranscriptChunks.find(
      (chunk) => chunk.ordinal === ordinal,
    );
    if (stored !== undefined) {
      if (stored.text !== text)
        throw new Error("submission_transcript_changed");
      chunks.push({ ts: stored.ts, text });
      continue;
    }
    const effect = await postEffect(ports, state, {
      effectName: "slack_submission_transcript",
      subjectId: deriveEffectSubject(provenaEffectSubjectNamespace, [
        submissionId,
        "transcript",
        String(ordinal),
      ]),
      message,
      threadTs: state.cardMessageTs,
      plainText: true,
      metadata: {
        eventType: transcriptMetadataType,
        eventPayload: { nonce: state.actionNonce, ordinal: String(ordinal) },
      },
    });
    const ts = completedTs(effect);
    if (ts === null && effectReason(effect) === "submission_withdrawn")
      return updateSubmissionCard(ports, submissionId);
    if (ts === null)
      return {
        ...result("retry", effectReason(effect)),
        retryAfterSeconds: effect.retryAfterSeconds,
      };
    const recorded = await ports.store.recordSubmissionTranscriptChunk({
      submissionId,
      claimToken: state.claimToken,
      ordinal,
      ts,
      text,
    });
    if (!["recorded", "replayed"].includes(recorded.outcome))
      return result("retry", "transcript_receipt_refused");
    chunks.push({ ts, text });
  }
  const recorded = await ports.store.recordSubmissionTranscriptPosted({
    submissionId,
    claimToken: state.claimToken,
    chunks,
    now: ports.now(),
  });
  return ["recorded", "replayed"].includes(recorded.outcome)
    ? (permalinkResult ?? result("posted"))
    : result("retry", "transcript_receipt_refused");
}

/** Withdrawal is a repeatable rewrite; its appended thread notice is an at-most-once effect. */
export async function updateSubmissionCard(
  ports: SlackSubmissionPorts,
  submissionId: string,
): Promise<SlackSubmissionResult> {
  if (!ports.enabled) return result("held", "gate_off");
  const state = await ports.store.loadSubmissionDelivery(submissionId);
  if (state === null) return result("not_found");
  const wait = deferred(state, ports.now());
  if (wait !== null) return wait;
  if (state.status !== "withdrawn" || state.cardUpdatedAt !== null)
    return result("settled");
  if (state.cardMessageTs === null || state.channelExternalId === null)
    return result("retry", "card_unsettled");
  const channelId = state.channelExternalId;
  const ts = state.cardMessageTs;
  let retryAfterSeconds: number | null = null;
  const updated = await executeProviderEffect(
    ports,
    {
      fingerprint: {
        effectName: "slack_submission_withdraw",
        subjectId: submissionId,
        provider: "slack",
      },
      requestFingerprintToken: state.actionNonce,
      resourceType: "slack_message",
      perform: () => {
        const bare = withoutImages(state);
        return postCardCall(
          (message) =>
            ports.slack.updateMessage({
              channelId,
              ts,
              ...message,
              plainText: true,
            }),
          ports.composer.withdrawnCard(state),
          bare === null ? null : ports.composer.withdrawnCard(bare),
          (seconds) => {
            retryAfterSeconds = seconds;
          },
        );
      },
      // chat.update replaces the exact same card with the exact frozen withdrawal.
      // Repeating this overwrite is safe; unlike posting it creates no new message.
      reconcile: async () => ({ state: "absent", observedAt: ports.now() }),
    },
    { leaseSeconds, now: ports.now() },
  );
  if (retryAfterSeconds !== null && retryAfterSeconds > 0)
    await ports.store.deferSubmissionDelivery({
      submissionId,
      retryAfterSeconds,
      now: ports.now(),
    });
  if (completedTs(updated) === null) {
    if (state.channelId !== null) await ports.observeFailure(state.channelId);
    return { ...result("retry", effectReason(updated)), retryAfterSeconds };
  }
  const effect = await postEffect(ports, state, {
    effectName: "slack_submission_withdraw_notice",
    subjectId: submissionId,
    message: { text: ports.composer.withdrawnNotice() },
    threadTs: ts,
    plainText: true,
    metadata: {
      eventType: withdrawalMetadataType,
      eventPayload: { nonce: state.actionNonce },
    },
  });
  const noticeTs = completedTs(effect);
  if (noticeTs === null)
    return {
      ...result("retry", effectReason(effect)),
      retryAfterSeconds: effect.retryAfterSeconds,
    };
  const marked = await ports.store.markSubmissionCardUpdated({
    submissionId,
    cardMessageTs: ts,
    noticeTs,
    now: ports.now(),
  });
  return ["recorded", "replayed"].includes(marked.outcome)
    ? result("updated")
    : result("retry", "withdrawal_receipt_refused");
}
