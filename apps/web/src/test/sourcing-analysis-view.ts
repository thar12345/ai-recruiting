import type {
  SourcingAnalysisSuggestionView,
  SourcingAnalysisView,
} from "@/features/roles/sourcing-view-model";

/** A suggestion card's view, for the analysis dialog and footer tests. */
export function analysisSuggestionView(
  overrides: Partial<SourcingAnalysisSuggestionView> = {},
): SourcingAnalysisSuggestionView {
  return {
    appliedVersionNumber: null,
    changeLines: [
      {
        field: null,
        judged: true,
        label: "add",
        mode: null,
        signal: null,
        subject: "requirement",
        text: "Current work is outbound selling",
      },
    ],
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
    impact: "narrows",
    kind: "add_requirement",
    ordinal: 1,
    status: "pending",
    title: "Check what people actually do",
    why: "A title filter cannot tell sellers from marketers.",
    ...overrides,
  };
}

/** A finished analysis of version 1 with the given suggestions. */
export function analysisView(
  overrides: Partial<SourcingAnalysisView> = {},
): SourcingAnalysisView {
  const suggestions = overrides.suggestions ?? [analysisSuggestionView()];
  return {
    appliedCount: suggestions.filter(
      (suggestion) => suggestion.status === "applied",
    ).length,
    baseVersionNumber: 1,
    errorCode: null,
    facts: {
      droppedSuggestionCount: 0,
      poolSize: 332451,
      quantified: true,
      requirementCount: 0,
      sampleSize: 100,
      samplePassCount: 100,
      totalCountRelation: null,
    },
    isCurrent: true,
    progressLabel: "queued",
    status: "ready",
    suggestions,
    summary: "A title filter alone matches too many people.",
    turnId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1",
    verdict: "too_broad",
    ...overrides,
  };
}
