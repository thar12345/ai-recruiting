"use client";

import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { ArchiveIcon, InfoIcon, PanelRightIcon } from "lucide-react";

import { DocumentTitle } from "@/components/document-title";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { ChatFocusOptions } from "@/features/chat/chat-focus-options-data";
import { chatDetailsQueryKey } from "@/features/chat/chat-shell-view-model";
import { ChatDetailsPanel } from "@/features/chat/components/chat-details-panel";
import { Composer } from "@/features/chat/components/composer";
import { ConversationActionOutcome } from "@/features/chat/components/conversation-action-outcome";
import { FailedTurnNotice } from "@/features/chat/components/failed-turn-notice";
import { PackPanel } from "@/features/chat/components/pack-panel";
import { TurnBlocks } from "@/features/chat/components/turn-cards";
import { TurnNotice } from "@/features/chat/components/turn-notice";
import { idleConversationAction } from "@/features/chat/conversation-action-state";
import { restoreConversationAction } from "@/features/chat/conversation-actions";
import {
  turnCards,
  type TurnCards,
} from "@/features/chat/conversation-card-visibility";
import {
  PackPanelHostProvider,
  toolCallTurns,
  usePackPanelHost,
} from "@/features/chat/pack-panel-host";
import type { CandidateDecisionActor } from "@/features/roles/components/candidate-review/candidate-decision-saves";
import type {
  ConversationTurnView,
  ConversationView as ConversationViewModel,
} from "@/features/chat/conversation-view-model";
import { RoleTranscriptProvider } from "@/features/chat/role-transcript-context";
import { searchProposalStandings } from "@/features/chat/search-proposal-standing";
import { SearchProposalStandingProvider } from "@/features/chat/search-proposal-standing-context";
import { useChatRuntime } from "@/features/chat/runtime/chat-runtime-provider";
import type { LiveTurn } from "@/features/chat/runtime/live-turn";
import { RunningTurnPoller } from "@/features/chat/runtime/running-turn-poller";
import { cn } from "@/lib/utils";

type DrawnTurn = ConversationTurnView;

/** The saved turns, with the live turn of this tab laid over its saved twin or after them. */
function drawnTurns(
  view: ConversationViewModel,
  live: LiveTurn | null,
): readonly DrawnTurn[] {
  if (live === null) return view.turns;
  const saved = view.turns.find((turn) => turn.turnId === live.turnId);
  if (saved !== undefined && saved.status !== "running") return view.turns;
  const drawn: DrawnTurn = {
    blocks: live.blocks,
    errorCode: live.errorCode as DrawnTurn["errorCode"],
    memberText: live.memberText ?? saved?.memberText ?? null,
    retried: false,
    sequence: live.sequence,
    status: live.status,
    turnId: live.turnId,
  };
  return saved === undefined
    ? [...view.turns, drawn]
    : view.turns.map((turn) => (turn.turnId === live.turnId ? drawn : turn));
}

function MemberMessage({ text }: Readonly<{ text: string }>) {
  const t = useTranslations("Product.Chat.shell.conversation");
  return (
    <div className="ml-auto flex max-w-[85%] min-w-0 flex-col gap-1">
      <p className="sr-only">{t("you")}</p>
      <p className="rounded-2xl bg-muted px-4 py-3 type-reading break-words whitespace-pre-wrap">
        {text}
      </p>
    </div>
  );
}

function ArchivedBanner({ view }: Readonly<{ view: ConversationViewModel }>) {
  const t = useTranslations("Product.Chat.shell.conversation");
  const [state, action, pending] = useActionState(
    restoreConversationAction,
    idleConversationAction,
  );
  return (
    <Alert role="status" variant="info">
      <ArchiveIcon aria-hidden="true" />
      <AlertDescription>{t("archivedBanner")}</AlertDescription>
      {view.isOwner ? (
        <form action={action} className="col-start-2 pt-1.5">
          <input name="conversationId" type="hidden" value={view.id} />
          <input
            name="expectedLockVersion"
            type="hidden"
            value={view.lockVersion}
          />
          <Button
            aria-busy={pending}
            disabled={pending}
            size="sm"
            type="submit"
            variant="outline"
          >
            {pending ? t("restoring") : t("restore")}
          </Button>
          <ConversationActionOutcome state={state} />
        </form>
      ) : null}
    </Alert>
  );
}

/**
 * One chat: its header with the focus it is about, the transcript, and the
 * composer. A teammate who opened a shared chat reads it with no composer, no
 * details, no Retry or Stop and no pack panel. The owner's pack panel docks
 * beside the chat from `xl`, and the chat stays usable next to it.
 */
export function ConversationView({
  focusOptions,
  messageMaximumCharacters,
  packReviewer = null,
  view,
}: Readonly<{
  focusOptions: ChatFocusOptions | null;
  messageMaximumCharacters: number;
  /** Who decisions made in the pack panel are shown as made by; null offers no panel. */
  packReviewer?: CandidateDecisionActor | null;
  view: ConversationViewModel;
}>) {
  const turnOf = useMemo(() => toolCallTurns(view.turns), [view.turns]);
  const content = (
    <ConversationBody
      focusOptions={focusOptions}
      messageMaximumCharacters={messageMaximumCharacters}
      packReviewer={view.isOwner ? packReviewer : null}
      view={view}
    />
  );
  return view.isOwner && packReviewer !== null ? (
    <PackPanelHostProvider conversationId={view.id} turnOf={turnOf}>
      {content}
    </PackPanelHostProvider>
  ) : (
    content
  );
}

/**
 * What a transcript card in this chat can do: only the owner of a live chat
 * submits, and the Member's last message, the live one included, is offered as
 * the text to start from. The card copies it into its own box and sends nothing.
 * A search proposal also learns which later proposal for its Role replaced it.
 */
function ConversationBody(
  props: Readonly<{
    focusOptions: ChatFocusOptions | null;
    messageMaximumCharacters: number;
    packReviewer: CandidateDecisionActor | null;
    view: ConversationViewModel;
  }>,
) {
  const { messageMaximumCharacters, view } = props;
  const runtime = useChatRuntime();
  const { live } = runtime.forConversation(view.id);
  const turns = useMemo(() => drawnTurns(view, live), [live, view]);
  const standings = useMemo(() => searchProposalStandings(turns), [turns]);
  const latestMemberText =
    turns
      .map((turn) => turn.memberText)
      .filter((text): text is string => text !== null)
      .at(-1) ?? null;
  const access = !view.isOwner
    ? "not_owner"
    : view.archived
      ? "archived"
      : "owner";
  return (
    <RoleTranscriptProvider
      value={{ access, conversationId: view.id, latestMemberText }}
    >
      <SearchProposalStandingProvider
        value={{ messageMaximumCharacters, standings }}
      >
        <ConversationBodyContent {...props} />
      </SearchProposalStandingProvider>
    </RoleTranscriptProvider>
  );
}

function ConversationBodyContent({
  focusOptions,
  messageMaximumCharacters,
  packReviewer,
  view,
}: Readonly<{
  focusOptions: ChatFocusOptions | null;
  messageMaximumCharacters: number;
  packReviewer: CandidateDecisionActor | null;
  view: ConversationViewModel;
}>) {
  const packHost = usePackPanelHost();
  const packOpen = packHost?.location != null;
  const t = useTranslations("Product.Chat.shell");
  const runtime = useChatRuntime();
  const [message, setMessage] = useState("");
  const [detailsOpen, setDetailsOpen] = useState(false);
  const requestedSection = useSearchParams()?.get(chatDetailsQueryKey);
  const detailsSection =
    requestedSection === "rename" || requestedSection === "archive"
      ? requestedSection
      : undefined;
  const detailsButton = useRef<HTMLButtonElement>(null);
  const end = useRef<HTMLDivElement>(null);

  const { live, notice, outgoing, pending } = runtime.forConversation(view.id);
  const turns = drawnTurns(view, live);
  const standings = searchProposalStandings(turns);
  const cards = turnCards(turns, standings);
  const cardsOf = (turn: DrawnTurn): TurnCards =>
    cards.get(turn.turnId) ?? { checked: [], shown: [], workingStep: null };
  const liveRunning = live !== null && live.status === "running";
  const storedRunning = !liveRunning && view.latestTurn?.status === "running";
  const running = pending || liveRunning || storedRunning;
  const stopTarget = liveRunning
    ? live.turnId
    : storedRunning
      ? (view.latestTurn?.id ?? null)
      : null;
  const latestTurnId = turns.at(-1)?.turnId ?? null;
  const dismissLive = runtime.dismiss;
  const clearNotice = runtime.clearNotice;

  // A refusal belongs to this chat; it is not carried to the next one.
  useEffect(() => () => clearNotice(view.id), [clearNotice, view.id]);

  // Once the saved turn has settled, it replaces the live view of it.
  useEffect(() => {
    if (live === null) return;
    const saved = view.turns.find((turn) => turn.turnId === live.turnId);
    if (saved !== undefined && saved.status !== "running")
      dismissLive(live.turnId);
  }, [dismissLive, live, view.turns]);

  const blockCount = turns.reduce((sum, turn) => sum + turn.blocks.length, 0);
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: "end" });
  }, [blockCount, turns.length, outgoing]);

  function send(text: string) {
    void runtime.send(
      {
        conversationId: view.id,
        focus: null,
        message: text,
        retryOfTurnId: null,
      },
      // The words come back unless the Member has typed something new.
      {
        onNotStarted: () =>
          setMessage((current) => (current === "" ? text : current)),
      },
    );
  }

  function retry(turnId: string) {
    void runtime.send({
      conversationId: view.id,
      focus: null,
      message: null,
      retryOfTurnId: turnId,
    });
  }

  const title = view.title ?? t("newChatTitle");
  const canReply = view.isOwner && !view.archived;
  const sendDisabled = !canReply || running;

  function changeDetailsOpen(open: boolean) {
    if (!open && detailsSection !== undefined) {
      const url = new URL(location.href);
      url.searchParams.delete(chatDetailsQueryKey);
      history.replaceState(null, "", url);
    }
    setDetailsOpen(open);
  }

  return (
    <div className="flex h-[calc(100svh-3rem)] min-h-0 flex-col md:h-svh">
      <DocumentTitle>{t("conversationDocumentTitle", { title })}</DocumentTitle>
      <RunningTurnPoller active={storedRunning && !pending} />
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b bg-card px-4 py-3 sm:px-6">
        <h1 className="min-w-0 font-display type-page-title font-normal tracking-page-title break-words">
          {title}
        </h1>
        {view.focus.companyId === null ? null : (
          <ul className="flex min-w-0 flex-wrap gap-1.5">
            <li>
              <Badge size="lg" variant="secondary">
                {t("focus.companyLabel", {
                  name: view.focus.companyName ?? t("focus.companyUnnamed"),
                })}
              </Badge>
            </li>
            {view.focus.roleId === null ? null : (
              <li>
                <Badge size="lg" variant="secondary">
                  {t("focus.roleLabel", {
                    name: view.focus.roleName ?? t("focus.roleUnnamed"),
                  })}
                </Badge>
              </li>
            )}
          </ul>
        )}
        {view.isOwner ? (
          <Button
            className="ml-auto"
            onClick={() => setDetailsOpen(true)}
            ref={detailsButton}
            type="button"
            variant="outline"
          >
            <PanelRightIcon aria-hidden="true" data-icon="inline-start" />
            {t("conversation.details")}
          </Button>
        ) : null}
      </header>
      <div className="flex min-h-0 flex-1">
        <div
          className={cn(
            "flex min-h-0 min-w-0 flex-1 flex-col",
            packOpen && "xl:max-w-[32.5rem] xl:flex-none xl:basis-[32.5rem]",
          )}
        >
          <div
            aria-label={t("conversation.scrollLabel")}
            className="min-h-0 flex-1 overflow-y-auto outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset"
            role="group"
            tabIndex={0}
          >
            <div
              aria-label={t("conversation.logLabel")}
              className="mx-auto flex w-full max-w-4xl min-w-0 flex-col gap-9 px-4 py-7 sm:gap-11 sm:px-6 sm:py-8"
              role="log"
            >
              {!view.isOwner ? (
                <Alert role="status" variant="info">
                  <InfoIcon aria-hidden="true" />
                  <AlertDescription>
                    {t("conversation.readOnly")}
                  </AlertDescription>
                </Alert>
              ) : null}
              {view.hasMore ? (
                <p className="type-caption text-muted-foreground" role="status">
                  {t("conversation.olderNotice", { count: 200 })}
                </p>
              ) : null}
              {turns.map((turn) => {
                const turnRunning = turn.status === "running";
                const isLatest = turn.turnId === latestTurnId;
                const turnCardsOf = cardsOf(turn);
                return (
                  <article
                    className="flex min-w-0 flex-col gap-5 sm:gap-6"
                    key={turn.turnId}
                  >
                    {turn.memberText === null ? null : (
                      <MemberMessage text={turn.memberText} />
                    )}
                    <div className="flex min-w-0 flex-col gap-5">
                      <TurnBlocks
                        cards={turnCardsOf}
                        onSend={send}
                        running={turnRunning}
                        sendDisabled={sendDisabled}
                      />
                      {turnRunning ? (
                        <p
                          className="type-caption text-muted-foreground"
                          role="status"
                        >
                          {turnCardsOf.workingStep === null
                            ? t("conversation.working")
                            : t(`conversation.step.${turnCardsOf.workingStep}`)}
                        </p>
                      ) : null}
                      {turn.status === "cancelled" ? (
                        <TurnNotice kind="stopped" />
                      ) : null}
                      {turn.status === "interrupted" && !turn.retried ? (
                        canReply && isLatest ? (
                          <TurnNotice
                            kind="interrupted"
                            onRetry={() => retry(turn.turnId)}
                            retrying={pending}
                          />
                        ) : (
                          <p className="type-caption text-muted-foreground">
                            {t("conversation.readOnlyInterrupted")}
                          </p>
                        )
                      ) : null}
                      {turn.status === "failed" && !turn.retried ? (
                        <FailedTurnNotice
                          errorCode={turn.errorCode}
                          onRetry={
                            canReply && isLatest
                              ? () => retry(turn.turnId)
                              : null
                          }
                          retrying={pending}
                        />
                      ) : null}
                    </div>
                  </article>
                );
              })}
              {outgoing === null ? null : (
                <div className="flex min-w-0 flex-col gap-3">
                  <MemberMessage text={outgoing.message} />
                  <p
                    className="type-caption text-muted-foreground"
                    role="status"
                  >
                    {t("conversation.sending")}
                  </p>
                </div>
              )}
              <div ref={end} />
            </div>
          </div>
          {view.archived || canReply ? (
            <div className="bg-background pt-2 pb-4 sm:pt-3 sm:pb-6">
              <div className="mx-auto flex w-full max-w-4xl min-w-0 flex-col gap-3 px-4 sm:px-6">
                {view.archived ? <ArchivedBanner view={view} /> : null}
                {canReply ? (
                  <Composer
                    layout="thread"
                    maxLength={messageMaximumCharacters}
                    notice={notice}
                    onSend={() => {
                      const text = message;
                      setMessage("");
                      send(text);
                    }}
                    onStop={() => {
                      if (stopTarget !== null)
                        void runtime.stop(view.id, stopTarget);
                    }}
                    onValueChange={setMessage}
                    running={running}
                    stopDisabled={stopTarget === null}
                    value={message}
                  />
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
        {packOpen && packReviewer !== null ? (
          <PackPanel actor={packReviewer} conversationId={view.id} />
        ) : null}
      </div>
      {view.isOwner ? (
        <ChatDetailsPanel
          finalFocus={detailsButton}
          onOpenChange={changeDetailsOpen}
          open={detailsOpen || detailsSection !== undefined}
          options={focusOptions}
          section={detailsSection}
          view={view}
        />
      ) : null}
    </div>
  );
}
