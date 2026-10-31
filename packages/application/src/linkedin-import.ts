/**
 * PRO-462. Importing LinkedIn profiles into a Role's review queue.
 *
 * A Member names profile URLs; `requestLinkedInImport` writes the durable
 * request (one import, one row per URL, one run pinned to the chat's approved
 * checklist) and nothing else. The worker then settles each row on its own
 * step: `runLinkedInImportRow` claims the row, fetches the one profile when
 * the person is not already on the Role and not suppressed, normalizes it
 * through the same normalizer a search row passes through, evaluates it
 * against the pinned checklist, and persists it through the same door a search
 * page does -- so identity, duplicate and suppression handling stay in one
 * place. The row's result is derived by the database from what was persisted;
 * this module never decides whether a person is a duplicate.
 *
 * Importing never approves, publishes or sends anything: a persisted person
 * enters the review queue exactly as a searched one does, and a Member decides.
 */

import {
  normalizeSuppressionLinkedInUrl,
  type PartialCalendarDate,
} from "@provena/domain";
import {
  isSourcingChecklistSpec,
  isSourcingChecklistV2Spec,
  linkedInImportMaximumRows,
  sourcingSearchSpecSchema,
  type LinkedInImportRowErrorCode,
  type LinkedInImportRowFailureCode,
  type LinkedInImportRowOutcome,
  type SourcingChecklistAnySpec,
  type SourcingChecklistBand,
  type SourcingRunScoredRow,
} from "@provena/contracts";

import { evaluateSourcingChecklist } from "./sourcing-checklist-evaluator.ts";
import {
  ensureCompanyFacts,
  planCompanyHistoryNeeds,
  type CompanyFactsView,
} from "./sourcing-company-facts.ts";
import {
  collectSnapshotCompanyIds,
  selectRowsNeedingCompanyFacts,
} from "./sourcing-company-facts-selection.ts";
import { normalizeSourcingSearchRow } from "./sourcing-run-normalizer.ts";
import {
  sourcingChecklistSpecNeedsCompanyFacts,
  type SourcingRunScanCompanyFactsPorts,
} from "./sourcing-run-scan.ts";
import type {
  PersistSourcingRunChunkPortResult,
  RunSourcingRunClock,
} from "./sourcing-run.ts";

/** The closed vocabularies the database adapter validates a door's answer
 * against. The adapter may not import `@provena/contracts`, so they reach it
 * through this module. */
export {
  linkedInImportRowErrorCodes,
  linkedInImportRowOutcomes,
  sourcingChecklistBands,
} from "@provena/contracts";

// -----------------------------------------------------------------------
// The provider port
// -----------------------------------------------------------------------

export type LinkedInProfileEnrichRequest = Readonly<{
  phase: "profile";
  profileUrl: string;
}>;

export type LinkedInProfileEnrichCallContext = Readonly<{
  correlationId: string;
  deadline: Date;
}>;

export type LinkedInProfileEnrichErrorCode =
  | "provider_not_configured"
  | "provider_invalid_request"
  | "provider_authentication_failed"
  | "provider_credits_exhausted"
  | "provider_not_entitled"
  | "provider_rate_limited"
  | "provider_unavailable"
  | "provider_timeout"
  | "provider_response_malformed"
  | "provider_response_oversized"
  | "provider_response_over_cardinality"
  | "provider_identity_ambiguous";

type LinkedInProfileEnrichMetadata = Readonly<{
  /** Unknown cost is null, including failed and ambiguous outcomes. */
  creditsUsedMilli: number | null;
}>;

/** The sensitive accepted value -- one opaque provider profile -- may cross
 * only into the normalizer that builds an allow-listed row from it. */
export type LinkedInProfileEnrichOutcome =
  | Readonly<{
      dispatched: true;
      metadata: LinkedInProfileEnrichMetadata;
      outcome: "accepted";
      value:
        | Readonly<{
            matchStatus: "matched";
            personData: Record<string, unknown>;
          }>
        | Readonly<{
            matchStatus: "not_found" | "redacted";
            personData: null;
          }>;
    }>
  | Readonly<{
      dispatched: boolean;
      errorCode: LinkedInProfileEnrichErrorCode;
      metadata: LinkedInProfileEnrichMetadata;
      outcome: "failed";
    }>
  | Readonly<{
      dispatched: true;
      errorCode: "provider_timeout" | "provider_unavailable";
      metadata: LinkedInProfileEnrichMetadata;
      outcome: "ambiguous";
    }>;

/** Declared here, not imported from `packages/integrations`: application owns
 * ports and integrations implements them. Exactly one paid call per `enrich`. */
export interface LinkedInProfileEnrichPort {
  readonly provider: "crust";
  readonly enrich: (
    request: LinkedInProfileEnrichRequest,
    context: LinkedInProfileEnrichCallContext,
  ) => Promise<LinkedInProfileEnrichOutcome>;
}

/** Fails closed when no Crust key is configured: nothing is dispatched. */
export const unavailableLinkedInProfileEnrich: LinkedInProfileEnrichPort =
  Object.freeze({
    enrich: async (): Promise<LinkedInProfileEnrichOutcome> =>
      Object.freeze({
        dispatched: false,
        errorCode: "provider_not_configured" as const,
        metadata: Object.freeze({ creditsUsedMilli: null }),
        outcome: "failed" as const,
      }),
    provider: "crust" as const,
  });

// -----------------------------------------------------------------------
// Requesting an import (web)
// -----------------------------------------------------------------------

export type LinkedInImportActor = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
}>;

export type RequestLinkedInImportCommand = LinkedInImportActor &
  Readonly<{
    correlationId: string;
    idempotencyKey: string;
    roleId: string;
    /** The chat whose current approved checklist the profiles are judged by. */
    strategyId: string;
    /** Canonical `https://www.linkedin.com/in/<slug>` URLs, already deduped. */
    urls: readonly string[];
    versionId: string;
    versionLockVersion: bigint;
  }>;

export type RequestedLinkedInImport = Readonly<{
  companyId: string;
  importId: string;
  jobId: string;
  /** Null on a replayed request: no new outbox row exists to wake. */
  outboxEventId: string | null;
  roleId: string;
  runId: string;
  runNumber: number;
  wasReplayed: boolean;
}>;

export type RequestLinkedInImportPortResult =
  | (RequestedLinkedInImport & Readonly<{ outcome: "created" | "replayed" }>)
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "checklist_required"
        | "conflict"
        | "idempotency_conflict"
        | "import_active"
        | "invalid_request"
        | "not_approved"
        | "role_brain_not_approved"
        | "role_inactive"
        | "role_locked"
        | "role_not_found"
        | "thread_archived"
        | "thread_not_found";
    }>;

export type LinkedInImportRequestErrorCode =
  | "linkedin_import_checklist_required"
  | "linkedin_import_conflict"
  | "linkedin_import_forbidden"
  | "linkedin_import_invalid"
  | "linkedin_import_not_approved"
  | "linkedin_import_role_brain_not_approved"
  | "linkedin_import_role_inactive"
  | "linkedin_import_role_locked"
  | "linkedin_import_role_not_found"
  | "linkedin_import_thread_archived"
  | "linkedin_import_thread_not_found"
  | "import_active";

export type RequestLinkedInImportResult =
  | Readonly<{ import: RequestedLinkedInImport; ok: true }>
  | Readonly<{
      error: Readonly<{
        code: LinkedInImportRequestErrorCode;
        kind: "conflict" | "forbidden" | "not_found" | "validation";
      }>;
      ok: false;
    }>;

const requestErrors: Readonly<
  Record<
    Exclude<RequestLinkedInImportPortResult["outcome"], "created" | "replayed">,
    Extract<RequestLinkedInImportResult, { ok: false }>["error"]
  >
> = Object.freeze({
  actor_forbidden: Object.freeze({
    code: "linkedin_import_forbidden" as const,
    kind: "forbidden" as const,
  }),
  checklist_required: Object.freeze({
    code: "linkedin_import_checklist_required" as const,
    kind: "conflict" as const,
  }),
  conflict: Object.freeze({
    code: "linkedin_import_conflict" as const,
    kind: "conflict" as const,
  }),
  idempotency_conflict: Object.freeze({
    code: "linkedin_import_conflict" as const,
    kind: "conflict" as const,
  }),
  import_active: Object.freeze({
    code: "import_active" as const,
    kind: "conflict" as const,
  }),
  invalid_request: Object.freeze({
    code: "linkedin_import_invalid" as const,
    kind: "validation" as const,
  }),
  not_approved: Object.freeze({
    code: "linkedin_import_not_approved" as const,
    kind: "conflict" as const,
  }),
  role_brain_not_approved: Object.freeze({
    code: "linkedin_import_role_brain_not_approved" as const,
    kind: "conflict" as const,
  }),
  role_inactive: Object.freeze({
    code: "linkedin_import_role_inactive" as const,
    kind: "conflict" as const,
  }),
  role_locked: Object.freeze({
    code: "linkedin_import_role_locked" as const,
    kind: "conflict" as const,
  }),
  role_not_found: Object.freeze({
    code: "linkedin_import_role_not_found" as const,
    kind: "not_found" as const,
  }),
  thread_archived: Object.freeze({
    code: "linkedin_import_thread_archived" as const,
    kind: "conflict" as const,
  }),
  thread_not_found: Object.freeze({
    code: "linkedin_import_thread_not_found" as const,
    kind: "not_found" as const,
  }),
});

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const maximumPostgresBigint = BigInt("9223372036854775807");

/** A canonical import URL is exactly what the normalizer and the provider
 * adapter produce, so the database, the worker and the identity lookup can
 * never disagree about whose profile it names. */
export function isCanonicalLinkedInImportUrl(value: string): boolean {
  const normalized = normalizeSuppressionLinkedInUrl(value);
  return (
    normalized.ok && value === `https://www.${normalized.value.normalizedValue}`
  );
}

function validImportRequest(command: RequestLinkedInImportCommand): boolean {
  return (
    [
      command.actorAuthUserId,
      command.actorMemberId,
      command.correlationId,
      command.roleId,
      command.strategyId,
      command.versionId,
    ].every((value) => uuidPattern.test(value)) &&
    command.idempotencyKey.trim() !== "" &&
    command.idempotencyKey.length <= 200 &&
    command.versionLockVersion >= BigInt(0) &&
    command.versionLockVersion <= maximumPostgresBigint &&
    command.urls.length >= 1 &&
    command.urls.length <= linkedInImportMaximumRows &&
    new Set(command.urls).size === command.urls.length &&
    command.urls.every(isCanonicalLinkedInImportUrl)
  );
}

export type LinkedInImportRequestPort = Readonly<{
  requestLinkedInImport: (
    command: RequestLinkedInImportCommand,
  ) => Promise<RequestLinkedInImportPortResult>;
}>;

/** Writes durable intent only. The worker fetches profiles, never this use
 * case or its Server Action. */
export async function requestLinkedInImport(
  port: LinkedInImportRequestPort,
  command: RequestLinkedInImportCommand,
): Promise<RequestLinkedInImportResult> {
  if (!validImportRequest(command)) {
    return Object.freeze({
      error: requestErrors.invalid_request,
      ok: false,
    });
  }
  const result = await port.requestLinkedInImport(command);
  if (result.outcome === "created" || result.outcome === "replayed") {
    return Object.freeze({
      import: Object.freeze({
        companyId: result.companyId,
        importId: result.importId,
        jobId: result.jobId,
        outboxEventId: result.outboxEventId,
        roleId: result.roleId,
        runId: result.runId,
        runNumber: result.runNumber,
        wasReplayed: result.wasReplayed,
      }),
      ok: true,
    });
  }
  return Object.freeze({ error: requestErrors[result.outcome], ok: false });
}

// -----------------------------------------------------------------------
// Reading imports (web)
// -----------------------------------------------------------------------

export type LinkedInImportRowView = Readonly<{
  band: SourcingChecklistBand | null;
  candidacyId: string | null;
  /** The Candidacy's pipeline state, e.g. `surfaced` or `cpl_approved`. */
  candidacyState: string | null;
  eligibility: string | null;
  errorCode: LinkedInImportRowErrorCode | null;
  exclusionReason: string | null;
  fullName: string | null;
  headline: string | null;
  linkedinUrl: string;
  outcome: LinkedInImportRowOutcome;
  resultId: string | null;
  reviewDisposition: string | null;
  rowNumber: number;
}>;

export type LinkedInImportView = Readonly<{
  completedAt: string | null;
  createdAt: string;
  failedRowCount: number;
  /** The run's failure code, null unless it failed. Only the by-chat read
   * carries it; the Role-wide read leaves it null. A run that failed
   * `sourcing_scoring_incomplete` still holds readable candidates. */
  failureCode: string | null;
  importId: string;
  /** Null when the Member who ran the import has no display name. */
  importedByName: string | null;
  rowCount: number;
  rows: readonly LinkedInImportRowView[];
  runId: string;
  runNumber: number;
  runStatus: string;
  status: string;
  strategyId: string;
  succeededRowCount: number;
}>;

export type LinkedInImportStatusView = Readonly<{
  importId: string;
  rowCount: number;
  runId: string;
  runStatus: string;
  settledRowCount: number;
}>;

export type LoadLinkedInImportsPortResult =
  | Readonly<{
      imports: readonly LinkedInImportView[];
      outcome: "loaded";
    }>
  | Readonly<{ outcome: "actor_forbidden" | "role_not_found" }>;

export type LoadLinkedInImportsByThreadPortResult =
  | Readonly<{
      imports: readonly LinkedInImportView[];
      outcome: "loaded";
    }>
  | Readonly<{
      outcome: "actor_forbidden" | "role_not_found" | "thread_not_found";
    }>;

export type LoadLinkedInImportStatusPortResult =
  | Readonly<{
      active: LinkedInImportStatusView | null;
      outcome: "loaded";
    }>
  | Readonly<{ outcome: "actor_forbidden" | "role_not_found" }>;

export type LinkedInImportReadCommand = LinkedInImportActor &
  Readonly<{ roleId: string }>;

export type LinkedInImportsByThreadCommand = LinkedInImportReadCommand &
  Readonly<{ strategyId: string }>;

export type LinkedInImportReadPort = Readonly<{
  loadLinkedInImports: (
    command: LinkedInImportReadCommand,
  ) => Promise<LoadLinkedInImportsPortResult>;
  loadLinkedInImportsByThread: (
    command: LinkedInImportsByThreadCommand,
  ) => Promise<LoadLinkedInImportsByThreadPortResult>;
  loadLinkedInImportStatus: (
    command: LinkedInImportReadCommand,
  ) => Promise<LoadLinkedInImportStatusPortResult>;
}>;

export type LoadLinkedInImportsResult =
  | Readonly<{ imports: readonly LinkedInImportView[]; ok: true }>
  | Readonly<{
      error: Readonly<{ code: "forbidden" | "not_found" | "invalid_request" }>;
      ok: false;
    }>;

export async function loadLinkedInImports(
  port: LinkedInImportReadPort,
  command: LinkedInImportReadCommand,
): Promise<LoadLinkedInImportsResult> {
  if (
    !uuidPattern.test(command.actorAuthUserId) ||
    !uuidPattern.test(command.actorMemberId) ||
    !uuidPattern.test(command.roleId)
  ) {
    return Object.freeze({
      error: Object.freeze({ code: "invalid_request" as const }),
      ok: false,
    });
  }
  const result = await port.loadLinkedInImports(command);
  if (result.outcome === "loaded") {
    return Object.freeze({ imports: result.imports, ok: true });
  }
  return Object.freeze({
    error: Object.freeze({
      code:
        result.outcome === "actor_forbidden"
          ? ("forbidden" as const)
          : ("not_found" as const),
    }),
    ok: false,
  });
}

/** One chat's ten newest imports, each with its run's failure code. */
export async function loadLinkedInImportsByThread(
  port: LinkedInImportReadPort,
  command: LinkedInImportsByThreadCommand,
): Promise<LoadLinkedInImportsResult> {
  if (
    !uuidPattern.test(command.actorAuthUserId) ||
    !uuidPattern.test(command.actorMemberId) ||
    !uuidPattern.test(command.roleId) ||
    !uuidPattern.test(command.strategyId)
  ) {
    return Object.freeze({
      error: Object.freeze({ code: "invalid_request" as const }),
      ok: false,
    });
  }
  const result = await port.loadLinkedInImportsByThread(command);
  if (result.outcome === "loaded") {
    return Object.freeze({ imports: result.imports, ok: true });
  }
  return Object.freeze({
    error: Object.freeze({
      code:
        result.outcome === "actor_forbidden"
          ? ("forbidden" as const)
          : ("not_found" as const),
    }),
    ok: false,
  });
}

export type LoadLinkedInImportStatusResult =
  | Readonly<{ active: LinkedInImportStatusView | null; ok: true }>
  | Readonly<{
      error: Readonly<{ code: "forbidden" | "not_found" | "invalid_request" }>;
      ok: false;
    }>;

export async function loadLinkedInImportStatus(
  port: LinkedInImportReadPort,
  command: LinkedInImportReadCommand,
): Promise<LoadLinkedInImportStatusResult> {
  if (
    !uuidPattern.test(command.actorAuthUserId) ||
    !uuidPattern.test(command.actorMemberId) ||
    !uuidPattern.test(command.roleId)
  ) {
    return Object.freeze({
      error: Object.freeze({ code: "invalid_request" as const }),
      ok: false,
    });
  }
  const result = await port.loadLinkedInImportStatus(command);
  if (result.outcome === "loaded") {
    return Object.freeze({ active: result.active, ok: true });
  }
  return Object.freeze({
    error: Object.freeze({
      code:
        result.outcome === "actor_forbidden"
          ? ("forbidden" as const)
          : ("not_found" as const),
    }),
    ok: false,
  });
}

// -----------------------------------------------------------------------
// Settling one row (worker)
// -----------------------------------------------------------------------

export type ClaimLinkedInImportRowPortResult =
  | Readonly<{
      outcome:
        | "already_settled"
        | "ambiguous"
        | "duplicate"
        | "not_found"
        | "role_inactive"
        | "row_settled"
        | "suppressed";
    }>
  | Readonly<{
      claimToken: string;
      jobId: string;
      outcome: "stop";
      runId: string;
    }>
  | Readonly<{ nextEligibleAt: string; outcome: "waiting" }>
  | Readonly<{
      claimToken: string;
      companyId: string;
      importRowId: string;
      jobId: string;
      linkedinUrl: string;
      outcome: "row";
      /** The run's pinned compile date; null falls back to today. */
      poolAsOfDate: string | null;
      /** Credit-cap headroom, in milli-credits, before this row's fetch. */
      remainingCreditMilli: number;
      roleId: string;
      rowOrdinal: number;
      runId: string;
      specJson: unknown;
    }>;

export type SettleLinkedInImportRowCommand = Readonly<{
  claimToken: string;
  companyCreditsUsedMilli: number | null;
  creditsUsedMilli: number | null;
  errorCode: LinkedInImportRowFailureCode | null;
  importRowId: string;
  jobId: string;
  outcome: "ambiguous" | "failed" | "imported";
}>;

export type SettleLinkedInImportRowPortResult = Readonly<{
  outcome: "lease_expired" | "replayed" | "settled" | "stale";
}>;

export type CompleteLinkedInImportPortResult = Readonly<{
  netNewCount: number | null;
  outcome:
    | "completed"
    | "evaluating"
    | "lease_expired"
    | "replayed"
    | "role_inactive"
    | "rows_unsettled"
    | "stale";
  runId: string | null;
}>;

export type LinkedInImportRunPort = Readonly<{
  claimLinkedInImportRow: (
    jobId: string,
    rowOrdinal: number,
  ) => Promise<ClaimLinkedInImportRowPortResult>;
  completeLinkedInImport: (
    command: Readonly<{ claimToken: string; jobId: string }>,
  ) => Promise<CompleteLinkedInImportPortResult>;
  deadLetterLinkedInImport: (
    jobId: string,
    failureCode?: LinkedInImportDeadLetterCode,
  ) => Promise<
    | Readonly<{ outcome: "busy"; retryAt: string }>
    | Readonly<{ outcome: "dead_lettered" | "not_found" | "replayed" }>
  >;
  persistSourcingRunChunk: (
    command: Readonly<{
      claimToken: string;
      jobId: string;
      rows: readonly SourcingRunScoredRow[];
    }>,
  ) => Promise<PersistSourcingRunChunkPortResult>;
  settleLinkedInImportRow: (
    command: SettleLinkedInImportRowCommand,
  ) => Promise<SettleLinkedInImportRowPortResult>;
}>;

export type LinkedInImportDeadLetterCode =
  | "configuration_unavailable"
  | "provider_authentication_failed"
  | "provider_credits_exhausted"
  | "provider_invalid_request"
  | "provider_not_entitled"
  | "provider_rate_limited"
  | "provider_response_invalid"
  | "provider_timeout"
  | "provider_unavailable"
  | "role_inactive"
  | "sourcing_run_spec_invalid"
  | "sourcing_search_outcome_unknown"
  | "workflow_retries_exhausted";

export type RunLinkedInImportRowOutcome =
  | Readonly<{ outcome: "continue" }>
  | Readonly<{
      outcome: "completed";
      runId: string;
    }>
  | Readonly<{
      outcome:
        "already_settled" | "busy" | "failed" | "not_found" | "role_inactive";
    }>
  | Readonly<{ nextEligibleAt: string; outcome: "waiting" }>;

/**
 * The most one row's company-facts lookups may spend. The enrich call itself is
 * not capped by it; a row that needs more employers than this buys leaves the
 * rest unverified, which the evaluator reports honestly as unverified.
 */
export const linkedInImportCompanyFactsBudgetMilli = 20_000 as const;

/** The provider's deadline for one profile, inside the 180 s job lease. */
const enrichDeadlineMilliseconds = 30_000;
/** Company facts may take this long, from the row's claim. */
const companyFactsDeadlineMilliseconds = 120_000;

/**
 * An imported person is always reviewable. The checklist can still band a
 * profile Hidden -- two or more requirements failed -- and a search drops
 * those, but a Member who pasted the URL asked to see this person. The band
 * floors at Near miss; the evidence, including every failing requirement,
 * stays exactly as the evaluator wrote it, so the card never claims a fit the
 * checklist did not find.
 */
export function floorImportBand(
  band: SourcingChecklistBand,
): Exclude<SourcingChecklistBand, "hidden"> {
  return band === "hidden" ? "near_miss" : band;
}

function failureCodeForProviderError(
  errorCode: LinkedInProfileEnrichErrorCode,
): LinkedInImportRowFailureCode {
  switch (errorCode) {
    case "provider_not_configured":
      return "configuration_unavailable";
    case "provider_identity_ambiguous":
      return "profile_identity_ambiguous";
    case "provider_invalid_request":
    case "provider_authentication_failed":
    case "provider_credits_exhausted":
    case "provider_not_entitled":
    case "provider_rate_limited":
    case "provider_unavailable":
    case "provider_timeout":
      return errorCode;
    case "provider_response_malformed":
    case "provider_response_oversized":
    case "provider_response_over_cardinality":
      return "provider_response_invalid";
  }
}

/** The provider answers a numeric person id where a search answers a string;
 * identity is keyed on the string form, so both resolve to the same person. */
function withStringPersonId(personData: Record<string, unknown>): unknown {
  const id = personData.crustdata_person_id;
  return typeof id === "number" && Number.isSafeInteger(id)
    ? { ...personData, crustdata_person_id: String(id) }
    : personData;
}

async function settleFailed(
  port: LinkedInImportRunPort,
  claim: Extract<ClaimLinkedInImportRowPortResult, { outcome: "row" }>,
  errorCode: LinkedInImportRowFailureCode,
  creditsUsedMilli: number | null,
  companyCreditsUsedMilli: number | null = null,
): Promise<RunLinkedInImportRowOutcome> {
  const settled = await port.settleLinkedInImportRow({
    claimToken: claim.claimToken,
    companyCreditsUsedMilli,
    creditsUsedMilli,
    errorCode,
    importRowId: claim.importRowId,
    jobId: claim.jobId,
    outcome: "failed",
  });
  return settled.outcome === "settled" || settled.outcome === "replayed"
    ? Object.freeze({ outcome: "continue" as const })
    : Object.freeze({ outcome: "busy" as const });
}

/**
 * Claims one import row and settles it, or completes the import when the claim
 * is the stop past the last row. Every branch returns a closed status and
 * nothing here throws for an outcome the database already recorded; a throw
 * would only spend this step's retry budget on something already settled.
 */
export async function runLinkedInImportRow(
  port: LinkedInImportRunPort,
  enrich: LinkedInProfileEnrichPort,
  jobId: string,
  rowOrdinal: number,
  clock: RunSourcingRunClock,
  companyFacts?: SourcingRunScanCompanyFactsPorts,
): Promise<RunLinkedInImportRowOutcome> {
  const claim = await port.claimLinkedInImportRow(jobId, rowOrdinal);

  if (claim.outcome === "waiting") {
    return Object.freeze({
      nextEligibleAt: claim.nextEligibleAt,
      outcome: "waiting" as const,
    });
  }
  if (
    claim.outcome === "row_settled" ||
    claim.outcome === "duplicate" ||
    claim.outcome === "suppressed" ||
    claim.outcome === "ambiguous"
  ) {
    return Object.freeze({ outcome: "continue" as const });
  }
  if (claim.outcome === "stop") {
    const completed = await port.completeLinkedInImport({
      claimToken: claim.claimToken,
      jobId: claim.jobId,
    });
    if (completed.outcome === "role_inactive") {
      return Object.freeze({ outcome: "role_inactive" as const });
    }
    if (
      (completed.outcome === "completed" ||
        completed.outcome === "evaluating" ||
        completed.outcome === "replayed") &&
      completed.runId !== null
    ) {
      return Object.freeze({
        outcome: "completed" as const,
        runId: completed.runId,
      });
    }
    return Object.freeze({ outcome: "failed" as const });
  }
  if (claim.outcome !== "row") {
    return Object.freeze({ outcome: claim.outcome });
  }

  const parsedSpec = sourcingSearchSpecSchema.safeParse(claim.specJson);
  if (
    !parsedSpec.success ||
    !(
      isSourcingChecklistSpec(parsedSpec.data) ||
      isSourcingChecklistV2Spec(parsedSpec.data)
    )
  ) {
    // An import is requested only against an approved checklist, either
    // schema version; anything else reaching here is corrupted state, not a
    // normal outcome. Nothing was fetched, so nothing is spent.
    return settleFailed(port, claim, "sourcing_run_spec_invalid", null);
  }
  const spec: SourcingChecklistAnySpec = parsedSpec.data;

  const now = clock.now();
  const asOfDateUtc = claim.poolAsOfDate ?? now.toISOString().slice(0, 10);

  let outcome: LinkedInProfileEnrichOutcome;
  try {
    outcome = await enrich.enrich(
      { phase: "profile", profileUrl: claim.linkedinUrl },
      {
        correlationId: jobId,
        deadline: new Date(now.getTime() + enrichDeadlineMilliseconds),
      },
    );
  } catch {
    const settled = await port.settleLinkedInImportRow({
      claimToken: claim.claimToken,
      companyCreditsUsedMilli: null,
      creditsUsedMilli: null,
      errorCode: "sourcing_search_outcome_unknown",
      importRowId: claim.importRowId,
      jobId: claim.jobId,
      outcome: "ambiguous",
    });
    return settled.outcome === "settled" || settled.outcome === "replayed"
      ? Object.freeze({ outcome: "continue" as const })
      : Object.freeze({ outcome: "busy" as const });
  }

  if (outcome.outcome === "ambiguous") {
    const settled = await port.settleLinkedInImportRow({
      claimToken: claim.claimToken,
      companyCreditsUsedMilli: null,
      creditsUsedMilli: outcome.metadata.creditsUsedMilli,
      errorCode: "sourcing_search_outcome_unknown",
      importRowId: claim.importRowId,
      jobId: claim.jobId,
      outcome: "ambiguous",
    });
    return settled.outcome === "settled" || settled.outcome === "replayed"
      ? Object.freeze({ outcome: "continue" as const })
      : Object.freeze({ outcome: "busy" as const });
  }
  if (outcome.outcome === "failed") {
    return settleFailed(
      port,
      claim,
      failureCodeForProviderError(outcome.errorCode),
      outcome.metadata.creditsUsedMilli,
    );
  }
  if (outcome.value.matchStatus !== "matched") {
    return settleFailed(
      port,
      claim,
      outcome.value.matchStatus === "redacted"
        ? "profile_redacted"
        : "profile_not_found",
      outcome.metadata.creditsUsedMilli,
    );
  }

  const normalized = await normalizeSourcingSearchRow(
    withStringPersonId(outcome.value.personData),
    rowOrdinal,
  );
  if (!normalized.accepted) {
    return settleFailed(
      port,
      claim,
      "profile_invalid",
      outcome.metadata.creditsUsedMilli,
    );
  }
  // The provider matched the URL we sent. A profile that reports a different
  // canonical address is refused rather than stored under a URL the Member did
  // not enter; one that reports none is stored under the one we matched on.
  if (
    normalized.row.linkedinUrl !== null &&
    normalized.row.linkedinUrl !== claim.linkedinUrl
  ) {
    return settleFailed(
      port,
      claim,
      "profile_mismatch",
      outcome.metadata.creditsUsedMilli,
    );
  }
  const row = Object.freeze({
    ...normalized.row,
    linkedinUrl: claim.linkedinUrl,
  });

  const inputRows = [
    Object.freeze({ profileJson: row.profileJson, providerRank: rowOrdinal }),
  ];

  let companyFactsView: ReadonlyMap<string, CompanyFactsView> | undefined;
  let companyCreditsUsedMilli = 0;
  // A v2 spec's definition requirements read unverified: its company ids are
  // Exa's, which the Crust company-facts lookups cannot resolve, and the
  // import run carries no Exa budget. The evaluator reports that honestly.
  if (
    companyFacts !== undefined &&
    isSourcingChecklistSpec(spec) &&
    sourcingChecklistSpecNeedsCompanyFacts(spec)
  ) {
    const selection = selectRowsNeedingCompanyFacts(
      spec,
      inputRows,
      asOfDateUtc,
    );
    const companyIds = collectSnapshotCompanyIds(spec, selection, asOfDateUtc);
    const asOf: PartialCalendarDate = Object.freeze({
      precision: "day" as const,
      value: asOfDateUtc,
    });
    const ensured = await ensureCompanyFacts({
      budgetMilli: Math.min(
        claim.remainingCreditMilli,
        linkedInImportCompanyFactsBudgetMilli,
      ),
      claimToken: claim.claimToken,
      clock: companyFacts.clock,
      companyIds,
      deadline: new Date(now.getTime() + companyFactsDeadlineMilliseconds),
      historyReserveMilli: 0,
      jobId: claim.jobId,
      planHistory: (facts) =>
        planCompanyHistoryNeeds(spec, selection.decidingRows, facts, asOf),
      provider: companyFacts.provider,
      runId: claim.runId,
      store: {
        admit: (endpoint) =>
          companyFacts.store.admitCompanyFactFetch(
            claim.jobId,
            claim.claimToken,
            endpoint,
          ),
        loadCompanyFacts: companyFacts.store.loadCompanyFacts,
        recordHistory: companyFacts.store.recordHistory,
        recordSnapshots: companyFacts.store.recordSnapshots,
        reserveHistory: companyFacts.store.reserveHistory,
        reserveSnapshots: companyFacts.store.reserveSnapshots,
      },
    });
    companyFactsView = ensured.facts;
    companyCreditsUsedMilli = ensured.companyCreditsUsedMilli;
  }

  const [evaluated] = evaluateSourcingChecklist(spec, inputRows, {
    asOfDateUtc,
    provider: "import",
    ...(companyFactsView === undefined
      ? {}
      : { companyFacts: companyFactsView }),
  });
  if (evaluated === undefined) {
    throw new Error("LinkedIn import evaluator dropped its row.");
  }

  const scored: SourcingRunScoredRow = Object.freeze({
    ...row,
    band: floorImportBand(evaluated.band),
    checklistEvidence: evaluated.checklistEvidence,
    // Unique within the run; completion re-ranks the whole run.
    matchRank: rowOrdinal,
    matchScore: evaluated.matchScore,
    signalScores: evaluated.signalScores,
  });

  const persisted = await port.persistSourcingRunChunk({
    claimToken: claim.claimToken,
    jobId: claim.jobId,
    rows: [scored],
  });
  if (persisted.outcome !== "persisted") {
    // A stale or expired lease after the paid call: the row stays processing
    // and the next claim settles it from whatever reached the database.
    return Object.freeze({ outcome: "busy" as const });
  }

  const settled = await port.settleLinkedInImportRow({
    claimToken: claim.claimToken,
    companyCreditsUsedMilli:
      companyCreditsUsedMilli > 0 ? companyCreditsUsedMilli : null,
    creditsUsedMilli: outcome.metadata.creditsUsedMilli,
    errorCode: null,
    importRowId: claim.importRowId,
    jobId: claim.jobId,
    outcome: "imported",
  });
  return settled.outcome === "settled" || settled.outcome === "replayed"
    ? Object.freeze({ outcome: "continue" as const })
    : Object.freeze({ outcome: "busy" as const });
}
