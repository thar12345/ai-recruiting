import {
  DiagnosedReadError,
  reportReadDiagnostic,
  type ReadDiagnosticReporter,
} from "@provena/application";
import {
  sourcingRunHistorySchema,
  sourcingRunResultsPageSchema,
  sourcingStoredProfessionalProfileSnapshotSchema,
  type ConfirmRecentContactOverrideCommand,
  type ConfirmRecentContactOverridePortResult,
  type LoadSourcingRunHistoryCommand,
  type LoadSourcingRunHistoryPortResult,
  type LoadSourcingRunResultsPageCommand,
  type LoadSourcingRunResultsPagePortResult,
  type LoadSourcingSurfaceSnapshotCommand,
  type LoadSourcingSurfaceSnapshotPortResult,
  type SourcingRunResultProfile,
  type SourcingStoredProfessionalProfileSnapshot,
  type SourcingRunResultsPage,
  type SourcingSurfaceResult,
  type SourcingSurfaceSnapshot,
  type SourcingSurfaceStore,
  type SurfaceSourcingRunResultsCommand,
  type SurfaceSourcingRunResultsPortResult,
} from "@provena/application";

export type SourcingSurfaceQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

export type SourcingSurfaceRepository = SourcingSurfaceStore;

type ErrorFactory = (...schemaPaths: readonly string[]) => Error;
type JsonRecord = Record<string, unknown>;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const checksumPattern = /^[0-9a-f]{64}$/u;
const controlPattern = /[\p{Cc}\p{Cs}]/u;
const timestampPattern =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/u;

function record(value: unknown): JsonRecord | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as JsonRecord)
    : null;
}

function exactKeys(value: JsonRecord, expected: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  return (
    actual.length === expected.length &&
    [...expected]
      .sort()
      .every((expectedKey, index) => expectedKey === actual[index])
  );
}

function uuid(value: unknown): string | null {
  return typeof value === "string" && uuidPattern.test(value)
    ? value.toLowerCase()
    : null;
}

function nullableUuid(value: unknown): string | null | undefined {
  return value === null ? null : (uuid(value) ?? undefined);
}

function integer(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : null;
}

function timestamp(value: unknown): string | null {
  return typeof value === "string" &&
    timestampPattern.test(value) &&
    Number.isFinite(Date.parse(value))
    ? value
    : null;
}

function text(value: unknown, maximum: number): string | null {
  return typeof value === "string" &&
    value.length >= 1 &&
    value.length <= maximum &&
    value === value.trim().normalize("NFC") &&
    !controlPattern.test(value)
    ? value
    : null;
}

function nullableText(
  value: unknown,
  maximum: number,
): string | null | undefined {
  return value === null ? null : (text(value, maximum) ?? undefined);
}

function singleResult(rows: unknown, createError: ErrorFactory): JsonRecord {
  if (!Array.isArray(rows) || rows.length !== 1) throw createError();
  const row = record(rows[0]);
  if (row === null || !exactKeys(row, ["result"])) throw createError();
  const value = record(row.result);
  if (value === null || value.schemaVersion !== 1) throw createError();
  return value;
}

function profileTextFact(
  fact: Readonly<{
    availability: SourcingRunResultProfile["profileSummary"]["availability"];
    sourceFieldId: string;
    value: string | null;
  }>,
): SourcingRunResultProfile["profileSummary"] {
  return Object.freeze({
    availability: fact.availability,
    fieldId: fact.sourceFieldId,
    value: fact.value,
  });
}

function profileDateFact(
  fact: Readonly<{
    availability: SourcingRunResultProfile["profileSummary"]["availability"];
    sourceFieldId: string;
    value: Readonly<{ value: string }> | null;
  }>,
): SourcingRunResultProfile["profileSummary"] {
  return Object.freeze({
    availability: fact.availability,
    fieldId: fact.sourceFieldId,
    value: fact.value?.value ?? null,
  });
}

function projectProfile(
  snapshot: SourcingStoredProfessionalProfileSnapshot,
): SourcingRunResultProfile {
  const employment = (
    rows: readonly Readonly<
      Pick<
        SourcingStoredProfessionalProfileSnapshot["currentEmployment"][number],
        | "companyName"
        | "description"
        | "endDate"
        | "ordinal"
        | "scope"
        | "startDate"
        | "title"
      >
    >[],
  ) =>
    rows.map((row) =>
      Object.freeze({
        companyName: profileTextFact(row.companyName),
        description: profileTextFact(row.description),
        endDate: profileDateFact(row.endDate),
        ordinal: row.ordinal,
        scope: row.scope,
        startDate: profileDateFact(row.startDate),
        title: profileTextFact(row.title),
      }),
    );
  return Object.freeze({
    collections: Object.freeze({
      currentEmploymentTruncated:
        snapshot.collectionEvidence.currentEmployment.truncated,
      educationTruncated: snapshot.collectionEvidence.education.truncated,
      pastEmploymentTruncated:
        snapshot.collectionEvidence.pastEmployment.truncated,
    }),
    currentEmployment: employment(snapshot.currentEmployment),
    education: snapshot.education.map((row) =>
      Object.freeze({
        degree: profileTextFact(row.degree),
        description: profileTextFact(row.description),
        endDate: profileDateFact(row.endDate),
        fieldOfStudy: profileTextFact(row.fieldOfStudy),
        ordinal: row.ordinal,
        school: profileTextFact(row.school),
        startDate: profileDateFact(row.startDate),
      }),
    ),
    pastEmployment: employment(snapshot.pastEmployment),
    photoState:
      snapshot.photoUrl.availability === "present" &&
      snapshot.photoUrl.value !== null
        ? "available"
        : "unavailable",
    profileSummary: profileTextFact(snapshot.profileSummary),
  });
}

function projectEnrichedProfile(
  snapshot: SourcingStoredProfessionalProfileSnapshot,
) {
  const devPlatform =
    snapshot.schemaVersion === 2 ? snapshot.devPlatform : undefined;
  const skills = snapshot.skills;
  return Object.freeze({
    ...projectProfile(snapshot),
    devPlatform:
      devPlatform === undefined
        ? null
        : devPlatform.availability === "present" && devPlatform.value !== null
          ? Object.freeze({
              availability: "present" as const,
              lastPushedOn: devPlatform.value.lastPushedOn,
              maximumRepositoryStars: devPlatform.value.maximumRepositoryStars,
              primaryLanguages: devPlatform.value.primaryLanguages,
              repositoryCount: devPlatform.value.repositoryCount,
              totalStars: devPlatform.value.totalStars,
            })
          : Object.freeze({
              availability: "absent" as const,
              lastPushedOn: null,
              maximumRepositoryStars: null,
              primaryLanguages: [],
              repositoryCount: null,
              totalStars: null,
            }),
    skills: Object.freeze({
      availability: skills.availability,
      fieldId: skills.sourceFieldId,
      values:
        skills.availability === "present" && Array.isArray(skills.value)
          ? skills.value
          : [],
    }),
  });
}

/**
 * The database returns the stored profile-enrich snapshot; only its display
 * projection crosses into the page contract.
 */
function projectEnrichment(value: unknown, createError: ErrorFactory): unknown {
  const enrichment = record(value);
  if (enrichment === null) return value;
  if (!Object.hasOwn(enrichment, "enrichedProfileSnapshot"))
    throw createError();
  const { enrichedProfileSnapshot, ...rest } = enrichment;
  if (enrichedProfileSnapshot === null)
    return Object.freeze({ ...rest, enrichedProfile: null });
  const parsed = sourcingStoredProfessionalProfileSnapshotSchema.safeParse(
    enrichedProfileSnapshot,
  );
  if (!parsed.success || parsed.data.evidenceScope !== "profile_enrich")
    throw createError();
  return Object.freeze({
    ...rest,
    enrichedProfile: projectEnrichedProfile(parsed.data),
  });
}

function mapHistory(
  value: JsonRecord,
  command: LoadSourcingRunHistoryCommand,
  createError: ErrorFactory,
): LoadSourcingRunHistoryPortResult {
  if (value.outcome === "forbidden" || value.outcome === "not_found") {
    if (!exactKeys(value, ["outcome", "schemaVersion"])) throw createError();
    return Object.freeze({ outcome: value.outcome, schemaVersion: 1 as const });
  }
  if (
    value.outcome !== "ready" ||
    !exactKeys(value, ["history", "outcome", "schemaVersion"])
  )
    throw createError();
  const history = sourcingRunHistorySchema.safeParse(value.history);
  if (!history.success || history.data.roleId !== command.roleId)
    throw createError();
  return Object.freeze({
    history: history.data,
    outcome: "ready" as const,
    schemaVersion: 1 as const,
  });
}

function mapResultsPage(
  value: JsonRecord,
  command: LoadSourcingRunResultsPageCommand,
  createError: ErrorFactory,
): LoadSourcingRunResultsPagePortResult {
  if (
    value.outcome === "forbidden" ||
    value.outcome === "no_runs" ||
    value.outcome === "not_found"
  ) {
    if (!exactKeys(value, ["outcome", "schemaVersion"])) throw createError();
    return Object.freeze({ outcome: value.outcome, schemaVersion: 1 as const });
  }
  if (
    value.outcome !== "ready" ||
    !exactKeys(value, ["outcome", "page", "schemaVersion"])
  )
    throw createError();
  const rawPage = record(value.page);
  if (rawPage === null || !Array.isArray(rawPage.rows)) throw createError();
  const rows = rawPage.rows.map((rawRow) => {
    const row = record(rawRow);
    if (row === null || row.kind !== "candidate") return rawRow;
    const parsedProfile =
      sourcingStoredProfessionalProfileSnapshotSchema.safeParse(
        row.profileSnapshot,
      );
    if (!parsedProfile.success) throw createError("rows", "profileSnapshot");
    const candidate = { ...row };
    delete candidate.profileSnapshot;
    return Object.freeze({
      ...candidate,
      enrichment: projectEnrichment(row.enrichment, createError),
      profile: projectProfile(parsedProfile.data),
    });
  });
  const page = sourcingRunResultsPageSchema.safeParse({ ...rawPage, rows });
  if (
    !page.success ||
    page.data.role.id !== command.roleId ||
    page.data.page.number !== command.page ||
    (command.runId !== null && page.data.run.id !== command.runId)
  )
    throw createError();
  return Object.freeze({
    outcome: "ready" as const,
    page: page.data as SourcingRunResultsPage,
    schemaVersion: 1 as const,
  });
}

function parseRecentContact(
  value: unknown,
  createError: ErrorFactory,
): SourcingSurfaceResult["recentContact"] {
  if (value === null) return null;
  const contact = record(value);
  if (
    contact === null ||
    !exactKeys(contact, [
      "channel",
      "checkedAt",
      "contactSafetyCheckId",
      "expectedStateToken",
      "messageId",
      "otherRoleId",
      "sentAt",
      "windowDays",
    ])
  )
    throw createError();
  const contactSafetyCheckId = uuid(contact.contactSafetyCheckId);
  const messageId = uuid(contact.messageId);
  const otherRoleId = uuid(contact.otherRoleId);
  const sentAt = timestamp(contact.sentAt);
  const checkedAt = timestamp(contact.checkedAt);
  if (
    contactSafetyCheckId === null ||
    messageId === null ||
    otherRoleId === null ||
    sentAt === null ||
    checkedAt === null ||
    (contact.channel !== "email" && contact.channel !== "linkedin") ||
    contact.windowDays !== 90 ||
    typeof contact.expectedStateToken !== "string" ||
    !checksumPattern.test(contact.expectedStateToken)
  )
    throw createError();
  return Object.freeze({
    channel: contact.channel,
    checkedAt,
    contactSafetyCheckId,
    expectedStateToken: contact.expectedStateToken,
    messageId,
    otherRoleId,
    sentAt,
    windowDays: 90 as const,
  });
}

function parseIdentityConflict(
  value: unknown,
  createError: ErrorFactory,
): SourcingSurfaceSnapshot["identityConflicts"][number] {
  const conflict = record(value);
  if (
    conflict === null ||
    !exactKeys(conflict, ["displayName", "id", "providerOrdinal"])
  )
    throw createError();
  const id = uuid(conflict.id);
  const displayName = nullableText(conflict.displayName, 500);
  const providerOrdinal = integer(conflict.providerOrdinal);
  if (
    id === null ||
    displayName === undefined ||
    providerOrdinal === null ||
    providerOrdinal > 499
  )
    throw createError();
  return Object.freeze({ displayName, id, providerOrdinal });
}

function parseSurfaceResult(
  value: unknown,
  roleId: string,
  createError: ErrorFactory,
): SourcingSurfaceResult {
  const item = record(value);
  if (
    item === null ||
    !exactKeys(item, [
      "candidacyId",
      "currentReviewability",
      "currentSuppression",
      "display",
      "eligibility",
      "evaluationWorkItemId",
      "exclusionReason",
      "id",
      "personId",
      "profileSnapshotId",
      "providerRank",
      "recentContact",
      "reviewDisposition",
    ])
  )
    throw createError();
  const id = uuid(item.id);
  const personId = uuid(item.personId);
  const profileSnapshotId = uuid(item.profileSnapshotId);
  const candidacyId = nullableUuid(item.candidacyId);
  const evaluationWorkItemId = nullableUuid(item.evaluationWorkItemId);
  const providerRank =
    item.providerRank === null
      ? null
      : (integer(item.providerRank) ?? undefined);
  const display = record(item.display);
  if (
    id === null ||
    personId === null ||
    profileSnapshotId === null ||
    candidacyId === undefined ||
    evaluationWorkItemId === undefined ||
    providerRank === undefined ||
    (providerRank !== null && (providerRank < 1 || providerRank > 500)) ||
    display === null ||
    !exactKeys(display, [
      "currentCompanyName",
      "currentTitle",
      "fullName",
      "headline",
      "location",
    ])
  )
    throw createError();
  const fullName = text(display.fullName, 500);
  const currentCompanyName = nullableText(display.currentCompanyName, 500);
  const currentTitle = nullableText(display.currentTitle, 500);
  const headline = nullableText(display.headline, 1_000);
  const location = nullableText(display.location, 500);
  if (
    fullName === null ||
    currentCompanyName === undefined ||
    currentTitle === undefined ||
    headline === undefined ||
    location === undefined
  )
    throw createError();

  const eligibility = item.eligibility;
  const exclusionReason = item.exclusionReason;
  const reviewDisposition = item.reviewDisposition;
  const currentReviewability = item.currentReviewability;
  if (
    ![
      "eligible",
      "suppressed",
      "recent_contact",
      "duplicate",
      "error",
    ].includes(String(eligibility)) ||
    ![
      "company_suppressed",
      "recent_contact_other_role",
      "existing_candidacy",
      "identity_conflict",
      null,
    ].includes(exclusionReason as string | null) ||
    !["pending", "approved", "rejected", "skipped", "not_reviewable"].includes(
      String(reviewDisposition),
    ) ||
    !["reviewable", "suppressed", "not_reviewable"].includes(
      String(currentReviewability),
    )
  )
    throw createError();

  const currentSuppressionRecord = record(item.currentSuppression);
  const currentSuppression =
    item.currentSuppression === null
      ? null
      : currentSuppressionRecord !== null &&
          exactKeys(currentSuppressionRecord, ["suppressionId"]) &&
          uuid(currentSuppressionRecord.suppressionId) !== null
        ? Object.freeze({
            suppressionId: uuid(
              currentSuppressionRecord.suppressionId,
            ) as string,
          })
        : undefined;
  if (currentSuppression === undefined) throw createError();
  const recentContact = parseRecentContact(item.recentContact, createError);
  if (recentContact !== null && recentContact.otherRoleId === roleId)
    throw createError();

  const eligible = eligibility === "eligible";
  const expectedReason = {
    duplicate: "existing_candidacy",
    error: "identity_conflict",
    recent_contact: "recent_contact_other_role",
    suppressed: "company_suppressed",
  } as const;
  if (
    eligible !== (candidacyId !== null) ||
    eligible !== (evaluationWorkItemId !== null) ||
    eligible !== (exclusionReason === null) ||
    eligible !== (reviewDisposition !== "not_reviewable") ||
    (!eligible &&
      exclusionReason !==
        expectedReason[eligibility as keyof typeof expectedReason]) ||
    (eligibility === "recent_contact" && recentContact === null) ||
    (currentReviewability === "suppressed") !== (currentSuppression !== null) ||
    (currentReviewability === "reviewable" && !eligible)
  )
    throw createError();

  return Object.freeze({
    candidacyId,
    currentReviewability:
      currentReviewability as SourcingSurfaceResult["currentReviewability"],
    currentSuppression,
    display: Object.freeze({
      currentCompanyName,
      currentTitle,
      fullName,
      headline,
      location,
    }),
    eligibility: eligibility as SourcingSurfaceResult["eligibility"],
    evaluationWorkItemId,
    exclusionReason:
      exclusionReason as SourcingSurfaceResult["exclusionReason"],
    id,
    personId,
    profileSnapshotId,
    providerRank,
    recentContact,
    reviewDisposition:
      reviewDisposition as SourcingSurfaceResult["reviewDisposition"],
  });
}

function mapSnapshot(
  value: JsonRecord,
  command: LoadSourcingSurfaceSnapshotCommand,
  createError: ErrorFactory,
): LoadSourcingSurfaceSnapshotPortResult {
  if (value.outcome === "forbidden" || value.outcome === "not_found") {
    if (!exactKeys(value, ["outcome", "schemaVersion"])) throw createError();
    return Object.freeze({ outcome: value.outcome, schemaVersion: 1 as const });
  }
  if (
    value.outcome !== "ready" ||
    !exactKeys(value, [
      "companyId",
      "identityConflicts",
      "outcome",
      "results",
      "roleId",
      "run",
      "schemaVersion",
    ])
  )
    throw createError();
  const companyId = uuid(value.companyId);
  const roleId = uuid(value.roleId);
  const run = record(value.run);
  if (
    companyId === null ||
    roleId !== command.roleId.toLowerCase() ||
    run === null ||
    !exactKeys(run, ["id", "isLatest", "runNumber", "source", "status"]) ||
    uuid(run.id) !== command.runId.toLowerCase() ||
    typeof run.isLatest !== "boolean" ||
    integer(run.runNumber) === null ||
    (integer(run.runNumber) as number) < 1 ||
    !["crust_search", "candidate_csv", "linkedin_url_import"].includes(
      String(run.source),
    ) ||
    ![
      "queued",
      "running",
      "evaluating",
      "partially_completed",
      "completed",
      "failed",
      "cancelled",
    ].includes(String(run.status)) ||
    !Array.isArray(value.results) ||
    value.results.length > 500 ||
    !Array.isArray(value.identityConflicts) ||
    value.identityConflicts.length > 500 ||
    value.identityConflicts.length + value.results.length > 500
  )
    throw createError();
  const identityConflicts = value.identityConflicts.map((item) =>
    parseIdentityConflict(item, createError),
  );
  const results = value.results.map((item) =>
    parseSurfaceResult(item, roleId, createError),
  );
  if (
    new Set(identityConflicts.map((item) => item.id)).size !==
    identityConflicts.length
  )
    throw createError();
  if (new Set(results.map((item) => item.id)).size !== results.length)
    throw createError();
  const snapshot: SourcingSurfaceSnapshot = Object.freeze({
    companyId,
    identityConflicts,
    results,
    roleId,
    run: Object.freeze({
      id: command.runId.toLowerCase(),
      isLatest: run.isLatest,
      runNumber: integer(run.runNumber) as number,
      source: run.source as SourcingSurfaceSnapshot["run"]["source"],
      status: run.status as SourcingSurfaceSnapshot["run"]["status"],
    }),
    schemaVersion: 1,
  });
  return Object.freeze({ outcome: "ready", schemaVersion: 1, snapshot });
}

function mapSurfaceProgress(
  value: JsonRecord,
  command: SurfaceSourcingRunResultsCommand,
  createError: ErrorFactory,
): SurfaceSourcingRunResultsPortResult {
  if (
    ["inactive", "not_found", "stale", "unavailable"].includes(
      String(value.outcome),
    )
  ) {
    if (!exactKeys(value, ["outcome", "schemaVersion"])) throw createError();
    return Object.freeze({
      outcome: value.outcome as
        "inactive" | "not_found" | "stale" | "unavailable",
      schemaVersion: 1 as const,
    });
  }
  if (
    (value.outcome !== "advanced" && value.outcome !== "completed") ||
    !exactKeys(value, [
      "advancedCount",
      "eligibleCount",
      "evaluationWorkCount",
      "excludedCount",
      "outcome",
      "remainingCount",
      "schemaVersion",
      "sourcingRunId",
    ])
  )
    throw createError();
  const advancedCount = integer(value.advancedCount);
  const eligibleCount = integer(value.eligibleCount);
  const evaluationWorkCount = integer(value.evaluationWorkCount);
  const excludedCount = integer(value.excludedCount);
  const remainingCount = integer(value.remainingCount);
  const sourcingRunId = uuid(value.sourcingRunId);
  if (
    advancedCount === null ||
    eligibleCount === null ||
    evaluationWorkCount === null ||
    excludedCount === null ||
    remainingCount === null ||
    sourcingRunId !== command.sourcingRunId.toLowerCase() ||
    advancedCount > command.maximumRows ||
    eligibleCount > 500 ||
    excludedCount > 500 ||
    remainingCount > 500 ||
    eligibleCount + excludedCount < advancedCount ||
    eligibleCount + excludedCount > 500 ||
    evaluationWorkCount !== eligibleCount ||
    (value.outcome === "advanced" && remainingCount < 1) ||
    (value.outcome === "completed" && remainingCount !== 0)
  )
    throw createError();
  return Object.freeze({
    advancedCount,
    eligibleCount,
    evaluationWorkCount,
    excludedCount,
    outcome: value.outcome,
    remainingCount,
    schemaVersion: 1 as const,
    sourcingRunId,
  });
}

const confirmFailureOutcomes = Object.freeze([
  "active_run_exists",
  "actor_forbidden",
  "budget_unavailable",
  "check_unavailable",
  "idempotency_conflict",
  "inactive",
  "invalid_request",
  "not_found",
  "not_latest",
  "stale",
  "suppressed",
] as const);

function mapConfirmation(
  value: JsonRecord,
  command: ConfirmRecentContactOverrideCommand,
  createError: ErrorFactory,
): ConfirmRecentContactOverridePortResult {
  if (
    confirmFailureOutcomes.includes(
      value.outcome as (typeof confirmFailureOutcomes)[number],
    )
  ) {
    if (!exactKeys(value, ["outcome", "schemaVersion"])) throw createError();
    return Object.freeze({
      outcome: value.outcome as (typeof confirmFailureOutcomes)[number],
      schemaVersion: 1 as const,
    });
  }
  if (
    (value.outcome !== "confirmed" && value.outcome !== "replayed") ||
    !exactKeys(value, [
      "candidacyId",
      "companyId",
      "contactSafetyCheckId",
      "continued",
      "evaluationWorkItemId",
      "outcome",
      "personId",
      "resultId",
      "roleId",
      "schemaVersion",
      "sourcingRunId",
      "stateEventId",
    ])
  )
    throw createError();
  const candidacyId = uuid(value.candidacyId);
  const companyId = uuid(value.companyId);
  const contactSafetyCheckId = uuid(value.contactSafetyCheckId);
  const evaluationWorkItemId = uuid(value.evaluationWorkItemId);
  const personId = uuid(value.personId);
  const resultId = uuid(value.resultId);
  const roleId = uuid(value.roleId);
  const sourcingRunId = uuid(value.sourcingRunId);
  const stateEventId = uuid(value.stateEventId);
  if (
    candidacyId === null ||
    companyId !== command.companyId.toLowerCase() ||
    contactSafetyCheckId === null ||
    evaluationWorkItemId === null ||
    personId !== command.personId.toLowerCase() ||
    resultId !== command.resultId.toLowerCase() ||
    roleId !== command.roleId.toLowerCase() ||
    sourcingRunId !== command.runId.toLowerCase() ||
    stateEventId === null ||
    typeof value.continued !== "boolean"
  )
    throw createError();
  return Object.freeze({
    outcome: value.outcome,
    override: Object.freeze({
      candidacyId,
      companyId,
      contactSafetyCheckId,
      continued: value.continued,
      evaluationWorkItemId,
      personId,
      resultId,
      roleId,
      sourcingRunId,
      stateEventId,
    }),
    schemaVersion: 1 as const,
  });
}

export function createSourcingSurfaceRepository(
  execute: SourcingSurfaceQueryExecutor,
  createError: ErrorFactory = () =>
    new Error("Invalid Sourcing Surface database result."),
  diagnostics?: ReadDiagnosticReporter,
): SourcingSurfaceRepository {
  return Object.freeze({
    async confirmRecentContactOverride(
      command: ConfirmRecentContactOverrideCommand,
    ) {
      const value = singleResult(
        await execute`select private.confirm_recent_contact_override(
          ${command.actorMemberId}::uuid, ${command.actorAuthUserId}::uuid,
          ${command.roleId}::uuid, ${command.companyId}::uuid,
          ${command.runId}::uuid, ${command.resultId}::uuid,
          ${command.personId}::uuid, ${command.contactSafetyCheckId}::uuid,
          ${command.recentMessageId}::uuid, ${command.expectedStateToken}::text,
          ${command.reason}::text, ${command.idempotencyKey}::uuid,
          ${command.correlationId}::uuid
        ) as result`,
        createError,
      );
      return mapConfirmation(value, command, createError);
    },

    async loadSourcingSurfaceSnapshot(
      command: LoadSourcingSurfaceSnapshotCommand,
    ) {
      const value = singleResult(
        await execute`select private.load_sourcing_surface_snapshot(
          ${command.actorMemberId}::uuid, ${command.actorAuthUserId}::uuid,
          ${command.roleId}::uuid, ${command.runId}::uuid
        ) as result`,
        createError,
      );
      return mapSnapshot(value, command, createError);
    },

    async loadSourcingRunHistory(command: LoadSourcingRunHistoryCommand) {
      const value = singleResult(
        await execute`select private.load_sourcing_run_history(
          ${command.actorMemberId}::uuid, ${command.actorAuthUserId}::uuid,
          ${command.roleId}::uuid
        ) as result`,
        createError,
      );
      return mapHistory(value, command, createError);
    },

    async loadSourcingRunResultsPage(
      command: LoadSourcingRunResultsPageCommand,
    ) {
      const raw = await execute`select private.load_sourcing_run_results_page(
          ${command.actorMemberId}::uuid, ${command.actorAuthUserId}::uuid,
          ${command.roleId}::uuid, ${command.runId}::uuid,
          ${command.page}::integer, ${command.sort}::text
        ) as result`;
      const startedAt = performance.now();
      const mappingError = (...schemaPaths: readonly string[]) => {
        const diagnostic = {
          operation: "load_sourcing_run_results_page",
          stage: "mapping" as const,
          elapsedMs: performance.now() - startedAt,
          outcome: "failure" as const,
          category: "schema_validation" as const,
          schemaPaths,
        };
        reportReadDiagnostic(diagnostics, diagnostic);
        return diagnostics === undefined
          ? createError()
          : new DiagnosedReadError(diagnostic);
      };
      const result = mapResultsPage(
        singleResult(raw, mappingError),
        command,
        mappingError,
      );
      reportReadDiagnostic(diagnostics, {
        operation: "load_sourcing_run_results_page",
        stage: "mapping",
        elapsedMs: performance.now() - startedAt,
        outcome:
          result.outcome === "forbidden" || result.outcome === "not_found"
            ? result.outcome
            : "success",
      });
      return result;
    },

    async surfaceSourcingRunResults(command: SurfaceSourcingRunResultsCommand) {
      const value = singleResult(
        await execute`select private.surface_sourcing_run_results(
          ${command.sourcingRunId}::uuid,
          ${command.expectedGeneration}::bigint,
          ${command.maximumRows}::integer,
          ${command.correlationId}::uuid
        ) as result`,
        createError,
      );
      return mapSurfaceProgress(value, command, createError);
    },
  });
}
