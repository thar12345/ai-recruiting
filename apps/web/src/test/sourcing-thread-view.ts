import type { SourcingWorkspaceView } from "@/features/roles/sourcing-view-model";

/** The chat fields of a Role with exactly one open chat, for view fixtures. */
export const soleThreadViewId = "99999999-9999-4999-8999-999999999999";

export const soleThreadView = Object.freeze({
  activeRun: null,
  activeTurn: null,
  cardsRun: null,
  locked: false,
  threadArchived: false,
  threadId: soleThreadViewId,
  threadLimit: 10,
  threadLockVersion: "0",
  threadNotFound: false,
  threadNumber: 1,
  threadTitle: "Fintech SDRs",
  threads: Object.freeze([
    Object.freeze({
      approved: false,
      archivedAt: null,
      archivedByName: null,
      hasActiveTurn: false,
      id: soleThreadViewId,
      lastActivityAt: "2026-09-17T00:00:00.000Z",
      lockVersion: "0",
      newestRunSource: null,
      running: false,
      threadNumber: 1,
      title: "Fintech SDRs",
    }),
  ]),
  threadsBlockedReason: null,
}) satisfies Pick<
  SourcingWorkspaceView,
  | "activeRun"
  | "activeTurn"
  | "cardsRun"
  | "locked"
  | "threadArchived"
  | "threadId"
  | "threadLimit"
  | "threadLockVersion"
  | "threadNotFound"
  | "threadNumber"
  | "threadTitle"
  | "threads"
  | "threadsBlockedReason"
>;
