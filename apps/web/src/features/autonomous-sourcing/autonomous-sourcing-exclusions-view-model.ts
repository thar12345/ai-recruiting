import type { AutonomousSourcingExclusionsView } from "@provena/application";

import type {
  AutonomousSourcingCompanyExclusionView,
  AutonomousSourcingExclusionSectionView,
} from "./autonomous-sourcing-exclusions-state";

/** The section's rows, in the order the database listed them. */
export function toAutonomousSourcingExclusionSectionView(
  view: AutonomousSourcingExclusionsView,
): AutonomousSourcingExclusionSectionView {
  return Object.freeze({
    exclusions: Object.freeze(
      view.exclusions.map((exclusion) =>
        Object.freeze({
          createdAt: exclusion.createdAt.toISOString(),
          createdByName: exclusion.createdByName,
          displayName: exclusion.displayName,
          domain: exclusion.domain,
          exclusionId: exclusion.exclusionId,
          kind: exclusion.kind,
          liftable: exclusion.liftable,
          lockVersion: exclusion.lockVersion,
          note: exclusion.note,
        }),
      ),
    ),
    truncated: view.truncated,
  });
}

/**
 * Which exclusion first covers each listed company, with the words its row uses.
 * A match that names an exclusion the list does not hold (only possible when the
 * list was cut off) has no reason to show, so that company reads as excluded
 * without one rather than as not excluded.
 */
export function exclusionsByCompany(
  view: AutonomousSourcingExclusionsView,
): ReadonlyMap<string, AutonomousSourcingCompanyExclusionView> {
  const byId = new Map(
    view.exclusions.map((exclusion) => [exclusion.exclusionId, exclusion]),
  );
  return new Map(
    view.matches.map((match) => {
      const exclusion = byId.get(match.exclusionId);
      return [
        match.targetCompanyId,
        Object.freeze({
          kind: exclusion?.kind ?? "member_added",
          note: exclusion?.note ?? null,
        }),
      ] as const;
    }),
  );
}
