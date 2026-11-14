import type { Route } from "next";

import type { ChatWaitingData } from "@/features/chat/chat-waiting-data";

/** One thing on the home's "Waiting on you", each with the page it opens. */
export type WaitingItem =
  | Readonly<{
      companyName: string;
      /** Null until the run recorded its matches. */
      count: number | null;
      href: Route;
      key: string;
      kind: "pack";
      roleTitle: string;
      runNumber: number;
    }>
  | Readonly<{
      count: number;
      href: "/triage";
      key: "triage";
      kind: "triage";
    }>
  | Readonly<{ count: number; href: "/tasks"; key: "tasks"; kind: "tasks" }>;

export type WaitingView = Readonly<{
  items: readonly WaitingItem[];
  /** A group could not be read, which is not the same as nothing waiting. */
  unavailable: boolean;
}>;

/**
 * What the home lists, newest finished pack first and then the Member's
 * replies and tasks. A closed gate gave no group, so it adds nothing and no
 * failure; a group at zero adds nothing; a group that could not be read adds no
 * item and marks the list incomplete.
 */
export function toWaitingView(data: ChatWaitingData): WaitingView {
  const items: WaitingItem[] = [];
  if (data.packs.status === "ready")
    for (const pack of data.packs.items)
      items.push({
        companyName: pack.companyName,
        count: pack.matchCount,
        href: `/chat/${encodeURIComponent(pack.conversationId)}` as Route,
        key: `pack-${pack.watchId}`,
        kind: "pack",
        roleTitle: pack.roleTitle,
        runNumber: pack.runNumber,
      });
  if (data.triage.status === "ready" && data.triage.count > 0)
    items.push({
      count: data.triage.count,
      href: "/triage",
      key: "triage",
      kind: "triage",
    });
  if (data.tasks.status === "ready" && data.tasks.count > 0)
    items.push({
      count: data.tasks.count,
      href: "/tasks",
      key: "tasks",
      kind: "tasks",
    });
  return {
    items,
    unavailable: [data.packs, data.triage, data.tasks].some(
      (group) => group.status === "unavailable",
    ),
  };
}
