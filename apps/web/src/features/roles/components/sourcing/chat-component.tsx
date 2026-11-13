"use client";

import { useTranslations } from "next-intl";
import { InfoIcon } from "lucide-react";

import type { SourcingChatTurnComponent } from "@provena/application";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { CompanyListComponent } from "@/features/chat/components/display/company-list-component";
import { FactListComponent } from "@/features/chat/components/display/fact-list-component";
import {
  SuggestedActions,
  type SuggestedActionsComponentValue,
} from "@/features/chat/components/display/suggested-actions";
import { TextComponent } from "@/features/chat/components/display/text-component";
import type { SourcingChatCardsData } from "@/features/roles/sourcing-chat-cards-data";
import type {
  SourcingChatTurnView,
  SourcingWorkspaceView,
} from "@/features/roles/sourcing-view-model";

import {
  CandidateCardsComponent,
  type CandidateCardsEnv,
} from "./candidate-cards-component";

import { ProposalCard } from "./components/proposal-card";
import { QuestionOptions } from "./components/question-options";
import { RunStatus } from "./components/run-status";

type SuggestedActionsEntry = SuggestedActionsComponentValue;

/**
 * The suggested replies a company list carries: the `suggested_actions`
 * component right after it in the same turn, which the transcript then draws
 * under the list instead of as an entry of its own.
 */
export function actionsAttachedTo(
  components: readonly SourcingChatTurnComponent[],
  index: number,
): SuggestedActionsEntry | null {
  const current = components[index];
  const next = components[index + 1];
  return current?.kind === "company_list" && next?.kind === "suggested_actions"
    ? next
    : null;
}

/** Whether the entry is drawn by the company list before it, not on its own. */
export function isAttachedActions(
  components: readonly SourcingChatTurnComponent[],
  index: number,
): boolean {
  return (
    components[index]?.kind === "suggested_actions" &&
    components[index - 1]?.kind === "company_list"
  );
}

/** What a `candidate_cards` component draws from: the cards the page read for
 * each run, and the chat around them. */
export type ChatComponentCards = Readonly<{
  data: Readonly<Record<string, SourcingChatCardsData>>;
  env: CandidateCardsEnv;
}>;

/**
 * One entry of a turn's `components`. The kinds the foundation can store are
 * closed, so the switch is exhaustive: a kind added to the contract fails to
 * compile here until it is placed. A component this build cannot describe says
 * so rather than vanishing. No text is rendered as markup: every string is plain
 * text.
 *
 * A reply that is a question or an offer answers the newest turn only; older
 * ones are history and draw nothing.
 */
export function ChatComponent({
  attachedActions = null,
  cards,
  component,
  isNewestTurn,
  onSend,
  readOnly,
  sendDisabled,
  turn,
  turnInFlight = false,
  view,
}: Readonly<{
  /** The suggested replies to draw under a company list. */
  attachedActions?: SuggestedActionsEntry | null;
  /** The cards of the page's runs; without it a `candidate_cards` component
   * says its cards are unavailable. */
  cards?: ChatComponentCards | undefined;
  component: SourcingChatTurnComponent;
  /** Whether the turn is the newest conversation turn of the chat. */
  isNewestTurn: boolean;
  /** Sends a message as the Member, through the composer's own path. */
  onSend: (message: string) => void;
  /** An archived or locked chat accepts no approval or new search. */
  readOnly: boolean;
  sendDisabled: boolean;
  /** The turn the component belongs to, which a decision on a card is recorded
   * against; null for one the screen adds itself. */
  turn: SourcingChatTurnView | null;
  /** An answer is being written for the chat, or the Member's message is on
   * its way: a proposal on the page is about to be replaced. */
  turnInFlight?: boolean;
  view: SourcingWorkspaceView;
}>) {
  const t = useTranslations("Product.Role.sourcing");

  switch (component.kind) {
    case "text":
      return <TextComponent component={component} />;
    case "fact_list":
      return <FactListComponent component={component} />;
    case "company_list":
      return (
        <CompanyListComponent
          actions={isNewestTurn ? attachedActions : null}
          component={component}
          onSend={onSend}
          sendDisabled={sendDisabled}
        />
      );
    case "suggested_actions":
      return isNewestTurn ? (
        <SuggestedActions
          component={component}
          onSend={onSend}
          sendDisabled={sendDisabled}
        />
      ) : null;
    case "locked_notice":
      return (
        <Alert role="status">
          <InfoIcon aria-hidden="true" />
          <AlertDescription>{t("components.locked.crustEra")}</AlertDescription>
        </Alert>
      );
    case "question_options":
      // Asked of the newest turn only: once answered, or once the Member typed
      // something else, the questions are history and the answers are bubbles.
      return turn !== null && isNewestTurn && view.threadId !== null ? (
        <QuestionOptions
          component={component}
          roleId={view.roleId}
          sendDisabled={sendDisabled || readOnly}
          threadId={view.threadId}
          turnId={turn.id}
        />
      ) : null;
    case "proposal":
      return turn !== null &&
        turn.proposalState !== null &&
        turn.proposalNumber !== null &&
        view.threadId !== null ? (
        <ProposalCard
          activation={view.activation}
          component={component}
          lockVersion={view.lockVersion}
          number={turn.proposalNumber}
          onSend={onSend}
          blockedBy={
            turnInFlight || view.hasActiveTurn
              ? "answering"
              : view.activeRun === null
                ? null
                : view.activeRun.ownedByViewedThread
                  ? "searching"
                  : "otherChat"
          }
          readOnly={readOnly}
          roleId={view.roleId}
          searchStartable={turn.searchStartable}
          sendDisabled={sendDisabled}
          state={turn.proposalState}
          threadId={view.threadId}
          versionId={turn.resultVersionId}
        />
      ) : null;
    case "run_status":
      // The run's turns are merged onto the last one; an earlier entry of the
      // same run draws nothing.
      return turn?.runStatus != null && view.threadId !== null ? (
        <RunStatus
          readOnly={readOnly}
          roleId={view.roleId}
          status={turn.runStatus}
          threadId={view.threadId}
        />
      ) : null;
    case "candidate_cards":
      return (
        <CandidateCardsComponent
          data={cards?.data[component.runId]}
          env={cards?.env}
          turnId={turn?.id ?? null}
        />
      );
    case "unsupported":
      return <ChatComponentPlaceholder text={t("components.unsupported")} />;
  }
}

function ChatComponentPlaceholder({ text }: Readonly<{ text: string }>) {
  return <p className="type-caption text-muted-foreground">{text}</p>;
}
