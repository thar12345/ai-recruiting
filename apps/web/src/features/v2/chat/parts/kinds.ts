/**
 * The 26 chat part kinds, in the order of the component inventory. A slug names
 * the folder, the `data-part-kind` attribute and the stored `kind`; a key names
 * the exports and the `V2.Chat.parts.<key>` copy namespace.
 */
export const v2ChatPartKinds = [
  { slug: "needs-you-digest", key: "needsYouDigest" },
  { slug: "result-list", key: "resultList" },
  { slug: "role-summary", key: "roleSummary" },
  { slug: "company-card", key: "companyCard" },
  { slug: "candidate-profile", key: "candidateProfile" },
  { slug: "review-batch", key: "reviewBatch" },
  { slug: "candidate-comparison", key: "candidateComparison" },
  { slug: "pipeline-funnel", key: "pipelineFunnel" },
  { slug: "metric-tiles", key: "metricTiles" },
  { slug: "trend-chart", key: "trendChart" },
  { slug: "role-brain", key: "roleBrain" },
  { slug: "persona", key: "persona" },
  { slug: "target-companies", key: "targetCompanies" },
  { slug: "talent-company", key: "talentCompany" },
  { slug: "email-thread", key: "emailThread" },
  { slug: "outreach-sequence", key: "outreachSequence" },
  { slug: "contact-details", key: "contactDetails" },
  { slug: "job-progress", key: "jobProgress" },
  { slug: "interview", key: "interview" },
  { slug: "confirmation", key: "confirmation" },
  { slug: "reply-draft", key: "replyDraft" },
  { slug: "inline-form", key: "inlineForm" },
  { slug: "clarifying-question", key: "clarifyingQuestion" },
  { slug: "notice", key: "notice" },
  { slug: "sourcing-settings", key: "sourcingSettings" },
  { slug: "follow-up-suggestions", key: "followUpSuggestions" },
] as const;

export type V2ChatPartKind = (typeof v2ChatPartKinds)[number]["slug"];
export type V2ChatPartKey = (typeof v2ChatPartKinds)[number]["key"];

const kindSlugs: ReadonlySet<string> = new Set(
  v2ChatPartKinds.map(({ slug }) => slug),
);

export function isV2ChatPartKind(value: string): value is V2ChatPartKind {
  return kindSlugs.has(value);
}
