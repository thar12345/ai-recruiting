import { z } from "zod";

const maximumEventTypeLength = 120;
const maximumIdentifierLength = 255;
const maximumEmailLength = 320;
const maximumWorkspaceLength = 200;
const maximumStepOrdinal = 10_000;
const maximumReplyBodyLength = 32_768;
export const maximumInstantlyWebhookBodyBytes = 64 * 1_024;

export const instantlyWebhookEventNames = Object.freeze([
  "campaign_completed",
  "campaign_completed_for_lead_without_reply",
  "email_bounced",
  "email_sent",
  "lead_not_interested",
  "reply_received",
  "test_event",
] as const);
export type InstantlyWebhookEventName =
  (typeof instantlyWebhookEventNames)[number];

export function isKnownInstantlyWebhookEvent(
  value: string,
): value is InstantlyWebhookEventName {
  return instantlyWebhookEventNames.some((name) => name === value);
}

const eventType = z
  .string()
  .trim()
  .min(1)
  .max(maximumEventTypeLength)
  .regex(/^[a-z][a-z0-9_]*$/);
const nullableIdentifier = z
  .string()
  .trim()
  .min(1)
  .max(maximumIdentifierLength)
  .nullish()
  .transform((value) => value ?? null);
const nullableUuid = z
  .string()
  .trim()
  .pipe(z.uuid())
  .nullish()
  .transform((value) => value?.toLowerCase() ?? null);
const nullableEmail = z
  .string()
  .trim()
  .max(maximumEmailLength)
  .pipe(z.email())
  .nullish()
  .transform((value) => value?.toLowerCase() ?? null);
const nullableText = (maximum: number) =>
  z
    .string()
    .max(maximum)
    .nullish()
    .transform((value) => value ?? null);
const nullableStep = z
  .number()
  .int()
  .nonnegative()
  .max(maximumStepOrdinal)
  .nullish()
  .transform((value) => value ?? null);
const occurredAt = z.iso.datetime({ offset: true }).transform((value) => {
  const date = new Date(value);
  return Object.freeze({ date, iso: date.toISOString() });
});

const discriminatorSchema = z.object({
  event_type: eventType,
  timestamp: occurredAt,
  workspace: z
    .string()
    .trim()
    .min(1)
    .max(maximumWorkspaceLength)
    .nullish()
    .transform((value) => value ?? null),
});
const knownEnvelopeSchema = discriminatorSchema.extend({
  campaign_id: nullableUuid,
  email_account: nullableEmail,
  email_id: nullableIdentifier,
  lead_email: nullableEmail,
  provena_enrollment_id: nullableUuid,
  step: nullableStep,
  thread_id: nullableIdentifier,
});
const replyEnvelopeSchema = knownEnvelopeSchema.extend({
  email: nullableEmail,
  reply_html: nullableText(maximumReplyBodyLength),
  reply_subject: nullableText(998),
  reply_text: nullableText(maximumReplyBodyLength),
});

export type ParsedInstantlyWebhook = Readonly<{
  eventType: string;
  leadEmail: string | null;
  mailboxAddress: string | null;
  occurredAt: Date;
  occurredAtIso: string;
  providerCampaignId: string | null;
  providerEmailId: string | null;
  providerThreadId: string | null;
  provenaEnrollmentId: string | null;
  replyHtml: string | null;
  replySenderEmail: string | null;
  replySubject: string | null;
  replyText: string | null;
  stepOrdinal: number | null;
  workspaceId: string | null;
}>;

export type InstantlyWebhookParseResult =
  | Readonly<{ ok: true; value: ParsedInstantlyWebhook }>
  | Readonly<{ errorCode: "invalid_webhook_payload"; ok: false }>;
export type InstantlyWebhookRawParseResult =
  | InstantlyWebhookParseResult
  | Readonly<{ errorCode: "webhook_payload_too_large"; ok: false }>;

const emptyEvidence = Object.freeze({
  leadEmail: null,
  mailboxAddress: null,
  providerCampaignId: null,
  providerEmailId: null,
  providerThreadId: null,
  provenaEnrollmentId: null,
  replyHtml: null,
  replySenderEmail: null,
  replySubject: null,
  replyText: null,
  stepOrdinal: null,
  workspaceId: null,
});

/** Unknown names retain only their bounded discriminator and are otherwise inert. */
export function parseInstantlyWebhookPayload(
  payload: unknown,
): InstantlyWebhookParseResult {
  const discriminator = discriminatorSchema.safeParse(payload);
  if (!discriminator.success) {
    return Object.freeze({ errorCode: "invalid_webhook_payload", ok: false });
  }

  if (
    !isKnownInstantlyWebhookEvent(discriminator.data.event_type) ||
    discriminator.data.event_type === "campaign_completed" ||
    discriminator.data.event_type === "test_event"
  ) {
    return Object.freeze({
      ok: true,
      value: Object.freeze({
        eventType: discriminator.data.event_type,
        ...emptyEvidence,
        occurredAt: discriminator.data.timestamp.date,
        occurredAtIso: discriminator.data.timestamp.iso,
        workspaceId: discriminator.data.workspace,
      }),
    });
  }

  const parsed = knownEnvelopeSchema.safeParse(payload);
  if (!parsed.success) {
    return Object.freeze({ errorCode: "invalid_webhook_payload", ok: false });
  }
  const reply =
    discriminator.data.event_type === "reply_received"
      ? replyEnvelopeSchema.safeParse(payload)
      : null;
  if (reply !== null && !reply.success) {
    return Object.freeze({ errorCode: "invalid_webhook_payload", ok: false });
  }
  return Object.freeze({
    ok: true,
    value: Object.freeze({
      eventType: discriminator.data.event_type,
      leadEmail: parsed.data.lead_email,
      mailboxAddress: parsed.data.email_account,
      occurredAt: parsed.data.timestamp.date,
      occurredAtIso: parsed.data.timestamp.iso,
      providerCampaignId: parsed.data.campaign_id,
      providerEmailId: parsed.data.email_id,
      providerThreadId: parsed.data.thread_id,
      provenaEnrollmentId: parsed.data.provena_enrollment_id,
      replyHtml: reply?.data.reply_html ?? null,
      replySenderEmail: reply?.data.email ?? null,
      replySubject: reply?.data.reply_subject ?? null,
      replyText: reply?.data.reply_text ?? null,
      stepOrdinal: parsed.data.step,
      workspaceId: parsed.data.workspace,
    }),
  });
}

export function parseInstantlyWebhookRawBody(
  rawBody: string,
): InstantlyWebhookRawParseResult {
  if (
    new TextEncoder().encode(rawBody).byteLength >
    maximumInstantlyWebhookBodyBytes
  ) {
    return Object.freeze({ errorCode: "webhook_payload_too_large", ok: false });
  }
  try {
    return parseInstantlyWebhookPayload(JSON.parse(rawBody) as unknown);
  } catch {
    return Object.freeze({ errorCode: "invalid_webhook_payload", ok: false });
  }
}
