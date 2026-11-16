import "server-only";

import { runTriageRead, triageReadRefused } from "./triage-read";
import {
  toTriageBadgeCount,
  toTriageBadgeView,
  type TriageBadgeView,
  type TriageRegionData,
} from "./view-model";

/** The badge has no subject to miss, so it is never `not_found`. */
export type TriageBadgeData = Exclude<
  TriageRegionData<TriageBadgeView>,
  { status: "not_found" }
>;

export async function loadTriageBadgeData(): Promise<TriageBadgeData> {
  return runTriageRead("badge", async (database, actor) => {
    const result = await database.loadTriageBadge(actor);
    if (result.outcome !== "loaded") {
      return triageReadRefused("badge", result.outcome);
    }
    return Object.freeze({
      status: "ready" as const,
      view: toTriageBadgeView(result),
    });
  });
}

/** A fresh read must replace a navigation count even when the count repeats. */
export async function loadTriageBadgeSnapshot() {
  const count = toTriageBadgeCount(await loadTriageBadgeData());
  return { count, readAt: Date.now() };
}
