/**
 * ADR 0004's Slack Connect compatibility spike (`docs/plans/slack/spike.md`).
 * Everything Slack-facing takes an injected `fetch` and a record sink, so the
 * tests serve fakes and nothing here reaches a socket on its own.
 *
 * The spike runs against two Slack developer sandboxes joined by Slack
 * Connect and proves, with the app installed in one of them only, what a
 * person in the other can do: press the card's buttons, open and submit the
 * two modals, and have their thread messages reach us. Each recorded line
 * carries identifiers, lengths and outcomes: never message text, a display
 * name beyond its first character, or an unredacted address.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

import { redactAddress } from "./instantly-reply-spike-core.ts";

export const slackApiBaseUrl = "https://slack.com/api";
/** Slack rejects a request whose timestamp is more than five minutes old. */
const signatureWindowSeconds = 300;
/** Slack drops the interaction when the acknowledgement takes longer. */
export const interactionAckDeadlineMs = 3_000;

export const approveActionId = "submission.approve.v1";
export const passActionId = "submission.pass.v1";
export const approveModalCallbackId = "submission.approve_modal.v1";
export const passModalCallbackId = "submission.pass_modal.v1";
export const passReasonsBlockId = "pass_reasons";
export const passReasonsActionId = "reasons";
export const passNoteBlockId = "pass_note";
export const passNoteActionId = "note";
export const approveNoteBlockId = "approve_note";
export const approveNoteActionId = "note";

/** The fixed reasons a thin Role Brain still leaves a client to tap (D7). */
export const spikePassReasons = Object.freeze([
  { value: "too_senior", label: "Too senior" },
  { value: "too_junior", label: "Too junior" },
  { value: "wrong_domain", label: "Wrong domain" },
  { value: "already_known", label: "We already know this person" },
]);

export type SlackApiResponse = Readonly<{
  ok: boolean;
  error?: string;
  [key: string]: unknown;
}>;

export type SlackCall = Readonly<{
  method: string;
  ok: boolean;
  error: string | null;
  scopes: readonly string[] | null;
  elapsedMs: number;
  observedAt: string;
}>;

export type SlackFetch = (
  input: string,
  init: Readonly<{
    method: "POST";
    headers: Record<string, string>;
    body: string;
  }>,
) => Promise<
  Readonly<{
    status: number;
    headers: Readonly<{ get: (name: string) => string | null }>;
    text: () => Promise<string>;
  }>
>;

export type SlackApiDependencies = Readonly<{
  botToken: string;
  fetchApi: SlackFetch;
  now: () => Date;
  record: (line: SpikeRecord) => void;
}>;

/**
 * Slack's read methods (`users.info`, `conversations.info`, `chat.getPermalink`)
 * refuse a JSON body; form encoding is what every method accepts, with a
 * nested value such as `blocks` or `view` carried as its JSON text.
 */
export function encodeSlackForm(payload: Record<string, unknown>): string {
  const form = new URLSearchParams();
  for (const [key, value] of Object.entries(payload)) {
    if (value === undefined || value === null) continue;
    form.set(key, typeof value === "string" ? value : JSON.stringify(value));
  }
  return form.toString();
}

/** One Web API call, recorded by method, outcome and granted scopes only. */
export async function callSlackApi(
  dependencies: SlackApiDependencies,
  method: string,
  payload: Record<string, unknown>,
): Promise<SlackApiResponse> {
  const started = dependencies.now();
  const response = await dependencies.fetchApi(`${slackApiBaseUrl}/${method}`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${dependencies.botToken}`,
      "content-type": "application/x-www-form-urlencoded; charset=utf-8",
    },
    body: encodeSlackForm(payload),
  });
  const text = await response.text();
  let parsed: SlackApiResponse;
  try {
    parsed = JSON.parse(text) as SlackApiResponse;
  } catch {
    parsed = { ok: false, error: `http_${response.status}_not_json` };
  }
  const scopesHeader = response.headers.get("x-oauth-scopes");
  const call: SlackCall = {
    method,
    ok: parsed.ok === true,
    error: parsed.ok === true ? null : (parsed.error ?? "unknown_error"),
    scopes: scopesHeader
      ? scopesHeader
          .split(",")
          .map((scope) => scope.trim())
          .filter((scope) => scope !== "")
      : null,
    elapsedMs: dependencies.now().getTime() - started.getTime(),
    observedAt: started.toISOString(),
  };
  dependencies.record({ kind: "api_call", ...call });
  return parsed;
}

export type SignatureCheck =
  | Readonly<{ ok: true }>
  | Readonly<{
      ok: false;
      reason: "missing_headers" | "stale_timestamp" | "bad_signature";
    }>;

/**
 * Slack's `v0` request signature over the raw body. The body must be the
 * exact bytes Slack sent; decoding before verifying breaks the check.
 */
export function verifySlackSignature(
  signingSecret: string,
  headers: Readonly<{ signature: string | null; timestamp: string | null }>,
  rawBody: string,
  now: Date,
): SignatureCheck {
  if (!headers.signature || !headers.timestamp) {
    return { ok: false, reason: "missing_headers" };
  }
  const timestamp = Number(headers.timestamp);
  if (
    !Number.isFinite(timestamp) ||
    Math.abs(now.getTime() / 1000 - timestamp) > signatureWindowSeconds
  ) {
    return { ok: false, reason: "stale_timestamp" };
  }
  const expected = `v0=${createHmac("sha256", signingSecret)
    .update(`v0:${headers.timestamp}:${rawBody}`, "utf8")
    .digest("hex")}`;
  const expectedBytes = Buffer.from(expected, "utf8");
  const receivedBytes = Buffer.from(headers.signature, "utf8");
  if (
    expectedBytes.length !== receivedBytes.length ||
    !timingSafeEqual(expectedBytes, receivedBytes)
  ) {
    return { ok: false, reason: "bad_signature" };
  }
  return { ok: true };
}

/** `Jane Doe` → `J***`: enough to tell two people apart in the record. */
export function redactName(value: string | undefined): string {
  const trimmed = value?.trim() ?? "";
  return trimmed === "" ? "<empty>" : `${trimmed.slice(0, 1)}***`;
}

export type SpikeRecord =
  | (Readonly<{ kind: "api_call" }> & SlackCall)
  | Readonly<{
      kind: "identity";
      teamId: string;
      botUserId: string;
      observedAt: string;
    }>
  | Readonly<{
      kind: "channel_created";
      channelId: string;
      isPrivate: boolean;
      inviteOk: boolean;
      inviteId: string | null;
      inviteError: string | null;
      invitedEmail: string;
      observedAt: string;
    }>
  | Readonly<{
      kind: "channel_info";
      channelId: string;
      isPrivate: boolean;
      isExtShared: boolean;
      isArchived: boolean;
      sharedTeamIds: readonly string[];
      observedAt: string;
    }>
  | Readonly<{
      kind: "card_posted";
      reference: string;
      channelId: string;
      messageTs: string;
      transcriptOk: boolean;
      observedAt: string;
    }>
  | Readonly<{
      kind: "interaction";
      interactionType: "block_actions" | "view_submission";
      actionId: string | null;
      callbackId: string | null;
      userId: string;
      userTeamId: string | null;
      external: boolean;
      channelId: string | null;
      messageTs: string | null;
      isExtSharedChannel: boolean | null;
      outcome:
        | "modal_opened"
        | "modal_open_failed"
        | "refused_provena_member"
        | "already_decided"
        | "unknown_reference"
        | "pass_rejected_empty"
        | "decision_recorded"
        | "ignored";
      decision: "approve" | "pass" | null;
      reasonCount: number;
      noteLength: number;
      ackMs: number;
      observedAt: string;
    }>
  | Readonly<{
      kind: "event";
      eventId: string;
      eventType: string;
      subtype: string | null;
      userId: string | null;
      userTeamId: string | null;
      external: boolean | null;
      channelId: string | null;
      messageTs: string | null;
      threadTs: string | null;
      textLength: number | null;
      isExtSharedChannel: boolean | null;
      fromBot: boolean;
      duplicate: boolean;
      observedAt: string;
    }>
  | Readonly<{
      kind: "user_lookup";
      userId: string;
      ok: boolean;
      error: string | null;
      userTeamId: string | null;
      isStranger: boolean | null;
      displayName: string;
      observedAt: string;
    }>
  | Readonly<{
      kind: "length_probe";
      characters: number;
      ok: boolean;
      error: string | null;
      observedAt: string;
    }>
  | Readonly<{
      kind: "mark";
      check: SpikeCheckId;
      outcome: "pass" | "fail" | "blocked";
      note: string;
      observedAt: string;
    }>;

export type SpikeCheckId =
  "S1" | "S2" | "S3" | "S4" | "S5" | "S6" | "S7" | "S8" | "S9" | "S10" | "S11";

export const spikeCheckIds: readonly SpikeCheckId[] = Object.freeze([
  "S1",
  "S2",
  "S3",
  "S4",
  "S5",
  "S6",
  "S7",
  "S8",
  "S9",
  "S10",
  "S11",
]);

export type CardState = Readonly<{
  reference: string;
  channelId: string;
  messageTs: string;
  candidateLabel: string;
  decided: Readonly<{
    decision: "approve" | "pass";
    byUserId: string;
  }> | null;
}>;

export type CardStore = Readonly<{
  get: (reference: string) => CardState | undefined;
  put: (card: CardState) => void;
}>;

function plainText(text: string) {
  return { type: "plain_text", text, emoji: false } as const;
}

function markdown(text: string) {
  return { type: "mrkdwn", text } as const;
}

/**
 * The candidate card as V1-CLI-1 draws it: Role, name, headline, note,
 * LinkedIn, and the two buttons whose `value` is an opaque reference (E4).
 * Sample content only; the spike never posts a real candidate.
 */
export function buildCardBlocks(
  reference: string,
  input: Readonly<{
    roleTitle: string;
    candidateName: string;
    headline: string | null;
    note: string;
    linkedinUrl: string | null;
    submittedBy: string;
  }>,
) {
  const linkedin = input.linkedinUrl
    ? `<${input.linkedinUrl}|LinkedIn>`
    : "No LinkedIn on file";
  const heading = input.headline
    ? `*${input.candidateName}*\n${input.headline}`
    : `*${input.candidateName}*`;
  return [
    {
      type: "context",
      elements: [
        markdown(`*${input.roleTitle}* · submitted by ${input.submittedBy}`),
      ],
    },
    { type: "section", text: markdown(heading) },
    { type: "section", text: markdown(input.note) },
    { type: "context", elements: [markdown(linkedin)] },
    {
      type: "actions",
      block_id: "decision",
      elements: [
        {
          type: "button",
          action_id: approveActionId,
          text: plainText("Approve intro"),
          style: "primary",
          value: reference,
        },
        {
          type: "button",
          action_id: passActionId,
          text: plainText("Pass"),
          value: reference,
        },
      ],
    },
  ];
}

/** The card after a decision: same facts, the buttons replaced by the outcome (C3, D5). */
export function buildDecidedCardBlocks(
  input: Readonly<{
    roleTitle: string;
    candidateName: string;
    headline: string | null;
    note: string;
    linkedinUrl: string | null;
    submittedBy: string;
  }>,
  decision: Readonly<{
    decision: "approve" | "pass";
    byLabel: string;
    reasonLabels: readonly string[];
    decidedOn: string;
  }>,
) {
  const base = buildCardBlocks("decided", input).slice(0, -1);
  const line =
    decision.decision === "approve"
      ? `✅ *Approved* by ${decision.byLabel} · ${decision.decidedOn}`
      : `⛔ *Passed* by ${decision.byLabel} · ${decision.decidedOn}${
          decision.reasonLabels.length > 0
            ? ` · ${decision.reasonLabels.join(", ")}`
            : ""
        }`;
  return [...base, { type: "section", text: markdown(line) }];
}

export function buildApproveModal(reference: string, candidateName: string) {
  return {
    type: "modal",
    callback_id: approveModalCallbackId,
    private_metadata: reference,
    title: plainText("Approve intro"),
    submit: plainText("Approve"),
    close: plainText("Cancel"),
    blocks: [
      {
        type: "section",
        text: markdown(
          `Approve an intro to *${candidateName}*? The CPL will send it.`,
        ),
      },
      {
        type: "input",
        block_id: approveNoteBlockId,
        optional: true,
        label: plainText("Note for the CPL (optional)"),
        element: {
          type: "plain_text_input",
          action_id: approveNoteActionId,
          multiline: true,
        },
      },
    ],
  };
}

export function buildPassModal(reference: string, candidateName: string) {
  return {
    type: "modal",
    callback_id: passModalCallbackId,
    private_metadata: reference,
    title: plainText("Pass"),
    submit: plainText("Pass"),
    close: plainText("Cancel"),
    blocks: [
      {
        type: "section",
        text: markdown(
          `Passing on *${candidateName}*. Tell us why so the next batch is better.`,
        ),
      },
      {
        type: "input",
        block_id: passReasonsBlockId,
        optional: true,
        label: plainText("Reasons"),
        element: {
          type: "checkboxes",
          action_id: passReasonsActionId,
          options: spikePassReasons.map((reason) => ({
            text: plainText(reason.label),
            value: reason.value,
          })),
        },
      },
      {
        type: "input",
        block_id: passNoteBlockId,
        optional: true,
        label: plainText("Anything else"),
        element: {
          type: "plain_text_input",
          action_id: passNoteActionId,
          multiline: true,
        },
      },
    ],
  };
}

type ViewStateValues = Record<
  string,
  Record<
    string,
    Readonly<{
      type?: string;
      value?: string | null;
      selected_options?: readonly Readonly<{ value: string }>[];
    }>
  >
>;

export type PassSubmission = Readonly<{
  reasons: readonly string[];
  note: string;
}>;

/** D3: at least one reason ticked or some real text typed; otherwise refuse by field. */
export function readPassSubmission(
  values: ViewStateValues,
):
  | Readonly<{ ok: true; value: PassSubmission }>
  | Readonly<{ ok: false; errors: Record<string, string> }> {
  const reasons =
    values[passReasonsBlockId]?.[passReasonsActionId]?.selected_options?.map(
      (option) => option.value,
    ) ?? [];
  const note = values[passNoteBlockId]?.[passNoteActionId]?.value?.trim() ?? "";
  if (reasons.length === 0 && note === "") {
    return {
      ok: false,
      errors: {
        [passReasonsBlockId]: "Pick a reason or tell us why below.",
      },
    };
  }
  return { ok: true, value: { reasons, note } };
}

export function readApproveNote(values: ViewStateValues): string {
  return values[approveNoteBlockId]?.[approveNoteActionId]?.value?.trim() ?? "";
}

export type InteractionPayload = Readonly<{
  type: string;
  trigger_id?: string;
  user?: Readonly<{ id: string; team_id?: string; name?: string }>;
  team?: Readonly<{ id: string }> | null;
  channel?: Readonly<{ id: string }>;
  message?: Readonly<{ ts: string }>;
  actions?: readonly Readonly<{ action_id: string; value?: string }>[];
  view?: Readonly<{
    callback_id: string;
    private_metadata?: string;
    state?: Readonly<{ values: ViewStateValues }>;
  }>;
  is_ext_shared_channel?: boolean;
}>;

export type InteractionResponse = Readonly<{
  status: number;
  body: string;
}>;

export type InteractionDependencies = SlackApiDependencies &
  Readonly<{
    ownTeamId: string;
    cards: CardStore;
    cardContent: Parameters<typeof buildCardBlocks>[1];
  }>;

/**
 * One button press or modal submission, handled as the product would:
 * Provena's own members are refused (E6), an already-decided card answers
 * privately (E1), a modal opens on the short-lived `trigger_id`, and a Pass
 * with nothing in it is sent back as a field error (D3).
 */
export async function handleInteraction(
  dependencies: InteractionDependencies,
  payload: InteractionPayload,
): Promise<InteractionResponse> {
  const started = dependencies.now();
  const userId = payload.user?.id ?? "unknown";
  const userTeamId = payload.user?.team_id ?? null;
  const external = userTeamId !== null && userTeamId !== dependencies.ownTeamId;
  const base = {
    kind: "interaction" as const,
    userId,
    userTeamId,
    external,
    channelId: payload.channel?.id ?? null,
    messageTs: payload.message?.ts ?? null,
    isExtSharedChannel: payload.is_ext_shared_channel ?? null,
    decision: null,
    reasonCount: 0,
    noteLength: 0,
    observedAt: started.toISOString(),
  };
  const finish = (
    partial: Omit<
      Extract<SpikeRecord, { kind: "interaction" }>,
      keyof typeof base | "ackMs"
    > &
      Partial<
        Pick<
          Extract<SpikeRecord, { kind: "interaction" }>,
          "decision" | "reasonCount" | "noteLength"
        >
      >,
    response: InteractionResponse,
  ): InteractionResponse => {
    dependencies.record({
      ...base,
      ...partial,
      ackMs: dependencies.now().getTime() - started.getTime(),
    });
    return response;
  };
  const ok: InteractionResponse = { status: 200, body: "" };

  if (payload.type === "block_actions") {
    const action = payload.actions?.[0];
    const reference = action?.value ?? "";
    const card = dependencies.cards.get(reference);
    const meta = {
      interactionType: "block_actions" as const,
      actionId: action?.action_id ?? null,
      callbackId: null,
    };
    if (
      !action ||
      (action.action_id !== approveActionId &&
        action.action_id !== passActionId)
    ) {
      return finish({ ...meta, outcome: "ignored" }, ok);
    }
    if (!card) {
      return finish({ ...meta, outcome: "unknown_reference" }, ok);
    }
    if (!external) {
      await callSlackApi(dependencies, "chat.postEphemeral", {
        channel: card.channelId,
        user: userId,
        text: "Only the client decides on a candidate. Record a correction in Provena OS if you need to.",
      });
      return finish({ ...meta, outcome: "refused_provena_member" }, ok);
    }
    if (card.decided) {
      await callSlackApi(dependencies, "chat.postEphemeral", {
        channel: card.channelId,
        user: userId,
        text: `This candidate was already ${card.decided.decision === "approve" ? "approved" : "passed on"}.`,
      });
      return finish({ ...meta, outcome: "already_decided" }, ok);
    }
    const view =
      action.action_id === approveActionId
        ? buildApproveModal(reference, card.candidateLabel)
        : buildPassModal(reference, card.candidateLabel);
    const opened = await callSlackApi(dependencies, "views.open", {
      trigger_id: payload.trigger_id,
      view,
    });
    return finish(
      { ...meta, outcome: opened.ok ? "modal_opened" : "modal_open_failed" },
      ok,
    );
  }

  if (payload.type === "view_submission") {
    const reference = payload.view?.private_metadata ?? "";
    const card = dependencies.cards.get(reference);
    const values = payload.view?.state?.values ?? {};
    const meta = {
      interactionType: "view_submission" as const,
      actionId: null,
      callbackId: payload.view?.callback_id ?? null,
    };
    if (!card) {
      return finish({ ...meta, outcome: "unknown_reference" }, ok);
    }
    if (card.decided) {
      return finish({ ...meta, outcome: "already_decided" }, ok);
    }
    let decision: "approve" | "pass";
    let reasons: readonly string[] = [];
    let note = "";
    if (payload.view?.callback_id === passModalCallbackId) {
      const read = readPassSubmission(values);
      if (!read.ok) {
        return finish(
          { ...meta, outcome: "pass_rejected_empty", decision: "pass" },
          {
            status: 200,
            body: JSON.stringify({
              response_action: "errors",
              errors: read.errors,
            }),
          },
        );
      }
      decision = "pass";
      reasons = read.value.reasons;
      note = read.value.note;
    } else if (payload.view?.callback_id === approveModalCallbackId) {
      decision = "approve";
      note = readApproveNote(values);
    } else {
      return finish({ ...meta, outcome: "ignored" }, ok);
    }
    dependencies.cards.put({
      ...card,
      decided: { decision, byUserId: userId },
    });
    await callSlackApi(dependencies, "chat.update", {
      channel: card.channelId,
      ts: card.messageTs,
      text: `${card.candidateLabel}: ${decision === "approve" ? "approved" : "passed"}`,
      blocks: buildDecidedCardBlocks(dependencies.cardContent, {
        decision,
        byLabel:
          redactName(payload.user?.name) === "<empty>"
            ? "the client"
            : `<@${userId}>`,
        reasonLabels: reasons.map(
          (value) =>
            spikePassReasons.find((reason) => reason.value === value)?.label ??
            value,
        ),
        decidedOn: started.toISOString().slice(0, 10),
      }),
    });
    await callSlackApi(dependencies, "chat.postMessage", {
      channel: card.channelId,
      thread_ts: card.messageTs,
      text:
        decision === "approve"
          ? "Approved. The Provena CPL will send the intro from here."
          : "Passed. Thank you, the reason is recorded.",
    });
    return finish(
      {
        ...meta,
        outcome: "decision_recorded",
        decision,
        reasonCount: reasons.length,
        noteLength: note.length,
      },
      ok,
    );
  }

  return finish(
    {
      interactionType: "block_actions",
      actionId: null,
      callbackId: null,
      outcome: "ignored",
    },
    ok,
  );
}

export type EventEnvelope = Readonly<{
  type: string;
  challenge?: string;
  event_id?: string;
  is_ext_shared_channel?: boolean;
  event?: Readonly<{
    type: string;
    subtype?: string;
    user?: string;
    team?: string;
    user_team?: string;
    bot_id?: string;
    channel?: string;
    ts?: string;
    thread_ts?: string;
    text?: string;
    message?: Readonly<{
      user?: string;
      text?: string;
      ts?: string;
      thread_ts?: string;
      bot_id?: string;
    }>;
    previous_message?: Readonly<{ ts?: string }>;
  }>;
}>;

export type EventDependencies = Readonly<{
  ownTeamId: string;
  botUserId: string;
  now: () => Date;
  record: (line: SpikeRecord) => void;
  seenEventIds: Set<string>;
}>;

/**
 * One Events API delivery. Message text is measured, never stored; the bot's
 * own posts are marked so the report can exclude them; a repeated event id is
 * recorded as a duplicate rather than dropped, because the duplicate itself is
 * what S5 wants to see.
 */
export function handleEvent(
  dependencies: EventDependencies,
  envelope: EventEnvelope,
): InteractionResponse {
  if (envelope.type === "url_verification") {
    return {
      status: 200,
      body: JSON.stringify({ challenge: envelope.challenge ?? "" }),
    };
  }
  if (envelope.type !== "event_callback" || !envelope.event) {
    return { status: 200, body: "" };
  }
  const event = envelope.event;
  const inner = event.message;
  const userId = event.user ?? inner?.user ?? null;
  const userTeamId = event.user_team ?? event.team ?? null;
  const fromBot =
    event.bot_id !== undefined ||
    inner?.bot_id !== undefined ||
    (userId !== null && userId === dependencies.botUserId);
  const eventId = envelope.event_id ?? "missing";
  const duplicate = dependencies.seenEventIds.has(eventId);
  dependencies.seenEventIds.add(eventId);
  const text = event.text ?? inner?.text ?? null;
  dependencies.record({
    kind: "event",
    eventId,
    eventType: event.type,
    subtype: event.subtype ?? null,
    userId,
    userTeamId,
    external:
      userTeamId === null ? null : userTeamId !== dependencies.ownTeamId,
    channelId: event.channel ?? null,
    messageTs: inner?.ts ?? event.previous_message?.ts ?? event.ts ?? null,
    threadTs: event.thread_ts ?? inner?.thread_ts ?? null,
    textLength: text === null ? null : text.length,
    isExtSharedChannel: envelope.is_ext_shared_channel ?? null,
    fromBot,
    duplicate,
    observedAt: dependencies.now().toISOString(),
  });
  return { status: 200, body: "" };
}

export type CheckOutcome = "pass" | "fail" | "blocked" | "untested";

export type SpikeReport = Readonly<{
  checks: Readonly<
    Record<SpikeCheckId, Readonly<{ outcome: CheckOutcome; evidence: string }>>
  >;
  verdict: "pass" | "incomplete" | "fail";
  slowestAckMs: number | null;
  grantedScopes: readonly string[] | null;
}>;

/**
 * S1–S11 from the recorded lines alone (`docs/plans/slack/spike.md`). A
 * manual `mark` overrides what the lines say, so an observation the record
 * cannot capture (a client admin's app block) still lands in the report.
 */
export function buildSpikeReport(records: readonly SpikeRecord[]): SpikeReport {
  const of = <K extends SpikeRecord["kind"]>(kind: K) =>
    records.filter(
      (record): record is Extract<SpikeRecord, { kind: K }> =>
        record.kind === kind,
    );
  const interactions = of("interaction");
  const events = of("event");
  const calls = of("api_call");
  const marks = of("mark");

  const externalModalOpened = interactions.some(
    (line) => line.external && line.outcome === "modal_opened",
  );
  const externalSubmission = interactions.some(
    (line) =>
      line.external &&
      line.interactionType === "view_submission" &&
      line.outcome === "decision_recorded",
  );
  const emptyPassRejected = interactions.some(
    (line) => line.outcome === "pass_rejected_empty",
  );
  const externalClick = interactions.some(
    (line) =>
      line.external &&
      line.interactionType === "block_actions" &&
      line.outcome !== "ignored",
  );
  const channels = of("channel_created");
  const inviteOk = channels.some((line) => line.inviteOk);
  const infos = of("channel_info");
  const sharedInfo = infos.some((line) => line.isExtShared);
  const inviteAccepted = events.some(
    (line) => line.eventType === "shared_channel_invite_accepted",
  );
  const externalThreadMessage = events.some(
    (line) =>
      line.external === true &&
      line.eventType === "message" &&
      line.threadTs !== null &&
      !line.fromBot,
  );
  const externalEdit = events.some(
    (line) =>
      line.eventType === "message" && line.subtype === "message_changed",
  );
  const externalDelete = events.some(
    (line) =>
      line.eventType === "message" && line.subtype === "message_deleted",
  );
  const updateOk = calls.some(
    (line) => line.method === "chat.update" && line.ok,
  );
  const ephemeralToExternal =
    calls.some((line) => line.method === "chat.postEphemeral" && line.ok) &&
    interactions.some(
      (line) => line.external && line.outcome === "already_decided",
    );
  const lookups = of("user_lookup");
  const externalLookup = lookups.some(
    (line) => line.ok && (line.isStranger === true || line.userTeamId !== null),
  );
  const leaveOrArchive = events.filter((line) =>
    [
      "member_left_channel",
      "channel_archive",
      "channel_unshared",
      "channel_deleted",
    ].includes(line.eventType),
  );
  const probes = of("length_probe");
  const largestOk = probes
    .filter((line) => line.ok)
    .reduce((max, line) => Math.max(max, line.characters), 0);
  const smallestFail = probes
    .filter((line) => !line.ok)
    .reduce(
      (min, line) => Math.min(min, line.characters),
      Number.POSITIVE_INFINITY,
    );
  const scopes =
    [...calls].reverse().find((line) => line.scopes !== null)?.scopes ?? null;
  const privateChannel = infos.some(
    (line) => line.isPrivate && line.isExtShared,
  );

  const derived: Record<
    SpikeCheckId,
    Readonly<{ outcome: CheckOutcome; evidence: string }>
  > = {
    S1:
      externalModalOpened && externalSubmission && emptyPassRejected
        ? {
            outcome: "pass",
            evidence:
              "external user opened a modal, an empty Pass was refused, and a decision was recorded",
          }
        : externalModalOpened
          ? {
              outcome: "untested",
              evidence:
                "modal opened for an external user; submit the empty Pass and then a real decision",
            }
          : interactions.some(
                (line) => line.external && line.outcome === "modal_open_failed",
              )
            ? {
                outcome: "fail",
                evidence: "views.open failed for an external user's trigger_id",
              }
            : {
                outcome: "untested",
                evidence: "no external button press recorded",
              },
    S2:
      inviteOk && (inviteAccepted || sharedInfo)
        ? {
            outcome: "pass",
            evidence:
              "channel created, invitation sent by email, and the channel is now externally shared",
          }
        : inviteOk
          ? {
              outcome: "untested",
              evidence:
                "invitation sent; accept it from the client sandbox, then run channel-info",
            }
          : channels.length > 0
            ? {
                outcome: "fail",
                evidence: `invitation failed: ${channels[channels.length - 1]?.inviteError ?? "unknown"}`,
              }
            : { outcome: "untested", evidence: "create-channel not run" },
    S3: {
      outcome: "untested",
      evidence:
        "observe in the client sandbox's admin settings and record with mark",
    },
    S4: externalClick
      ? {
          outcome: "pass",
          evidence: "block_actions arrived with an external team id",
        }
      : { outcome: "untested", evidence: "no external button press recorded" },
    S5:
      externalThreadMessage && externalEdit && externalDelete
        ? {
            outcome: "pass",
            evidence: "external thread message, edit and deletion all arrived",
          }
        : externalThreadMessage
          ? {
              outcome: "untested",
              evidence:
                "external thread message arrived; edit and delete one to finish",
            }
          : {
              outcome: "untested",
              evidence: "no external thread message recorded",
            },
    S6:
      updateOk && ephemeralToExternal
        ? {
            outcome: "pass",
            evidence:
              "card updated after the decision and an already-decided ephemeral reached the external user",
          }
        : updateOk
          ? {
              outcome: "untested",
              evidence:
                "card updated; press a button on the decided card from the client side to finish",
            }
          : { outcome: "untested", evidence: "no decision recorded yet" },
    S7: externalLookup
      ? {
          outcome: "pass",
          evidence: "users.info answered for an external user",
        }
      : lookups.some((line) => !line.ok)
        ? {
            outcome: "fail",
            evidence: `users.info failed: ${lookups.find((line) => !line.ok)?.error ?? "unknown"}`,
          }
        : {
            outcome: "untested",
            evidence: "lookup-user not run for an external user",
          },
    S8:
      leaveOrArchive.length > 0
        ? {
            outcome: "pass",
            evidence: `received ${[...new Set(leaveOrArchive.map((line) => line.eventType))].join(", ")}`,
          }
        : {
            outcome: "untested",
            evidence:
              "remove the bot, archive or unshare the channel and watch for events",
          },
    S9:
      probes.length > 0
        ? {
            outcome: "pass",
            evidence: `largest accepted ${largestOk} characters${Number.isFinite(smallestFail) ? `, smallest refused ${smallestFail}` : ""}`,
          }
        : { outcome: "untested", evidence: "measure-length not run" },
    S10: scopes
      ? { outcome: "pass", evidence: `granted: ${scopes.join(" ")}` }
      : { outcome: "untested", evidence: "no API call recorded its scopes" },
    S11:
      privateChannel && externalClick
        ? {
            outcome: "pass",
            evidence:
              "the shared channel is private and external interactions arrived in it",
          }
        : {
            outcome: "untested",
            evidence:
              "run channel-info on the private shared channel after an external click",
          },
  };
  for (const mark of marks) {
    derived[mark.check] = {
      outcome: mark.outcome,
      evidence: `marked: ${mark.note}`,
    };
  }
  const outcomes = spikeCheckIds.map((id) => derived[id].outcome);
  const verdict = outcomes.includes("fail")
    ? "fail"
    : outcomes.every((outcome) => outcome === "pass")
      ? "pass"
      : "incomplete";
  const acks = interactions.map((line) => line.ackMs);
  return {
    checks: derived,
    verdict,
    slowestAckMs: acks.length > 0 ? Math.max(...acks) : null,
    grantedScopes: scopes,
  };
}

/** The Provena-side refusal (E6) is part of the evidence even though no S-check names it. */
export function provenaRefusalObserved(
  records: readonly SpikeRecord[],
): boolean {
  return records.some(
    (record) =>
      record.kind === "interaction" &&
      record.outcome === "refused_provena_member",
  );
}

export { redactAddress };
