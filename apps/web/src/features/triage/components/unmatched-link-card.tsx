"use client";

import type {
  TriageThreadConflict,
  TriageThreadViewModel,
} from "../view-model";

export type UnmatchedLinkCardProps = Readonly<{
  model: TriageThreadViewModel;
  /** A link refused because another Member moved the reply first. */
  onConflict: (conflict: TriageThreadConflict) => void;
  /** Linked: the reply now lives on the candidate's thread, under this id. */
  onLinked: (conversationId: string) => void;
  onReload: () => void;
}>;

/**
 * §K's live link card: search the receiving mailbox's Role, same address
 * first, confirm, link. TRI-11 draws it and replaces TS59's disabled card in
 * the unmatched workspace.
 */
export const UnmatchedLinkCard: (props: UnmatchedLinkCardProps) => null = () =>
  null;
