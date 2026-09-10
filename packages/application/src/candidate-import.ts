import {
  candidateImportWorkspaceSchema,
  commitCandidateImportRequestSchema,
  loadCandidateImportsRequestSchema,
  repairCandidateImportRowRequestSchema,
  sourcingProfessionalProfileSnapshotSchema,
  type CandidateImportNormalizedRow,
  type CandidateImportWorkspace,
  type CommitCandidateImportRequest,
  type LoadCandidateImportsRequest,
  type RepairCandidateImportRowRequest,
  type SourcingProfessionalProfileSnapshot,
} from "@provena/contracts";
import { normalizeSuppressionLinkedInUrl } from "@provena/domain";

export type {
  CandidateImportNormalizedRow,
  CandidateImportWorkspace,
  SourcingProfessionalProfileSnapshot,
} from "@provena/contracts";

export type CandidateImportActor = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
}>;

export type CommitCandidateImportCommand = CandidateImportActor &
  CommitCandidateImportRequest;
export type LoadCandidateImportsCommand = CandidateImportActor &
  LoadCandidateImportsRequest;
export type RepairCandidateImportRowCommand = CandidateImportActor &
  RepairCandidateImportRowRequest;

export type CommitCandidateImportPortResult =
  | Readonly<{
      artifactId: string | null;
      importId: string;
      outcome: "created" | "replayed";
      outboxEventId: string;
      runId: string;
      schemaVersion: 1;
    }>
  | Readonly<{
      outcome:
        | "forbidden"
        | "idempotency_conflict"
        | "inactive"
        | "invalid_input"
        | "not_found"
        | "strategy_not_ready"
        | "unavailable";
      schemaVersion: 1;
    }>;

export type LoadCandidateImportsPortResult =
  | Readonly<{
      outcome: "ready";
      workspace: CandidateImportWorkspace;
    }>
  | Readonly<{ outcome: "forbidden" | "not_found" | "unavailable" }>;

export interface CandidateImportCommandStore {
  readonly commitCandidateImport: (
    command: CommitCandidateImportCommand,
  ) => Promise<CommitCandidateImportPortResult>;
}

export interface CandidateImportRepairStore {
  readonly repairCandidateImportRow: (
    command: RepairCandidateImportRowCommand,
  ) => Promise<RepairCandidateImportRowPortResult>;
}

export type RepairCandidateImportRowPortResult =
  | Readonly<{
      generation: number;
      importId: string;
      importRowId: string;
      outcome: "queued" | "replayed";
      revision: number;
      schemaVersion: 1;
    }>
  | Readonly<{
      outcome:
        | "conflict"
        | "forbidden"
        | "idempotency_conflict"
        | "inactive"
        | "invalid_input"
        | "not_found"
        | "retry_exhausted"
        | "unavailable";
      schemaVersion: 1;
    }>;

export interface CandidateImportReadStore {
  readonly loadCandidateImports: (
    command: LoadCandidateImportsCommand,
  ) => Promise<LoadCandidateImportsPortResult>;
}

export function parseCandidateImportWorkspace(
  value: unknown,
): CandidateImportWorkspace | null {
  const parsed = candidateImportWorkspaceSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export type CommitCandidateImportResult =
  | Extract<
      CommitCandidateImportPortResult,
      { outcome: "created" | "replayed" }
    >
  | Readonly<{
      outcome:
        "forbidden" | "not_found" | "validation" | "conflict" | "unavailable";
    }>;

const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

function actorIsValid(actor: CandidateImportActor): boolean {
  return uuid.test(actor.actorAuthUserId) && uuid.test(actor.actorMemberId);
}

export async function commitCandidateImport(
  store: CandidateImportCommandStore,
  command: CommitCandidateImportCommand,
): Promise<CommitCandidateImportResult> {
  const parsed = commitCandidateImportRequestSchema.safeParse({
    artifact: command.artifact,
    correlationId: command.correlationId,
    idempotencyKey: command.idempotencyKey,
    inputSha256: command.inputSha256,
    roleId: command.roleId,
    rows: command.rows,
    selectionSha256: command.selectionSha256,
    source: command.source,
  });
  if (!actorIsValid(command) || !parsed.success)
    return Object.freeze({ outcome: "validation" });
  try {
    const result = await store.commitCandidateImport(command);
    if (result.outcome === "created" || result.outcome === "replayed")
      return result;
    if (result.outcome === "forbidden")
      return Object.freeze({ outcome: "forbidden" });
    if (result.outcome === "not_found")
      return Object.freeze({ outcome: "not_found" });
    if (result.outcome === "invalid_input")
      return Object.freeze({ outcome: "validation" });
    if (
      result.outcome === "idempotency_conflict" ||
      result.outcome === "inactive" ||
      result.outcome === "strategy_not_ready"
    )
      return Object.freeze({ outcome: "conflict" });
    return Object.freeze({ outcome: "unavailable" });
  } catch {
    return Object.freeze({ outcome: "unavailable" });
  }
}

export async function loadCandidateImports(
  store: CandidateImportReadStore,
  command: LoadCandidateImportsCommand,
): Promise<LoadCandidateImportsPortResult> {
  if (
    !actorIsValid(command) ||
    !loadCandidateImportsRequestSchema.safeParse({ roleId: command.roleId })
      .success
  )
    return Object.freeze({ outcome: "unavailable" });
  try {
    const result = await store.loadCandidateImports(command);
    if (result.outcome !== "ready") return result;
    const parsed = parseCandidateImportWorkspace(result.workspace);
    return parsed !== null
      ? Object.freeze({ outcome: "ready", workspace: parsed })
      : Object.freeze({ outcome: "unavailable" });
  } catch {
    return Object.freeze({ outcome: "unavailable" });
  }
}

export async function repairCandidateImportRow(
  store: CandidateImportRepairStore,
  command: RepairCandidateImportRowCommand,
): Promise<RepairCandidateImportRowPortResult> {
  if (
    !actorIsValid(command) ||
    !repairCandidateImportRowRequestSchema.safeParse({
      correlationId: command.correlationId,
      expectedRevision: command.expectedRevision,
      idempotencyKey: command.idempotencyKey,
      importId: command.importId,
      importRowId: command.importRowId,
      normalized: command.normalized,
      reason: command.reason,
      roleId: command.roleId,
      ...(command.selection === undefined
        ? {}
        : { selection: command.selection }),
    }).success
  )
    return Object.freeze({ outcome: "invalid_input", schemaVersion: 1 });
  try {
    return await store.repairCandidateImportRow(command);
  } catch {
    return Object.freeze({ outcome: "unavailable", schemaVersion: 1 });
  }
}

type Availability = "absent" | "not_requested";
const unavailable = (sourceFieldId: string, availability: Availability) =>
  Object.freeze({ availability, sourceFieldId, truncation: null, value: null });
const present = <T>(sourceFieldId: string, value: T) =>
  Object.freeze({
    availability: "present" as const,
    sourceFieldId,
    truncation: null,
    value,
  });

/**
 * Build the deliberately sparse, visibly limited profile used only after a
 * real lookup returns not-found. A URL alone is never enough to synthesize a
 * person, and no supplied field is relabelled as provider evidence.
 */
export function buildSuppliedCandidateImportProfile(
  row: CandidateImportNormalizedRow,
): SourcingProfessionalProfileSnapshot | null {
  if (
    row.fullName === null ||
    row.company === null ||
    (row.title === null && row.profileText === null)
  )
    return null;
  const currentEmployment = [
    {
      ordinal: 0,
      scope: "current" as const,
      positionId: unavailable(
        "employment.current.0.position_id",
        "not_requested",
      ),
      companyProviderId: unavailable(
        "employment.current.0.company_provider_id",
        "not_requested",
      ),
      companyName: present("employment.current.0.company_name", row.company),
      companyProfessionalNetworkId: unavailable(
        "employment.current.0.company_professional_network_id",
        "not_requested",
      ),
      companyWebsite: unavailable(
        "employment.current.0.company_website",
        "not_requested",
      ),
      companyLogoUrl: unavailable(
        "employment.current.0.company_logo_url",
        "not_requested",
      ),
      title:
        row.title === null
          ? unavailable("employment.current.0.title", "absent")
          : present("employment.current.0.title", row.title),
      description: unavailable(
        "employment.current.0.description",
        "not_requested",
      ),
      startDate: unavailable(
        "employment.current.0.start_date",
        "not_requested",
      ),
      endDate: unavailable("employment.current.0.end_date", "not_requested"),
      isPrimary: present("employment.current.0.is_primary", true),
      industries: unavailable(
        "employment.current.0.industries",
        "not_requested",
      ),
      companyType: unavailable(
        "employment.current.0.company_type",
        "not_requested",
      ),
      companyHeadcount: unavailable(
        "employment.current.0.company_headcount",
        "not_requested",
      ),
    },
  ];
  const profile = {
    apiVersion: "2025-11-01" as const,
    certifications: unavailable(
      "basic_profile.certifications",
      "not_requested",
    ),
    collectionEvidence: {
      currentEmployment: {
        originalCount: 1,
        retainedCount: 1,
        truncated: false,
      },
      education: { originalCount: 0, retainedCount: 0, truncated: false },
      pastEmployment: { originalCount: 0, retainedCount: 0, truncated: false },
    },
    currentEmployment,
    education: [],
    evidenceScope: "import" as const,
    firstName: unavailable("basic_profile.first_name", "not_requested"),
    fullName: present("basic_profile.full_name", row.fullName),
    headline:
      row.title === null
        ? unavailable("basic_profile.headline", "absent")
        : present("basic_profile.headline", row.title),
    honors: unavailable("basic_profile.honors", "not_requested"),
    lastName: unavailable("basic_profile.last_name", "not_requested"),
    location: {
      city: unavailable("basic_profile.location_city", "not_requested"),
      country: unavailable("basic_profile.location_country", "not_requested"),
      raw:
        row.location === null
          ? unavailable("basic_profile.location_raw", "absent")
          : present("basic_profile.location_raw", row.location),
      region: unavailable("basic_profile.location_region", "not_requested"),
    },
    pastEmployment: [],
    photoUrl: unavailable("professional_network.photo_url", "not_requested"),
    professionalNetworkProfileUrl:
      row.linkedInUrl === null
        ? unavailable(
            "social_handles.professional_network_profile_url",
            "absent",
          )
        : present(
            "social_handles.professional_network_profile_url",
            `https://${row.linkedInUrl}`,
          ),
    profileSummary:
      row.profileText === null
        ? unavailable("basic_profile.profile_summary", "absent")
        : present("basic_profile.profile_summary", row.profileText),
    providerPersonId: unavailable(
      "basic_profile.provider_person_id",
      "not_requested",
    ),
    schemaVersion: 1 as const,
    skills: unavailable("basic_profile.skills", "not_requested"),
  };
  const parsed = sourcingProfessionalProfileSnapshotSchema.safeParse(profile);
  return parsed.success ? parsed.data : null;
}

export type CandidateImportLookupDecision =
  | Readonly<{
      outcome: "matched";
      profile: SourcingProfessionalProfileSnapshot;
    }>
  | Readonly<{
      outcome:
        | "ambiguous"
        | "identity_conflict"
        | "needs_information"
        | "not_found"
        | "provider_unavailable"
        | "redacted";
      profile?: SourcingProfessionalProfileSnapshot;
    }>;

export type CandidateImportLookupObservation =
  | Readonly<{
      candidates: readonly SourcingProfessionalProfileSnapshot[];
      cursorState: "more_available" | "provider_exhausted" | "unreported";
      outcome: "found";
      totalCount: number | null;
    }>
  | Readonly<{
      outcome: "failed";
    }>
  | Readonly<{
      outcome: "redacted";
    }>;

function comparable(value: string): string {
  return value.trim().replace(/\s+/gu, " ").toLocaleLowerCase("en-US");
}

/** Exact Search auto-selection: one complete match and exact supplied identity. */
export function decideCandidateImportLookup(
  row: CandidateImportNormalizedRow,
  observation: CandidateImportLookupObservation,
): CandidateImportLookupDecision {
  if (observation.outcome === "failed")
    return Object.freeze({ outcome: "provider_unavailable" });
  if (observation.outcome === "redacted")
    return Object.freeze({ outcome: "redacted" });
  if (
    observation.candidates.length === 0 &&
    observation.totalCount === 0 &&
    observation.cursorState === "provider_exhausted"
  ) {
    const fallback = buildSuppliedCandidateImportProfile(row);
    return fallback === null
      ? Object.freeze({
          outcome: row.linkedInUrl === null ? "not_found" : "needs_information",
        })
      : Object.freeze({ outcome: "not_found", profile: fallback });
  }
  if (
    observation.candidates.length !== 1 ||
    observation.totalCount !== 1 ||
    observation.cursorState !== "provider_exhausted"
  )
    return Object.freeze({ outcome: "ambiguous" });
  const [profile] = observation.candidates;
  if (profile === undefined) return Object.freeze({ outcome: "ambiguous" });
  const profileName = profile.fullName.value;
  if (row.linkedInUrl !== null) {
    const returnedUrl = normalizeSuppressionLinkedInUrl(
      profile.professionalNetworkProfileUrl.value,
    );
    if (
      !returnedUrl.ok ||
      returnedUrl.value.normalizedValue !== row.linkedInUrl
    )
      return Object.freeze({ outcome: "identity_conflict" });
  }
  if (
    row.fullName !== null &&
    (profileName === null ||
      comparable(profileName) !== comparable(row.fullName))
  )
    return Object.freeze({ outcome: "identity_conflict" });
  if (
    row.company !== null &&
    !profile.currentEmployment.some(
      (employment) =>
        employment.companyName.availability === "present" &&
        employment.companyName.value !== null &&
        comparable(employment.companyName.value) === comparable(row.company!),
    )
  )
    return Object.freeze({ outcome: "identity_conflict" });
  return Object.freeze({ outcome: "matched", profile });
}

export const candidateImportNameLookupLimit = 2 as const;
export const candidateImportNameLookupMaximumCreditsMilli = 60 as const;

export type CandidateImportLookupReceipt = Readonly<{
  sourceReceiptId?: string;
  attemptId?: string;
  claimToken?: string;
  retryAfterMs?: number | null;
  rateRemaining?: number | null;
  providerErrorCode?: string | null;
  providerOutcome?: "accepted" | "failed" | "ambiguous";
  creditsUsedMilli: number | null;
  cursorState: "more_available" | "provider_exhausted" | "unreported" | null;
  endpoint: "profile" | "search";
  evidence: unknown | null;
  evidenceChecksum: string | null;
  maximumCreditsMilli: number;
  providerDispatched: boolean;
  providerRequestId: string | null;
  requestCardinality: 1 | 2;
  requestHash: string;
  totalCount: number | null;
  usageOutcome: "known" | "not_dispatched" | "unknown";
}>;

export type CandidateImportLookupResult = Readonly<{
  observation: CandidateImportLookupObservation;
  receipt: CandidateImportLookupReceipt;
}>;

export interface CandidateImportLookupPort {
  readonly lookupExactNameAndCompany: (
    input: Readonly<{
      company: string;
      fullName: string;
      limit: 2;
      maximumCreditsMilli: 60;
    }>,
  ) => Promise<CandidateImportLookupResult>;
}

export const unavailableCandidateImportLookup: CandidateImportLookupPort =
  Object.freeze({
    async lookupExactNameAndCompany(
      input: Readonly<{
        company: string;
        fullName: string;
        limit: 2;
        maximumCreditsMilli: 60;
      }>,
    ) {
      const requestHash = await sha256(
        JSON.stringify({
          company: input.company,
          fullName: input.fullName,
          limit: input.limit,
          schemaVersion: 1,
        }),
      );
      return Object.freeze({
        observation: Object.freeze({ outcome: "failed" as const }),
        receipt: Object.freeze({
          creditsUsedMilli: null,
          cursorState: null,
          endpoint: "search" as const,
          evidence: null,
          evidenceChecksum: null,
          maximumCreditsMilli: input.maximumCreditsMilli,
          providerDispatched: false,
          providerRequestId: null,
          requestCardinality: input.limit,
          requestHash,
          totalCount: null,
          usageOutcome: "not_dispatched" as const,
        }),
      });
    },
  });

async function sha256(value: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

function blockedUrlReceipt(
  row: CandidateImportNormalizedRow,
): Promise<CandidateImportLookupReceipt> {
  return sha256(
    JSON.stringify({ linkedInUrl: row.linkedInUrl, schemaVersion: 1 }),
  ).then((requestHash) =>
    Object.freeze({
      creditsUsedMilli: null,
      cursorState: null,
      endpoint: "profile" as const,
      evidence: null,
      evidenceChecksum: null,
      maximumCreditsMilli: 0,
      providerDispatched: false,
      providerRequestId: null,
      requestCardinality: 1 as const,
      requestHash,
      totalCount: null,
      usageOutcome: "not_dispatched" as const,
    }),
  );
}

/** Resolve one pinned row. URL-only lookup remains a named zero-dispatch blocker. */
export async function resolveCandidateImportRow(
  provider: CandidateImportLookupPort,
  row: CandidateImportNormalizedRow,
): Promise<
  Readonly<{
    errorCode: string | null;
    profile: SourcingProfessionalProfileSnapshot | null;
    profileChecksum: string | null;
    receipt: CandidateImportLookupReceipt;
    resolution: CandidateImportLookupDecision["outcome"];
  }>
> {
  if (row.fullName === null || row.company === null) {
    const receipt = await blockedUrlReceipt(row);
    return Object.freeze({
      errorCode: "url_lookup_release_blocked",
      profile: null,
      profileChecksum: null,
      receipt,
      resolution: "needs_information" as const,
    });
  }
  let result: CandidateImportLookupResult;
  try {
    result = await provider.lookupExactNameAndCompany({
      company: row.company,
      fullName: row.fullName,
      limit: candidateImportNameLookupLimit,
      maximumCreditsMilli: candidateImportNameLookupMaximumCreditsMilli,
    });
  } catch {
    const unavailable =
      await unavailableCandidateImportLookup.lookupExactNameAndCompany({
        company: row.company,
        fullName: row.fullName,
        limit: candidateImportNameLookupLimit,
        maximumCreditsMilli: candidateImportNameLookupMaximumCreditsMilli,
      });
    result = {
      ...unavailable,
      receipt: {
        ...unavailable.receipt,
        providerDispatched: true,
        usageOutcome: "unknown",
      },
    };
  }
  const decision = decideCandidateImportLookup(row, result.observation);
  const profile = decision.profile ?? null;
  return Object.freeze({
    errorCode:
      decision.outcome === "matched" || decision.outcome === "not_found"
        ? null
        : decision.outcome,
    profile,
    profileChecksum:
      profile === null ? null : await sha256(JSON.stringify(profile)),
    receipt: result.receipt,
    resolution: decision.outcome,
  });
}

/** The stored selected profile crosses a protected read, never a browser payload. */
export function parseCandidateImportSelectedProfile(
  value: unknown,
): SourcingProfessionalProfileSnapshot | null {
  const parsed = sourcingProfessionalProfileSnapshotSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}
