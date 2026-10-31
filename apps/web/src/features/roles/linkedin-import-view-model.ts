import type {
  LinkedInImportRowView,
  LinkedInImportView,
} from "@provena/application";
import type { LinkedInImportRowErrorCode } from "@provena/contracts";

/** The `outcome.*` key under `Product.Role.sourcing.components.import` for a
 * URL that was not imported. An imported URL is a card, so it has no words
 * here. */
export type LinkedInImportOutcomeKey =
  | "alreadyApproved"
  | "alreadyAwaitingReview"
  | "alreadyInRole"
  | "alreadyRejected"
  | "pending"
  | "processing"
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
  /** `failed.<key>` when the row failed, `outcome.<key>` when it waits, was
   * left alone or was suppressed, and `imported` when it became a card. */
  detail:
    | Readonly<{ key: LinkedInImportFailureKey; kind: "failure" }>
    | Readonly<{ kind: "imported" }>
    | Readonly<{ key: LinkedInImportOutcomeKey; kind: "outcome" }>;
  inFlight: boolean;
  /** `linkedin.com/in/<slug>`, the address as entered. */
  profileAddress: string;
  /** A failed row the Member can submit again; one that already succeeded or
   * was suppressed never is. */
  retryable: boolean;
  rowNumber: number;
  url: string;
}>;

export type LinkedInImportDisplay = Readonly<{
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
  runId: string;
  runNumber: number;
  /** The run failed because judging some of its profiles ran out. The people
   * it did persist are still candidates, and the scoring repair can judge the
   * rest. */
  scoringIncomplete: boolean;
  settledCount: number;
  /** Whether the import's candidates are cards in the chat: the run finished,
   * is being judged or failed only in judging, and at least one profile became
   * a candidate. */
  showsCards: boolean;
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

function existingKey(row: LinkedInImportRowView): LinkedInImportOutcomeKey {
  if (row.candidacyState === "cpl_rejected") return "alreadyRejected";
  if (row.candidacyState === "surfaced") return "alreadyAwaitingReview";
  return row.candidacyState === null ? "alreadyInRole" : "alreadyApproved";
}

function toRow(row: LinkedInImportRowView): LinkedInImportRowDisplay {
  const base = {
    profileAddress: rowAddress(row.linkedinUrl),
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
      });
    case "imported":
      return Object.freeze({
        ...base,
        detail: Object.freeze({ kind: "imported" as const }),
        inFlight: false,
        retryable: false,
      });
    case "already_in_role":
      return Object.freeze({
        ...base,
        detail: Object.freeze({
          key: existingKey(row),
          kind: "outcome" as const,
        }),
        inFlight: false,
        retryable: false,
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
      });
    }
  }
}

/** The failure code of a run whose only failure is unfinished judging, which
 * the results door still reads as it does a completed run's. */
const scoringIncompleteCode = "sourcing_scoring_incomplete";

/** The run statuses whose candidates the results door reads. */
const readableRunStatuses: ReadonlySet<string> = new Set([
  "completed",
  "evaluating",
]);

/** What a chat shows of each import: every URL with the words for what became
 * of it, and the URLs a retry would fetch again. */
export function toLinkedInImportDisplays(
  imports: readonly LinkedInImportView[],
): readonly LinkedInImportDisplay[] {
  return Object.freeze(
    imports.map((importView) => {
      const rows = importView.rows.map(toRow);
      const failedCount = rows.filter(
        (row) => row.detail.kind === "failure",
      ).length;
      const scoringIncomplete =
        importView.runStatus === "failed" &&
        importView.failureCode === scoringIncompleteCode;
      const inFlight =
        importView.runStatus === "queued" ||
        importView.runStatus === "running" ||
        importView.status === "pending" ||
        importView.status === "processing";
      return Object.freeze({
        createdAt: importView.createdAt,
        failedCount,
        importId: importView.importId,
        importedByName: importView.importedByName,
        inFlight,
        retryUrls: Object.freeze(
          rows.filter((row) => row.retryable).map((row) => row.url),
        ),
        rowCount: importView.rowCount,
        rows: Object.freeze(rows),
        runId: importView.runId,
        runNumber: importView.runNumber,
        scoringIncomplete,
        settledCount: rows.filter((row) => !row.inFlight).length,
        showsCards:
          (readableRunStatuses.has(importView.runStatus) ||
            scoringIncomplete) &&
          importView.rows.some((row) => row.outcome === "imported"),
        strategyId: importView.strategyId,
        summary: Object.freeze({
          alreadyInRoleCount: importView.rows.filter(
            (row) => row.outcome === "already_in_role",
          ).length,
          failedCount,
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
