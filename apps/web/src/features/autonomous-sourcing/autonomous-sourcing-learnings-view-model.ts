import type { AutonomousSourcingLearningsView } from "@provena/application";

import type { AutonomousSourcingLearningsScreenView } from "./autonomous-sourcing-learnings-state";

/**
 * Projects a Role's learnings into what the screen draws. The database orders the
 * lines and the decisions they cite, so the order is kept as it came. Dates become
 * ISO text and the lock version digits so the view can cross to a client component.
 * The version's examples are not shown on this screen and are not carried.
 */
export function toAutonomousSourcingLearningsScreenView(
  roleId: string,
  view: AutonomousSourcingLearningsView,
): AutonomousSourcingLearningsScreenView {
  return Object.freeze({
    lineLimit: view.limits.lines,
    lineMaxLength: view.limits.lineMaxLength,
    lines: Object.freeze(
      view.lines.map((line) =>
        Object.freeze({
          decisions: Object.freeze(
            line.decisions.map((decision) =>
              Object.freeze({
                decidedAt: decision.decidedAt.toISOString(),
                decision: decision.decision,
                decisionId: decision.decisionId,
                judgeVerdict: decision.judgeVerdict,
                note: decision.note,
                quickPicks: decision.quickPicks,
                superseded: decision.superseded,
              }),
            ),
          ),
          edited: line.editedFromLineId !== null,
          lineId: line.lineId,
          ordinal: line.ordinal,
          originKind: line.originKind,
          stableKey: line.stableKey,
          text: line.text,
        }),
      ),
    ),
    lockVersion: view.lockVersion.toString(),
    roleId,
    savedAt: view.createdAt === null ? null : view.createdAt.toISOString(),
    savedByName: view.createdByName,
    source: view.source,
    versionId: view.versionId,
    versionNumber: view.versionNumber,
  });
}
