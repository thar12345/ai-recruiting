/**
 * The one door a reply to a candidate passes through, whether a Member typed it
 * or the drafting agent wrote it (`architecture.md` §3.5, §3.7).
 *
 * A reply is plain text. Markup and entities are refused rather than stripped
 * because the editor accepts plain text, and a `{token}` is refused
 * because nothing substitutes variables in a reply. The sender's closing is not
 * part of the text; the worker composes it at send time.
 *
 * Reading one back is here too: the provider does not return a reply as it was
 * submitted, so both readers compare by the same normalisation.
 */

import { matchCampaignVariableTokens } from "../campaign-copy/policy.ts";

/** Counted in UTF-16 code units, as campaign copy counts its bounds. */
export const triageReplyBodyMaxLength = 4_000;

export type TriageReplyBodyRefusalCode =
  "empty" | "too_long" | "markup" | "variable";

export type TriageReplyBodyResult =
  | Readonly<{ ok: true; text: string }>
  | Readonly<{ ok: false; code: TriageReplyBodyRefusalCode }>;

const markupTag = /<\/?[\p{L}!?][^<>]*>/u;
/**
 * Numeric references with or without the semicolon, any named reference with
 * one, and the legacy names a browser decodes without one ("&lt b"). "R&D" and
 * "AT&T" are none of these.
 */
const htmlEntity =
  /&(?:#\d+|#x[\da-f]+|[a-z][a-z\d]*;|(?:amp|apos|copy|gt|lt|nbsp|quot|reg)(?![a-z\d]))/iu;

export function sanitizeTriageReplyBody(text: string): TriageReplyBodyResult {
  const normalized = text.replaceAll(/\r\n?/gu, "\n").trim();
  if (normalized === "") return Object.freeze({ ok: false, code: "empty" });
  if (normalized.length > triageReplyBodyMaxLength) {
    return Object.freeze({ ok: false, code: "too_long" });
  }
  if (markupTag.test(normalized) || htmlEntity.test(normalized)) {
    return Object.freeze({ ok: false, code: "markup" });
  }
  if (matchCampaignVariableTokens(normalized).length > 0) {
    return Object.freeze({ ok: false, code: "variable" });
  }
  return Object.freeze({ ok: true, text: normalized });
}

const htmlEntities: readonly (readonly [RegExp, string])[] = Object.freeze([
  [/&nbsp;/giu, " "],
  [/&lt;/giu, "<"],
  [/&gt;/giu, ">"],
  [/&quot;/giu, '"'],
  [/&#39;/giu, "'"],
  // Last, so that "&amp;lt;" decodes to "&lt;" rather than to "<".
  [/&amp;/giu, "&"],
]);

/** Everything a `<head>` holds, the `<title>` included. */
const headElement = /<head\b[^<>]*>[\s\S]*?<\/head>/giu;
const inertElement = /<(script|style)\b[^<>]*>[\s\S]*?<\/\1>/giu;

/**
 * The text two records of one sent reply are compared by: what a reader sees,
 * with every run of whitespace reduced to a single space.
 *
 * Instantly does not return a reply as it was submitted. `POST
 * /api/v2/emails/reply` historically received only `body.text`, and the listing returned
 * `body.html`, re-wrapped as a whole document — `<!DOCTYPE
 * html><html><head><meta charset><title>Re: {subject}</title></head><body>…` —
 * with submitted blank lines flattened to a single space. A live spike against
 * the provider proved that shape on 2026-09-17. So the `<head>` is dropped
 * before tags are stripped, or the subject would leak into the body; a tag
 * becomes a space rather than nothing; and line structure cannot be part of the
 * key, because historical deliveries did not preserve it. New sends also carry
 * escaped `body.html` with explicit breaks, while matching remains compatible
 * with both historical flattened replies and formatted replies.
 *
 * Both readers of a sent reply compare by this one function: the product's
 * `settleAmbiguousTriageReplySends` and the owner-run reply spike's
 * `replyBodyHash`.
 */
export function normalizeTriageReplyBodyForMatch(value: string): string {
  let text = value
    .replaceAll(headElement, " ")
    .replaceAll(inertElement, " ")
    .replaceAll(/<\/?a\b[^<>]*>/giu, "")
    .replaceAll(/<\/?[\p{L}!?][^<>]*>/gu, " ");
  for (const [pattern, replacement] of htmlEntities) {
    text = text.replaceAll(pattern, replacement);
  }
  return text.replaceAll(/\s+/gu, " ").trim();
}
