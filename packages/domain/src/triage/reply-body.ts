/**
 * The one door a reply to a candidate passes through, whether a Member typed it
 * or the drafting agent wrote it (`architecture.md` §3.5, §3.7).
 *
 * A reply is plain text. Markup and entities are refused rather than stripped
 * because Instantly would send them literally, and a `{token}` is refused
 * because nothing substitutes variables in a reply. The sender's closing is not
 * part of the text; the worker composes it at send time.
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
