import type { Route } from "next";
import { z } from "zod";

import { JOB_DESCRIPTION_RESOLUTION_ERROR_CODES } from "@provena/application";
import {
  candidateDecisionBatchResultSchema,
  emptySourcingBrief,
  isToolResultKind,
  toolResultSchemas,
  type CandidateDecisionBatchOutcome,
  type CandidateDecisionBatchReasonCode,
  type CandidateDecisionBatchResult,
  type SourcingBriefChange,
  type SourcingBrief,
  type SourcingRequirementVerdict,
  type ToolRefusalCode,
  type ToolResultData,
  type ToolResultKind,
} from "@provena/contracts";
import {
  sourcingBriefInPlayItems,
  sourcingBriefOpenItems,
  sourcingBriefV1ItemKeys,
  type RoleDashboardFilter,
  type RoleLifecycleStatus,
  type SourcingBriefItemKey,
  type SourcingBriefReadinessBlocker,
  type SourcingBriefV1ItemKey,
} from "@provena/domain";

import type { CompanyAvatarProps } from "@/features/companies/components/company-avatar";

import type {
  AnyChatToolCall,
  ChatPart,
  ChatToolCall,
} from "@/features/chat/chat-part-contract";

export type RoleCountsModel = Readonly<{
  active: number;
  archived: number;
  draft: number;
}>;

export type MemberIdentityModel = Readonly<{ displayName: string | null }>;

export type CompanyModel = Readonly<{
  avatar: CompanyAvatarProps;
  companyId: string;
  domain: string | null;
  href: Route;
  name: string;
}>;

export type CompanyDetailModel = CompanyModel &
  Readonly<{ roleCounts: RoleCountsModel }>;

export type CompanyListModel = Readonly<{
  companies: readonly CompanyModel[];
}>;

export type RoleHealthModel = Readonly<{
  approvedThisWeek: number;
  behindTarget: boolean;
  pendingCount: number;
  pendingSignal: "current" | "none" | "overdue";
  weeklyTarget: number;
}>;

export type RoleRowModel = Readonly<{
  /** Null when no Member is assigned; a null name is an assignee we cannot name. */
  assignee: Readonly<{ name: string | null }> | null;
  companyHref: Route;
  companyName: string;
  health: RoleHealthModel | null;
  href: Route;
  roleId: string;
  status: RoleLifecycleStatus;
  title: string;
}>;

export type RoleListModel = Readonly<{
  company: Readonly<{ href: Route; name: string }> | null;
  counts: RoleCountsModel;
  filter: RoleDashboardFilter;
  rows: readonly RoleRowModel[];
}>;

export type RoleChoiceRowModel = Readonly<{
  roleId: string;
  status: RoleLifecycleStatus;
  title: string;
}>;

/** The open Roles a search can belong to, offered as a pick. */
export type RoleChoiceModel = Readonly<{
  company: Readonly<{ href: Route; name: string }>;
  /** How many open Roles the Company has; more than `rows` when the card was cut. */
  openCount: number;
  rows: readonly RoleChoiceRowModel[];
}>;

/** A draft Role the agent created, and where the chat's focus went. */
export type RoleDraftModel = Readonly<{
  company: Readonly<{ href: Route; name: string }>;
  focusMoved: boolean;
  href: Route;
  jobDescriptionSource: "pasted_text" | "url";
  title: string;
}>;

export type SourcingQuestionSuggestionModel = Readonly<{
  label: string;
  /** Set for a company item: the provider id of a company a lookup returned. */
  providerCompanyId: string | null;
}>;

/** One question about one brief item, as the single-question form asks it. */
export type SourcingQuestionItemModel = Readonly<{
  form: "item";
  itemKey: SourcingBriefV1ItemKey;
  progress: ToolResultData<"sourcing_brief">["progress"];
  required: boolean;
  roleId: string;
  skippable: boolean;
  suggestions: readonly SourcingQuestionSuggestionModel[];
  toolCallId: string;
  versionNumber: number;
  whyAsking: string;
}>;

/** Where a recommended answer came from: the Brain section, when it names one. */
export type SourcingQuestionRecommendedFromModel = Readonly<{
  section: string | null;
  source: "agent" | "company_brain" | "job_description" | "role_brain";
}>;

export type SourcingQuestionCardOptionModel = Readonly<{
  /** The typed answer a choice option records; null for a company option. */
  answer: unknown;
  label: string;
  /** Set for a company option: the provider id of a company a lookup returned. */
  providerCompanyId: string | null;
  recommended: boolean;
}>;

/** One question of a card, with what the card needs to draw and answer it. */
export type SourcingQuestionCardQuestionModel = Readonly<{
  itemKey: SourcingBriefItemKey;
  kind: "choice" | "companies";
  options: readonly SourcingQuestionCardOptionModel[];
  /** What naming a company means; null for a choice question. */
  quantifier: "any" | "current" | null;
  recommendedFrom: SourcingQuestionRecommendedFromModel;
  required: boolean;
  text: string;
}>;

/** A card of one to three questions with recommended answers. */
export type SourcingQuestionCardModel = Readonly<{
  form: "card";
  questions: readonly SourcingQuestionCardQuestionModel[];
  roleId: string;
  toolCallId: string;
  versionNumber: number;
}>;

export type SourcingQuestionModel =
  SourcingQuestionCardModel | SourcingQuestionItemModel;

export type CompanyLookupRowModel = Readonly<{
  description: string | null;
  /** The company's own website host; null when the result named none. */
  domain: string | null;
  foundedYear: number | null;
  headcount: number | null;
  name: string;
  /** The headquarters as "City, Country"; null when the provider named none. */
  place: string | null;
  providerCompanyId: string;
  roundName: string | null;
}>;

export type SourcingRunVerdictsRowModel = Readonly<{
  id: string;
  label: string;
  met: number;
  notEnoughEvidence: number;
  notMet: number;
  partly: number;
}>;

/** How many of a run's judged Hidden people each requirement hid, by verdict. */
export type SourcingRunVerdictsModel = Readonly<{
  countedPeople: number;
  countsAreSample: boolean;
  hiddenCount: number;
  protectedRequirementCount: number;
  rows: readonly SourcingRunVerdictsRowModel[];
  runNumber: number;
}>;

/** The companies a web search found for the agent, as the Member can check them. */
export type CompanyLookupModel = Readonly<{
  droppedCount: number;
  query: string;
  rows: readonly CompanyLookupRowModel[];
}>;

/**
 * The focused Role's search brief as a card draws it: every item the brief asks
 * about, in the order it asks. No item is required. The answers themselves are
 * the brief's own data, summarised in words at render time.
 */
export type SourcingBriefModel = Readonly<{
  /** What stops a search: the Role Brain gate or a waiting question. Empty in a result stored before blockers existed. */
  blockers: readonly SourcingBriefReadinessBlocker[];
  brief: ToolResultData<"sourcing_brief">["brief"];
  /** What this save changed in an answer already given, or null. */
  change: SourcingBriefChangeModel | null;
  /** How many of the items the brief asks about are still open. */
  gaps: number;
  items: readonly Readonly<{ key: SourcingBriefItemKey }>[];
  progress: ToolResultData<"sourcing_brief">["progress"];
  ready: boolean;
  roleId: string;
  versionNumber: number;
}>;

/**
 * One answer a save changed, as the brief card draws it: the brief with only
 * that item as it stood, and with it as it stands, so the card says both in the
 * words it uses for every answer. `direction` is only ever set for seniority.
 */
export type SourcingBriefChangeItemModel = Readonly<{
  after: SourcingBrief;
  before: SourcingBrief;
  direction: "higher" | "lower" | null;
  key: SourcingBriefItemKey;
}>;

export type SourcingBriefChangeModel = Readonly<{
  fromVersion: number;
  items: readonly SourcingBriefChangeItemModel[];
  toVersion: number;
}>;

export type RoleSetupItemKey =
  "hiringManager" | "jobDescription" | "scheduling" | "slackChannel";

export type RoleDetailModel = Readonly<{
  company: Readonly<{ href: Route; name: string }>;
  href: Route;
  roleId: string;
  setup: readonly Readonly<{ done: boolean; item: RoleSetupItemKey }>[];
  status: RoleLifecycleStatus;
  title: string;
  weeklyTarget: number;
}>;

export type RoleBriefBrainState =
  ToolResultData<"role_brief">["roleBrain"]["state"];

/**
 * A Role's context as counts and states. The Brain and job description text
 * the model reads stays out of the model: the card says what exists, not what
 * it says.
 */
export type RoleBriefModel = Readonly<{
  companyBrain: Readonly<{ itemCount: number }>;
  company: Readonly<{ href: Route; name: string }>;
  href: Route;
  jobDescription: Readonly<{
    characterCount: number;
    sourceKind: "pasted_text" | "uploaded_file" | "url";
  }> | null;
  roleBrain: Readonly<{ itemCount: number; state: RoleBriefBrainState }>;
  roleId: string;
  status: RoleLifecycleStatus;
  title: string;
}>;

export type CompanyBrainContentState =
  ToolResultData<"company_brain">["contentState"];
export type CompanyBrainResearchState =
  ToolResultData<"company_brain">["research"];

/**
 * A Company's Brain as states and counts. The item text the model reads stays
 * out of the model, as for a Role's context: the card says what exists, and
 * the Company page holds the text and its sources.
 */
export type CompanyBrainModel = Readonly<{
  company: Readonly<{ href: Route; name: string }>;
  contentState: CompanyBrainContentState;
  itemCount: number;
  research: CompanyBrainResearchState;
  /** How many sections hold at least one item. */
  sectionCount: number;
}>;

export type SourcingPackStatus = ToolResultData<"sourcing_pack">["status"];

export type SourcingPackListRowModel = Readonly<{
  href: Route;
  matches: number;
  nearMisses: number;
  /** Opens the pack in the side panel. */
  opener: SourcingPackOpener;
  packId: string;
  readable: boolean;
  runNumber: number;
  /** The run's start as an ISO instant, drawn as a UTC date. */
  startedAt: string;
  status: SourcingPackStatus;
  threadNumber: number;
}>;

export type SourcingPackListModel = Readonly<{
  rows: readonly SourcingPackListRowModel[];
  total: number;
}>;

/** A candidate as a pack card draws it: initials and the person it belongs to. */
export type SourcingPackChipModel = Readonly<{
  candidateId: string;
  initials: string;
  personId: string;
}>;

/** What the pack panel needs to open a pack: the run, its Role, and the tool
 * call whose card is opening it. */
export type SourcingPackOpener = Readonly<{
  packId: string;
  roleId: string;
  toolCallId: string;
}>;

export type SourcingPackModel = Readonly<{
  /** The people the conversation read looked up; absent when nobody did, as for a call streamed live. */
  checkedPersonIds: readonly string[] | undefined;
  /** Where the pack's run is reviewed on the Sourcing tab, for where no panel is offered. */
  href: Route;
  matchCandidates: readonly SourcingPackChipModel[];
  matches: number;
  nearMissCandidates: readonly SourcingPackChipModel[];
  nearMisses: number;
  /** Opens the pack in the side panel. */
  opener: SourcingPackOpener;
  /** Every requirement's label, a protected one included, as the Sourcing tab shows them. */
  requirementLabels: readonly string[];
  runNumber: number;
  status: SourcingPackStatus;
  /** Absent when nobody checked, as for a call streamed live. */
  suppressedPersonIds: readonly string[] | undefined;
  threadNumber: number;
}>;

export type CandidateProfileRequirementModel = Readonly<{
  explanation: string | null;
  label: string;
  verdict: SourcingRequirementVerdict;
}>;

export type CandidateProfileModel = Readonly<{
  band: "match" | "near_miss";
  /** The people the conversation read looked up; absent when nobody did, as for a call streamed live. */
  checkedPersonIds: readonly string[] | undefined;
  currentCompanyName: string | null;
  currentTitle: string | null;
  fullName: string;
  headline: string | null;
  href: Route;
  location: string | null;
  monthsInCurrentRole: number | null;
  personId: string;
  requirements: readonly CandidateProfileRequirementModel[];
  suppressedPersonIds: readonly string[] | undefined;
  yearsOfExperience: number | null;
}>;

/** The names the chat focus now carries; both null means the focus was cleared. */
export type ConversationFocusModel = Readonly<{
  company: string | null;
  role: string | null;
}>;

/** The header shows the title, so a title result is drawn from nothing more. */
export type ConversationTitleModel = Readonly<{ applied: boolean }>;

/** The paid search a proposal card asks the Member to confirm. */
export type SourcingRunProposalModel = Readonly<{
  companyName: string;
  /** Dollars, from the cap in millionths the proposal was bound to. */
  costCapUsd: number;
  requestedMatchCount: number;
  roleHref: Route;
  roleTitle: string;
  threadNumber: number;
  threadTitle: string | null;
  versionNumber: number;
}>;

/**
 * The paid search a proposal card asks the Member to confirm: what it will
 * require, in the words of the brief card, the web searches it will run, and the
 * most it can spend. `briefAnswers` holds only what the card carries; its other
 * items are open, and `rowKeys` names the rows worth drawing.
 */
export type SourcingSearchProposalModel = Readonly<{
  briefAnswers: SourcingBrief;
  briefVersionNumber: number;
  companyName: string;
  /** How many companies each list names in all; the brief holds the first few. */
  companyTotals: Readonly<{
    excluded_companies: number;
    target_companies: number;
  }>;
  /** Dollars, from the cap in millionths the proposal was bound to. */
  costCapUsd: number;
  requestedMatchCount: number;
  roleHref: Route;
  roleTitle: string;
  /** The brief rows worth drawing, in the order the brief asks. */
  rowKeys: readonly SourcingBriefV1ItemKey[];
  searches: readonly Readonly<{ numResults: number; query: string }>[];
}>;

/**
 * The continuation of a search a proposal card asks the Member to confirm: the
 * pack it continues, with its counts, and the most it can spend. The new pack
 * keeps the old one's candidates and decisions, which the card says.
 */
export type SourcingFindMoreProposalModel = Readonly<{
  briefVersionNumber: number;
  companyName: string;
  /** Dollars, from the cap in millionths the proposal was bound to. */
  costCapUsd: number;
  matches: number;
  nearMisses: number;
  packNumber: number;
  requestedMatchCount: number;
  roleHref: Route;
  roleTitle: string;
  threadNumber: number;
}>;

/**
 * The activation of a draft Role a proposal card asks the Member to confirm.
 * `timeZoneSource` says whether the zone is the Role's own or the one the
 * Member named, so the card can say which one confirming will store.
 */
export type RoleActivationProposalModel = Readonly<{
  companyName: string;
  roleHref: Route;
  roleTitle: string;
  timeZone: string;
  timeZoneSource: "member" | "role";
}>;

/**
 * The Role a transcript card is for, and what submitting does: `extract` starts
 * a first Role Brain, `refine` proposes changes to the one the Role has. It
 * holds no transcript; the Member brings that to the card.
 */
export type RoleTranscriptRequestModel = Readonly<{
  company: Readonly<{ href: Route; name: string }>;
  mode: "extract" | "refine";
  roleHref: Route;
  roleId: string;
  title: string;
}>;

/** The archiving of a Role a proposal card asks the Member to confirm. */
export type RoleArchiveProposalModel = Readonly<{
  companyName: string;
  roleHref: Route;
  roleStatus: "active" | "draft" | "paused";
  roleTitle: string;
}>;

/**
 * The Company a proposal card asks the Member to confirm: what will be written
 * and what the training-use answer will be. The domain is shown as text, since
 * it came from the Member or from a web lookup and has not been checked.
 */
export type CompanyCreateProposalModel = Readonly<{
  name: string;
  primaryDomain: string | null;
  trainingUse: "allowed" | "denied";
}>;

/** How many decisions were made one candidate at a time and how many in bulk. */
export type SourcingFeedbackCountsModel = Readonly<{
  agentBatch: number;
  oneByOne: number;
  total: number;
}>;

/**
 * Why the Member rejected people in a search, as counts a card can list: the
 * standard reasons with the brief item each points at and its direction, the
 * Role Brain items cited, and a count of the Member's own wording.
 */
export type SourcingFeedbackModel = Readonly<{
  approved: SourcingFeedbackCountsModel;
  brainReasons: readonly Readonly<{
    counts: SourcingFeedbackCountsModel;
    itemId: string;
    text: string;
  }>[];
  custom: SourcingFeedbackCountsModel;
  rejected: SourcingFeedbackCountsModel;
  /** How many searches the counts cover: the search and the ones it continued. */
  runCount: number;
  standardReasons: readonly Readonly<{
    briefItem: SourcingBriefV1ItemKey;
    code: ToolResultData<"sourcing_feedback">["standardReasons"][number]["code"];
    counts: SourcingFeedbackCountsModel;
    direction: "higher" | "lower" | null;
  }>[];
}>;

/**
 * A batch of approvals or rejections a proposal card asks the Member to
 * confirm, with the people it names. `items` carry what the card says about
 * each person; the card's Remove buttons act on their keys.
 */
export type CandidateDecisionProposalModel = Readonly<{
  companyName: string;
  decision: "approve" | "reject";
  itemCount: number;
  items: readonly Readonly<{
    band: "match" | "near_miss";
    currentCompanyName: string | null;
    currentTitle: string | null;
    fullName: string;
    key: string;
    shortOn: readonly string[];
  }>[];
  leftOut: Readonly<{
    alreadyDecided: number;
    notReviewable: number;
    suppressed: number;
  }>;
  /** One catalogue reason for the whole batch. */
  reasonCodes: readonly CandidateDecisionBatchReasonCode[];
  roleHref: Route;
  roleTitle: string;
  runNumber: number;
}>;

/** What each result kind is drawn from. A kind without a model fails to compile. */
export type ToolResultModels = {
  candidate_profile: CandidateProfileModel;
  conversation_focus: ConversationFocusModel;
  conversation_title: ConversationTitleModel;
  company_brain: CompanyBrainModel;
  company_detail: CompanyDetailModel;
  company_list: CompanyListModel;
  company_create_proposal: CompanyCreateProposalModel;
  company_lookup_results: CompanyLookupModel;
  member_identity: MemberIdentityModel;
  role_brief: RoleBriefModel;
  role_choice: RoleChoiceModel;
  role_detail: RoleDetailModel;
  role_draft: RoleDraftModel;
  role_list: RoleListModel;
  role_transcript_request: RoleTranscriptRequestModel;
  sourcing_brief: SourcingBriefModel;
  sourcing_question: SourcingQuestionModel;
  sourcing_run_verdicts: SourcingRunVerdictsModel;
  sourcing_run_proposal: SourcingRunProposalModel;
  sourcing_search_proposal: SourcingSearchProposalModel;
  sourcing_find_more_proposal: SourcingFindMoreProposalModel;
  sourcing_feedback: SourcingFeedbackModel;
  candidate_decision_proposal: CandidateDecisionProposalModel;
  role_activation_proposal: RoleActivationProposalModel;
  role_archive_proposal: RoleArchiveProposalModel;
  sourcing_pack: SourcingPackModel;
  sourcing_pack_list: SourcingPackListModel;
};

/** The silhouette a loading result takes while it waits. */
export type ToolResultShape = "card" | "line" | "list";

export type EmptyMessageKey =
  | "toolResult.empty.companyList"
  | "toolResult.empty.companyLookup"
  | "toolResult.empty.roleChoice"
  | "toolResult.empty.roleList"
  | "toolResult.empty.sourcingPack"
  | "toolResult.empty.sourcingFeedback"
  | "toolResult.empty.sourcingPackList"
  | "toolResult.empty.sourcingRunVerdicts";

/** Slugs and ids are path segments, never trusted as markup or as more path. */
export function companyHref(slug: string): Route {
  return `/companies/${encodeURIComponent(slug)}` as Route;
}

export function roleHref(roleId: string): Route {
  return `/roles/${encodeURIComponent(roleId)}` as Route;
}

/** The Sourcing tab on one search thread, where a pack's run is reviewed. */
export function sourcingThreadHref(roleId: string, threadId: string): Route {
  return `/roles/${encodeURIComponent(roleId)}/sourcing?thread=${encodeURIComponent(threadId)}` as Route;
}

function toCompanyModel(
  company: Readonly<{
    companyId: string;
    logoVersion: string | null;
    name: string;
    primaryDomain: string | null;
    slug: string;
  }>,
): CompanyModel {
  return {
    avatar: {
      companyId: company.companyId,
      logoVersion: company.logoVersion,
      name: company.name,
      primaryDomain: company.primaryDomain,
    },
    companyId: company.companyId,
    domain: company.primaryDomain,
    href: companyHref(company.slug),
    name: company.name,
  };
}

function toMemberIdentityModel(
  data: ToolResultData<"member_identity">,
): MemberIdentityModel {
  return { displayName: data.displayName };
}

function toConversationFocusModel(
  data: ToolResultData<"conversation_focus">,
): ConversationFocusModel {
  return { company: data.companyName, role: data.roleTitle };
}

function toConversationTitleModel(
  data: ToolResultData<"conversation_title">,
): ConversationTitleModel {
  return { applied: data.applied };
}

function toCompanyListModel(
  data: ToolResultData<"company_list">,
): CompanyListModel {
  return { companies: data.companies.map(toCompanyModel) };
}

function toCompanyDetailModel(
  data: ToolResultData<"company_detail">,
): CompanyDetailModel {
  return { ...toCompanyModel(data), roleCounts: { ...data.roleCounts } };
}

function toRoleListModel(data: ToolResultData<"role_list">): RoleListModel {
  return {
    company:
      data.company === null
        ? null
        : { href: companyHref(data.company.slug), name: data.company.name },
    counts: { ...data.counts },
    filter: data.status,
    rows: data.roles.map((role) => ({
      assignee:
        role.assignee === null ? null : { name: role.assignee.displayName },
      companyHref: companyHref(role.company.slug),
      companyName: role.company.name,
      health:
        role.health === null
          ? null
          : {
              approvedThisWeek: role.health.approvedThisWeek,
              behindTarget: role.health.approvalSignal === "behind_target",
              pendingCount: role.health.pendingCount,
              pendingSignal: role.health.pendingSignal,
              weeklyTarget: role.health.weeklyTarget,
            },
      href: roleHref(role.roleId),
      roleId: role.roleId,
      status: role.status,
      title: role.title,
    })),
  };
}

function toRoleChoiceModel(
  data: ToolResultData<"role_choice">,
): RoleChoiceModel {
  return {
    company: {
      href: companyHref(data.company.slug),
      name: data.company.name,
    },
    openCount: data.total,
    rows: data.roles.map((role) => ({
      roleId: role.roleId,
      status: role.status,
      title: role.title,
    })),
  };
}

function toRoleDraftModel(data: ToolResultData<"role_draft">): RoleDraftModel {
  return {
    company: {
      href: companyHref(data.company.slug),
      name: data.company.name,
    },
    focusMoved: data.focusMoved,
    href: roleHref(data.roleId),
    jobDescriptionSource: data.jobDescription.sourceKind,
    title: data.title,
  };
}

function toRoleTranscriptRequestModel(
  data: ToolResultData<"role_transcript_request">,
): RoleTranscriptRequestModel {
  return {
    company: {
      href: companyHref(data.company.slug),
      name: data.company.name,
    },
    mode: data.mode,
    roleHref: roleHref(data.roleId),
    roleId: data.roleId,
    title: data.title,
  };
}

function toCompanyLookupModel(
  data: ToolResultData<"company_lookup_results">,
): CompanyLookupModel {
  return {
    droppedCount: data.droppedCount,
    query: data.query,
    rows: data.companies.map((company) => {
      const place = [company.headquarters?.city, company.headquarters?.country]
        .filter((part): part is string => part !== null && part !== undefined)
        .join(", ");
      return {
        description: company.description,
        domain: company.domain ?? null,
        foundedYear: company.foundedYear,
        headcount: company.headcount,
        name: company.name,
        place: place === "" ? null : place,
        providerCompanyId: company.providerCompanyId,
        roundName: company.latestRound?.name ?? null,
      };
    }),
  };
}

function toSourcingRunVerdictsModel(
  data: ToolResultData<"sourcing_run_verdicts">,
): SourcingRunVerdictsModel {
  return {
    countedPeople: data.countedPeople,
    countsAreSample: data.countsAreSample,
    hiddenCount: data.hiddenCount,
    protectedRequirementCount: data.protectedRequirementCount,
    rows: data.requirements.map((requirement) => ({
      id: requirement.id,
      label: requirement.label,
      met: requirement.met,
      notEnoughEvidence: requirement.notEnoughEvidence,
      notMet: requirement.notMet,
      partly: requirement.partly,
    })),
    runNumber: data.runNumber,
  };
}

function toSourcingQuestionModel(
  data: ToolResultData<"sourcing_question">,
): SourcingQuestionModel {
  if ("kind" in data) {
    return {
      form: "card",
      questions: data.questions.map((question) => ({
        itemKey: question.itemKey,
        kind: question.kind,
        options: question.options.map((option) => ({
          answer: "answer" in option ? option.answer : null,
          label: option.label,
          providerCompanyId:
            "providerCompanyId" in option ? option.providerCompanyId : null,
          recommended: option.recommended,
        })),
        quantifier: question.kind === "companies" ? question.quantifier : null,
        recommendedFrom: {
          section:
            "section" in question.recommendedFrom
              ? question.recommendedFrom.section
              : null,
          source: question.recommendedFrom.source,
        },
        required: question.required,
        text: question.text,
      })),
      roleId: data.roleId,
      toolCallId: data.toolCallId,
      versionNumber: data.versionNumber,
    };
  }
  const itemKey = v1ItemKey(data.itemKey);
  if (itemKey === null) {
    // parseKnown refuses these: a question about an item the single form never asked.
    throw new Error("This question result has no view.");
  }
  return {
    form: "item",
    itemKey,
    progress: data.progress,
    required: data.required,
    roleId: data.roleId,
    skippable: data.skippable,
    suggestions: data.suggestions.map((suggestion) => ({
      label: suggestion.label,
      providerCompanyId: suggestion.providerCompanyId,
    })),
    toolCallId: data.toolCallId,
    versionNumber: data.versionNumber,
    whyAsking: data.whyAsking,
  };
}

/** The brief with one changed item as it stood, or as it stands. */
function briefWithChangedItem(
  brief: SourcingBrief,
  change: SourcingBriefChange["items"][number],
  side: "after" | "before",
): SourcingBrief {
  const { items } = brief;
  switch (change.item) {
    case "company_type":
      return { ...brief, items: { ...items, company_type: change[side] } };
    case "compensation":
      return { ...brief, items: { ...items, compensation: change[side] } };
    case "education":
      return { ...brief, items: { ...items, education: change[side] } };
    case "excluded_companies":
      return {
        ...brief,
        items: { ...items, excluded_companies: change[side] },
      };
    case "location":
      return { ...brief, items: { ...items, location: change[side] } };
    case "must_haves":
      return { ...brief, items: { ...items, must_haves: change[side] } };
    case "seniority":
      return { ...brief, items: { ...items, seniority: change[side] } };
    case "target_companies":
      return { ...brief, items: { ...items, target_companies: change[side] } };
  }
}

function toSourcingBriefChangeModel(
  brief: SourcingBrief,
  change: SourcingBriefChange | undefined,
): SourcingBriefChangeModel | null {
  if (change === undefined) return null;
  const items = change.items.map((item) => ({
    after: briefWithChangedItem(brief, item, "after"),
    before: briefWithChangedItem(brief, item, "before"),
    direction: item.direction,
    key: item.item,
  }));
  if (items.length === 0) return null;
  return {
    fromVersion: change.fromVersion,
    items,
    toVersion: change.toVersion,
  };
}

function toSourcingBriefModel(
  data: ToolResultData<"sourcing_brief">,
): SourcingBriefModel {
  return {
    blockers: data.readiness.blockers ?? [],
    brief: data.brief,
    change: toSourcingBriefChangeModel(data.brief, data.change),
    gaps: sourcingBriefOpenItems(data.brief).length,
    // Education is shown once it matters: required, or already resolved.
    items: sourcingBriefInPlayItems(data.brief).map((key) => ({ key })),
    progress: data.progress,
    ready: data.readiness.ready,
    roleId: data.roleId,
    versionNumber: data.versionNumber,
  };
}

function toRoleDetailModel(
  data: ToolResultData<"role_detail">,
): RoleDetailModel {
  return {
    company: {
      href: companyHref(data.company.slug),
      name: data.company.name,
    },
    href: roleHref(data.roleId),
    roleId: data.roleId,
    setup: [
      { done: data.setup.jobDescription !== null, item: "jobDescription" },
      { done: data.setup.slackChannelConfigured, item: "slackChannel" },
      { done: data.setup.schedulingConfigured, item: "scheduling" },
      { done: data.setup.hiringManagerConfigured, item: "hiringManager" },
    ],
    status: data.status,
    title: data.title,
    weeklyTarget: data.setup.weeklyApprovalTarget,
  };
}

/** What a call knows that its result data does not. */
export type ToolResultContext = Readonly<{
  /** The people the conversation read looked up, when it did. */
  checkedPersonIds: readonly string[] | undefined;
  /** The people suppressed for the conversation's Company, when it was checked. */
  suppressedPersonIds: readonly string[] | undefined;
  /** The tool call this result belongs to. */
  toolCallId: string;
}>;

function toCompanyBrainModel(
  data: ToolResultData<"company_brain">,
): CompanyBrainModel {
  return {
    company: {
      href: companyHref(data.company.slug),
      name: data.company.name,
    },
    contentState: data.contentState,
    itemCount: data.itemCount,
    research: data.research,
    sectionCount: data.sections.filter((section) => section.itemCount > 0)
      .length,
  };
}

function toRoleBriefModel(data: ToolResultData<"role_brief">): RoleBriefModel {
  return {
    company: {
      href: companyHref(data.company.slug),
      name: data.company.name,
    },
    companyBrain: { itemCount: data.companyBrain.itemCount },
    href: roleHref(data.roleId),
    jobDescription:
      data.jobDescription === null
        ? null
        : {
            characterCount: data.jobDescription.characterCount,
            sourceKind: data.jobDescription.sourceKind,
          },
    roleBrain: {
      itemCount: data.roleBrain.itemCount,
      state: data.roleBrain.state,
    },
    roleId: data.roleId,
    status: data.status,
    title: data.title,
  };
}

function toSourcingPackListModel(
  data: ToolResultData<"sourcing_pack_list">,
  context: ToolResultContext,
): SourcingPackListModel {
  return {
    rows: data.packs.map((pack) => ({
      href: sourcingThreadHref(data.roleId, pack.threadId),
      matches: pack.matches,
      nearMisses: pack.nearMisses,
      opener: {
        packId: pack.packId,
        roleId: data.roleId,
        toolCallId: context.toolCallId,
      },
      packId: pack.packId,
      readable: pack.readable,
      runNumber: pack.runNumber,
      startedAt: pack.createdAt,
      status: pack.status,
      threadNumber: pack.threadNumber,
    })),
    total: data.total,
  };
}

function toSourcingPackModel(
  data: ToolResultData<"sourcing_pack">,
  context: ToolResultContext,
): SourcingPackModel {
  const chip = (
    candidate: ToolResultData<"sourcing_pack">["matchCandidates"][number],
  ): SourcingPackChipModel => ({
    candidateId: candidate.candidateId,
    initials: candidate.initials,
    personId: candidate.personId,
  });
  return {
    checkedPersonIds: context.checkedPersonIds,
    href: sourcingThreadHref(data.roleId, data.threadId),
    matchCandidates: data.matchCandidates.map(chip),
    matches: data.matches,
    nearMissCandidates: data.nearMissCandidates.map(chip),
    nearMisses: data.nearMisses,
    opener: {
      packId: data.packId,
      roleId: data.roleId,
      toolCallId: context.toolCallId,
    },
    requirementLabels: data.requirements.map(
      (requirement) => requirement.label,
    ),
    runNumber: data.runNumber,
    status: data.status,
    suppressedPersonIds: context.suppressedPersonIds,
    threadNumber: data.threadNumber,
  };
}

function toCandidateProfileModel(
  data: ToolResultData<"candidate_profile">,
  context: ToolResultContext,
): CandidateProfileModel {
  return {
    band: data.band,
    checkedPersonIds: context.checkedPersonIds,
    currentCompanyName: data.currentCompanyName,
    currentTitle: data.currentTitle,
    fullName: data.fullName,
    headline: data.headline,
    href: sourcingThreadHref(data.roleId, data.threadId),
    location: data.location,
    monthsInCurrentRole: data.monthsInCurrentRole,
    personId: data.personId,
    requirements: data.requirements.map((requirement) => ({
      explanation: requirement.explanation,
      label: requirement.label,
      verdict: requirement.verdict,
    })),
    suppressedPersonIds: context.suppressedPersonIds,
    yearsOfExperience: data.yearsOfExperience,
  };
}

const microUsdPerDollar = 1_000_000;

function toSourcingRunProposalModel(
  data: ToolResultData<"sourcing_run_proposal">,
): SourcingRunProposalModel {
  return {
    companyName: data.companyName,
    costCapUsd: data.costCapMicroUsd / microUsdPerDollar,
    requestedMatchCount: data.requestedMatchCount,
    roleHref: roleHref(data.roleId),
    roleTitle: data.roleTitle,
    threadNumber: data.thread.number,
    threadTitle: data.thread.title,
    versionNumber: data.versionNumber,
  };
}

function toSourcingFindMoreProposalModel(
  data: ToolResultData<"sourcing_find_more_proposal">,
): SourcingFindMoreProposalModel {
  return {
    briefVersionNumber: data.briefVersionNumber,
    companyName: data.companyName,
    costCapUsd: data.costCapMicroUsd / microUsdPerDollar,
    matches: data.pack.matches,
    nearMisses: data.pack.nearMisses,
    packNumber: data.pack.runNumber,
    requestedMatchCount: data.requestedMatchCount,
    roleHref: roleHref(data.roleId),
    roleTitle: data.roleTitle,
    threadNumber: data.pack.threadNumber,
  };
}

function toRoleActivationProposalModel(
  data: ToolResultData<"role_activation_proposal">,
): RoleActivationProposalModel {
  return {
    companyName: data.companyName,
    roleHref: roleHref(data.roleId),
    roleTitle: data.roleTitle,
    timeZone: data.timeZone,
    timeZoneSource: data.timeZoneSource,
  };
}

function toRoleArchiveProposalModel(
  data: ToolResultData<"role_archive_proposal">,
): RoleArchiveProposalModel {
  return {
    companyName: data.companyName,
    roleHref: roleHref(data.roleId),
    roleStatus: data.roleStatus,
    roleTitle: data.roleTitle,
  };
}

function toCompanyCreateProposalModel(
  data: ToolResultData<"company_create_proposal">,
): CompanyCreateProposalModel {
  return {
    name: data.name,
    primaryDomain: data.primaryDomain,
    trainingUse: data.trainingUse,
  };
}

function feedbackCounts(
  counts: Readonly<{ agentBatch: number; oneByOne: number }>,
): SourcingFeedbackCountsModel {
  return {
    agentBatch: counts.agentBatch,
    oneByOne: counts.oneByOne,
    total: counts.agentBatch + counts.oneByOne,
  };
}

function toSourcingFeedbackModel(
  data: ToolResultData<"sourcing_feedback">,
): SourcingFeedbackModel {
  return {
    approved: feedbackCounts(data.decided.approved),
    brainReasons: data.brainReasons.map((reason) => ({
      counts: feedbackCounts(reason.counts),
      itemId: reason.itemId,
      text: reason.text,
    })),
    custom: feedbackCounts(data.customCounts),
    rejected: feedbackCounts(data.decided.rejected),
    runCount: data.runCount,
    standardReasons: data.standardReasons.map((reason) => ({
      briefItem: reason.briefItem,
      code: reason.code,
      counts: feedbackCounts(reason.counts),
      direction: reason.direction,
    })),
  };
}

function toSourcingSearchProposalModel(
  data: ToolResultData<"sourcing_search_proposal">,
): SourcingSearchProposalModel {
  const { brief } = data;
  const companies = (summary: typeof brief.targetCompanies) => ({
    answer: {
      any: summary.any,
      companies: summary.names.map((name) => ({
        name,
        providerCompanyId: name,
      })),
      description: summary.description,
      quantifier: summary.quantifier,
    },
    citations: [],
    skipReason: null,
    source: "member" as const,
    status: "answered" as const,
  });
  const empty = emptySourcingBrief(null);
  const education =
    brief.education === null
      ? empty.items.education
      : {
          answer: brief.education,
          requiredBecause: brief.educationRequired
            ? { kind: "member" as const }
            : null,
          citations: [],
          skipReason: null,
          source: "member" as const,
          status: "answered" as const,
        };
  const mustHaves =
    brief.mustHaves.length === 0
      ? empty.items.must_haves
      : {
          answer: {
            mustHaves: brief.mustHaves.map((text) => ({
              origin: "member" as const,
              text,
            })),
          },
          citations: [],
          skipReason: null,
          source: "member" as const,
          status: "answered" as const,
        };
  return {
    briefAnswers: {
      ...empty,
      items: {
        ...empty.items,
        education,
        excluded_companies: companies(brief.excludedCompanies),
        location: {
          answer: brief.location,
          citations: [],
          skipReason: null,
          source: "member",
          status: "answered",
        },
        must_haves: mustHaves,
        seniority: {
          answer: brief.seniority,
          citations: [],
          skipReason: null,
          source: "member",
          status: "answered",
        },
        target_companies: companies(brief.targetCompanies),
      },
    },
    briefVersionNumber: brief.versionNumber,
    companyName: data.companyName,
    companyTotals: {
      excluded_companies: brief.excludedCompanies.total,
      target_companies: brief.targetCompanies.total,
    },
    costCapUsd: data.costCapMicroUsd / microUsdPerDollar,
    rowKeys: sourcingBriefV1ItemKeys.filter(
      (key) =>
        key !== "compensation" &&
        (key !== "education" || brief.education !== null) &&
        (key !== "must_haves" || brief.mustHaves.length > 0),
    ),
    requestedMatchCount: data.requestedMatchCount,
    roleHref: roleHref(data.roleId),
    roleTitle: data.roleTitle,
    searches: data.searches.map((search) => ({
      numResults: search.numResults,
      query: search.query,
    })),
  };
}

function toCandidateDecisionProposalModel(
  data: ToolResultData<"candidate_decision_proposal">,
): CandidateDecisionProposalModel {
  return {
    companyName: data.companyName,
    decision: data.decision,
    itemCount: data.items.length,
    items: data.items.map((item) => ({
      band: item.band,
      currentCompanyName: item.currentCompanyName,
      currentTitle: item.currentTitle,
      fullName: item.fullName,
      key: item.key,
      shortOn: item.shortOn,
    })),
    leftOut: data.leftOut,
    reasonCodes: data.reasonCodes,
    roleHref: roleHref(data.roleId),
    roleTitle: data.roleTitle,
    runNumber: data.runNumber,
  };
}

/**
 * What a settled batch wrote down, read strictly: a result that is not exactly
 * the shape the executor writes is not drawn, so the card never shows an
 * outcome it cannot vouch for.
 */
export function candidateDecisionBatchResultOf(
  result: Readonly<Record<string, unknown>> | null,
): CandidateDecisionBatchResult | null {
  if (result === null) return null;
  const parsed = candidateDecisionBatchResultSchema.safeParse(result);
  return parsed.success ? parsed.data : null;
}

/** One person's outcome by the key the proposal gave them. */
export function candidateDecisionOutcomesOf(
  result: Readonly<Record<string, unknown>> | null,
): Readonly<Record<string, CandidateDecisionBatchOutcome>> {
  const batch = candidateDecisionBatchResultOf(result);
  return Object.fromEntries(
    (batch?.items ?? []).map((item) => [item.key, item.outcome]),
  );
}

const companyCreationResultSchema = z.strictObject({
  companyId: z.guid(),
  companySlug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u),
  replayed: z.boolean(),
});

/**
 * Where a confirmed Company proposal put the Company, read strictly: a result
 * that is not exactly what the executor writes gives no link, so the card never
 * points at a path it cannot vouch for.
 */
export function companyCreationResultOf(
  result: Readonly<Record<string, unknown>> | null,
): Readonly<{ companyHref: Route }> | null {
  if (result === null) return null;
  const parsed = companyCreationResultSchema.safeParse(result);
  return parsed.success
    ? { companyHref: companyHref(parsed.data.companySlug) }
    : null;
}

type ToolResultViewEntry<K extends ToolResultKind> = Readonly<{
  /** The copy for a result with nothing in it, or null when it is never empty. */
  empty: (data: ToolResultData<K>) => EmptyMessageKey | null;
  shape: ToolResultShape;
  toModel: (
    data: ToolResultData<K>,
    context: ToolResultContext,
  ) => ToolResultModels[K];
}>;

const neverEmpty = () => null;

export const toolResultViews = {
  candidate_profile: {
    empty: neverEmpty,
    shape: "card",
    toModel: toCandidateProfileModel,
  },
  conversation_focus: {
    empty: neverEmpty,
    shape: "line",
    toModel: toConversationFocusModel,
  },
  conversation_title: {
    empty: neverEmpty,
    shape: "line",
    toModel: toConversationTitleModel,
  },
  company_brain: {
    empty: neverEmpty,
    shape: "card",
    toModel: toCompanyBrainModel,
  },
  company_detail: {
    empty: neverEmpty,
    shape: "card",
    toModel: toCompanyDetailModel,
  },
  company_list: {
    empty: (data) =>
      data.companies.length === 0 ? "toolResult.empty.companyList" : null,
    shape: "list",
    toModel: toCompanyListModel,
  },
  company_lookup_results: {
    empty: (data) =>
      data.companies.length === 0 ? "toolResult.empty.companyLookup" : null,
    shape: "list",
    toModel: toCompanyLookupModel,
  },
  member_identity: {
    empty: neverEmpty,
    shape: "line",
    toModel: toMemberIdentityModel,
  },
  role_brief: { empty: neverEmpty, shape: "card", toModel: toRoleBriefModel },
  role_choice: {
    empty: (data) =>
      data.roles.length === 0 ? "toolResult.empty.roleChoice" : null,
    shape: "list",
    toModel: toRoleChoiceModel,
  },
  role_detail: { empty: neverEmpty, shape: "card", toModel: toRoleDetailModel },
  role_draft: { empty: neverEmpty, shape: "card", toModel: toRoleDraftModel },
  role_transcript_request: {
    empty: neverEmpty,
    shape: "card",
    toModel: toRoleTranscriptRequestModel,
  },
  role_list: {
    empty: (data) =>
      data.roles.length === 0 ? "toolResult.empty.roleList" : null,
    shape: "list",
    toModel: toRoleListModel,
  },
  sourcing_brief: {
    empty: neverEmpty,
    shape: "card",
    toModel: toSourcingBriefModel,
  },
  sourcing_question: {
    empty: neverEmpty,
    shape: "card",
    toModel: toSourcingQuestionModel,
  },
  sourcing_run_verdicts: {
    empty: (data) =>
      data.hiddenCount === 0 ? "toolResult.empty.sourcingRunVerdicts" : null,
    shape: "card",
    toModel: toSourcingRunVerdictsModel,
  },
  sourcing_run_proposal: {
    empty: neverEmpty,
    shape: "card",
    toModel: toSourcingRunProposalModel,
  },
  sourcing_search_proposal: {
    empty: neverEmpty,
    shape: "card",
    toModel: toSourcingSearchProposalModel,
  },
  sourcing_find_more_proposal: {
    empty: neverEmpty,
    shape: "card",
    toModel: toSourcingFindMoreProposalModel,
  },
  sourcing_feedback: {
    empty: (data) =>
      data.decided.approved.oneByOne +
        data.decided.approved.agentBatch +
        data.decided.rejected.oneByOne +
        data.decided.rejected.agentBatch ===
      0
        ? "toolResult.empty.sourcingFeedback"
        : null,
    shape: "card",
    toModel: toSourcingFeedbackModel,
  },
  candidate_decision_proposal: {
    empty: neverEmpty,
    shape: "card",
    toModel: toCandidateDecisionProposalModel,
  },
  role_activation_proposal: {
    empty: neverEmpty,
    shape: "card",
    toModel: toRoleActivationProposalModel,
  },
  role_archive_proposal: {
    empty: neverEmpty,
    shape: "card",
    toModel: toRoleArchiveProposalModel,
  },
  company_create_proposal: {
    empty: neverEmpty,
    shape: "card",
    toModel: toCompanyCreateProposalModel,
  },
  sourcing_pack: {
    empty: (data) =>
      data.matches === 0 &&
      data.nearMisses === 0 &&
      data.matchCandidates.length === 0 &&
      data.nearMissCandidates.length === 0
        ? "toolResult.empty.sourcingPack"
        : null,
    shape: "card",
    toModel: toSourcingPackModel,
  },
  sourcing_pack_list: {
    empty: (data) =>
      data.packs.length === 0 ? "toolResult.empty.sourcingPackList" : null,
    shape: "list",
    toModel: toSourcingPackListModel,
  },
} as const satisfies { readonly [K in ToolResultKind]: ToolResultViewEntry<K> };

export const refusalMessageKey = {
  actor_forbidden: "notices.refused.actorForbidden",
  gate_closed: "notices.refused.gateClosed",
  idempotency_conflict: "notices.refused.idempotencyConflict",
  invalid_input: "notices.refused.invalidInput",
  limit_reached: "notices.refused.limitReached",
  not_allowed: "notices.refused.notAllowed",
  not_found: "notices.refused.notFound",
  scope_mismatch: "notices.refused.scopeMismatch",
  state_conflict: "notices.refused.stateConflict",
  suppressed: "notices.refused.suppressed",
} as const satisfies Record<ToolRefusalCode, string>;

/**
 * The one refusal whose words depend on its reason: a link that could not be
 * read. The reason only picks between two closed keys and is never drawn.
 */
const jobDescriptionUnreadableKey =
  "notices.refused.jobDescriptionUnreadable" as const;
const jobDescriptionRefusalReasons: ReadonlySet<string> = new Set([
  ...JOB_DESCRIPTION_RESOLUTION_ERROR_CODES,
  "invalid_role_job_description_url",
]);

/**
 * Find more refuses before a card for reasons the Member can act on, so its
 * state conflicts say which: the reason only picks among these closed keys and
 * is never drawn.
 */
const findMoreRefusalKeys = {
  brief_changed_since_search:
    "notices.refused.findMore.briefChangedSinceSearch",
  no_search: "notices.refused.findMore.noSearch",
  not_newest_pack: "notices.refused.findMore.notNewestPack",
  pack_not_finished: "notices.refused.findMore.packNotFinished",
  pack_version_changed: "notices.refused.findMore.packVersionChanged",
  plan_exhausted: "notices.refused.findMore.planExhausted",
  search_not_approved: "notices.refused.findMore.searchNotApproved",
} as const;
type FindMoreRefusalKey =
  (typeof findMoreRefusalKeys)[keyof typeof findMoreRefusalKeys];

function findMoreRefusalKey(reason: string): FindMoreRefusalKey | null {
  const entry = Object.entries(findMoreRefusalKeys).find(
    ([known]) => known === reason,
  );
  return entry === undefined ? null : entry[1];
}

/**
 * The Role status proposals refuse before a card for reasons the Member can act
 * on, so their state conflicts say which: the reason only picks among these
 * closed keys and is never drawn.
 */
const roleStatusRefusalKeys = {
  company_inactive: "notices.refused.roleStatus.companyInactive",
  role_already_archived: "notices.refused.roleStatus.alreadyArchived",
  role_brain_not_approved: "notices.refused.roleStatus.roleBrainNotApproved",
  role_not_draft: "notices.refused.roleStatus.notDraft",
  time_zone_missing: "notices.refused.roleStatus.timeZoneMissing",
} as const;
type RoleStatusRefusalKey =
  (typeof roleStatusRefusalKeys)[keyof typeof roleStatusRefusalKeys];

function roleStatusRefusalKey(reason: string): RoleStatusRefusalKey | null {
  const entry = Object.entries(roleStatusRefusalKeys).find(
    ([known]) => known === reason,
  );
  return entry === undefined ? null : entry[1];
}

/**
 * A transcript request refuses a state conflict for one reason only: the Role is
 * archived. The reason is never drawn.
 */
const roleArchivedKey = "notices.refused.roleArchived" as const;

/**
 * A Company proposal refuses a state conflict for one reason only: a Company of
 * that name exists. The reason is never drawn.
 */
const companyAlreadyExistsKey = "notices.refused.companyAlreadyExists" as const;

export type RefusalMessageKey =
  | (typeof refusalMessageKey)[ToolRefusalCode]
  | FindMoreRefusalKey
  | RoleStatusRefusalKey
  | typeof companyAlreadyExistsKey
  | typeof roleArchivedKey
  | typeof jobDescriptionUnreadableKey;

function refusalKeyOf(
  kind: ToolResultKind,
  refusal: Readonly<{ code: ToolRefusalCode; reason: string }>,
): RefusalMessageKey {
  if (
    kind === "role_draft" &&
    refusal.code === "invalid_input" &&
    jobDescriptionRefusalReasons.has(refusal.reason)
  ) {
    return jobDescriptionUnreadableKey;
  }
  if (
    kind === "company_create_proposal" &&
    refusal.code === "state_conflict" &&
    refusal.reason === "company_already_exists"
  ) {
    return companyAlreadyExistsKey;
  }
  if (
    kind === "role_transcript_request" &&
    refusal.code === "state_conflict" &&
    refusal.reason === "role_archived"
  ) {
    return roleArchivedKey;
  }
  if (
    kind === "sourcing_find_more_proposal" &&
    refusal.code === "state_conflict"
  ) {
    return (
      findMoreRefusalKey(refusal.reason) ?? refusalMessageKey.state_conflict
    );
  }
  if (
    (kind === "role_activation_proposal" || kind === "role_archive_proposal") &&
    refusal.code === "state_conflict"
  ) {
    return (
      roleStatusRefusalKey(refusal.reason) ?? refusalMessageKey.state_conflict
    );
  }
  return refusalMessageKey[refusal.code];
}

export type ConflictMessageKey =
  | "notices.conflict.company"
  | "notices.conflict.generic"
  | "notices.conflict.role";

/** A resource type the notice can name; any other says it generically. */
export function conflictMessageKey(resourceType: string): ConflictMessageKey {
  switch (resourceType) {
    case "company":
      return "notices.conflict.company";
    case "role":
      return "notices.conflict.role";
    default:
      return "notices.conflict.generic";
  }
}

export type ToolCallView<K extends ToolResultKind> =
  | Readonly<{ state: "loading" }>
  | Readonly<{ state: "cancelled" }>
  | Readonly<{ state: "redacted" }>
  | Readonly<{ messageKey: EmptyMessageKey; state: "empty" }>
  | Readonly<{ model: ToolResultModels[K]; state: "ready" }>
  | Readonly<{
      model: ToolResultModels[K];
      /** The proposal the card confirms; its live state is read by this id. */
      proposalId: string;
      state: "proposed";
    }>
  | Readonly<{ messageKey: ConflictMessageKey; state: "conflict" }>
  | Readonly<{ messageKey: RefusalMessageKey; state: "refused" }>
  | Readonly<{ retryable: boolean; state: "unavailable" }>;

export type AnyToolCallView = {
  [K in ToolResultKind]: Readonly<{ kind: K; view: ToolCallView<K> }>;
}[ToolResultKind];

function viewOf<K extends ToolResultKind>(
  call: ChatToolCall<K>,
  registry: ToolResultViewEntry<K>,
): ToolCallView<K> {
  const { state } = call;
  const context: ToolResultContext = {
    checkedPersonIds: call.checkedPersonIds,
    suppressedPersonIds: call.suppressedPersonIds,
    toolCallId: call.toolCallId,
  };
  switch (state.status) {
    case "running":
      return { state: "loading" };
    case "cancelled":
      return { state: "cancelled" };
    case "redacted":
      return { state: "redacted" };
    case "ok": {
      const messageKey = registry.empty(state.data);
      return messageKey === null
        ? { model: registry.toModel(state.data, context), state: "ready" }
        : { messageKey, state: "empty" };
    }
    case "proposed":
      return {
        model: registry.toModel(state.data, context),
        proposalId: state.proposalId,
        state: "proposed",
      };
    case "conflict":
      return {
        messageKey: conflictMessageKey(state.resource.resourceType),
        state: "conflict",
      };
    case "refused":
      return {
        messageKey: refusalKeyOf(call.kind, state),
        state: "refused",
      };
    case "unavailable":
      return { retryable: state.retryable, state: "unavailable" };
  }
}

/**
 * Maps where a tool call is to what the chat draws. A refusal's `reason`, a
 * conflict's resource id and a resource type this build does not know are
 * dropped here, so no view can show them.
 */
export function toToolCallView(call: AnyChatToolCall): AnyToolCallView {
  switch (call.kind) {
    case "candidate_profile":
      return {
        kind: call.kind,
        view: viewOf(call, toolResultViews.candidate_profile),
      };
    case "conversation_focus":
      return {
        kind: call.kind,
        view: viewOf(call, toolResultViews.conversation_focus),
      };
    case "conversation_title":
      return {
        kind: call.kind,
        view: viewOf(call, toolResultViews.conversation_title),
      };
    case "company_brain":
      return {
        kind: call.kind,
        view: viewOf(call, toolResultViews.company_brain),
      };
    case "company_detail":
      return {
        kind: call.kind,
        view: viewOf(call, toolResultViews.company_detail),
      };
    case "company_list":
      return {
        kind: call.kind,
        view: viewOf(call, toolResultViews.company_list),
      };
    case "company_lookup_results":
      return {
        kind: call.kind,
        view: viewOf(call, toolResultViews.company_lookup_results),
      };
    case "member_identity":
      return {
        kind: call.kind,
        view: viewOf(call, toolResultViews.member_identity),
      };
    case "role_brief":
      return {
        kind: call.kind,
        view: viewOf(call, toolResultViews.role_brief),
      };
    case "role_choice":
      return {
        kind: call.kind,
        view: viewOf(call, toolResultViews.role_choice),
      };
    case "role_detail":
      return {
        kind: call.kind,
        view: viewOf(call, toolResultViews.role_detail),
      };
    case "role_draft":
      return {
        kind: call.kind,
        view: viewOf(call, toolResultViews.role_draft),
      };
    case "role_list":
      return {
        kind: call.kind,
        view: viewOf(call, toolResultViews.role_list),
      };
    case "sourcing_brief":
      return {
        kind: call.kind,
        view: viewOf(call, toolResultViews.sourcing_brief),
      };
    case "sourcing_question":
      return {
        kind: call.kind,
        view: viewOf(call, toolResultViews.sourcing_question),
      };
    case "sourcing_run_verdicts":
      return {
        kind: call.kind,
        view: viewOf(call, toolResultViews.sourcing_run_verdicts),
      };
    case "sourcing_run_proposal":
      return {
        kind: call.kind,
        view: viewOf(call, toolResultViews.sourcing_run_proposal),
      };
    case "sourcing_search_proposal":
      return {
        kind: call.kind,
        view: viewOf(call, toolResultViews.sourcing_search_proposal),
      };
    case "sourcing_find_more_proposal":
      return {
        kind: call.kind,
        view: viewOf(call, toolResultViews.sourcing_find_more_proposal),
      };
    case "sourcing_feedback":
      return {
        kind: call.kind,
        view: viewOf(call, toolResultViews.sourcing_feedback),
      };
    case "candidate_decision_proposal":
      return {
        kind: call.kind,
        view: viewOf(call, toolResultViews.candidate_decision_proposal),
      };
    case "role_activation_proposal":
      return {
        kind: call.kind,
        view: viewOf(call, toolResultViews.role_activation_proposal),
      };
    case "role_archive_proposal":
      return {
        kind: call.kind,
        view: viewOf(call, toolResultViews.role_archive_proposal),
      };
    case "company_create_proposal":
      return {
        kind: call.kind,
        view: viewOf(call, toolResultViews.company_create_proposal),
      };
    case "role_transcript_request":
      return {
        kind: call.kind,
        view: viewOf(call, toolResultViews.role_transcript_request),
      };
    case "sourcing_pack":
      return {
        kind: call.kind,
        view: viewOf(call, toolResultViews.sourcing_pack),
      };
    case "sourcing_pack_list":
      return {
        kind: call.kind,
        view: viewOf(call, toolResultViews.sourcing_pack_list),
      };
  }
}

const webStateSchema = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("running") }),
  z.strictObject({ status: z.literal("cancelled") }),
  z.strictObject({ status: z.literal("redacted") }),
]);

const unsupportedPart: ChatPart = Object.freeze({ type: "unsupported" });

function v1ItemKey(key: string): SourcingBriefV1ItemKey | null {
  return sourcingBriefV1ItemKeys.find((candidate) => candidate === key) ?? null;
}

/** A `sourcing_question` result in the single-question form about an item that form never asked. */
function isUndrawableQuestionResult(state: unknown): boolean {
  if (typeof state !== "object" || state === null || !("data" in state)) {
    return false;
  }
  const { data } = state;
  if (typeof data !== "object" || data === null) return false;
  if ("kind" in data && data.kind === "card") return false;
  return (
    "itemKey" in data &&
    typeof data.itemKey === "string" &&
    v1ItemKey(data.itemKey) === null
  );
}

function parseKnown<K extends ToolResultKind>(
  kind: K,
  toolCallId: string,
  state: unknown,
): ChatPart {
  const own = webStateSchema.safeParse(state);
  const parsed = own.success ? own : toolResultSchemas[kind].safeParse(state);
  if (!parsed.success) return unsupportedPart;
  if (kind === "sourcing_question" && isUndrawableQuestionResult(parsed.data)) {
    return unsupportedPart;
  }
  // `safeParse` over a union of schemas widens the state to the union of every
  // kind; the schema was picked by `kind`, so the pair is the one `K` names.
  return {
    call: { kind, state: parsed.data, toolCallId } as AnyChatToolCall,
    type: "tool",
  };
}

/**
 * A stored or streamed tool call to the part the chat draws. A kind this build
 * does not know, an unknown status or refusal code, or a result its schema
 * refuses is `unsupported`: the chat says so rather than drawing it.
 */
export function parseToolCallPart(
  call: Readonly<{ kind: string; state: unknown; toolCallId: string }>,
): ChatPart {
  return isToolResultKind(call.kind)
    ? parseKnown(call.kind, call.toolCallId, call.state)
    : unsupportedPart;
}
