import type {
  LinkedInImportRowView,
  LinkedInImportView,
} from "@provena/application";
import type { LinkedInImportRowErrorCode } from "@provena/contracts";

import {
  parseSourcingResultsPage,
  sourcingCandidateHref,
} from "@/features/roles/sourcing-results-view-model";

/** How a URL's outcome is told apart without colour: its words are always
 * shown, and the tone only chooses which badge surface carries them. */
export type LinkedInImportTone =
  "destructive" | "info" | "neutral" | "success" | "warning";

/** The `outcome.*` key under `Product.Role.sourcing.linkedinImport`. */
export type LinkedInImportOutcomeKey =
  | "alreadyApproved"
  | "alreadyAwaitingReview"
  | "alreadyInRole"
  | "alreadyRejected"
  | "approved"
  | "evaluating"
  | "pending"
  | "processing"
  | "readyToReview"
  | "rejected"
  | "suppressed";

const failureKeys = {
  profile_not_found: "profileNotFound",
  profile_redacted: "profileRedacted",
  profile_identity_ambiguous: "profileIdentityAmbiguous",
  profile_invalid: "profileInvalid",
  profile_mismatch: "profileMismatch",
  profile_identity_conflict: "profileIdentityConflict",
  profile_not_reviewable: "profileNotReviewable",
  configuration_unavailable: "configurationUnavailable",
  provider_authentication_failed: "providerAuthenticationFailed",
  provider_credits_exhausted: "providerCreditsExhausted",
  provider_not_entitled: "providerNotEntitled",
  provider_rate_limited: "providerRateLimited",
  provider_invalid_request: "providerInvalidRequest",
  provider_unavailable: "providerUnavailable",
  provider_timeout: "providerTimeout",
  provider_response_invalid: "providerResponseInvalid",
  sourcing_search_outcome_unknown: "outcomeUnknown",
  sourcing_run_spec_invalid: "specInvalid",
  workflow_retries_exhausted: "retriesExhausted",
  role_inactive: "roleInactive",
} as const satisfies Record<
  Exclude<LinkedInImportRowErrorCode, "suppressed">,
  string
>;

export type LinkedInImportFailureKey =
  (typeof failureKeys)[keyof typeof failureKeys];

export type LinkedInImportRowDisplay = Readonly<{
  /** `failed.<key>` when the row failed, otherwise `outcome.<key>`. */
  detail:
    | Readonly<{ key: LinkedInImportFailureKey; kind: "failure" }>
    | Readonly<{ key: LinkedInImportOutcomeKey; kind: "outcome" }>;
  fullName: string | null;
  headline: string | null;
  inFlight: boolean;
  /** `linkedin.com/in/<slug>`, the address as entered. */
  profileAddress: string;
  /** The address of this person in the Review step, when they are there. */
  reviewHref: string | null;
  /** A failed row the Member can submit again; one that already succeeded or
   * was suppressed never is. */
  retryable: boolean;
  rowNumber: number;
  tone: LinkedInImportTone;
  url: string;
}>;

export type LinkedInImportDisplay = Readonly<{
  completedAt: string | null;
  createdAt: string;
  failedCount: number;
  importId: string;
  /** Null when the Member who ran the import has no display name. */
  importedByName: string | null;
  inFlight: boolean;
  /** The URLs a retry would fetch again. */
  retryUrls: readonly string[];
  rowCount: number;
  rows: readonly LinkedInImportRowDisplay[];
  runHref: string;
  runNumber: number;
  settledCount: number;
  strategyId: string;
  summary: Readonly<{
    alreadyInRoleCount: number;
    failedCount: number;
    importedCount: number;
    suppressedCount: number;
  }>;
}>;

function rowAddress(url: string): string {
  return url.replace(/^https:\/\/www\./u, "");
}

function reviewHref(
  roleId: string,
  importView: LinkedInImportView,
  row: LinkedInImportRowView,
): string | null {
  if (row.resultId === null || row.candidacyState !== "surfaced") return null;
  return sourcingCandidateHref(
    roleId,
    "step=review",
    {
      ...parseSourcingResultsPage({}),
      band: row.band === "hidden" ? "all" : (row.band ?? "all"),
    },
    row.resultId,
    { runId: importView.runId, threadId: importView.strategyId },
  );
}

function importedKey(row: LinkedInImportRowView): LinkedInImportOutcomeKey {
  if (row.eligibility === "awaiting_judgement") return "evaluating";
  if (row.candidacyState === "cpl_rejected") return "rejected";
  if (row.candidacyState === "surfaced") return "readyToReview";
  return row.candidacyState === null ? "evaluating" : "approved";
}

function existingKey(row: LinkedInImportRowView): LinkedInImportOutcomeKey {
  if (row.candidacyState === "cpl_rejected") return "alreadyRejected";
  if (row.candidacyState === "surfaced") return "alreadyAwaitingReview";
  return row.candidacyState === null ? "alreadyInRole" : "alreadyApproved";
}

function toRow(
  roleId: string,
  importView: LinkedInImportView,
  row: LinkedInImportRowView,
): LinkedInImportRowDisplay {
  const base = {
    fullName: row.fullName,
    headline: row.headline,
    profileAddress: rowAddress(row.linkedinUrl),
    reviewHref: reviewHref(roleId, importView, row),
    rowNumber: row.rowNumber,
    url: row.linkedinUrl,
  } as const;

  switch (row.outcome) {
    case "pending":
      return Object.freeze({
        ...base,
        detail: Object.freeze({
          key: "pending" as const,
          kind: "outcome" as const,
        }),
        inFlight: true,
        retryable: false,
        tone: "neutral" as const,
      });
    case "processing":
      return Object.freeze({
        ...base,
        detail: Object.freeze({
          key: "processing" as const,
          kind: "outcome" as const,
        }),
        inFlight: true,
        retryable: false,
        tone: "info" as const,
      });
    case "imported": {
      const key = importedKey(row);
      return Object.freeze({
        ...base,
        detail: Object.freeze({ key, kind: "outcome" as const }),
        inFlight: false,
        retryable: false,
        tone:
          key === "rejected"
            ? ("neutral" as const)
            : key === "evaluating"
              ? ("info" as const)
              : ("success" as const),
      });
    }
    case "already_in_role":
      return Object.freeze({
        ...base,
        detail: Object.freeze({
          key: existingKey(row),
          kind: "outcome" as const,
        }),
        inFlight: false,
        retryable: false,
        tone: "neutral" as const,
      });
    case "suppressed":
      return Object.freeze({
        ...base,
        detail: Object.freeze({
          key: "suppressed" as const,
          kind: "outcome" as const,
        }),
        inFlight: false,
        retryable: false,
        tone: "warning" as const,
      });
    case "failed": {
      // A row only carries `suppressed` as the code of a suppressed outcome,
      // never a failed one; anything unreadable is told as an unknown result.
      const code = row.errorCode;
      return Object.freeze({
        ...base,
        detail: Object.freeze({
          key:
            code === null || code === "suppressed"
              ? ("outcomeUnknown" as const)
              : failureKeys[code],
          kind: "failure" as const,
        }),
        inFlight: false,
        retryable: true,
        tone: "destructive" as const,
      });
    }
  }
}

/** The Imports card's read model: every URL with the words for its outcome, a
 * link to the person in Review where they can be decided, and the URLs a
 * retry would fetch again. */
export function toLinkedInImportDisplays(
  roleId: string,
  imports: readonly LinkedInImportView[],
): readonly LinkedInImportDisplay[] {
  return Object.freeze(
    imports.map((importView) => {
      const rows = importView.rows.map((row) => toRow(roleId, importView, row));
      const inFlight =
        importView.runStatus === "queued" ||
        importView.runStatus === "running" ||
        importView.status === "pending" ||
        importView.status === "processing";
      return Object.freeze({
        completedAt: importView.completedAt,
        createdAt: importView.createdAt,
        failedCount: rows.filter((row) => row.detail.kind === "failure").length,
        importId: importView.importId,
        importedByName: importView.importedByName,
        inFlight,
        retryUrls: Object.freeze(
          rows.filter((row) => row.retryable).map((row) => row.url),
        ),
        rowCount: importView.rowCount,
        rows: Object.freeze(rows),
        runHref: sourcingCandidateHref(
          roleId,
          "step=review",
          parseSourcingResultsPage({}),
          null,
          { runId: importView.runId, threadId: importView.strategyId },
        ),
        runNumber: importView.runNumber,
        settledCount: rows.filter((row) => !row.inFlight).length,
        strategyId: importView.strategyId,
        summary: Object.freeze({
          alreadyInRoleCount: importView.rows.filter(
            (row) => row.outcome === "already_in_role",
          ).length,
          failedCount: rows.filter((row) => row.detail.kind === "failure")
            .length,
          importedCount: importView.rows.filter(
            (row) => row.outcome === "imported",
          ).length,
          suppressedCount: importView.rows.filter(
            (row) => row.outcome === "suppressed",
          ).length,
        }),
      });
    }),
  );
}
