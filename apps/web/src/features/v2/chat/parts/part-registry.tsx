import type { ComponentType } from "react";

import type { V2ChatPartProps } from "./actions";
import type { V2ChatPartKind } from "./kinds";
import type { V2ChatPartData } from "./part-schemas";
import type { V2ChatSkeletonShape } from "./shared-schemas";
import { needsYouDigestSkeleton } from "./needs-you-digest/schema";
import { NeedsYouDigestPart } from "./needs-you-digest/needs-you-digest-part";
import { resultListSkeleton } from "./result-list/schema";
import { ResultListPart } from "./result-list/result-list-part";
import { roleSummarySkeleton } from "./role-summary/schema";
import { RoleSummaryPart } from "./role-summary/role-summary-part";
import { companyCardSkeleton } from "./company-card/schema";
import { CompanyCardPart } from "./company-card/company-card-part";
import { candidateProfileSkeleton } from "./candidate-profile/schema";
import { CandidateProfilePart } from "./candidate-profile/candidate-profile-part";
import { reviewBatchSkeleton } from "./review-batch/schema";
import { ReviewBatchPart } from "./review-batch/review-batch-part";
import { candidateComparisonSkeleton } from "./candidate-comparison/schema";
import { CandidateComparisonPart } from "./candidate-comparison/candidate-comparison-part";
import { pipelineFunnelSkeleton } from "./pipeline-funnel/schema";
import { PipelineFunnelPart } from "./pipeline-funnel/pipeline-funnel-part";
import { metricTilesSkeleton } from "./metric-tiles/schema";
import { MetricTilesPart } from "./metric-tiles/metric-tiles-part";
import { trendChartSkeleton } from "./trend-chart/schema";
import { TrendChartPart } from "./trend-chart/trend-chart-part";
import { roleBrainSkeleton } from "./role-brain/schema";
import { RoleBrainPart } from "./role-brain/role-brain-part";
import { personaSkeleton } from "./persona/schema";
import { PersonaPart } from "./persona/persona-part";
import { targetCompaniesSkeleton } from "./target-companies/schema";
import { TargetCompaniesPart } from "./target-companies/target-companies-part";
import { talentCompanySkeleton } from "./talent-company/schema";
import { TalentCompanyPart } from "./talent-company/talent-company-part";
import { emailThreadSkeleton } from "./email-thread/schema";
import { EmailThreadPart } from "./email-thread/email-thread-part";
import { outreachSequenceSkeleton } from "./outreach-sequence/schema";
import { OutreachSequencePart } from "./outreach-sequence/outreach-sequence-part";
import { contactDetailsSkeleton } from "./contact-details/schema";
import { ContactDetailsPart } from "./contact-details/contact-details-part";
import { jobProgressSkeleton } from "./job-progress/schema";
import { JobProgressPart } from "./job-progress/job-progress-part";
import { interviewSkeleton } from "./interview/schema";
import { InterviewPart } from "./interview/interview-part";
import { confirmationSkeleton } from "./confirmation/schema";
import { ConfirmationPart } from "./confirmation/confirmation-part";
import { replyDraftSkeleton } from "./reply-draft/schema";
import { ReplyDraftPart } from "./reply-draft/reply-draft-part";
import { inlineFormSkeleton } from "./inline-form/schema";
import { InlineFormPart } from "./inline-form/inline-form-part";
import { clarifyingQuestionSkeleton } from "./clarifying-question/schema";
import { ClarifyingQuestionPart } from "./clarifying-question/clarifying-question-part";
import { noticeSkeleton } from "./notice/schema";
import { NoticePart } from "./notice/notice-part";
import { sourcingSettingsSkeleton } from "./sourcing-settings/schema";
import { SourcingSettingsPart } from "./sourcing-settings/sourcing-settings-part";
import { followUpSuggestionsSkeleton } from "./follow-up-suggestions/schema";
import { FollowUpSuggestionsPart } from "./follow-up-suggestions/follow-up-suggestions-part";

export type V2ChatPartEntry<T> = Readonly<{
  Renderer: ComponentType<V2ChatPartProps<T>>;
  skeleton: V2ChatSkeletonShape;
}>;

function entry<T>(
  Renderer: ComponentType<V2ChatPartProps<T>>,
  skeleton: V2ChatSkeletonShape,
): V2ChatPartEntry<T> {
  return { Renderer, skeleton };
}

/**
 * Each kind's renderer and loading shape. A component ticket replaces the
 * contents of its folder; this file keeps importing the same two paths.
 */
export const v2ChatPartRegistry: {
  [K in V2ChatPartKind]: V2ChatPartEntry<V2ChatPartData<K>>;
} = {
  "needs-you-digest": entry(NeedsYouDigestPart, needsYouDigestSkeleton),
  "result-list": entry(ResultListPart, resultListSkeleton),
  "role-summary": entry(RoleSummaryPart, roleSummarySkeleton),
  "company-card": entry(CompanyCardPart, companyCardSkeleton),
  "candidate-profile": entry(CandidateProfilePart, candidateProfileSkeleton),
  "review-batch": entry(ReviewBatchPart, reviewBatchSkeleton),
  "candidate-comparison": entry(
    CandidateComparisonPart,
    candidateComparisonSkeleton,
  ),
  "pipeline-funnel": entry(PipelineFunnelPart, pipelineFunnelSkeleton),
  "metric-tiles": entry(MetricTilesPart, metricTilesSkeleton),
  "trend-chart": entry(TrendChartPart, trendChartSkeleton),
  "role-brain": entry(RoleBrainPart, roleBrainSkeleton),
  persona: entry(PersonaPart, personaSkeleton),
  "target-companies": entry(TargetCompaniesPart, targetCompaniesSkeleton),
  "talent-company": entry(TalentCompanyPart, talentCompanySkeleton),
  "email-thread": entry(EmailThreadPart, emailThreadSkeleton),
  "outreach-sequence": entry(OutreachSequencePart, outreachSequenceSkeleton),
  "contact-details": entry(ContactDetailsPart, contactDetailsSkeleton),
  "job-progress": entry(JobProgressPart, jobProgressSkeleton),
  interview: entry(InterviewPart, interviewSkeleton),
  confirmation: entry(ConfirmationPart, confirmationSkeleton),
  "reply-draft": entry(ReplyDraftPart, replyDraftSkeleton),
  "inline-form": entry(InlineFormPart, inlineFormSkeleton),
  "clarifying-question": entry(
    ClarifyingQuestionPart,
    clarifyingQuestionSkeleton,
  ),
  notice: entry(NoticePart, noticeSkeleton),
  "sourcing-settings": entry(SourcingSettingsPart, sourcingSettingsSkeleton),
  "follow-up-suggestions": entry(
    FollowUpSuggestionsPart,
    followUpSuggestionsSkeleton,
  ),
};
