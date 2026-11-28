import type { TriageInboxTab } from "@provena/domain";
import type { Route } from "next";

import type {
  AnnotateReplyLabelEventActionState,
  AnnotateReplyLabelEventInput,
  ClassifyAgainActionState,
  ClassifyAgainInput,
  LoadMoreTriageInboxActionState,
  LoadMoreTriageInboxInput,
  OpenTriageThreadActionState,
  RefreshTriageThreadActionState,
  RelabelTriageThreadActionState,
  RelabelTriageThreadInput,
  TagTriageThreadActionState,
  TagTriageThreadInput,
} from "../triage-action-state";
import type {
  LinkedInReviewDetailData,
  LinkedInReviewListData,
} from "../linkedin-review-data";
import type { TriageSearchQuery } from "../triage-search-params";
import type {
  TriageCountsView,
  TriageInboxView,
  TriageRegionData,
  TriageThreadViewModel,
} from "../view-model";

/**
 * The seams between the Triage tab's parts, fixed before they are built in
 * parallel: the route composes `TriagePage`, the page slots `ThreadPane`, the
 * thread pane polls through the refresher, and both call the Server Actions
 * by these signatures.
 */

export type TriageFilterRoleOption = Readonly<{
  /** My roles lists only the Roles assigned to the signed-in Member. */
  assignedToActor: boolean;
  roleId: string;
  roleTitle: string;
}>;

export type TriageFilterCompanyOption = Readonly<{
  companyId: string;
  companyName: string;
  roles: readonly TriageFilterRoleOption[];
}>;

/**
 * The Company and Role combobox's source, from the Roles dashboard read.
 * Archived Roles and unmatched replies with no Role are not listed.
 */
export type TriageFilterOptionsData =
  | Readonly<{
      companies: readonly TriageFilterCompanyOption[];
      status: "ready";
    }>
  | Readonly<{ correlationId: string; status: "unavailable" }>;

export type TriagePageProps = Readonly<{
  counts: TriageRegionData<TriageCountsView>;
  filterOptions: TriageFilterOptionsData;
  /** The server clock at render; relative times are computed against it. */
  generatedAt: string;
  inbox: TriageRegionData<TriageInboxView>;
  /** The selected LinkedIn review; null when the URL names none. */
  linkedInReview: LinkedInReviewDetailData | null;
  /** Unmatched's LinkedIn group; null on every other tab. */
  linkedInReviews: LinkedInReviewListData | null;
  /** The address as parsed; `query.tab` is null when the URL names none. */
  query: TriageSearchQuery;
  /** The tab drawn: the URL's, else the deep-linked thread's, else Interested. */
  tab: TriageInboxTab;
  /** Null when the URL names no thread. */
  thread: TriageRegionData<TriageThreadViewModel> | null;
}>;

export type ThreadPaneProps = Readonly<{
  /** Where the narrow-screen back control and TS54's Back to Triage go. */
  listHref: Route;
  /** Null when no thread is selected: "Select a thread". */
  thread: TriageRegionData<TriageThreadViewModel> | null;
  threadId: string | null;
}>;

/**
 * `triage-refresher.tsx` provides this through `useTriageRefresher()`. It owns
 * the one twenty-second tick: while nothing pauses it, it refreshes the route;
 * while something does, it polls only the registered thread.
 */
export type TriageRefresherContextValue = Readonly<{
  /**
   * The thread TS1 selected on the Member's behalf, until they open it. It is
   * drawn but not opened: it keeps its unread dot and its place in the badge,
   * as the sample story's default open thread does (screens §Sample data, §N).
   */
  autoSelectedThreadId: string | null;
  /**
   * The thread whose row the Member last pressed. It is held here, above the
   * pane, so the intent survives whatever remounts the pane on the way there.
   */
  explicitlyOpenedThreadId: string | null;
  /**
   * True from a tab, scope, filter, search or Show closed change until the new
   * list is drawn (TS51): the list shows skeleton rows and the tabs no counts.
   */
  listPending: boolean;
  /** Moves to another list address, marking the list pending on the way. */
  navigateList: (href: Route) => void;
  /** A row was pressed: the thread it names is the Member's own open. */
  openExplicitly: (conversationId: string) => void;
  /** True while an overlay, a dirty input or a pending mutation is open. */
  paused: boolean;
  /**
   * The open thread's poll while the list is paused. Returns the unregister
   * function; the pane registers once per conversation.
   */
  registerThreadPoll: (
    conversationId: string,
    onData: (data: RefreshTriageThreadActionState) => void,
  ) => () => void;
  /** Refreshes the route now, for Reload and Try again. */
  refreshNow: () => void;
  /** Records TS1's selection before the address names it. */
  selectAutomatically: (conversationId: string) => void;
}>;

/** Set to "true" on an input the Member has changed while it has focus. */
export const triageDirtyAttribute = "data-triage-dirty";

/** Set on a control whose mutation is pending, with `aria-busy="true"`. */
export const triageMutationAttribute = "data-triage-mutation";

/** `triage-actions.ts` exports exactly these names and signatures. */
export type TriageServerActions = Readonly<{
  annotateReplyLabelEventAction: (
    input: AnnotateReplyLabelEventInput,
  ) => Promise<AnnotateReplyLabelEventActionState>;
  classifyAgainAction: (
    input: ClassifyAgainInput,
  ) => Promise<ClassifyAgainActionState>;
  loadMoreTriageInboxAction: (
    input: LoadMoreTriageInboxInput,
  ) => Promise<LoadMoreTriageInboxActionState>;
  openTriageThreadAction: (
    conversationId: string,
  ) => Promise<OpenTriageThreadActionState>;
  refreshTriageThreadAction: (
    conversationId: string,
  ) => Promise<RefreshTriageThreadActionState>;
  relabelTriageThreadAction: (
    input: RelabelTriageThreadInput,
  ) => Promise<RelabelTriageThreadActionState>;
  tagTriageThreadAction: (
    input: TagTriageThreadInput,
  ) => Promise<TagTriageThreadActionState>;
}>;
