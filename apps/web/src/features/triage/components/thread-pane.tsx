"use client";

import { useEffect, useId, useRef, useState, type RefObject } from "react";

import type { ReplyLabel } from "@provena/domain";
import type { Route } from "next";
import Link from "next/link";
import { useTranslations } from "next-intl";

import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import type {
  TagTriageThreadActionState,
  RelabelTriageThreadActionState,
} from "../triage-action-state";
import { toTriageThreadConflict } from "../triage-action-state";
import {
  annotateReplyLabelEventAction,
  classifyAgainAction,
  openTriageThreadAction,
  relabelTriageThreadAction,
  tagTriageThreadAction,
} from "../triage-actions";
import { triageSearchParamNames } from "../triage-search-params";
import {
  toTriageThreadView,
  type TriageDecisionDialogName,
  type TriageThreadConflict,
  type TriageThreadViewModel,
} from "../view-model";
import { ActionRow } from "./action-row";
import { DeclineDialog } from "./decline-dialog";
import { LabelControl, type TriageRelabelConfirmation } from "./label-control";
import { MessageHistory, ThreadScrollBody } from "./message-history";
import { NotInterestedDialog } from "./not-interested-dialog";
import { SubmitDialog } from "./submit-dialog";
import {
  TagPopover,
  type TriageTagDraft,
  type TriageTagSubmission,
} from "./tag-popover";
import { ThreadBanners } from "./thread-banners";
import { ThreadBackLink, ThreadHeader } from "./thread-header";
import { ThreadOverflow } from "./thread-overflow";
import {
  ThreadLoading,
  ThreadNotFound,
  ThreadSelectPrompt,
  ThreadUnavailable,
} from "./thread-states";
import type { ThreadPaneProps } from "./triage-page-props";
import { useTriageRefresher } from "./triage-refresher";
import type { UnmatchedLinkOutcome } from "./unmatched-link-card";
import { UnmatchedWorkspace } from "./unmatched-workspace";

type Intent = { discriminator: string; key: string };

/**
 * One idempotency key per intent: the same press retried after `unavailable`
 * reuses it, and a success, conflict or `idempotency_conflict` rotates it.
 */
function intentKey(
  intent: RefObject<Intent | null>,
  discriminator: string,
): string {
  if (intent.current?.discriminator !== discriminator) {
    intent.current = { discriminator, key: crypto.randomUUID() };
  }
  return intent.current.key;
}

function isShown(element: HTMLElement): boolean {
  return (
    element.closest("[hidden]") === null &&
    (element.checkVisibility?.() ?? true)
  );
}

/**
 * Where focus goes after a successful Decline or Not interested (screens,
 * "Keyboard, focus, landmarks, motion"): the next row in the list, or the
 * selected tab when there is none. Null when neither is on screen.
 */
function nextAfterDecision(conversationId: string): HTMLElement | null {
  const rows = Array.from(
    document.querySelectorAll<HTMLElement>(
      '[data-slot="triage-list"] [data-triage-row]',
    ),
  ).filter(isShown);
  const index = rows.findIndex(
    (row) => row.dataset.triageRow === conversationId,
  );
  const next = index === -1 ? undefined : rows[index + 1];
  if (next !== undefined) return next;
  const tab = document.querySelector<HTMLElement>(
    '[role="tab"][aria-selected="true"]',
  );
  return tab !== null && isShown(tab) ? tab : null;
}

function newerView(
  rendered: TriageThreadViewModel,
  polled: TriageThreadViewModel | null,
): TriageThreadViewModel {
  if (polled === null) return rendered;
  return Date.parse(polled.generatedAt) > Date.parse(rendered.generatedAt)
    ? polled
    : rendered;
}

function tagDraft(model: TriageThreadViewModel): TriageTagDraft {
  const { edgeTag, messages } = model.thread;
  const differentAddress =
    messages.findLast(
      (message) => message.direction === "inbound" && message.addressDiffers,
    )?.senderAddress ?? null;
  return {
    alternateAddress: edgeTag?.alternateAddress ?? differentAddress,
    detail: edgeTag?.detail ?? null,
    type: edgeTag?.type ?? null,
  };
}

function ReadyThread({
  autoSelected,
  focusOnMount,
  headingId,
  listHref,
  onLinked,
  rendered,
}: {
  /** TS1 selected this thread; it is drawn but not opened until pressed. */
  autoSelected: boolean;
  focusOnMount: boolean;
  headingId: string;
  listHref: Route;
  /** An unmatched reply moved to a candidate's thread. */
  onLinked: (outcome: UnmatchedLinkOutcome) => void;
  rendered: TriageThreadViewModel;
}) {
  const t = useTranslations("Product.Triage");
  const { refreshNow, registerThreadPoll } = useTriageRefresher();
  const [polled, setPolled] = useState<TriageThreadViewModel | null>(null);
  const [conflict, setConflict] = useState<TriageThreadConflict | null>(null);
  const [pendingLabel, setPendingLabel] = useState<ReplyLabel | null>(null);
  const [labelError, setLabelError] = useState<string | null>(null);
  const [confirmation, setConfirmation] =
    useState<TriageRelabelConfirmation | null>(null);
  const [classifyPending, setClassifyPending] = useState(false);
  const [threadError, setThreadError] = useState<string | null>(null);
  const [tagOpen, setTagOpen] = useState(false);
  const [decision, setDecision] = useState<TriageDecisionDialogName | null>(
    null,
  );
  const decisionReturnFocus = useRef<HTMLElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const overflowRef = useRef<HTMLButtonElement>(null);
  const changeTagRef = useRef<HTMLButtonElement>(null);
  const tagReturnFocus = useRef<HTMLElement | null>(null);
  const relabelIntent = useRef<Intent | null>(null);
  const tagIntent = useRef<Intent | null>(null);
  const openRequested = useRef(false);
  const wasAutoSelected = useRef(autoSelected);

  const latest = newerView(rendered, polled);
  const model =
    conflict === null
      ? latest
      : toTriageThreadView(latest.thread, latest.generatedAt, { conflict });
  const { thread } = model;
  const { conversationId, triageLockVersion, triageState } = thread;
  const recognised = model.recognition.kind === "recognised";
  const unmatched = thread.status === "unmatched";
  const tagOffered = recognised && !unmatched && conflict === null;

  useEffect(
    () =>
      registerThreadPoll(conversationId, (data) => {
        if (
          data.status === "ready" &&
          data.view.thread.conversationId === conversationId
        ) {
          setPolled(data.view);
        }
      }),
    [conversationId, registerThreadPoll],
  );

  useEffect(() => {
    if (autoSelected || openRequested.current || triageState !== "unread") {
      return;
    }
    openRequested.current = true;
    // Opening is not a decision: the server refreshes on success, and a
    // refusal is drawn by the next read rather than said here.
    openTriageThreadAction(conversationId).catch(() => undefined);
  }, [autoSelected, conversationId, triageState]);

  useEffect(() => {
    if (focusOnMount) headingRef.current?.focus({ preventScroll: true });
  }, [focusOnMount]);

  useEffect(() => {
    // Pressing the row of the thread TS1 selected opens it where it stands.
    if (wasAutoSelected.current && !autoSelected) {
      headingRef.current?.focus({ preventScroll: true });
    }
    wasAutoSelected.current = autoSelected;
  }, [autoSelected]);

  function reload() {
    setConflict(null);
    setConfirmation(null);
    setLabelError(null);
    setThreadError(null);
    refreshNow();
  }

  async function relabel(label: ReplyLabel) {
    setLabelError(null);
    setConfirmation(null);
    setPendingLabel(label);
    const idempotencyKey = intentKey(
      relabelIntent,
      `${label}:${triageLockVersion}`,
    );
    let state: RelabelTriageThreadActionState;
    try {
      state = await relabelTriageThreadAction({
        conversationId,
        expectedLockVersion: triageLockVersion,
        idempotencyKey,
        label,
      });
    } catch {
      state = { code: "unavailable", status: "error" };
    }
    setPendingLabel(null);
    switch (state.status) {
      case "relabelled":
        relabelIntent.current = null;
        setConfirmation({
          label: state.label,
          labelEventId: state.labelEventId,
        });
        return;
      case "unchanged":
        return;
      case "conflict":
        relabelIntent.current = null;
        setConflict(toTriageThreadConflict(state));
        return;
      case "stale":
        refreshNow();
        return;
      default:
        break;
    }
    switch (state.code) {
      case "idempotency_conflict":
        relabelIntent.current = null;
        setLabelError(t("errors.unavailable"));
        return;
      case "invalid":
        setLabelError(t("errors.invalid"));
        return;
      case "not_enabled":
        setLabelError(t("errors.notEnabled"));
        return;
      case "not_found":
        setLabelError(t("errors.notFound"));
        refreshNow();
        return;
      default:
        setLabelError(t("errors.unavailable"));
    }
  }

  async function tag(
    submission: TriageTagSubmission,
  ): Promise<TagTriageThreadActionState> {
    const idempotencyKey = intentKey(
      tagIntent,
      JSON.stringify([
        submission.type,
        submission.detail,
        submission.alternateAddress,
        triageLockVersion,
      ]),
    );
    let state: TagTriageThreadActionState;
    try {
      state = await tagTriageThreadAction({
        ...submission,
        conversationId,
        expectedLockVersion: triageLockVersion,
        idempotencyKey,
      });
    } catch {
      state = { code: "unavailable", status: "error" };
    }
    switch (state.status) {
      case "tagged":
        tagIntent.current = null;
        setTagOpen(false);
        break;
      case "conflict":
        tagIntent.current = null;
        setConflict(toTriageThreadConflict(state));
        break;
      case "stale":
        setTagOpen(false);
        refreshNow();
        break;
      default:
        if (state.code === "idempotency_conflict") tagIntent.current = null;
        if (state.code === "not_found") refreshNow();
    }
    return state;
  }

  async function classifyAgain() {
    if (classifyPending) return;
    setClassifyPending(true);
    setThreadError(null);
    try {
      const state = await classifyAgainAction({
        messageId: thread.latestReplyMessageId,
      });
      if (state.status === "stale") refreshNow();
      if (state.status === "error") {
        switch (state.code) {
          case "retry_limit_reached":
            setThreadError(t("errors.retryLimit"));
            break;
          case "not_enabled":
            setThreadError(t("errors.notEnabled"));
            break;
          case "not_found":
            setThreadError(t("errors.notFound"));
            refreshNow();
            break;
          default:
            setThreadError(t("errors.unavailable"));
        }
      }
    } catch {
      setThreadError(t("errors.unavailable"));
    } finally {
      setClassifyPending(false);
    }
  }

  function openTag(returnFocus: HTMLElement | null) {
    tagReturnFocus.current = returnFocus;
    setTagOpen(true);
  }

  const history = <MessageHistory thread={thread} />;
  const banners = (
    <ThreadBanners
      banners={model.banners}
      changeTagOffered={tagOffered}
      changeTagRef={changeTagRef}
      classifyAgainPending={classifyPending}
      onChangeTag={() => openTag(changeTagRef.current)}
      onTryAgain={() => void classifyAgain()}
    />
  );
  const threadErrorLine =
    threadError === null ? null : (
      <p className="type-caption text-destructive" role="alert">
        {threadError}
      </p>
    );

  if (unmatched) {
    return (
      <UnmatchedWorkspace
        backHref={listHref}
        banners={
          <>
            {banners}
            {threadErrorLine}
          </>
        }
        headingId={headingId}
        headingRef={headingRef}
        history={history}
        model={model}
        onConflict={setConflict}
        focusAfterDismiss={() => nextAfterDecision(conversationId)}
        onLinked={onLinked}
        onReload={reload}
      />
    );
  }

  const footer = model.footer;
  // A decision is offered only from the row: once a refresh closes the thread
  // under an open dialog, the dialog goes with the row.
  const openDecision = footer.kind === "action_row" ? decision : null;

  function decide(name: TriageDecisionDialogName, trigger: HTMLElement) {
    decisionReturnFocus.current = trigger;
    setDecision(name);
  }

  function settleDecision(result: "done" | "stale") {
    // The pressed button is replaced by the outcome or redrawn by the read. A
    // decision moves the Member on to the next row, else to the tab; a stale
    // press stays with the thread it was about.
    decisionReturnFocus.current =
      (result === "done" ? nextAfterDecision(conversationId) : null) ??
      headingRef.current;
    setDecision(null);
    if (result === "stale") refreshNow();
  }

  function closeDecision(open: boolean) {
    if (!open) setDecision(null);
  }

  return (
    <>
      <div className="shrink-0 px-4 pt-4">
        <ThreadHeader
          backHref={listHref}
          headingId={headingId}
          headingRef={headingRef}
          labelControl={
            model.labelControl.kind === "absent" ? null : (
              <LabelControl
                annotate={async (labelEventId, note) => {
                  try {
                    return await annotateReplyLabelEventAction({
                      labelEventId,
                      note,
                    });
                  } catch {
                    return { code: "unavailable", status: "error" };
                  }
                }}
                confirmation={confirmation}
                control={model.labelControl}
                error={labelError}
                onRelabel={(label) => void relabel(label)}
                pendingLabel={pendingLabel}
              />
            )
          }
          model={model}
          overflow={
            <>
              <ThreadOverflow
                classifyAgainOffered={model.classifyAgainOffered}
                classifyAgainPending={classifyPending}
                onAddTag={() => openTag(overflowRef.current)}
                onClassifyAgain={() => void classifyAgain()}
                tagOffered={tagOffered}
                triggerRef={overflowRef}
              />
              <TagPopover
                draft={tagDraft(model)}
                onOpenChange={setTagOpen}
                onSubmit={tag}
                open={tagOpen}
                returnFocusRef={tagReturnFocus}
              />
            </>
          }
        />
      </div>
      <ThreadScrollBody>
        {history}
        {banners}
        {threadErrorLine}
      </ThreadScrollBody>
      {footer.kind === "unmatched" ? null : (
        <ActionRow footer={footer} onDecide={decide} onReload={reload} />
      )}
      <SubmitDialog
        model={model}
        onConflict={setConflict}
        onOpenChange={closeDecision}
        onReload={reload}
        onSettled={settleDecision}
        open={openDecision === "submit"}
        returnFocusRef={decisionReturnFocus}
      />
      <DeclineDialog
        model={model}
        onConflict={setConflict}
        onOpenChange={closeDecision}
        onReload={reload}
        onSettled={settleDecision}
        open={openDecision === "decline"}
        returnFocusRef={decisionReturnFocus}
      />
      <NotInterestedDialog
        model={model}
        onConflict={setConflict}
        onOpenChange={closeDecision}
        onReload={reload}
        onSettled={settleDecision}
        open={openDecision === "not_interested"}
        returnFocusRef={decisionReturnFocus}
      />
    </>
  );
}

/**
 * The right-hand pane. Only an explicit open, a pressed row or a selection that
 * changes while the pane is on screen, moves focus to the thread heading: a
 * deep link's first render, TS1's selection and every refresh leave focus
 * where it is.
 */
export function ThreadPane({ listHref, thread, threadId }: ThreadPaneProps) {
  const t = useTranslations("Product.Triage");
  const { autoSelectedThreadId, explicitlyOpenedThreadId } =
    useTriageRefresher();
  const headingId = useId();
  const [selection, setSelection] = useState({ explicit: false, threadId });
  if (selection.threadId !== threadId) {
    setSelection({ explicit: true, threadId });
  }
  const explicit =
    selection.explicit ||
    (threadId !== null && explicitlyOpenedThreadId === threadId);
  // Held above the thread, because the link can delete the thread it started
  // on: the refresh that follows reads it as not found.
  const [linked, setLinked] = useState<
    (UnmatchedLinkOutcome & { fromThreadId: string }) | null
  >(null);
  if (linked !== null && linked.fromThreadId !== threadId) setLinked(null);
  const linkedHere = linked !== null && linked.fromThreadId === threadId;
  // A link that moved only this sender's reply leaves the others unmatched in
  // the thread it started on; that thread stays drawn under the notice. A
  // thread the link deleted or converted in place gives way to the notice.
  const keepThread =
    linkedHere &&
    linked.conversationId !== threadId &&
    thread?.status === "ready" &&
    thread.view.thread.status === "unmatched";
  const ready =
    (!linkedHere || keepThread) && thread?.status === "ready"
      ? thread.view
      : null;

  let threadContent;
  if (threadId === null && thread === null) {
    threadContent = <ThreadSelectPrompt />;
  } else if (thread === null) {
    threadContent = <ThreadLoading />;
  } else if (thread.status === "unavailable") {
    threadContent = <ThreadUnavailableWithRetry />;
  } else if (thread.status === "not_found") {
    threadContent = <ThreadNotFound backHref={listHref} />;
  } else {
    threadContent = (
      <ReadyThread
        autoSelected={
          thread.view.thread.conversationId === autoSelectedThreadId
        }
        focusOnMount={
          explicit && thread.view.thread.conversationId !== autoSelectedThreadId
        }
        headingId={headingId}
        key={thread.view.thread.conversationId}
        listHref={listHref}
        onLinked={(outcome) =>
          setLinked({
            ...outcome,
            fromThreadId: thread.view.thread.conversationId,
          })
        }
        rendered={thread.view}
      />
    );
  }

  let content = threadContent;
  if (linkedHere) {
    const notice = (
      <LinkedNotice
        candidateName={linked.candidateName}
        listHref={keepThread ? null : listHref}
        onOpen={() => setLinked(null)}
        threadHref={linkedThreadHref(listHref, linked.conversationId)}
      />
    );
    content = keepThread ? (
      <>
        {notice}
        {threadContent}
      </>
    ) : (
      notice
    );
  }

  return (
    <section
      aria-label={ready === null ? t("thread.regionUnnamed") : undefined}
      aria-labelledby={ready === null ? undefined : headingId}
      className="flex h-full min-h-0 flex-col"
    >
      {content}
    </section>
  );
}

/**
 * The followed thread's address. The tab is left out so the thread chooses its
 * own: a linked reply sits in Other until it is labelled.
 */
function linkedThreadHref(listHref: Route, conversationId: string): Route {
  const [path = "/triage", search = ""] = listHref.split("?");
  const params = new URLSearchParams(search);
  params.delete(triageSearchParamNames.tab);
  params.set(triageSearchParamNames.threadId, conversationId);
  return `${path}?${params.toString()}` as Route;
}

/** §K after a link: one confirmation line and the way to the thread. */
function LinkedNotice({
  candidateName,
  listHref,
  onOpen,
  threadHref,
}: {
  candidateName: string;
  /** Null when the thread the reply left is still drawn with its own. */
  listHref: Route | null;
  /**
   * A reply converted in place keeps its thread's id, so following it must
   * also put the confirmation away.
   */
  onOpen: () => void;
  threadHref: Route;
}) {
  const t = useTranslations("Product.Triage");
  const lineRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    // The confirm and its Link button are gone; keep focus in the pane.
    lineRef.current?.focus({ preventScroll: true });
  }, []);
  return (
    <div className="flex shrink-0 flex-col gap-3 p-4">
      {listHref === null ? null : <ThreadBackLink href={listHref} />}
      <p
        className="type-body outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        ref={lineRef}
        role="status"
        tabIndex={-1}
      >
        {t("unmatched.link.linked", { name: candidateName })}
      </p>
      <Link
        className={cn(buttonVariants({ variant: "outline" }), "self-start")}
        href={threadHref}
        onClick={onOpen}
      >
        {t("unmatched.link.openThread")}
      </Link>
    </div>
  );
}

function ThreadUnavailableWithRetry() {
  const { refreshNow } = useTriageRefresher();
  return <ThreadUnavailable onRetry={refreshNow} />;
}
