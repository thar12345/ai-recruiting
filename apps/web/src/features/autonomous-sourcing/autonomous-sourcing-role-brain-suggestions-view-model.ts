import type {
  AutonomousSourcingRoleBrainSuggestion,
  AutonomousSourcingRoleBrainSuggestionsView,
} from "@provena/application";

import type {
  AutonomousSourcingRoleBrainSuggestionsScreenView,
  AutonomousSourcingRoleBrainSuggestionView,
} from "./autonomous-sourcing-role-brain-suggestions-state";

function toSuggestionView(
  suggestion: AutonomousSourcingRoleBrainSuggestion,
): AutonomousSourcingRoleBrainSuggestionView {
  return Object.freeze({
    currentEvidenceCount: suggestion.currentEvidenceCount,
    decisions: Object.freeze(
      suggestion.decisions.map((decision) =>
        Object.freeze({
          decidedAt: decision.decidedAt.toISOString(),
          decision: decision.decision,
          decisionId: decision.decisionId,
          judgeVerdict: decision.judgeVerdict,
          note: decision.note,
          quickPicks: decision.quickPicks,
          rejectSample: decision.rejectSample,
          superseded: decision.superseded,
        }),
      ),
    ),
    evidenceCount: suggestion.evidenceCount,
    kind: suggestion.kind,
    lockVersion: suggestion.lockVersion.toString(),
    mustHave: suggestion.mustHave,
    outOfDate: suggestion.outOfDate,
    quickPick: suggestion.quickPick,
    raisedAt: suggestion.raisedAt.toISOString(),
    resolvedAt:
      suggestion.resolvedAt === null
        ? null
        : suggestion.resolvedAt.toISOString(),
    resolvedByName: suggestion.resolvedByName,
    roleBrainVersionNumber: suggestion.roleBrainVersionNumber,
    status: suggestion.status,
    suggestionId: suggestion.suggestionId,
  });
}

/**
 * Projects a Role's suggestions into what the screen draws. The database orders both
 * lists, so the order is kept as it came. Dates become ISO text and the lock version
 * digits so the view can cross to a client component. Which Role Brain version is
 * approved is not carried: the screen needs only whether an edit waits for approval.
 */
export function toAutonomousSourcingRoleBrainSuggestionsScreenView(
  roleId: string,
  view: AutonomousSourcingRoleBrainSuggestionsView,
): AutonomousSourcingRoleBrainSuggestionsScreenView {
  return Object.freeze({
    earlier: Object.freeze(view.recent.map(toSuggestionView)),
    editPending: view.roleBrain.editPending,
    open: Object.freeze(view.open.map(toSuggestionView)),
    roleId,
    threshold: view.threshold,
  });
}
