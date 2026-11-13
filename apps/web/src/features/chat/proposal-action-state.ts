/**
 * What the proposal card learns from its three actions. It sits apart from
 * `proposal-actions.ts` so a client component can import these types without
 * pulling that module's `server-only` imports into the browser bundle.
 */
import type { ProposedActionStatus } from "@provena/application";

/** The card's live state: what the database says now, as plain values. */
export type ProposedActionView = Readonly<{
  canConfirm: boolean;
  excludedItemKeys: readonly string[];
  items: readonly Readonly<{ key: string }>[];
  /** A base-10 string; Dismiss sends it back. */
  lockVersion: string;
  outcomeCode: string | null;
  /** The hash Confirm is bound to; the card sends it back unchanged. */
  payloadSha256: string;
  /**
   * Milliseconds left of the proposal's 30 minutes by the database clock, when
   * it answered. A countdown counts down from this, never from the browser's
   * wall clock, so a skewed clock cannot keep a dead proposal looking live.
   */
  remainingMs: number;
  /** Identifiers and counts the executor wrote down, or null. */
  result: Readonly<Record<string, unknown>> | null;
  status: ProposedActionStatus;
}>;

export type LoadProposedActionCode = "not_found" | "unavailable";

export type LoadProposedActionState =
  | Readonly<{ proposal: ProposedActionView; status: "loaded" }>
  | Readonly<{ code: LoadProposedActionCode; status: "error" }>;

export type ConfirmProposedActionCode =
  | "archived"
  | "gate_closed"
  | "invalid"
  | "not_found"
  | "stale"
  | "unavailable";

/**
 * `settled`: the proposal ended, this click or another's, so reading it says
 * how. `in_progress`: another click holds it, so poll. An error leaves the
 * proposal as it was and the card says why.
 */
export type ConfirmProposedActionState =
  | Readonly<{ status: "settled" }>
  | Readonly<{ status: "in_progress" }>
  | Readonly<{ code: ConfirmProposedActionCode; status: "error" }>;

export type DismissProposedActionCode =
  "conflict" | "invalid" | "not_found" | "unavailable";

export type DismissProposedActionState =
  | Readonly<{ status: "dismissed" }>
  /** It had already ended or is being confirmed: reading it says which. */
  | Readonly<{ status: "settled" }>
  | Readonly<{ code: DismissProposedActionCode; status: "error" }>;
