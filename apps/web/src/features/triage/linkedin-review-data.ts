import "server-only";

import {
  linkedInReplyQuarantinePageLimit,
  type TriageInboxScope,
} from "@provena/application";

import {
  toLinkedInReviewDetailView,
  toLinkedInReviewListView,
  type LinkedInReviewDetailView,
  type LinkedInReviewListView,
} from "./linkedin-review-view-model";
import { runTriageRead, triageReadRefused } from "./triage-read";
import type { TriageRegionData } from "./view-model";

export type LinkedInReviewListData = TriageRegionData<LinkedInReviewListView>;
export type LinkedInReviewDetailData =
  TriageRegionData<LinkedInReviewDetailView>;

export type LinkedInReviewFilter = Readonly<{
  companyId: string | null;
  roleId: string | null;
  /** The scope the Unmatched list resolved, so the two never disagree. */
  scope: TriageInboxScope;
}>;

/** The pending reviews under the Unmatched list's scope, Company and Role. */
export async function loadLinkedInReviewListData(
  filter: LinkedInReviewFilter,
): Promise<LinkedInReviewListData> {
  return runTriageRead("linkedin_reviews", async (database, actor) => {
    const result = await database.loadLinkedInReplyQuarantines({
      actor,
      companyId: filter.companyId,
      limit: linkedInReplyQuarantinePageLimit,
      roleId: filter.roleId,
      scope: filter.scope,
    });
    switch (result.outcome) {
      case "loaded":
        return Object.freeze({
          status: "ready" as const,
          view: toLinkedInReviewListView(result),
        });
      case "invalid_request":
        return Object.freeze({ status: "not_found" as const });
      default:
        return triageReadRefused("linkedin_reviews", result.outcome);
    }
  });
}

/**
 * One review for the resolution panel, from the detail read alone: its body,
 * placement, reason and link choices. A review that is no longer pending is
 * `not_found`.
 */
export async function loadLinkedInReviewDetailData(
  observationId: string,
): Promise<LinkedInReviewDetailData> {
  return runTriageRead("linkedin_review", async (database, actor) => {
    const detail = await database.loadLinkedInReplyQuarantineDetail({
      actor,
      observationId,
    });
    switch (detail.outcome) {
      case "loaded":
        return Object.freeze({
          status: "ready" as const,
          view: toLinkedInReviewDetailView(detail),
        });
      case "actor_forbidden":
        return triageReadRefused("linkedin_review", detail.outcome);
      default:
        return Object.freeze({ status: "not_found" as const });
    }
  });
}
