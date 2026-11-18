"use client";

import type { ComponentType } from "react";

import { InboxIcon, CircleStopIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import type { ToolResultKind } from "@provena/contracts";

import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import type {
  AnyChatToolCall,
  ChatDisplayComponent,
  ChatPart,
} from "@/features/chat/chat-part-contract";
import { CandidateDecisionProposalSummary } from "@/features/chat/components/candidate-decision-proposal-summary";
import { CandidateProfileCard } from "@/features/chat/components/candidate-profile-card";
import { CompanyBrainCard } from "@/features/chat/components/company-brain-card";
import { CompanyCard } from "@/features/chat/components/company-card";
import { CompanyListCard } from "@/features/chat/components/company-list-card";
import { CompanyLookupCard } from "@/features/chat/components/company-lookup-card";
import { ConflictNotice } from "@/features/chat/components/conflict-notice";
import { ConversationFocusLine } from "@/features/chat/components/conversation-focus-line";
import { ConversationTitleResult } from "@/features/chat/components/conversation-title-result";
import { CompanyListComponent } from "@/features/chat/components/display/company-list-component";
import { FactListComponent } from "@/features/chat/components/display/fact-list-component";
import {
  SuggestedActions,
  type SuggestedActionsComponentValue,
} from "@/features/chat/components/display/suggested-actions";
import { TextComponent } from "@/features/chat/components/display/text-component";
import { DetailsExpiredNotice } from "@/features/chat/components/details-expired-notice";
import { MemberIdentityLine } from "@/features/chat/components/member-identity-line";
import { ProposedActionCard } from "@/features/chat/components/proposed-action-card";
import type { ProposedActionOutcomeKind } from "@/features/chat/components/proposed-action-card-view";
import { RoleActivationProposalSummary } from "@/features/chat/components/role-activation-proposal-summary";
import { RoleArchiveProposalSummary } from "@/features/chat/components/role-archive-proposal-summary";
import { RoleBriefCard } from "@/features/chat/components/role-brief-card";
import { RoleCard } from "@/features/chat/components/role-card";
import { RoleChoiceCard } from "@/features/chat/components/role-choice-card";
import { RoleDraftCard } from "@/features/chat/components/role-draft-card";
import { RoleListCard } from "@/features/chat/components/role-list-card";
import { RoleTranscriptCard } from "@/features/chat/components/role-transcript-card";
import { SourcingBriefCard } from "@/features/chat/components/sourcing-brief-card";
import { SourcingFeedbackCard } from "@/features/chat/components/sourcing-feedback-card";
import { CompanyCreateProposalSummary } from "@/features/chat/components/company-create-proposal-summary";
import { SourcingFindMoreProposalSummary } from "@/features/chat/components/sourcing-find-more-proposal-summary";
import { SourcingQuestionCard } from "@/features/chat/components/sourcing-question-card";
import { SourcingPackCard } from "@/features/chat/components/sourcing-pack-card";
import { SourcingPackListCard } from "@/features/chat/components/sourcing-pack-list-card";
import { SourcingRunVerdictsCard } from "@/features/chat/components/sourcing-run-verdicts-card";
import { SourcingRunProposalSummary } from "@/features/chat/components/sourcing-run-proposal-summary";
import { SourcingSearchProposalCard } from "@/features/chat/components/sourcing-search-proposal-card";
import { SourcingSearchProposalSummary } from "@/features/chat/components/sourcing-search-proposal-summary";
import { ToolErrorNotice } from "@/features/chat/components/tool-error-notice";
import { ToolResultSkeleton } from "@/features/chat/components/tool-result-skeleton";
import { useCandidateDecisionItemLabels } from "@/features/chat/candidate-decision-item-labels";
import {
  toolResultViews,
  toToolCallView,
  type CandidateDecisionProposalModel,
  type EmptyMessageKey,
  type SourcingSearchProposalModel,
  type ToolCallView,
  type ToolResultModels,
} from "@/features/chat/tool-result-view-model";

/**
 * A result component takes its model, and the chat's send for the few that ask
 * the agent something; one that needs neither simply declares fewer props.
 */
type ToolResultComponent<K extends ToolResultKind> = ComponentType<
  Readonly<{
    model: ToolResultModels[K];
    onSend: (message: string) => void;
    sendDisabled: boolean;
  }>
>;

/**
 * The component that draws each result kind. A kind added to the contract has
 * no entry here until it gets one, and the build fails until it does.
 */
export const toolResultComponents = {
  conversation_focus: ConversationFocusLine,
  conversation_title: ConversationTitleResult,
  candidate_decision_proposal: CandidateDecisionProposalSummary,
  candidate_profile: CandidateProfileCard,
  company_brain: CompanyBrainCard,
  company_create_proposal: CompanyCreateProposalSummary,
  company_detail: CompanyCard,
  company_list: CompanyListCard,
  company_lookup_results: CompanyLookupCard,
  member_identity: MemberIdentityLine,
  role_activation_proposal: RoleActivationProposalSummary,
  role_archive_proposal: RoleArchiveProposalSummary,
  role_brief: RoleBriefCard,
  role_choice: RoleChoiceCard,
  role_detail: RoleCard,
  role_draft: RoleDraftCard,
  role_list: RoleListCard,
  role_transcript_request: RoleTranscriptCard,
  sourcing_brief: SourcingBriefCard,
  sourcing_feedback: SourcingFeedbackCard,
  sourcing_find_more_proposal: SourcingFindMoreProposalSummary,
  sourcing_question: SourcingQuestionCard,
  sourcing_run_verdicts: SourcingRunVerdictsCard,
  sourcing_run_proposal: SourcingRunProposalSummary,
  sourcing_search_proposal: SourcingSearchProposalSummary,
  sourcing_pack: SourcingPackCard,
  sourcing_pack_list: SourcingPackListCard,
} as const satisfies { readonly [K in ToolResultKind]: ToolResultComponent<K> };

/** Whose words say how a confirmed proposal of each kind ended. */
function proposalOutcomeKind(kind: ToolResultKind): ProposedActionOutcomeKind {
  switch (kind) {
    case "candidate_decision_proposal":
      return "candidate_decisions";
    case "role_activation_proposal":
      return "role_activation";
    case "role_archive_proposal":
      return "role_archive";
    case "company_create_proposal":
      return "company";
    default:
      return "search";
  }
}

function EmptyResult({
  messageKey,
}: Readonly<{ messageKey: EmptyMessageKey }>) {
  const t = useTranslations("Product.Chat");
  return (
    <Empty className="border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <InboxIcon aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>
          <span className="type-reading">{t(`${messageKey}.title`)}</span>
        </EmptyTitle>
        <EmptyDescription>
          <span className="type-reading">{t(`${messageKey}.description`)}</span>
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

function CancelledCaption() {
  const t = useTranslations("Product.Chat.notices");
  return (
    <p className="flex items-center gap-1.5 type-caption text-muted-foreground">
      <CircleStopIcon aria-hidden="true" className="size-3.5 shrink-0" />
      {t("cancelled")}
    </p>
  );
}

function ToolCallBody<K extends ToolResultKind>({
  kind,
  onSend,
  sendDisabled,
  view,
}: Readonly<{
  kind: K;
  onSend: (message: string) => void;
  sendDisabled: boolean;
  view: ToolCallView<K>;
}>) {
  // Indexing the map by a generic kind loses which component goes with which
  // model; the map is typed per kind, so the pair is the one `K` names.
  const Component = toolResultComponents[kind] as ToolResultComponent<K>;

  // A batch of candidate decisions names its people on the card's item list.
  // Every other kind draws as it always did.
  const decision =
    kind === "candidate_decision_proposal" && view.state === "proposed"
      ? (view.model as unknown as CandidateDecisionProposalModel)
      : null;
  const itemLabels = useCandidateDecisionItemLabels(decision);

  switch (view.state) {
    case "loading":
      return <ToolResultSkeleton shape={toolResultViews[kind].shape} />;
    case "ready":
      return (
        <Component
          model={view.model}
          onSend={onSend}
          sendDisabled={sendDisabled}
        />
      );
    case "proposed":
      if (kind === "sourcing_search_proposal") {
        return (
          <SourcingSearchProposalCard
            model={view.model as unknown as SourcingSearchProposalModel}
            onSend={onSend}
            proposalId={view.proposalId}
            sendDisabled={sendDisabled}
          />
        );
      }
      return (
        <ProposedActionCard
          itemLabels={itemLabels}
          onSend={onSend}
          outcomeKind={proposalOutcomeKind(kind)}
          proposalId={view.proposalId}
          sendDisabled={sendDisabled}
        >
          <Component
            model={view.model}
            onSend={onSend}
            sendDisabled={sendDisabled}
          />
        </ProposedActionCard>
      );
    case "empty":
      return <EmptyResult messageKey={view.messageKey} />;
    case "conflict":
      return <ConflictNotice messageKey={view.messageKey} />;
    case "refused":
      return <ToolErrorNotice messageKey={view.messageKey} state="refused" />;
    case "unavailable":
      return <ToolErrorNotice retryable={view.retryable} state="unavailable" />;
    case "cancelled":
      return <CancelledCaption />;
    case "redacted":
      return <DetailsExpiredNotice />;
  }
}

/**
 * One tool call, drawn for the state it is in. A proposed call draws a card that
 * can ask the agent to propose again, so it needs the chat's send.
 */
export function ToolResultView({
  call,
  onSend,
  sendDisabled,
}: Readonly<{
  call: AnyChatToolCall;
  onSend: (message: string) => void;
  sendDisabled: boolean;
}>) {
  const { kind, view } = toToolCallView(call);
  return (
    <ToolCallBody
      kind={kind}
      onSend={onSend}
      sendDisabled={sendDisabled}
      view={view}
    />
  );
}

type DisplayProps = Readonly<{
  /** The suggested replies to draw under a company list. */
  attachedActions?: SuggestedActionsComponentValue | null;
  component: ChatDisplayComponent;
  onSend: (message: string) => void;
  sendDisabled: boolean;
}>;

/** A part the model chose to show: its words, facts, companies or replies. */
export function ChatDisplayView({
  attachedActions = null,
  component,
  onSend,
  sendDisabled,
}: DisplayProps) {
  switch (component.kind) {
    case "text":
      return <TextComponent component={component} />;
    case "fact_list":
      return <FactListComponent component={component} />;
    case "company_list":
      return (
        <CompanyListComponent
          actions={attachedActions}
          component={component}
          onSend={onSend}
          sendDisabled={sendDisabled}
        />
      );
    case "suggested_actions":
      return (
        <SuggestedActions
          component={component}
          onSend={onSend}
          sendDisabled={sendDisabled}
        />
      );
  }
}

/**
 * One part of an assistant message. A part this build cannot describe says so
 * and nothing else: stored data is never printed.
 */
export function ChatPartView({
  attachedActions,
  onSend,
  part,
  sendDisabled,
}: Readonly<{
  attachedActions?: SuggestedActionsComponentValue | null | undefined;
  onSend: (message: string) => void;
  part: ChatPart;
  sendDisabled: boolean;
}>) {
  const t = useTranslations("Product.Chat");

  switch (part.type) {
    case "display":
      return (
        <ChatDisplayView
          attachedActions={attachedActions ?? null}
          component={part.component}
          onSend={onSend}
          sendDisabled={sendDisabled}
        />
      );
    case "tool":
      return (
        <ToolResultView
          call={part.call}
          onSend={onSend}
          sendDisabled={sendDisabled}
        />
      );
    case "unsupported":
      return (
        <p className="type-caption text-muted-foreground">
          {t("toolResult.unsupported")}
        </p>
      );
  }
}
