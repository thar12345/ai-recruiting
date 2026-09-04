/**
 * Every way campaign copy can be refused, in one union.
 *
 * Three things have to agree about a refusal and cannot be allowed to drift:
 * the value a save records, the `en.json` key the editor renders, and the
 * rejection code the drafting agent's output validator uses. They agree by
 * sharing this union rather than by three lists being kept in step by hand.
 *
 * A refusal carries the offending value — the token, the link — because the
 * copy that renders it names it. It does not carry the step: a body is
 * sanitised on its own, and the caller that sanitised three of them is the one
 * that knows which step it was holding. See `screens.md` SC10.
 *
 * Disallowed tags are absent from this union on purpose. They are stripped
 * silently, keeping their text, because a stray `<div>` from a paste has an
 * obvious correct reading; an `http://` link and an unknown `{token}` do not.
 */

import type { CampaignVariableName } from "./policy.ts";

export type CampaignCopyRefusal =
  /** Nothing survived sanitisation — the body was blank, or was markup only. */
  | Readonly<{ code: "body_empty" }>
  /** The canonical stored HTML is longer than a body may be. */
  | Readonly<{
      characterCount: number;
      code: "body_too_long";
      maximumCharacters: number;
    }>
  /** The paste carried more markup than is worth parsing. */
  | Readonly<{ code: "body_too_complex" }>
  /** A variable inside a link's URL, which substitution would break. */
  | Readonly<{ code: "link_contains_variable"; href: string }>
  /** An `href` no URL parser accepts, which includes a relative one. */
  | Readonly<{ code: "link_malformed"; href: string }>
  /** An `href` on a scheme other than `https:` or `mailto:`. */
  | Readonly<{ code: "link_scheme_refused"; href: string }>
  /** A `{token}` outside the closed registry, named so it can be fixed. */
  | Readonly<{
      code: "variable_unregistered";
      registeredVariables: readonly CampaignVariableName[];
      token: string;
    }>;

export type CampaignCopyRefusalCode = CampaignCopyRefusal["code"];

/**
 * Why a sequence's shape is refused, as opposed to one body's content. These
 * carry the step they are about, because the caller holds all of them at once
 * and the copy names which one is wrong.
 */
export type CampaignSequenceRefusal =
  /** Fewer than two or more than three steps. */
  | Readonly<{ code: "step_count_refused"; stepCount: number }>
  /** A day offset that is not a whole number of days from zero to fourteen. */
  | Readonly<{
      code: "day_offset_refused";
      dayOffset: number;
      stepNumber: number;
    }>
  /** Two steps on the same day, or a step earlier than the one before it. */
  | Readonly<{
      code: "day_offset_not_after_previous";
      dayOffset: number;
      stepNumber: number;
    }>
  /** The first step's subject is blank. */
  | Readonly<{ code: "subject_missing"; stepNumber: number }>
  /** The first step's subject is longer than a subject line may be. */
  | Readonly<{
      characterCount: number;
      code: "subject_too_long";
      maximumCharacters: number;
      stepNumber: number;
    }>
  /** A follow-up carried a subject; it replies on step one's thread instead. */
  | Readonly<{ code: "follow_up_has_subject"; stepNumber: number }>;

export type CampaignSequenceRefusalCode = CampaignSequenceRefusal["code"];
