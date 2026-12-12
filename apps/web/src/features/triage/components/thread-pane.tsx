"use client";

import { useEffect, useId, useRef, useState, type RefObject } from "react";

import { triageReplySendUnknownOutcomeCode } from "@provena/application";
import type { ReplyLabel } from "@provena/domain";
import type { Route } from "next";
import Link from "next/link";
import { useTranslations } from "next-intl";

import { Button, buttonVariants } from "@/components/ui/button";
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
  introSendButton,
  isTriageOwnerInactive,
  triageCandidateFirstName,
  toTriageThreadView,
  type TriageDecisionDialogName,
  type TriageThreadConflict,
  type TriageThreadViewModel,
} from "../view-model";
import { ActionRow } from "./action-row";
import {
  ClientDecisionPanel,
  ClientSlackThread,
} from "./client-decision-panel";
import { DeclineDialog } from "./decline-dialog";
import { LabelControl, type TriageRelabelConfirmation } from "./label-control";
import {
  LinkedInReplyComposer,
  type LinkedInReplyComposerClose,
} from "./linkedin-reply-composer";
import { HistoricalReplyReviewControls } from "./historical-reply-review";
import { MessageHistory, ThreadScrollBody } from "./message-history";
import { NotInterestedDialog } from "./not-interested-dialog";
import { ReplyComposer, type ReplyComposerClose } from "./reply-composer";
import { SubmitDialog } from "./submit-dialog";
import {
  TagPopover,
  type TriageTagDraft,
  type TriageTagSubmission,
} from "./tag-popover";
import { ThreadBanners } from "./thread-banners";
import { SubmissionDeliveryBanner } from "./submission-delivery-banner";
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

const awaitingClientDeliveryStatuses = new Set([
  "awaiting_delivery",
  "posting",
  "post_failed",
]);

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
  // Null while closed. `kept` is the refused or failed send the Member chose
  // to edit and resend (TS58); a later read never swaps what is being typed.
  const [replyOpen, setReplyOpen] = useState<Readonly<{
    kept: Readonly<{ sendId: string; text: string }> | null;
  }> | null>(null);
  const [introQueuedFor, setIntroQueuedFor] = useState<Readonly<{
    submissionId: string;
    priorSendId: string | null;
  }> | null>(null);
  // TS58's kept texts the Member has already acted on: sent again or discarded.
  const [settledKeptSendIds, setSettledKeptSendIds] = useState<
    ReadonlySet<string>
  >(new Set());
  const replyTrigger = useRef<HTMLElement | null>(null);
  const replyFocusPending = useRef(false);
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
      : toTriageThreadView(latest.thread, latest.generatedAt, {
          conflict,
          replySendEnabled: latest.replySendEnabled,
          ...(latest.clientDelivery === undefined
            ? {}
            : { clientDelivery: latest.clientDelivery }),
          ...(latest.clientState === undefined
            ? {}
            : { clientState: latest.clientState }),
          linkedInReply: latest.linkedInReply,
        });
  const { thread } = model;
  const ownerInactive = isTriageOwnerInactive(thread);
  const { conversationId, triageLockVersion, triageState } = thread;
  const effectiveClientDecision =
    model.clientState?.correction?.decision ??
    model.clientState?.decision?.decision ??
    null;
  const introPending =
    !ownerInactive &&
    effectiveClientDecision === "approve" &&
    thread.introSentAt === null &&
    thread.actionRow?.introSendEligible === true &&
    model.clientState?.submissionId !== undefined;
  // A LinkedIn candidate has no email for the intro; once the client approves,
  // the introduction goes out as a LinkedIn reply from this thread.
  const linkedInIntroDue =
    !ownerInactive &&
    thread.channel === "linkedin" &&
    effectiveClientDecision === "approve" &&
    thread.introSentAt === null;
  const latestIntroSend = thread.actionRow?.latestReplySend?.isIntro
    ? thread.actionRow.latestReplySend
    : null;
  const introBusy =
    latestIntroSend !== null &&
    (latestIntroSend.live || latestIntroSend.ambiguous);
  const introUnknown =
    latestIntroSend?.errorCode === triageReplySendUnknownOutcomeCode;
  const introFailed =
    latestIntroSend !== null &&
    !introBusy &&
    !introUnknown &&
    (latestIntroSend.status === "refused" ||
      latestIntroSend.status === "failed");
  const introOpen =
    introPending &&
    !introBusy &&
    !introUnknown &&
    (introQueuedFor?.submissionId !== model.clientState?.submissionId ||
      (introFailed &&
        latestIntroSend !== null &&
        latestIntroSend.sendId !== introQueuedFor?.priorSendId)) &&
    replyOpen === null;
  const introSender = thread.actionRow?.replyComposer?.sender;
  const introTemplate =
    introFailed && latestIntroSend !== null && latestIntroSend.bodyText !== null
      ? latestIntroSend.bodyText
      : thread.roleSchedulingUrl === null ||
          introSender === null ||
          introSender === undefined
        ? ""
        : t("intro.template", {
            company: thread.companyName ?? t("people.thisCompany"),
            first:
              triageCandidateFirstName(thread.candidate?.name ?? null) ??
              t("people.theCandidate"),
            schedulingUrl: thread.roleSchedulingUrl,
            senderFirst: introSender.firstName,
          });
  const recognised = model.recognition.kind === "recognised";
  const unmatched = thread.status === "unmatched";
  const tagOffered =
    recognised && !unmatched && conflict === null && !ownerInactive;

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
    // The composer collapsed: focus goes back to Reply, which stays reachable
    // with its reason while the send is confirmed.
    if (!replyFocusPending.current) return;
    replyFocusPending.current = false;
    (replyTrigger.current?.isConnected
      ? replyTrigger.current
      : headingRef.current
    )?.focus({ preventScroll: true });
  });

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

  const keptReply =
    model.keptReply !== null && !settledKeptSendIds.has(model.keptReply.sendId)
      ? model.keptReply
      : null;
  // TS58's Edit and resend: offered on the banner while no composer is open,
  // so a refused send never reopens by itself on a reload.
  const editKeptReply =
    keptReply !== null &&
    // A failed intro reopens in intro mode with its saved body. The generic
    // Edit and resend action would lose the intro intent on a handled thread.
    latestIntroSend === null &&
    replyOpen === null &&
    model.footer.kind === "action_row"
      ? keptReply
      : null;
  const history = (
    <>
      <MessageHistory
        thread={thread}
        linkedInSends={
          model.linkedInReply?.status === "ready"
            ? model.linkedInReply.sends
            : []
        }
        messageBodies={latest.messageBodies ?? {}}
        afterMessage={(messageId) => {
          const reviews = latest.historicalReviews;
          if (reviews?.status !== "ready") return null;
          const review = reviews.replies.find(
            (item) => item.replyMessageId === messageId,
          );
          return review === undefined ? null : (
            <HistoricalReplyReviewControls
              key={messageId}
              review={review}
              expectedLockVersion={reviews.triageLockVersion}
              model={model}
              onConflict={setConflict}
              onLinked={onLinked}
              onReload={reload}
              settledFocusRef={headingRef}
            />
          );
        }}
      />
    </>
  );
  const banners = (
    <>
      {latest.historicalReviews?.status === "unavailable" ||
      (unmatched && latest.historicalReviews === undefined) ? (
        <p role="alert" className="type-caption text-destructive">
          {t("historicalReview.unavailable")}{" "}
          <Button
            type="button"
            variant="underlined-link"
            size="sm"
            onClick={reload}
          >
            {t("actions.reload")}
          </Button>
        </p>
      ) : null}
      {model.clientState?.decision || model.clientState?.correction ? null : (
        <SubmissionDeliveryBanner
          state={model.clientDelivery}
          generatedAt={model.generatedAt}
          submittedByName={model.thread.closing.handledByDisplayName}
          candidateName={model.thread.candidate?.name ?? null}
        />
      )}
      <ClientDecisionPanel
        introSentAt={thread.introSentAt}
        roleId={thread.roleId}
        schedulingUrl={thread.roleSchedulingUrl}
        state={model.clientState}
      />
      <ThreadBanners
        banners={model.banners.filter(
          (banner) =>
            (banner.kind !== "reply_not_sent" ||
              !settledKeptSendIds.has(banner.sendId)) &&
            (banner.kind !== "submitted" ||
              model.clientDelivery?.status !== "ready" ||
              model.clientDelivery.delivery === null),
        )}
        changeTagOffered={tagOffered}
        changeTagRef={changeTagRef}
        classifyAgainPending={classifyPending}
        onEditKeptReply={
          editKeptReply === null
            ? null
            : (trigger) => {
                replyTrigger.current = trigger;
                setReplyOpen({ kept: editKeptReply });
              }
        }
        onChangeTag={() => openTag(changeTagRef.current)}
        onTryAgain={() => void classifyAgain()}
      />
    </>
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
        legacyActionsBlocked={
          latest.historicalReviews?.status !== "ready" ||
          latest.historicalReviews.replies.some(
            (review) => review.replyMessageId === thread.latestReplyMessageId,
          )
        }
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

  const replyButton =
    footer.kind === "action_row" ? footer.buttons.reply : null;
  // §J: Reply opens the composer, and TS58's Edit and resend opens it holding
  // the refused text. Once the thread closes, the composer goes with the row.
  const composerOpen =
    introOpen || (footer.kind === "action_row" && replyOpen !== null);
  // PRO-619: a LinkedIn thread's composer is its own, fed by its own read.
  const linkedInPanel =
    thread.channel === "linkedin" && model.linkedInReply?.status === "ready"
      ? model.linkedInReply
      : null;

  function openReply(trigger: HTMLElement) {
    replyTrigger.current = trigger;
    setReplyOpen({ kept: null });
  }

  function closeLinkedInReply(result: LinkedInReplyComposerClose) {
    setReplyOpen(null);
    replyFocusPending.current = true;
    if (result !== "cancelled") refreshNow();
  }

  function closeReply(result: ReplyComposerClose) {
    if (
      introOpen &&
      result === "queued" &&
      model.clientState !== undefined &&
      model.clientState !== null
    ) {
      setIntroQueuedFor({
        submissionId: model.clientState.submissionId,
        priorSendId: latestIntroSend?.sendId ?? null,
      });
    }
    const sendId = replyOpen?.kept?.sendId ?? null;
    if (sendId !== null) {
      setSettledKeptSendIds((current) => new Set(current).add(sendId));
    }
    setReplyOpen(null);
    replyFocusPending.current = true;
    if (result !== "discarded") refreshNow();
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
        {composerOpen && thread.channel === "linkedin" ? (
          linkedInPanel === null ? null : (
            <LinkedInReplyComposer
              key={conversationId}
              model={model}
              onClose={closeLinkedInReply}
              onRefresh={reload}
              panel={linkedInPanel}
              sendOff={
                replyButton === null || replyButton.enabled
                  ? null
                  : replyButton.reason
              }
            />
          )
        ) : composerOpen ? (
          <ReplyComposer
            key={
              introOpen
                ? JSON.stringify([
                    conversationId,
                    thread.roleSchedulingUrl,
                    latestIntroSend?.sendId ?? null,
                  ])
                : conversationId
            }
            introTemplate={introOpen ? introTemplate : null}
            keptText={replyOpen?.kept?.text ?? null}
            model={model}
            onClose={closeReply}
            onRefresh={reload}
            sendOff={
              introOpen
                ? (() => {
                    const button = introSendButton(
                      thread,
                      model.replySendEnabled,
                    );
                    return button.enabled ? null : button.reason;
                  })()
                : replyButton === null || replyButton.enabled
                  ? null
                  : replyButton.reason
            }
          />
        ) : null}
      </ThreadScrollBody>
      {model.clientState && model.clientState.messages.length > 0 ? (
        <div className="flex shrink-0 flex-col px-4 pb-3">
          <ClientSlackThread state={model.clientState} />
        </div>
      ) : null}
      {introOpen ? (
        <p className="border-t px-4 py-3 type-caption text-muted-foreground">
          {t("intro.sendBelow")}
        </p>
      ) : introPending || footer.kind === "unmatched" ? null : (
        <>
          {linkedInIntroDue ? (
            <p className="border-t px-4 py-3 type-caption text-muted-foreground">
              {t("intro.linkedinApproved")}
            </p>
          ) : null}
          <ActionRow
            footer={footer}
            awaitingClientDelivery={
              model.clientDelivery?.status === "ready"
                ? model.clientDelivery.delivery !== null &&
                  awaitingClientDeliveryStatuses.has(
                    model.clientDelivery.delivery.status,
                  )
                : model.clientDelivery?.status !== "unavailable"
            }
            onDecide={decide}
            onReload={reload}
            onReply={openReply}
          />
        </>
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
