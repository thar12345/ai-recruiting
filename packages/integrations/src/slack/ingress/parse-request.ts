import {
  slackBlockActionsSchema,
  slackEventCallbackSchema,
  slackUrlVerificationSchema,
  slackViewSubmissionSchema,
  type SlackBlockActions,
  type SlackEventCallback,
  type SlackUrlVerification,
  type SlackViewSubmission,
} from "@provena/contracts";
import type { z } from "zod";

export type SlackUnknownRequestReason =
  | "body_not_json"
  | "payload_missing"
  | "schema_rejected"
  | "unrecognised_type"
  | "unsupported_content_type";

export type SlackParsedRequest =
  | Readonly<{ kind: "url_verification"; payload: SlackUrlVerification }>
  | Readonly<{ kind: "event_callback"; payload: SlackEventCallback }>
  | Readonly<{ kind: "block_actions"; payload: SlackBlockActions }>
  | Readonly<{ kind: "view_submission"; payload: SlackViewSubmission }>
  | Readonly<{
      kind: "unknown";
      reason: SlackUnknownRequestReason;
      /** Slack's `type` when the body carried one, for the acknowledgement's record. */
      type: string | null;
    }>;

function mediaType(contentType: string | null): string {
  return (contentType ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
}

function parseJson(
  text: string,
): Readonly<{ ok: true; value: unknown }> | null {
  try {
    return Object.freeze({ ok: true, value: JSON.parse(text) as unknown });
  } catch {
    return null;
  }
}

function readType(value: unknown): string | null {
  if (typeof value !== "object" || value === null || !("type" in value)) {
    return null;
  }
  return typeof value.type === "string" ? value.type : null;
}

function unknown(
  reason: SlackUnknownRequestReason,
  type: string | null = null,
): SlackParsedRequest {
  return Object.freeze({ kind: "unknown", reason, type });
}

function parseTyped<K extends SlackParsedRequest["kind"], T>(
  kind: K,
  schema: z.ZodType<T>,
  value: unknown,
): Readonly<{ kind: K; payload: T }> | null {
  const parsed = schema.safeParse(value);
  return parsed.success ? Object.freeze({ kind, payload: parsed.data }) : null;
}

/**
 * Classify one verified Slack request. The Events API posts JSON; an
 * interaction posts a form whose `payload` field is the JSON. An envelope
 * the schemas do not know is `unknown` with the reason, so the route can
 * acknowledge it and record nothing else.
 */
export function parseSlackRequest(
  input: Readonly<{ contentType: string | null; rawBody: string }>,
): SlackParsedRequest {
  const type = mediaType(input.contentType);

  if (type === "application/json") {
    const body = parseJson(input.rawBody);
    if (body === null) return unknown("body_not_json");
    const envelopeType = readType(body.value);
    if (envelopeType === "url_verification") {
      return (
        parseTyped(
          "url_verification",
          slackUrlVerificationSchema,
          body.value,
        ) ?? unknown("schema_rejected", envelopeType)
      );
    }
    if (envelopeType === "event_callback") {
      return (
        parseTyped("event_callback", slackEventCallbackSchema, body.value) ??
        unknown("schema_rejected", envelopeType)
      );
    }
    return unknown("unrecognised_type", envelopeType);
  }

  if (type === "application/x-www-form-urlencoded") {
    const encoded = new URLSearchParams(input.rawBody).get("payload");
    if (encoded === null) return unknown("payload_missing");
    const body = parseJson(encoded);
    if (body === null) return unknown("body_not_json");
    const interactionType = readType(body.value);
    if (interactionType === "block_actions") {
      return (
        parseTyped("block_actions", slackBlockActionsSchema, body.value) ??
        unknown("schema_rejected", interactionType)
      );
    }
    if (interactionType === "view_submission") {
      return (
        parseTyped("view_submission", slackViewSubmissionSchema, body.value) ??
        unknown("schema_rejected", interactionType)
      );
    }
    return unknown("unrecognised_type", interactionType);
  }

  return unknown("unsupported_content_type");
}
