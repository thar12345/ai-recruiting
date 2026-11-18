"use client";

import { useState, type ReactNode } from "react";

import type { Route } from "next";
import { useTranslations } from "next-intl";

import type { ToolResultData, ToolResultKind } from "@provena/contracts";

import { Button } from "@/components/ui/button";
import {
  candidateProfileBareFixture,
  candidateProfileFixture,
  chatFixtureIds,
  companyDetailBareFixture,
  companyDetailFixture,
  companyListEmptyFixture,
  companyListFixture,
  conflictFixture,
  conversationFocusClearedFixture,
  conversationFocusCompanyFixture,
  conversationFocusFixture,
  displayCompanyListFixture,
  displayFactListFixture,
  displaySuggestedActionsFixture,
  displayTextFixture,
  memberIdentityFixture,
  memberIdentityUnnamedFixture,
  okCall,
  companyBrainFixture,
  companyBrainResearchingFixture,
  roleBriefBareFixture,
  roleBriefFixture,
  roleChoiceCutFixture,
  roleChoiceEmptyFixture,
  roleChoiceFixture,
  roleDetailCompleteFixture,
  roleDetailIncompleteFixture,
  roleDraftFixture,
  roleDraftFocusKeptFixture,
  roleTranscriptRefineRequestFixture,
  roleTranscriptRequestFixture,
  roleTranscriptSampleText,
  roleListCompanyFixture,
  roleListDashboardFixture,
  roleListEmptyFixture,
  companyLookupEmptyFixture,
  companyLookupFixture,
  sourcingRunVerdictsEmptyFixture,
  sourcingRunVerdictsFixture,
  sourcingRunVerdictsSampleFixture,
  sourcingBriefEmptyFixture,
  sourcingQuestionCardFixture,
  sourcingQuestionCompaniesFixture,
  sourcingQuestionLocationFixture,
  sourcingQuestionOptionalFixture,
  sourcingBriefFixture,
  sourcingBriefReadyFixture,
  sourcingRunProposalFixture,
  candidateDecisionApprovalProposalFixture,
  candidateDecisionProposalFixture,
  companyCreateProposalFixture,
  sourcingBriefChangedFixture,
  sourcingFeedbackApprovalsOnlyFixture,
  sourcingFeedbackEmptyFixture,
  sourcingFeedbackFixture,
  roleActivationMemberZoneProposalFixture,
  roleActivationProposalFixture,
  roleArchiveProposalFixture,
  sourcingFindMoreProposalFixture,
  sourcingSearchProposalFixture,
  sourcingSearchProposalLegacyFixture,
  sourcingSearchProposalRevisedFixture,
  sourcingPackEmptyFixture,
  sourcingPackFixture,
  sourcingPackListEmptyFixture,
  sourcingPackListFixture,
  sourcingPackMatchesOnlyFixture,
  stateCall,
} from "@/features/chat/chat-fixtures";
import type { ChatPart } from "@/features/chat/chat-part-contract";
import { ChatSidePanel } from "@/features/chat/components/chat-side-panel";
import {
  ChatSidePanelEmpty,
  ChatSidePanelError,
  ChatSidePanelLoading,
} from "@/features/chat/components/chat-side-panel-states";
import { JobStatusCardView } from "@/features/chat/components/job-status-card-view";
import {
  PackPanelLoading,
  PackPanelRefusal,
  PackPanelView,
} from "@/features/chat/components/pack-panel-view";
import {
  packPanelFixture,
  packPanelIds,
  packPanelRowFixture,
  type PackPanelFixtureOptions,
} from "@/features/chat/pack-panel-fixtures";
import type { PackPanelRow } from "@/features/chat/pack-panel-contract";
import { CandidateDecisionSavesProvider } from "@/features/roles/components/candidate-review/candidate-decision-saves";
import { ProposalCardShell } from "@/features/chat/components/proposal-card-shell";
import {
  ProposedActionCardView,
  type ProposedActionCardLoad,
  type ProposedActionNotice,
  type ProposedActionBodyState,
  type ProposedActionOutcomeKind,
  type SearchApproval,
} from "@/features/chat/components/proposed-action-card-view";
import { RoleCard } from "@/features/chat/components/role-card";
import { SourcingRunProposalSummary } from "@/features/chat/components/sourcing-run-proposal-summary";
import { RoleActivationProposalSummary } from "@/features/chat/components/role-activation-proposal-summary";
import { RoleArchiveProposalSummary } from "@/features/chat/components/role-archive-proposal-summary";
import {
  RoleTranscriptCardView,
  type RoleTranscriptCardPhase,
  type RoleTranscriptCardViewProps,
} from "@/features/chat/components/role-transcript-card-view";
import { CompanyCreateProposalSummary } from "@/features/chat/components/company-create-proposal-summary";
import { SourcingFindMoreProposalSummary } from "@/features/chat/components/sourcing-find-more-proposal-summary";
import { useCandidateDecisionItemLabels } from "@/features/chat/candidate-decision-item-labels";
import { CandidateDecisionProposalSummary } from "@/features/chat/components/candidate-decision-proposal-summary";
import { SourcingSearchProposalSummary } from "@/features/chat/components/sourcing-search-proposal-summary";
import { SuppressedLabel } from "@/features/chat/components/suppressed-label";
import { SuppressionGate } from "@/features/chat/components/suppression-gate";
import {
  ChatPartView,
  ToolResultView as ChatToolResultView,
} from "@/features/chat/components/tool-result";
import { TurnNotice } from "@/features/chat/components/turn-notice";
import type { ChatJobWatch } from "@/features/chat/job-watch-contract";
import { toJobStatusModel } from "@/features/chat/job-watch-view-model";
import type { ProposedActionView } from "@/features/chat/proposal-action-state";
import { searchPromptChanges } from "@/features/chat/search-prompt-changes";
import { SourcingBriefPreviewProvider } from "@/features/chat/sourcing-brief-context";
import {
  toToolCallView,
  toolResultViews,
} from "@/features/chat/tool-result-view-model";

type GroupId =
  | "candidateProfile"
  | "cancelled"
  | "companyCard"
  | "companyList"
  | "companyLookup"
  | "sourcingRunVerdicts"
  | "conflict"
  | "conversationFocus"
  | "conversationTitle"
  | "detailsExpired"
  | "factList"
  | "interrupted"
  | "jobStatusCard"
  | "memberIdentity"
  | "proposalCard"
  | "proposalShell"
  | "providerCompanies"
  | "refusal"
  | "companyBrain"
  | "roleBrief"
  | "roleCard"
  | "roleChoice"
  | "roleActivationProposal"
  | "roleArchiveProposal"
  | "roleDraft"
  | "roleTranscript"
  | "roleList"
  | "sidePanel"
  | "sourcingBrief"
  | "sourcingFeedback"
  | "sourcingFindMore"
  | "companyCreateProposal"
  | "sourcingQuestion"
  | "sourcingPack"
  | "sourcingPackList"
  | "packPanel"
  | "sourcingRunProposal"
  | "sourcingSearchProposal"
  | "candidateDecisionProposal"
  | "stopped"
  | "suggestedActions"
  | "suppressed"
  | "suppressionGate"
  | "text"
  | "unavailable"
  | "unsupported";

type StateId =
  | "approvalsOnly"
  | "executedAlready"
  | "failedNotDraft"
  | "failedOutreachInFlight"
  | "pendingMemberZone"
  | "refusedAlreadyArchived"
  | "refusedNotDraft"
  | "changed"
  | "failedPlanExhausted"
  | "refusedCompanyExists"
  | "failedCompanyExists"
  | "executedCompany"
  | "refusedPlanExhausted"
  | "packApproved"
  | "packChangeDecision"
  | "packEmptyTab"
  | "packError"
  | "packLoading"
  | "packMatches"
  | "packNearMiss"
  | "packNoTurn"
  | "packNotReady"
  | "packOutreach"
  | "packOutreachBlocked"
  | "packPhoneDetail"
  | "packPhoneList"
  | "packReadOnly"
  | "packSuppressed"
  | "allowedPerson"
  | "attachedActions"
  | "cancelled"
  | "cleared"
  | "complete"
  | "companyChoices"
  | "companyOnly"
  | "companyRows"
  | "confirming"
  | "confirmingTakeover"
  | "dashboardRows"
  | "default"
  | "disabled"
  | "dismissed"
  | "done"
  | "cutShort"
  | "empty"
  | "enabled"
  | "focusKept"
  | "ended"
  | "error"
  | "executed"
  | "expired"
  | "failedKnown"
  | "failedUnknown"
  | "halted"
  | "idle"
  | "judging"
  | "loadFailed"
  | "replaced"
  | "revised"
  | "legacy"
  | "loading"
  | "matchesAndNearMisses"
  | "matchesOnly"
  | "nameUnknown"
  | "partiallyExecuted"
  | "partlyAnswered"
  | "optional"
  | "recommendedCard"
  | "pending"
  | "approvalBatch"
  | "executedBatch"
  | "partiallyExecutedBatch"
  | "staleBatch"
  | "pendingBatch"
  | "pendingBatchRemoved"
  | "pendingConfirming"
  | "pendingNotice"
  | "pendingViewer"
  | "queued"
  | "reading"
  | "ready"
  | "required"
  | "redacted"
  | "researching"
  | "sample"
  | "refusedNotFound"
  | "refusedSuppressed"
  | "refusedUnreadableLink"
  | "refusedRoleArchived"
  | "transcriptArchived"
  | "transcriptDone"
  | "transcriptDoneRefinement"
  | "transcriptError"
  | "transcriptExtracting"
  | "transcriptFailed"
  | "transcriptNotOwner"
  | "transcriptNotStarted"
  | "transcriptRefine"
  | "transcriptSubmitting"
  | "transcriptSuperseded"
  | "retrying"
  | "searching"
  | "setupComplete"
  | "setupIncomplete"
  | "stale"
  | "stopped"
  | "suppressedCandidate"
  | "suppressedPerson"
  | "suppressedProfile"
  | "unavailableFinal"
  | "unavailableRetryable"
  | "uncheckedPerson"
  | "withLogoAndDomain"
  | "withSpend"
  | "withoutBrains"
  | "withoutDetails"
  | "withoutDomain";

const noop = () => undefined;

/** A result drawn with no chat to send to: a proposal's Propose again goes nowhere. */
function ToolResultView({
  call,
}: Readonly<{ call: Parameters<typeof ChatToolResultView>[0]["call"] }>) {
  return <ChatToolResultView call={call} onSend={noop} sendDisabled={false} />;
}

const nobodySuppressed = {
  checkedPersonIds: [],
  suppressedPersonIds: [],
} as const;

const suppressedPersonId = "00000000-0000-4000-8000-0000000000a1";
const allowedPersonId = "00000000-0000-4000-8000-0000000000a2";
const uncheckedPersonId = "00000000-0000-4000-8000-0000000000a3";

/** A person row the way a candidate component will draw it: the name, then the gate. */
function PersonRow({
  checkedPersonIds,
  name,
  personId,
  suppressedPersonIds,
}: Readonly<{
  checkedPersonIds: readonly string[] | undefined;
  name: string;
  personId: string;
  suppressedPersonIds: readonly string[] | undefined;
}>) {
  const t = useTranslations("DesignSystem.chatKit.suppressionGate");
  return (
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
      <span className="type-body font-semibold">{name}</span>
      <SuppressionGate
        checkedPersonIds={checkedPersonIds}
        personId={personId}
        suppressedPersonIds={suppressedPersonIds}
      >
        <Button onClick={noop} size="sm" type="button" variant="outline">
          {t("contact")}
        </Button>
      </SuppressionGate>
    </div>
  );
}

function SuppressionGateSamples() {
  const t = useTranslations("DesignSystem.chatKit.suppressionGate");
  const checked = [suppressedPersonId, allowedPersonId];
  const suppressed = [suppressedPersonId];
  return (
    <Group group="suppressionGate">
      <Sample state="suppressedPerson">
        <PersonRow
          checkedPersonIds={checked}
          name={t("personSuppressed")}
          personId={suppressedPersonId}
          suppressedPersonIds={suppressed}
        />
      </Sample>
      <Sample state="allowedPerson">
        <PersonRow
          checkedPersonIds={checked}
          name={t("personAllowed")}
          personId={allowedPersonId}
          suppressedPersonIds={suppressed}
        />
      </Sample>
      <Sample state="uncheckedPerson">
        <PersonRow
          checkedPersonIds={checked}
          name={t("personUnchecked")}
          personId={uncheckedPersonId}
          suppressedPersonIds={suppressed}
        />
      </Sample>
    </Group>
  );
}

function Group({
  children,
  group,
}: Readonly<{ children: ReactNode; group: GroupId }>) {
  const t = useTranslations("DesignSystem.chatKit");
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <h3 className="font-heading type-card-title font-semibold">
        {t(`groups.${group}`)}
      </h3>
      <div className="grid min-w-0 gap-4 md:grid-cols-2">{children}</div>
    </div>
  );
}

function Sample({
  children,
  state,
}: Readonly<{ children: ReactNode; state: StateId }>) {
  const t = useTranslations("DesignSystem.chatKit");
  return (
    <figure className="flex min-w-0 flex-col gap-2 rounded-xl border bg-background p-3">
      <figcaption className="type-caption text-muted-foreground">
        {t(`states.${state}`)}
      </figcaption>
      {children}
    </figure>
  );
}

function Section({
  children,
  section,
}: Readonly<{
  children: ReactNode;
  section:
    "display" | "notices" | "packPanel" | "panel" | "proposal" | "toolResults";
}>) {
  const t = useTranslations("DesignSystem.chatKit.sections");
  return (
    <section
      aria-label={t(`${section}.title`)}
      className="flex min-w-0 flex-col gap-6"
    >
      <div className="max-w-2xl">
        <h2 className="font-heading type-section-title font-semibold">
          {t(`${section}.title`)}
        </h2>
        <p className="type-body text-muted-foreground">
          {t(`${section}.description`)}
        </p>
      </div>
      {children}
    </section>
  );
}

const running = { status: "running" } as const;

function loading(kind: ToolResultKind) {
  return <ToolResultView call={stateCall(kind, running)} />;
}

function refused(kind: ToolResultKind, code: "not_found" | "suppressed") {
  return (
    <ToolResultView
      call={stateCall(kind, { code, reason: code, status: "refused" })}
    />
  );
}

/** A draft Role refused because its job description link could not be read. */
function unreadableLink() {
  return (
    <ToolResultView
      call={stateCall("role_draft", {
        code: "invalid_input",
        reason: "login_required",
        status: "refused",
      })}
    />
  );
}

type PanelBody = "empty" | "error" | "loading" | "ready";

function transcriptAdded(
  watch: Extract<RoleTranscriptCardPhase, { kind: "added" }>["watch"],
  extraction: "generation" | "refinement" = "generation",
): RoleTranscriptCardPhase {
  return {
    extraction,
    kind: "added",
    retrying: false,
    versionNumber: 2,
    watch,
  };
}

/** The transcript card drawn from props, so no submit reaches a real action. */
function TranscriptSample({
  access = "owner",
  phase = { error: null, kind: "editing" },
  request = roleTranscriptRequestFixture,
  text = "",
}: Readonly<{
  access?: RoleTranscriptCardViewProps["access"];
  phase?: RoleTranscriptCardPhase;
  request?: typeof roleTranscriptRequestFixture;
  text?: string;
}>) {
  return (
    <RoleTranscriptCardView
      access={access}
      canUsePrompt={access === "owner"}
      fileName={null}
      method="paste"
      model={toolResultViews.role_transcript_request.toModel(request)}
      onFileChange={noop}
      onMethodChange={noop}
      onRetry={noop}
      onSubmit={noop}
      onTextChange={noop}
      onUsePrompt={noop}
      phase={phase}
      text={text}
    />
  );
}

function ToolResults() {
  return (
    <Section section="toolResults">
      <Group group="memberIdentity">
        <Sample state="loading">{loading("member_identity")}</Sample>
        <Sample state="ready">
          <ToolResultView
            call={okCall("member_identity", memberIdentityFixture)}
          />
        </Sample>
        <Sample state="nameUnknown">
          <ToolResultView
            call={okCall("member_identity", memberIdentityUnnamedFixture)}
          />
        </Sample>
        <Sample state="refusedNotFound">
          {refused("member_identity", "not_found")}
        </Sample>
      </Group>
      <Group group="conversationFocus">
        <Sample state="loading">{loading("conversation_focus")}</Sample>
        <Sample state="ready">
          <ToolResultView
            call={okCall("conversation_focus", conversationFocusFixture)}
          />
        </Sample>
        <Sample state="companyOnly">
          <ToolResultView
            call={okCall("conversation_focus", conversationFocusCompanyFixture)}
          />
        </Sample>
        <Sample state="cleared">
          <ToolResultView
            call={okCall("conversation_focus", conversationFocusClearedFixture)}
          />
        </Sample>
        <Sample state="refusedNotFound">
          {refused("conversation_focus", "not_found")}
        </Sample>
      </Group>
      <Group group="conversationTitle">
        <Sample state="loading">{loading("conversation_title")}</Sample>
        <Sample state="unavailableFinal">
          <ToolResultView
            call={stateCall("conversation_title", {
              reason: "tool_failed",
              retryable: false,
              status: "unavailable",
            })}
          />
        </Sample>
      </Group>
      <Group group="companyList">
        <Sample state="loading">{loading("company_list")}</Sample>
        <Sample state="ready">
          <ToolResultView call={okCall("company_list", companyListFixture)} />
        </Sample>
        <Sample state="empty">
          <ToolResultView
            call={okCall("company_list", companyListEmptyFixture)}
          />
        </Sample>
        <Sample state="refusedSuppressed">
          {refused("company_list", "suppressed")}
        </Sample>
        <Sample state="unavailableRetryable">
          <ToolResultView
            call={stateCall("company_list", {
              reason: "provider_unavailable",
              retryable: true,
              status: "unavailable",
            })}
          />
        </Sample>
      </Group>
      <Group group="companyCard">
        <Sample state="loading">{loading("company_detail")}</Sample>
        <Sample state="withLogoAndDomain">
          <ToolResultView
            call={okCall("company_detail", companyDetailFixture)}
          />
        </Sample>
        <Sample state="withoutDomain">
          <ToolResultView
            call={okCall("company_detail", companyDetailBareFixture)}
          />
        </Sample>
        <Sample state="refusedNotFound">
          {refused("company_detail", "not_found")}
        </Sample>
      </Group>
      <Group group="roleList">
        <Sample state="loading">{loading("role_list")}</Sample>
        <Sample state="dashboardRows">
          <ToolResultView
            call={okCall("role_list", roleListDashboardFixture)}
          />
        </Sample>
        <Sample state="companyRows">
          <ToolResultView call={okCall("role_list", roleListCompanyFixture)} />
        </Sample>
        <Sample state="empty">
          <ToolResultView call={okCall("role_list", roleListEmptyFixture)} />
        </Sample>
        <Sample state="refusedNotFound">
          {refused("role_list", "not_found")}
        </Sample>
      </Group>
      <Group group="roleChoice">
        <Sample state="loading">{loading("role_choice")}</Sample>
        <Sample state="ready">
          <ToolResultView call={okCall("role_choice", roleChoiceFixture)} />
        </Sample>
        <Sample state="cutShort">
          <ToolResultView call={okCall("role_choice", roleChoiceCutFixture)} />
        </Sample>
        <Sample state="disabled">
          <ChatToolResultView
            call={okCall("role_choice", roleChoiceFixture)}
            onSend={noop}
            sendDisabled
          />
        </Sample>
        <Sample state="empty">
          <ToolResultView
            call={okCall("role_choice", roleChoiceEmptyFixture)}
          />
        </Sample>
        <Sample state="refusedNotFound">
          {refused("role_choice", "not_found")}
        </Sample>
      </Group>
      <Group group="roleDraft">
        <Sample state="loading">{loading("role_draft")}</Sample>
        <Sample state="ready">
          <ToolResultView call={okCall("role_draft", roleDraftFixture)} />
        </Sample>
        <Sample state="focusKept">
          <ToolResultView
            call={okCall("role_draft", roleDraftFocusKeptFixture)}
          />
        </Sample>
      </Group>
      <Group group="roleTranscript">
        <Sample state="loading">{loading("role_transcript_request")}</Sample>
        <Sample state="ready">
          <TranscriptSample />
        </Sample>
        <Sample state="transcriptRefine">
          <TranscriptSample request={roleTranscriptRefineRequestFixture} />
        </Sample>
        <Sample state="transcriptNotOwner">
          <TranscriptSample access="not_owner" />
        </Sample>
        <Sample state="transcriptArchived">
          <TranscriptSample access="archived" />
        </Sample>
        <Sample state="transcriptSubmitting">
          <TranscriptSample
            phase={{ kind: "submitting" }}
            text={roleTranscriptSampleText}
          />
        </Sample>
        <Sample state="transcriptError">
          <TranscriptSample
            phase={{ error: "too_large", kind: "editing" }}
            text={roleTranscriptSampleText}
          />
        </Sample>
        <Sample state="transcriptExtracting">
          <TranscriptSample phase={transcriptAdded({ phase: "extracting" })} />
        </Sample>
        <Sample state="transcriptDone">
          <TranscriptSample
            phase={transcriptAdded({ itemCount: 7, phase: "done" })}
          />
        </Sample>
        <Sample state="transcriptDoneRefinement">
          <TranscriptSample
            phase={transcriptAdded(
              { changeCount: 4, phase: "done_refinement" },
              "refinement",
            )}
            request={roleTranscriptRefineRequestFixture}
          />
        </Sample>
        <Sample state="transcriptFailed">
          <TranscriptSample
            phase={transcriptAdded({
              errorCode: "provider_unavailable",
              phase: "failed",
            })}
          />
        </Sample>
        <Sample state="transcriptNotStarted">
          <TranscriptSample
            phase={{
              code: "unavailable",
              kind: "not_started",
              versionNumber: 2,
            }}
          />
        </Sample>
        <Sample state="transcriptSuperseded">
          <TranscriptSample phase={transcriptAdded({ phase: "superseded" })} />
        </Sample>
        <Sample state="refusedRoleArchived">
          <ToolResultView
            call={stateCall("role_transcript_request", {
              code: "state_conflict",
              reason: "role_archived",
              status: "refused",
            })}
          />
        </Sample>
      </Group>
      <Group group="companyLookup">
        <Sample state="loading">{loading("company_lookup_results")}</Sample>
        <Sample state="ready">
          <ToolResultView
            call={okCall("company_lookup_results", companyLookupFixture)}
          />
        </Sample>
        <Sample state="empty">
          <ToolResultView
            call={okCall("company_lookup_results", companyLookupEmptyFixture)}
          />
        </Sample>
      </Group>
      <Group group="sourcingRunVerdicts">
        <Sample state="loading">{loading("sourcing_run_verdicts")}</Sample>
        <Sample state="ready">
          <ToolResultView
            call={okCall("sourcing_run_verdicts", sourcingRunVerdictsFixture)}
          />
        </Sample>
        <Sample state="sample">
          <ToolResultView
            call={okCall(
              "sourcing_run_verdicts",
              sourcingRunVerdictsSampleFixture,
            )}
          />
        </Sample>
        <Sample state="empty">
          <ToolResultView
            call={okCall(
              "sourcing_run_verdicts",
              sourcingRunVerdictsEmptyFixture,
            )}
          />
        </Sample>
      </Group>
      <Group group="sourcingQuestion">
        <Sample state="loading">{loading("sourcing_question")}</Sample>
        <Sample state="required">
          <ToolResultView
            call={okCall("sourcing_question", sourcingQuestionLocationFixture)}
          />
        </Sample>
        <Sample state="companyChoices">
          <ToolResultView
            call={okCall("sourcing_question", sourcingQuestionCompaniesFixture)}
          />
        </Sample>
        <Sample state="optional">
          <ToolResultView
            call={okCall("sourcing_question", sourcingQuestionOptionalFixture)}
          />
        </Sample>
        <Sample state="recommendedCard">
          <ToolResultView
            call={okCall("sourcing_question", sourcingQuestionCardFixture)}
          />
        </Sample>
      </Group>
      <Group group="sourcingBrief">
        <Sample state="loading">{loading("sourcing_brief")}</Sample>
        <Sample state="empty">
          <ToolResultView
            call={okCall("sourcing_brief", sourcingBriefEmptyFixture)}
          />
        </Sample>
        <Sample state="partlyAnswered">
          <ToolResultView
            call={okCall("sourcing_brief", sourcingBriefFixture)}
          />
        </Sample>
        <Sample state="complete">
          <ToolResultView
            call={okCall("sourcing_brief", sourcingBriefReadyFixture)}
          />
        </Sample>
        <Sample state="changed">
          <ToolResultView
            call={okCall("sourcing_brief", sourcingBriefChangedFixture)}
          />
        </Sample>
      </Group>
      <Group group="sourcingFeedback">
        <Sample state="loading">{loading("sourcing_feedback")}</Sample>
        <Sample state="ready">
          <ToolResultView
            call={okCall("sourcing_feedback", sourcingFeedbackFixture)}
          />
        </Sample>
        <Sample state="approvalsOnly">
          <ToolResultView
            call={okCall(
              "sourcing_feedback",
              sourcingFeedbackApprovalsOnlyFixture,
            )}
          />
        </Sample>
        <Sample state="empty">
          <ToolResultView
            call={okCall("sourcing_feedback", sourcingFeedbackEmptyFixture)}
          />
        </Sample>
        <Sample state="refusedNotFound">
          {refused("sourcing_feedback", "not_found")}
        </Sample>
      </Group>
      <Group group="sourcingRunProposal">
        <Sample state="loading">{loading("sourcing_run_proposal")}</Sample>
        <Sample state="ready">
          <ToolResultView
            call={okCall("sourcing_run_proposal", sourcingRunProposalFixture)}
          />
        </Sample>
        <Sample state="refusedNotFound">
          {refused("sourcing_run_proposal", "not_found")}
        </Sample>
      </Group>
      <Group group="sourcingSearchProposal">
        <Sample state="loading">{loading("sourcing_search_proposal")}</Sample>
        <Sample state="ready">
          <ToolResultView
            call={okCall(
              "sourcing_search_proposal",
              sourcingSearchProposalFixture,
            )}
          />
        </Sample>
        <Sample state="refusedNotFound">
          {refused("sourcing_search_proposal", "not_found")}
        </Sample>
        <CardSample searchApproval={searchApproval} state="pending">
          {({ expires, replaced }) => (
            <SourcingSearchProposalSummary
              expires={expires}
              model={searchProposalModel(sourcingSearchProposalFixture)}
              replaced={replaced}
            />
          )}
        </CardSample>
        <CardSample searchApproval={searchApproval} state="revised">
          {({ expires, replaced }) => (
            <SourcingSearchProposalSummary
              changes={searchPromptChanges(
                sourcingSearchProposalFixture.prompt.promptText,
                sourcingSearchProposalRevisedFixture.prompt.promptText,
              )}
              expires={expires}
              model={searchProposalModel(sourcingSearchProposalRevisedFixture)}
              replaced={replaced}
            />
          )}
        </CardSample>
        <CardSample
          searchApproval={{ ...searchApproval, superseded: true }}
          state="replaced"
        >
          {({ expires, replaced }) => (
            <SourcingSearchProposalSummary
              expires={expires}
              model={searchProposalModel(sourcingSearchProposalFixture)}
              replaced={replaced}
            />
          )}
        </CardSample>
        <CardSample
          searchApproval={searchApproval}
          state="executed"
          view={{
            outcomeCode: "run_requested",
            result: { runNumber: 1 },
            status: "executed",
          }}
        >
          {({ expires, replaced }) => (
            <SourcingSearchProposalSummary
              expires={expires}
              model={searchProposalModel(sourcingSearchProposalFixture)}
              replaced={replaced}
            />
          )}
        </CardSample>
        <CardSample
          searchApproval={searchApproval}
          state="stale"
          view={{ outcomeCode: "brief_changed", status: "stale" }}
        >
          {({ expires, replaced }) => (
            <SourcingSearchProposalSummary
              expires={expires}
              model={searchProposalModel(sourcingSearchProposalFixture)}
              replaced={replaced}
            />
          )}
        </CardSample>
        <CardSample searchApproval={searchApproval} state="legacy">
          {({ expires, replaced }) => (
            <SourcingSearchProposalSummary
              expires={expires}
              model={searchProposalModel(sourcingSearchProposalLegacyFixture)}
              replaced={replaced}
            />
          )}
        </CardSample>
      </Group>
      <Group group="sourcingFindMore">
        <Sample state="loading">
          {loading("sourcing_find_more_proposal")}
        </Sample>
        <Sample state="ready">
          <ToolResultView
            call={okCall(
              "sourcing_find_more_proposal",
              sourcingFindMoreProposalFixture,
            )}
          />
        </Sample>
        <Sample state="refusedPlanExhausted">
          <ToolResultView
            call={stateCall("sourcing_find_more_proposal", {
              code: "state_conflict",
              reason: "plan_exhausted",
              status: "refused",
            })}
          />
        </Sample>
        <CardSample state="pending">
          <SourcingFindMoreProposalSummary
            model={toolResultViews.sourcing_find_more_proposal.toModel(
              sourcingFindMoreProposalFixture,
            )}
          />
        </CardSample>
        <CardSample
          state="stale"
          view={{ outcomeCode: "sourcing_run_conflict", status: "stale" }}
        >
          <SourcingFindMoreProposalSummary
            model={toolResultViews.sourcing_find_more_proposal.toModel(
              sourcingFindMoreProposalFixture,
            )}
          />
        </CardSample>
        <CardSample
          state="failedPlanExhausted"
          view={{ outcomeCode: "plan_exhausted", status: "failed" }}
        >
          <SourcingFindMoreProposalSummary
            model={toolResultViews.sourcing_find_more_proposal.toModel(
              sourcingFindMoreProposalFixture,
            )}
          />
        </CardSample>
      </Group>
      <Group group="roleActivationProposal">
        <Sample state="loading">{loading("role_activation_proposal")}</Sample>
        <Sample state="ready">
          <ToolResultView
            call={okCall(
              "role_activation_proposal",
              roleActivationProposalFixture,
            )}
          />
        </Sample>
        <Sample state="refusedNotDraft">
          <ToolResultView
            call={stateCall("role_activation_proposal", {
              code: "state_conflict",
              reason: "role_not_draft",
              status: "refused",
            })}
          />
        </Sample>
        <CardSample outcomeKind="role_activation" state="pending">
          <RoleActivationProposalSummary
            model={toolResultViews.role_activation_proposal.toModel(
              roleActivationProposalFixture,
            )}
          />
        </CardSample>
        <CardSample outcomeKind="role_activation" state="pendingMemberZone">
          <RoleActivationProposalSummary
            model={toolResultViews.role_activation_proposal.toModel(
              roleActivationMemberZoneProposalFixture,
            )}
          />
        </CardSample>
        <CardSample
          outcomeKind="role_activation"
          state="executed"
          view={{ outcomeCode: "role_activated", status: "executed" }}
        >
          <RoleActivationProposalSummary
            model={toolResultViews.role_activation_proposal.toModel(
              roleActivationProposalFixture,
            )}
          />
        </CardSample>
        <CardSample
          outcomeKind="role_activation"
          state="failedNotDraft"
          view={{ outcomeCode: "role_not_draft", status: "failed" }}
        >
          <RoleActivationProposalSummary
            model={toolResultViews.role_activation_proposal.toModel(
              roleActivationProposalFixture,
            )}
          />
        </CardSample>
        <CardSample
          outcomeKind="role_activation"
          state="stale"
          view={{ outcomeCode: "role_changed", status: "stale" }}
        >
          <RoleActivationProposalSummary
            model={toolResultViews.role_activation_proposal.toModel(
              roleActivationProposalFixture,
            )}
          />
        </CardSample>
      </Group>
      <Group group="roleArchiveProposal">
        <Sample state="loading">{loading("role_archive_proposal")}</Sample>
        <Sample state="ready">
          <ToolResultView
            call={okCall("role_archive_proposal", roleArchiveProposalFixture)}
          />
        </Sample>
        <Sample state="refusedAlreadyArchived">
          <ToolResultView
            call={stateCall("role_archive_proposal", {
              code: "state_conflict",
              reason: "role_already_archived",
              status: "refused",
            })}
          />
        </Sample>
        <CardSample outcomeKind="role_archive" state="pending">
          <RoleArchiveProposalSummary
            model={toolResultViews.role_archive_proposal.toModel(
              roleArchiveProposalFixture,
            )}
          />
        </CardSample>
        <CardSample
          outcomeKind="role_archive"
          state="executed"
          view={{ outcomeCode: "role_archived", status: "executed" }}
        >
          <RoleArchiveProposalSummary
            model={toolResultViews.role_archive_proposal.toModel(
              roleArchiveProposalFixture,
            )}
          />
        </CardSample>
        <CardSample
          outcomeKind="role_archive"
          state="executedAlready"
          view={{ outcomeCode: "role_already_archived", status: "executed" }}
        >
          <RoleArchiveProposalSummary
            model={toolResultViews.role_archive_proposal.toModel(
              roleArchiveProposalFixture,
            )}
          />
        </CardSample>
        <CardSample
          outcomeKind="role_archive"
          state="failedOutreachInFlight"
          view={{ outcomeCode: "outreach_in_flight", status: "failed" }}
        >
          <RoleArchiveProposalSummary
            model={toolResultViews.role_archive_proposal.toModel(
              roleArchiveProposalFixture,
            )}
          />
        </CardSample>
      </Group>
      <Group group="companyCreateProposal">
        <Sample state="loading">{loading("company_create_proposal")}</Sample>
        <Sample state="ready">
          <ToolResultView
            call={okCall(
              "company_create_proposal",
              companyCreateProposalFixture,
            )}
          />
        </Sample>
        <Sample state="refusedCompanyExists">
          <ToolResultView
            call={stateCall("company_create_proposal", {
              code: "state_conflict",
              reason: "company_already_exists",
              status: "refused",
            })}
          />
        </Sample>
        <CardSample outcomeKind="company" state="pending">
          <CompanyCreateProposalSummary
            model={toolResultViews.company_create_proposal.toModel(
              companyCreateProposalFixture,
            )}
          />
        </CardSample>
        <CardSample
          outcomeKind="company"
          state="executedCompany"
          view={{
            canConfirm: false,
            outcomeCode: "company_created",
            result: {
              companyId: "00000000-0000-4000-8000-000000000e52",
              companySlug: "warp-synthetic",
              replayed: false,
            },
            status: "executed",
          }}
        >
          <CompanyCreateProposalSummary
            model={toolResultViews.company_create_proposal.toModel(
              companyCreateProposalFixture,
            )}
          />
        </CardSample>
        <CardSample
          outcomeKind="company"
          state="failedCompanyExists"
          view={{
            canConfirm: false,
            outcomeCode: "company_already_exists",
            status: "failed",
          }}
        >
          <CompanyCreateProposalSummary
            model={toolResultViews.company_create_proposal.toModel(
              companyCreateProposalFixture,
            )}
          />
        </CardSample>
        <CardSample
          outcomeKind="company"
          state="dismissed"
          view={{ canConfirm: false, status: "dismissed" }}
        >
          <CompanyCreateProposalSummary
            model={toolResultViews.company_create_proposal.toModel(
              companyCreateProposalFixture,
            )}
          />
        </CardSample>
      </Group>
      <Group group="candidateDecisionProposal">
        <Sample state="loading">
          {loading("candidate_decision_proposal")}
        </Sample>
        <Sample state="ready">
          <ToolResultView
            call={okCall(
              "candidate_decision_proposal",
              candidateDecisionProposalFixture,
            )}
          />
        </Sample>
        <Sample state="refusedNotFound">
          {refused("candidate_decision_proposal", "not_found")}
        </Sample>
        <DecisionCardSample
          data={candidateDecisionProposalFixture}
          state="pending"
        />
        <DecisionCardSample
          data={candidateDecisionProposalFixture}
          excluded={decisionExcluded}
          state="pendingBatchRemoved"
        />
        <DecisionCardSample
          data={candidateDecisionApprovalProposalFixture}
          state="approvalBatch"
        />
        <DecisionCardSample
          data={candidateDecisionProposalFixture}
          state="executedBatch"
          view={{
            canConfirm: false,
            outcomeCode: "candidate_decisions_executed",
            result: decisionResult(
              candidateDecisionProposalFixture,
              () => "decided",
            ),
            status: "executed",
          }}
        />
        <DecisionCardSample
          data={candidateDecisionProposalFixture}
          state="partiallyExecutedBatch"
          view={{
            canConfirm: false,
            outcomeCode: "candidate_decisions_partially_executed",
            result: decisionResult(candidateDecisionProposalFixture, (index) =>
              index === 1 ? "changed" : index === 4 ? "suppressed" : "decided",
            ),
            status: "partially_executed",
          }}
        />
        <DecisionCardSample
          data={candidateDecisionApprovalProposalFixture}
          state="staleBatch"
          view={{
            canConfirm: false,
            outcomeCode: "candidate_decisions_stale",
            result: decisionResult(
              candidateDecisionApprovalProposalFixture,
              () => "changed",
            ),
            status: "stale",
          }}
        />
      </Group>
      <Group group="roleCard">
        <Sample state="loading">{loading("role_detail")}</Sample>
        <Sample state="setupComplete">
          <ToolResultView
            call={okCall("role_detail", roleDetailCompleteFixture)}
          />
        </Sample>
        <Sample state="setupIncomplete">
          <ToolResultView
            call={okCall("role_detail", roleDetailIncompleteFixture)}
          />
        </Sample>
        <Sample state="refusedNotFound">
          {refused("role_detail", "not_found")}
        </Sample>
      </Group>
      <Group group="companyBrain">
        <Sample state="loading">{loading("company_brain")}</Sample>
        <Sample state="ready">
          <ToolResultView call={okCall("company_brain", companyBrainFixture)} />
        </Sample>
        <Sample state="researching">
          <ToolResultView
            call={okCall("company_brain", companyBrainResearchingFixture)}
          />
        </Sample>
        <Sample state="refusedNotFound">
          {refused("company_brain", "not_found")}
        </Sample>
      </Group>
      <Group group="roleBrief">
        <Sample state="loading">{loading("role_brief")}</Sample>
        <Sample state="ready">
          <ToolResultView call={okCall("role_brief", roleBriefFixture)} />
        </Sample>
        <Sample state="withoutBrains">
          <ToolResultView call={okCall("role_brief", roleBriefBareFixture)} />
        </Sample>
        <Sample state="refusedNotFound">
          {refused("role_brief", "not_found")}
        </Sample>
      </Group>
      <Group group="sourcingPackList">
        <Sample state="loading">{loading("sourcing_pack_list")}</Sample>
        <Sample state="ready">
          <ToolResultView
            call={okCall("sourcing_pack_list", sourcingPackListFixture)}
          />
        </Sample>
        <Sample state="empty">
          <ToolResultView
            call={okCall("sourcing_pack_list", sourcingPackListEmptyFixture)}
          />
        </Sample>
        <Sample state="refusedNotFound">
          {refused("sourcing_pack_list", "not_found")}
        </Sample>
      </Group>
      <Group group="sourcingPack">
        <Sample state="loading">{loading("sourcing_pack")}</Sample>
        <Sample state="matchesAndNearMisses">
          <ToolResultView
            call={okCall("sourcing_pack", sourcingPackFixture, {
              checkedPersonIds: [
                ...sourcingPackFixture.matchCandidates,
                ...sourcingPackFixture.nearMissCandidates,
              ].map((candidate) => candidate.personId),
              suppressedPersonIds: [],
            })}
          />
        </Sample>
        <Sample state="matchesOnly">
          <ToolResultView
            call={okCall(
              "sourcing_pack",
              sourcingPackMatchesOnlyFixture,
              nobodySuppressed,
            )}
          />
        </Sample>
        <Sample state="suppressedCandidate">
          <ToolResultView
            call={okCall("sourcing_pack", sourcingPackFixture, {
              checkedPersonIds: [chatFixtureIds.person(3)],
              suppressedPersonIds: [chatFixtureIds.person(3)],
            })}
          />
        </Sample>
        <Sample state="empty">
          <ToolResultView
            call={okCall("sourcing_pack", sourcingPackEmptyFixture)}
          />
        </Sample>
        <Sample state="refusedNotFound">
          {refused("sourcing_pack", "not_found")}
        </Sample>
        <Sample state="unavailableRetryable">
          <ToolResultView
            call={stateCall("sourcing_pack", {
              reason: "tool_failed",
              retryable: true,
              status: "unavailable",
            })}
          />
        </Sample>
        <Sample state="cancelled">
          <ToolResultView
            call={stateCall("sourcing_pack", { status: "cancelled" })}
          />
        </Sample>
        <Sample state="redacted">
          <ToolResultView
            call={stateCall("sourcing_pack", { status: "redacted" })}
          />
        </Sample>
      </Group>
      <Group group="candidateProfile">
        <Sample state="loading">{loading("candidate_profile")}</Sample>
        <Sample state="ready">
          <ToolResultView
            call={okCall(
              "candidate_profile",
              candidateProfileFixture,
              nobodySuppressed,
            )}
          />
        </Sample>
        <Sample state="withoutDetails">
          <ToolResultView
            call={okCall(
              "candidate_profile",
              candidateProfileBareFixture,
              nobodySuppressed,
            )}
          />
        </Sample>
        <Sample state="suppressedProfile">
          <ToolResultView
            call={okCall("candidate_profile", candidateProfileFixture, {
              checkedPersonIds: [chatFixtureIds.person(8)],
              suppressedPersonIds: [chatFixtureIds.person(8)],
            })}
          />
        </Sample>
        <Sample state="refusedNotFound">
          {refused("candidate_profile", "not_found")}
        </Sample>
      </Group>
    </Section>
  );
}

const textPart: ChatPart = { component: displayTextFixture, type: "display" };
const factListPart: ChatPart = {
  component: displayFactListFixture,
  type: "display",
};
const providerCompaniesPart: ChatPart = {
  component: displayCompanyListFixture,
  type: "display",
};
const suggestedActionsPart: ChatPart = {
  component: displaySuggestedActionsFixture,
  type: "display",
};

function DisplayParts() {
  return (
    <Section section="display">
      <Group group="text">
        <Sample state="default">
          <ChatPartView onSend={noop} part={textPart} sendDisabled={false} />
        </Sample>
      </Group>
      <Group group="factList">
        <Sample state="default">
          <ChatPartView
            onSend={noop}
            part={factListPart}
            sendDisabled={false}
          />
        </Sample>
      </Group>
      <Group group="providerCompanies">
        <Sample state="attachedActions">
          <ChatPartView
            attachedActions={displaySuggestedActionsFixture}
            onSend={noop}
            part={providerCompaniesPart}
            sendDisabled={false}
          />
        </Sample>
      </Group>
      <Group group="suggestedActions">
        <Sample state="enabled">
          <ChatPartView
            onSend={noop}
            part={suggestedActionsPart}
            sendDisabled={false}
          />
        </Sample>
        <Sample state="disabled">
          <ChatPartView
            onSend={noop}
            part={suggestedActionsPart}
            sendDisabled
          />
        </Sample>
      </Group>
    </Section>
  );
}

function Notices() {
  return (
    <Section section="notices">
      <Group group="conflict">
        <Sample state="default">
          <ToolResultView
            call={stateCall("role_detail", {
              reason: "stale_version",
              resource: conflictFixture,
              status: "conflict",
            })}
          />
        </Sample>
      </Group>
      <Group group="refusal">
        <Sample state="refusedNotFound">
          {refused("role_detail", "not_found")}
        </Sample>
        <Sample state="refusedSuppressed">
          {refused("role_detail", "suppressed")}
        </Sample>
        <Sample state="refusedUnreadableLink">{unreadableLink()}</Sample>
      </Group>
      <Group group="unavailable">
        <Sample state="unavailableRetryable">
          <ToolResultView
            call={stateCall("role_list", {
              reason: "database_unavailable",
              retryable: true,
              status: "unavailable",
            })}
          />
        </Sample>
        <Sample state="unavailableFinal">
          <ToolResultView
            call={stateCall("role_list", {
              reason: "gate_closed",
              retryable: false,
              status: "unavailable",
            })}
          />
        </Sample>
      </Group>
      <Group group="cancelled">
        <Sample state="default">
          <ToolResultView
            call={stateCall("company_list", { status: "cancelled" })}
          />
        </Sample>
      </Group>
      <Group group="stopped">
        <Sample state="default">
          <TurnNotice kind="stopped" />
        </Sample>
      </Group>
      <Group group="interrupted">
        <Sample state="idle">
          <TurnNotice kind="interrupted" onRetry={noop} retrying={false} />
        </Sample>
        <Sample state="retrying">
          <TurnNotice kind="interrupted" onRetry={noop} retrying />
        </Sample>
      </Group>
      <Group group="detailsExpired">
        <Sample state="default">
          <ToolResultView
            call={stateCall("role_detail", { status: "redacted" })}
          />
        </Sample>
      </Group>
      <Group group="suppressed">
        <Sample state="default">
          <div>
            <SuppressedLabel />
          </div>
        </Sample>
      </Group>
      <SuppressionGateSamples />
      <Group group="unsupported">
        <Sample state="default">
          <ChatPartView
            onSend={noop}
            part={{ type: "unsupported" }}
            sendDisabled={false}
          />
        </Sample>
      </Group>
    </Section>
  );
}

function Proposals() {
  const detail = toToolCallView(
    okCall("role_detail", roleDetailIncompleteFixture),
  );
  return (
    <Section section="proposal">
      <Group group="proposalShell">
        <Sample state="loading">
          <ProposalCardShell state="loading" />
        </Sample>
        <Sample state="pending">
          <ProposalCardShell state="pending">
            {detail.kind === "role_detail" && detail.view.state === "ready" ? (
              <RoleCard model={detail.view.model} />
            ) : null}
          </ProposalCardShell>
        </Sample>
        <Sample state="error">
          <ProposalCardShell state="error" />
        </Sample>
        <Sample state="ended">
          <ProposalCardShell state="ended">
            {detail.kind === "role_detail" && detail.view.state === "ready" ? (
              <RoleCard model={detail.view.model} />
            ) : null}
          </ProposalCardShell>
        </Sample>
      </Group>
      <Group group="proposalCard">
        <CardSample state="loading" load={{ kind: "loading" }} />
        <CardSample state="loadFailed" load={{ kind: "failed" }} />
        <CardSample state="pending" view={{}} />
        <CardSample
          excluded={[]}
          state="pendingBatch"
          view={{ items: batchItems }}
        />
        <CardSample
          excluded={["ada-synthetic"]}
          state="pendingBatchRemoved"
          view={{ items: batchItems }}
        />
        <CardSample state="pendingViewer" view={{ canConfirm: false }} />
        <CardSample state="pendingConfirming" submitting="confirm" view={{}} />
        <CardSample notice="gate_closed" state="pendingNotice" view={{}} />
        <CardSample
          state="confirming"
          view={{ canConfirm: false, status: "confirming" }}
        />
        <CardSample
          state="confirmingTakeover"
          view={{ canConfirm: true, status: "confirming" }}
        />
        <CardSample
          state="executed"
          view={{
            canConfirm: false,
            outcomeCode: "run_requested",
            result: { runNumber: 3 },
            status: "executed",
          }}
        />
        <CardSample
          state="partiallyExecuted"
          view={{
            canConfirm: false,
            excludedItemKeys: ["bo-synthetic"],
            items: batchItems,
            outcomeCode: "items_partly_done",
            status: "partially_executed",
          }}
        />
        <CardSample
          state="failedKnown"
          view={{
            canConfirm: false,
            outcomeCode: "run_active",
            status: "failed",
          }}
        />
        <CardSample
          state="failedUnknown"
          view={{
            canConfirm: false,
            outcomeCode: "something_new",
            status: "failed",
          }}
        />
        <CardSample
          state="stale"
          view={{
            canConfirm: false,
            outcomeCode: "not_current_version",
            status: "stale",
          }}
        />
        <CardSample
          state="expired"
          view={{ canConfirm: false, remainingMs: 0, status: "expired" }}
        />
        <CardSample
          state="dismissed"
          view={{ canConfirm: false, status: "dismissed" }}
        />
        <CardSample
          state="cancelled"
          view={{
            canConfirm: false,
            outcomeCode: "turn_interrupted",
            status: "cancelled",
          }}
        />
      </Group>
      <Group group="jobStatusCard">
        <JobSample state="queued" watch={null} />
        <JobSample state="searching" watch={{ state: "searching" }} />
        <JobSample
          state="reading"
          watch={{ scannedCount: 40, state: "searching" }}
        />
        <JobSample
          state="judging"
          watch={{ scannedCount: 120, state: "judging" }}
        />
        <JobSample
          state="withSpend"
          watch={{
            costCapMicroUsd: 500_000,
            costMicroUsd: 21_000,
            scannedCount: 40,
            state: "searching",
          }}
        />
        <JobSample
          state="done"
          watch={{
            matchCount: 7,
            nearMissCount: 3,
            settledAt: specimenSettledAt,
            state: "done",
          }}
        />
        <JobSample
          state="failedKnown"
          watch={{
            failureCode: "provider_timeout",
            settledAt: specimenSettledAt,
            state: "failed",
          }}
        />
        <JobSample
          state="failedUnknown"
          watch={{
            settledAt: specimenSettledAt,
            state: "failed",
          }}
        />
        <JobSample
          state="stopped"
          watch={{
            settledAt: specimenSettledAt,
            state: "stopped",
          }}
        />
        <JobSample
          halted
          state="halted"
          watch={{ scannedCount: 40, state: "searching" }}
        />
      </Group>
    </Section>
  );
}

const specimenSettledAt = "2026-11-13T10:05:00.000Z";
const specimenWatch: ChatJobWatch = {
  costCapMicroUsd: null,
  costMicroUsd: 0,
  failureCode: null,
  matchCount: null,
  nearMissCount: null,
  roleId: "00000000-0000-4000-8000-0000000000a1",
  runId: "00000000-0000-4000-8000-0000000000a2",
  runNumber: 3,
  scannedCount: null,
  settledAt: null,
  state: "searching",
  toolCallId: "00000000-0000-4000-8000-0000000000a3",
  watchId: "00000000-0000-4000-8000-0000000000a4",
};

/** One search status card in one state, drawn by the view the live card uses. */
function JobSample({
  halted = false,
  state,
  watch,
}: Readonly<{
  halted?: boolean;
  state: StateId;
  /** Null is a search just confirmed, before its watch is read. */
  watch: Partial<ChatJobWatch> | null;
}>) {
  return (
    <Sample state={state}>
      <JobStatusCardView
        halted={halted}
        model={toJobStatusModel(
          watch === null ? null : { ...specimenWatch, ...watch },
        )}
      />
    </Sample>
  );
}

const batchItems = [
  { key: "ada-synthetic" },
  { key: "bo-synthetic" },
  { key: "cy-synthetic" },
];
const batchLabels = {
  "ada-synthetic": "Ada Synthetic",
  "bo-synthetic": "Bo Synthetic",
  "cy-synthetic": "Cy Synthetic",
} as const;

const specimenView: ProposedActionView = {
  canConfirm: true,
  excludedItemKeys: [],
  items: [],
  lockVersion: "0",
  outcomeCode: null,
  payloadSha256: "0".repeat(64),
  remainingMs: 24 * 60_000 + 31_000,
  result: null,
  status: "pending",
};

const searchApproval: SearchApproval = {
  requestChanges: { maxLength: 4_000, onSubmit: noop },
  superseded: false,
};

function searchProposalModel(data: ToolResultData<"sourcing_search_proposal">) {
  return toolResultViews.sourcing_search_proposal.toModel(data);
}

/** One card in one state, drawn by the same view the live card uses. */
function CardSample({
  children,
  excluded = [],
  load,
  notice = null,
  outcomeKind,
  searchApproval,
  state,
  submitting = null,
  view,
}: Readonly<{
  /** The proposed change the card frames; the saved-search summary when left out. */
  children?: ReactNode | ((state: ProposedActionBodyState) => ReactNode);
  excluded?: readonly string[];
  load?: ProposedActionCardLoad;
  notice?: ProposedActionNotice | null;
  /** Whose words say how the proposal ended; the search's when left out. */
  outcomeKind?: ProposedActionOutcomeKind;
  /** Set to draw the card as a search prompt that is approved and can be changed. */
  searchApproval?: SearchApproval;
  state: StateId;
  submitting?: "confirm" | "dismiss" | null;
  view?: Partial<ProposedActionView>;
}>) {
  return (
    <Sample state={state}>
      <ProposedActionCardView
        excludedItemKeys={excluded}
        itemLabels={batchLabels}
        load={load ?? { kind: "loaded", view: { ...specimenView, ...view } }}
        notice={notice}
        onConfirm={noop}
        onDismiss={noop}
        onProposeAgain={noop}
        onRetry={noop}
        onToggleItem={noop}
        outcomeKind={outcomeKind}
        remainingMs={view?.remainingMs ?? specimenView.remainingMs}
        searchApproval={searchApproval}
        sendDisabled={false}
        submitting={submitting}
      >
        {children ?? (
          <SourcingRunProposalSummary
            model={toolResultViews.sourcing_run_proposal.toModel(
              sourcingRunProposalFixture,
            )}
          />
        )}
      </ProposedActionCardView>
    </Sample>
  );
}

const decisionExcluded = [
  candidateDecisionProposalFixture.items[2]?.key ?? "",
  candidateDecisionProposalFixture.items[7]?.key ?? "",
];

/** What a confirmed batch writes down, one outcome per person by their key. */
function decisionResult(
  data: typeof candidateDecisionProposalFixture,
  outcomeOf: (index: number) => "changed" | "decided" | "suppressed",
): Record<string, unknown> {
  const outcomes = data.items.map((_, index) => outcomeOf(index));
  const count = (outcome: string) =>
    outcomes.filter((candidate) => candidate === outcome).length;
  return {
    counts: {
      blocked: 0,
      changed: count("changed"),
      decided: count("decided"),
      failed: 0,
      suppressed: count("suppressed"),
      superseded: 0,
    },
    decision: data.decision,
    items: data.items.map((item, index) => ({
      key: item.key,
      outcome: outcomes[index],
    })),
  };
}

/** A decision batch card in one state: the live card's view, drawn from the proposal. */
function DecisionCardSample({
  data,
  excluded = [],
  state,
  view,
}: Readonly<{
  data: typeof candidateDecisionProposalFixture;
  excluded?: readonly string[];
  state: StateId;
  view?: Partial<ProposedActionView>;
}>) {
  const model = toolResultViews.candidate_decision_proposal.toModel(data);
  const labels = useCandidateDecisionItemLabels(model);
  return (
    <Sample state={state}>
      <ProposedActionCardView
        excludedItemKeys={view === undefined ? excluded : []}
        itemLabels={labels}
        load={{
          kind: "loaded",
          view: {
            ...specimenView,
            excludedItemKeys: view === undefined ? [] : excluded,
            items: data.items.map((item) => ({ key: item.key })),
            ...view,
          },
        }}
        notice={null}
        onConfirm={noop}
        onDismiss={noop}
        onProposeAgain={noop}
        onRetry={noop}
        onToggleItem={noop}
        outcomeKind="candidate_decisions"
        remainingMs={specimenView.remainingMs}
        sendDisabled={false}
        submitting={null}
      >
        <CandidateDecisionProposalSummary model={model} />
      </ProposedActionCardView>
    </Sample>
  );
}

function SidePanelDemo() {
  const t = useTranslations("DesignSystem.chatKit");
  const [body, setBody] = useState<PanelBody | null>(null);
  const [opener, setOpener] = useState<HTMLElement | null>(null);

  function open(next: PanelBody, trigger: HTMLElement) {
    setOpener(trigger);
    setBody(next);
  }

  return (
    <Section section="panel">
      <Group group="sidePanel">
        <div className="flex flex-wrap gap-2 md:col-span-2">
          <Button
            onClick={(event) => {
              open("ready", event.currentTarget);
            }}
            type="button"
            variant="outline"
          >
            {t("panel.openReady")}
          </Button>
          <Button
            onClick={(event) => {
              open("loading", event.currentTarget);
            }}
            type="button"
            variant="outline"
          >
            {t("panel.openLoading")}
          </Button>
          <Button
            onClick={(event) => {
              open("empty", event.currentTarget);
            }}
            type="button"
            variant="outline"
          >
            {t("panel.openEmpty")}
          </Button>
          <Button
            onClick={(event) => {
              open("error", event.currentTarget);
            }}
            type="button"
            variant="outline"
          >
            {t("panel.openError")}
          </Button>
        </div>
      </Group>
      <ChatSidePanel
        description={t("panel.description")}
        finalFocus={() => opener ?? true}
        onOpenChange={(next) => {
          if (!next) setBody(null);
        }}
        open={body !== null}
        title={t("panel.title")}
      >
        {body === "ready" ? (
          <>
            <ToolResultView
              call={okCall("role_detail", roleDetailIncompleteFixture)}
            />
            <ChatPartView
              onSend={noop}
              part={factListPart}
              sendDisabled={false}
            />
          </>
        ) : null}
        {body === "loading" ? <ChatSidePanelLoading /> : null}
        {body === "empty" ? <ChatSidePanelEmpty /> : null}
        {body === "error" ? <ChatSidePanelError /> : null}
      </ChatSidePanel>
    </Section>
  );
}

const specimenActor = Object.freeze({
  displayName: "Synthetic Owner",
  memberId: "00000000-0000-4000-8000-000000000b01",
});
// A decision made on a specimen succeeds at once, so the controls can be tried.
const specimenActions = Object.freeze({
  approve: async () => ({
    decision: {
      action: "approve" as const,
      actorDisplayName: specimenActor.displayName,
      actorMemberId: specimenActor.memberId,
      note: null,
      occurredAt: "2026-11-14T10:00:00.000Z",
      reasonText: "Strong trajectory",
    },
    status: "success" as const,
  }),
  reject: async () => ({
    decision: {
      action: "reject" as const,
      actorDisplayName: specimenActor.displayName,
      actorMemberId: specimenActor.memberId,
      note: null,
      occurredAt: "2026-11-14T10:00:00.000Z",
      reasonText: "Too senior",
    },
    status: "success" as const,
  }),
});

function PackPanelSample({
  canDecide = true,
  detailOpen = true,
  fixture,
  narrow = false,
  noTurn = false,
  selected,
  state,
}: Readonly<{
  canDecide?: boolean;
  detailOpen?: boolean;
  fixture?: PackPanelFixtureOptions;
  narrow?: boolean;
  noTurn?: boolean;
  selected?: number;
  state: StateId;
}>) {
  const data = packPanelFixture(fixture);
  const suppressed = new Set(data.suppressedResultIds);
  const chosen = data.rows[selected ?? 0]?.resultId ?? null;
  const presentationFor = (row: PackPanelRow) =>
    canDecide && row.band !== null && row.review !== null
      ? {
          band: row.band,
          cardOrdinal: data.rows.indexOf(row) + 1,
          cardsShown: data.rows.length,
          conversationId: packPanelIds.conversation,
          kind: "pack_panel" as const,
          promptVersionId: row.review.strategyVersionId,
          toolCallId: packPanelIds.toolCall,
          turnId: packPanelIds.turn,
        }
      : null;
  return (
    <Sample state={state}>
      <div
        className={
          narrow
            ? "flex max-w-[22rem] min-w-0 flex-col rounded-xl border bg-card p-3"
            : "flex min-w-0 flex-col rounded-xl border bg-card p-3 md:col-span-2"
        }
      >
        <CandidateDecisionSavesProvider
          actions={specimenActions}
          actor={specimenActor}
          rows={data.rows}
        >
          <PackPanelView
            approveTriggerRef={null}
            canDecide={canDecide && !data.readOnly}
            counts={data.counts}
            data={data}
            detailOpen={detailOpen}
            docked={false}
            loadMore={{ failed: false, loading: false, onLoadMore: null }}
            noTurn={noTurn}
            onBack={noop}
            onConfirm={noop}
            onSelect={noop}
            onSkip={noop}
            onTabChange={noop}
            outreachApprovedHere={0}
            presentationFor={presentationFor}
            rejectTriggerRef={null}
            rows={data.rows}
            selectedId={chosen}
            candidatesHref={`/roles/${packPanelIds.role}/candidates` as Route}
            suppressedResultIds={suppressed}
          />
        </CandidateDecisionSavesProvider>
      </div>
    </Sample>
  );
}

function PackPanelSpecimens() {
  const suppressedRow = packPanelRowFixture(2);
  return (
    <Section section="packPanel">
      <Group group="packPanel">
        <Sample state="packLoading">
          <PackPanelLoading />
        </Sample>
        <Sample state="packError">
          <PackPanelRefusal kind="error" onRetry={noop} />
        </Sample>
        <Sample state="packNotReady">
          <PackPanelRefusal kind="not_ready" onRetry={null} />
        </Sample>
        <PackPanelSample state="packMatches" />
        <PackPanelSample
          fixture={{ tab: "near_misses" }}
          selected={0}
          state="packNearMiss"
        />
        <PackPanelSample
          fixture={{
            counts: { matches: 0 },
            rows: [],
            tab: "matches",
          }}
          state="packEmptyTab"
        />
        <PackPanelSample
          fixture={{
            rows: [
              packPanelRowFixture(1),
              suppressedRow,
              packPanelRowFixture(3),
            ],
            suppressedResultIds: [suppressedRow.resultId],
          }}
          selected={1}
          state="packSuppressed"
        />
        <PackPanelSample fixture={{ tab: "decided" }} state="packApproved" />
        <PackPanelSample
          fixture={{
            rows: [
              packPanelRowFixture(6, { decision: "approve", switchable: true }),
              packPanelRowFixture(7, { decision: "reject", switchable: true }),
            ],
            tab: "decided",
          }}
          state="packChangeDecision"
        />
        <PackPanelSample
          fixture={{
            approvedCount: 3,
            approvedSuppressedCount: 1,
            tab: "decided",
          }}
          state="packOutreach"
        />
        <PackPanelSample
          fixture={{
            approvedCount: 2,
            approvedSuppressedCount: 2,
            tab: "decided",
          }}
          state="packOutreachBlocked"
        />
        <PackPanelSample fixture={{ readOnly: true }} state="packReadOnly" />
        <PackPanelSample canDecide={false} noTurn state="packNoTurn" />
        <PackPanelSample detailOpen={false} narrow state="packPhoneList" />
        <PackPanelSample narrow state="packPhoneDetail" />
      </Group>
    </Section>
  );
}

/** Every chat component in every state, drawn through the real renderer. */
export function ChatSpecimens() {
  return (
    <SourcingBriefPreviewProvider>
      <div className="flex min-w-0 flex-col gap-14">
        <ToolResults />
        <DisplayParts />
        <Notices />
        <Proposals />
        <PackPanelSpecimens />
        <SidePanelDemo />
      </div>
    </SourcingBriefPreviewProvider>
  );
}
