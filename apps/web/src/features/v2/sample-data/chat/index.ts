import type { V2ChatPartData } from "@/features/v2/chat/parts/part-schemas";
import type { V2ChatPartKind } from "@/features/v2/chat/parts/kinds";
import type {
  V2ScriptedProposal,
  V2ScriptedTurn,
} from "@/features/v2/chat/parts/script";

import {
  needsYouDigestProposals,
  needsYouDigestSample,
  needsYouDigestTurns,
} from "./needs-you-digest";
import {
  resultListFallbackReply,
  resultListProposals,
  resultListSample,
  resultListTurns,
} from "./result-list";
import {
  roleSummaryProposals,
  roleSummarySample,
  roleSummaryTurns,
} from "./role-summary";
import {
  companyCardProposals,
  companyCardSample,
  companyCardTurns,
} from "./company-card";
import {
  candidateProfileProposals,
  candidateProfileSample,
  candidateProfileTurns,
} from "./candidate-profile";
import {
  reviewBatchProposals,
  reviewBatchSample,
  reviewBatchTurns,
} from "./review-batch";
import {
  candidateComparisonProposals,
  candidateComparisonSample,
  candidateComparisonTurns,
} from "./candidate-comparison";
import {
  pipelineFunnelProposals,
  pipelineFunnelSample,
  pipelineFunnelTurns,
} from "./pipeline-funnel";
import {
  metricTilesProposals,
  metricTilesSample,
  metricTilesTurns,
} from "./metric-tiles";
import {
  trendChartProposals,
  trendChartSample,
  trendChartTurns,
} from "./trend-chart";
import {
  roleBrainProposals,
  roleBrainSample,
  roleBrainTurns,
} from "./role-brain";
import { personaProposals, personaSample, personaTurns } from "./persona";
import {
  targetCompaniesProposals,
  targetCompaniesSample,
  targetCompaniesTurns,
} from "./target-companies";
import {
  talentCompanyProposals,
  talentCompanySample,
  talentCompanyTurns,
} from "./talent-company";
import {
  emailThreadProposals,
  emailThreadSample,
  emailThreadTurns,
} from "./email-thread";
import {
  outreachSequenceProposals,
  outreachSequenceSample,
  outreachSequenceTurns,
} from "./outreach-sequence";
import {
  contactDetailsProposals,
  contactDetailsSample,
  contactDetailsTurns,
} from "./contact-details";
import {
  jobProgressProposals,
  jobProgressSample,
  jobProgressTurns,
} from "./job-progress";
import {
  interviewProposals,
  interviewSample,
  interviewTurns,
} from "./interview";
import {
  confirmationProposals,
  confirmationSample,
  confirmationTurns,
} from "./confirmation";
import {
  replyDraftProposals,
  replyDraftSample,
  replyDraftTurns,
} from "./reply-draft";
import {
  inlineFormProposals,
  inlineFormSample,
  inlineFormTurns,
} from "./inline-form";
import {
  clarifyingQuestionProposals,
  clarifyingQuestionSample,
  clarifyingQuestionTurns,
} from "./clarifying-question";
import { noticeProposals, noticeSample, noticeTurns } from "./notice";
import {
  sourcingSettingsProposals,
  sourcingSettingsSample,
  sourcingSettingsTurns,
} from "./sourcing-settings";
import {
  followUpSuggestionsProposals,
  followUpSuggestionsSample,
  followUpSuggestionsTurns,
} from "./follow-up-suggestions";

/** Every scripted turn, flattened in kind order. */
export const v2ChatScriptedTurns: readonly V2ScriptedTurn[] = [
  ...needsYouDigestTurns,
  ...resultListTurns,
  ...roleSummaryTurns,
  ...companyCardTurns,
  ...candidateProfileTurns,
  ...reviewBatchTurns,
  ...candidateComparisonTurns,
  ...pipelineFunnelTurns,
  ...metricTilesTurns,
  ...trendChartTurns,
  ...roleBrainTurns,
  ...personaTurns,
  ...targetCompaniesTurns,
  ...talentCompanyTurns,
  ...emailThreadTurns,
  ...outreachSequenceTurns,
  ...contactDetailsTurns,
  ...jobProgressTurns,
  ...interviewTurns,
  ...confirmationTurns,
  ...replyDraftTurns,
  ...inlineFormTurns,
  ...clarifyingQuestionTurns,
  ...noticeTurns,
  ...sourcingSettingsTurns,
  ...followUpSuggestionsTurns,
];

/** Every proposal a part can open, flattened in kind order. */
export const v2ChatProposals: readonly V2ScriptedProposal[] = [
  ...needsYouDigestProposals,
  ...resultListProposals,
  ...roleSummaryProposals,
  ...companyCardProposals,
  ...candidateProfileProposals,
  ...reviewBatchProposals,
  ...candidateComparisonProposals,
  ...pipelineFunnelProposals,
  ...metricTilesProposals,
  ...trendChartProposals,
  ...roleBrainProposals,
  ...personaProposals,
  ...targetCompaniesProposals,
  ...talentCompanyProposals,
  ...emailThreadProposals,
  ...outreachSequenceProposals,
  ...contactDetailsProposals,
  ...jobProgressProposals,
  ...interviewProposals,
  ...confirmationProposals,
  ...replyDraftProposals,
  ...inlineFormProposals,
  ...clarifyingQuestionProposals,
  ...noticeProposals,
  ...sourcingSettingsProposals,
  ...followUpSuggestionsProposals,
];

/** One valid payload per kind. */
export const v2ChatSamplePayloads: {
  [K in V2ChatPartKind]: V2ChatPartData<K>;
} = {
  "needs-you-digest": needsYouDigestSample,
  "result-list": resultListSample,
  "role-summary": roleSummarySample,
  "company-card": companyCardSample,
  "candidate-profile": candidateProfileSample,
  "review-batch": reviewBatchSample,
  "candidate-comparison": candidateComparisonSample,
  "pipeline-funnel": pipelineFunnelSample,
  "metric-tiles": metricTilesSample,
  "trend-chart": trendChartSample,
  "role-brain": roleBrainSample,
  persona: personaSample,
  "target-companies": targetCompaniesSample,
  "talent-company": talentCompanySample,
  "email-thread": emailThreadSample,
  "outreach-sequence": outreachSequenceSample,
  "contact-details": contactDetailsSample,
  "job-progress": jobProgressSample,
  interview: interviewSample,
  confirmation: confirmationSample,
  "reply-draft": replyDraftSample,
  "inline-form": inlineFormSample,
  "clarifying-question": clarifyingQuestionSample,
  notice: noticeSample,
  "sourcing-settings": sourcingSettingsSample,
  "follow-up-suggestions": followUpSuggestionsSample,
};

/** The answer to a prompt no scripted turn matches. */
export const v2ChatFallbackReply = resultListFallbackReply;
