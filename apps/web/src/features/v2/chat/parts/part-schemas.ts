import type { z } from "zod";

import type { V2ChatStoredPart } from "./message";
import type { V2ChatPartKind } from "./kinds";
import {
  needsYouDigestSchema,
  type NeedsYouDigestData,
} from "./needs-you-digest/schema";
import { resultListSchema, type ResultListData } from "./result-list/schema";
import { roleSummarySchema, type RoleSummaryData } from "./role-summary/schema";
import { companyCardSchema, type CompanyCardData } from "./company-card/schema";
import {
  candidateProfileSchema,
  type CandidateProfileData,
} from "./candidate-profile/schema";
import { reviewBatchSchema, type ReviewBatchData } from "./review-batch/schema";
import {
  candidateComparisonSchema,
  type CandidateComparisonData,
} from "./candidate-comparison/schema";
import {
  pipelineFunnelSchema,
  type PipelineFunnelData,
} from "./pipeline-funnel/schema";
import { metricTilesSchema, type MetricTilesData } from "./metric-tiles/schema";
import { trendChartSchema, type TrendChartData } from "./trend-chart/schema";
import { roleBrainSchema, type RoleBrainData } from "./role-brain/schema";
import { personaSchema, type PersonaData } from "./persona/schema";
import {
  targetCompaniesSchema,
  type TargetCompaniesData,
} from "./target-companies/schema";
import {
  talentCompanySchema,
  type TalentCompanyData,
} from "./talent-company/schema";
import { emailThreadSchema, type EmailThreadData } from "./email-thread/schema";
import {
  outreachSequenceSchema,
  type OutreachSequenceData,
} from "./outreach-sequence/schema";
import {
  contactDetailsSchema,
  type ContactDetailsData,
} from "./contact-details/schema";
import { jobProgressSchema, type JobProgressData } from "./job-progress/schema";
import { interviewSchema, type InterviewData } from "./interview/schema";
import {
  confirmationSchema,
  type ConfirmationData,
} from "./confirmation/schema";
import { replyDraftSchema, type ReplyDraftData } from "./reply-draft/schema";
import { inlineFormSchema, type InlineFormData } from "./inline-form/schema";
import {
  clarifyingQuestionSchema,
  type ClarifyingQuestionData,
} from "./clarifying-question/schema";
import { noticeSchema, type NoticeData } from "./notice/schema";
import {
  sourcingSettingsSchema,
  type SourcingSettingsData,
} from "./sourcing-settings/schema";
import {
  followUpSuggestionsSchema,
  type FollowUpSuggestionsData,
} from "./follow-up-suggestions/schema";

/** The checked payload each kind carries, by kind. */
export type V2ChatPartDataMap = {
  "needs-you-digest": NeedsYouDigestData;
  "result-list": ResultListData;
  "role-summary": RoleSummaryData;
  "company-card": CompanyCardData;
  "candidate-profile": CandidateProfileData;
  "review-batch": ReviewBatchData;
  "candidate-comparison": CandidateComparisonData;
  "pipeline-funnel": PipelineFunnelData;
  "metric-tiles": MetricTilesData;
  "trend-chart": TrendChartData;
  "role-brain": RoleBrainData;
  persona: PersonaData;
  "target-companies": TargetCompaniesData;
  "talent-company": TalentCompanyData;
  "email-thread": EmailThreadData;
  "outreach-sequence": OutreachSequenceData;
  "contact-details": ContactDetailsData;
  "job-progress": JobProgressData;
  interview: InterviewData;
  confirmation: ConfirmationData;
  "reply-draft": ReplyDraftData;
  "inline-form": InlineFormData;
  "clarifying-question": ClarifyingQuestionData;
  notice: NoticeData;
  "sourcing-settings": SourcingSettingsData;
  "follow-up-suggestions": FollowUpSuggestionsData;
};

export type V2ChatPartData<K extends V2ChatPartKind> = V2ChatPartDataMap[K];

export const v2ChatPartSchemas: {
  [K in V2ChatPartKind]: z.ZodType<V2ChatPartData<K>>;
} = {
  "needs-you-digest": needsYouDigestSchema,
  "result-list": resultListSchema,
  "role-summary": roleSummarySchema,
  "company-card": companyCardSchema,
  "candidate-profile": candidateProfileSchema,
  "review-batch": reviewBatchSchema,
  "candidate-comparison": candidateComparisonSchema,
  "pipeline-funnel": pipelineFunnelSchema,
  "metric-tiles": metricTilesSchema,
  "trend-chart": trendChartSchema,
  "role-brain": roleBrainSchema,
  persona: personaSchema,
  "target-companies": targetCompaniesSchema,
  "talent-company": talentCompanySchema,
  "email-thread": emailThreadSchema,
  "outreach-sequence": outreachSequenceSchema,
  "contact-details": contactDetailsSchema,
  "job-progress": jobProgressSchema,
  interview: interviewSchema,
  confirmation: confirmationSchema,
  "reply-draft": replyDraftSchema,
  "inline-form": inlineFormSchema,
  "clarifying-question": clarifyingQuestionSchema,
  notice: noticeSchema,
  "sourcing-settings": sourcingSettingsSchema,
  "follow-up-suggestions": followUpSuggestionsSchema,
};

/**
 * Builds a stored part for a kind, with its payload type-checked at the call
 * site. Sample files use it so a wrong field fails the type check, not a test.
 */
export function chatPart<K extends V2ChatPartKind>(
  kind: K,
  data: V2ChatPartData<K>,
): V2ChatStoredPart {
  return { kind, data };
}
