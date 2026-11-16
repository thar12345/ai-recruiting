import {
  companyBrainSections,
  companyBrainLegacySections,
  deriveCompanyBrainContentState,
  nextCompanyBrainRefreshDueAt,
  type CompanyBrainContentState,
  type CompanyBrainCoverage,
  type CompanyBrainItemOrigin,
  type CompanyBrainResearchState,
  type CompanyBrainSection,
  type CompanyBrainSectionProvenance,
  type RoleLifecycleStatus,
} from "@provena/domain";

export type CompanyReadActor = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
}>;

export type CompanyIdentity = Readonly<{
  companyId: string;
  /** Version of the Member-uploaded logo, or null when none was uploaded. */
  logoVersion: string | null;
  name: string;
  primaryDomain: string | null;
  slug: string;
  status: "active";
}>;

export type CompanyBrainSourceSnapshot = Readonly<{
  publishedAt: Date | null;
  publisher: string | null;
  retrievedAt: Date;
  sourceId: string;
  title: string;
  url: string;
}>;

export type CompanyBrainItemSnapshot = Readonly<{
  itemId: string;
  ordinal: number;
  origin: CompanyBrainItemOrigin;
  sources: readonly CompanyBrainSourceSnapshot[];
  stableKey: string;
  text: string;
}>;

export type CompanyBrainSectionSnapshot = Readonly<{
  coverage: CompanyBrainCoverage;
  items: readonly CompanyBrainItemSnapshot[];
  provenance: CompanyBrainSectionProvenance;
  researchedAt: Date | null;
  section: CompanyBrainSection;
}>;

export type CompanyBrainVersionSnapshot = Readonly<{
  createdAt: Date;
  schemaVersion: number;
  sections: readonly CompanyBrainSectionSnapshot[];
  versionId: string;
  versionNumber: number;
}>;

export type CompanyBrainJobSnapshot = Readonly<{
  completedAt: Date | null;
  createdAt: Date;
  errorCode: string | null;
  executionAttemptCount: number;
  heartbeatAt: Date | null;
  jobId: string;
  leaseExpiresAt: Date | null;
  startedAt: Date | null;
  status:
    | "cancelled"
    | "dead_lettered"
    | "failed"
    | "pending"
    | "processing"
    | "succeeded";
}>;

export type CompanyBrainReadSnapshot = Readonly<{
  brainId: string | null;
  companyId: string;
  currentVersion: CompanyBrainVersionSnapshot | null;
  latestJob: CompanyBrainJobSnapshot | null;
  lockVersion: number | null;
}>;

export type CompanyRoleSnapshot = Readonly<{
  createdAt: Date;
  roleId: string;
  status: RoleLifecycleStatus;
  title: string;
}>;

export type CompanyReadPortResult<T> =
  | Readonly<{ outcome: "actor_forbidden" | "not_found" }>
  | Readonly<{ outcome: "loaded"; value: T }>;

export interface CompanyBrainReadPort {
  readonly loadCompanyBrain: (
    query: CompanyReadActor & Readonly<{ companyId: string }>,
  ) => Promise<CompanyReadPortResult<CompanyBrainReadSnapshot>>;
  readonly loadCompanyIdentity: (
    query: CompanyReadActor & Readonly<{ slug: string }>,
  ) => Promise<CompanyReadPortResult<CompanyIdentity>>;
  readonly loadCompanyIdentityById: (
    query: CompanyReadActor & Readonly<{ companyId: string }>,
  ) => Promise<CompanyReadPortResult<CompanyIdentity>>;
  readonly loadCompanyRoles: (
    query: CompanyReadActor & Readonly<{ companyId: string }>,
  ) => Promise<CompanyReadPortResult<readonly CompanyRoleSnapshot[]>>;
}

export type CompanyReadError = Readonly<{
  code: "company_forbidden" | "company_not_found";
  kind: "forbidden" | "not_found";
}>;

export type LoadCompanyIdentityResult =
  | Readonly<{ error: CompanyReadError; ok: false }>
  | Readonly<{ identity: CompanyIdentity; ok: true }>;

export type CompanyBrainContentView =
  | Readonly<{ state: "absent" }>
  | Readonly<{
      createdAt: Date;
      schemaVersion: number;
      sections: readonly CompanyBrainSectionSnapshot[];
      state: Exclude<CompanyBrainContentState, "absent" | "unavailable">;
      versionId: string;
      versionNumber: number;
    }>;

export type CompanyBrainFailureKind =
  | "authentication"
  | "configuration"
  | "credits"
  | "delivery"
  | "exhausted"
  | "permission"
  | "refused"
  | "unknown"
  | "validation";

export type CompanyBrainResearchView = Readonly<{
  attemptCount: number;
  failureKind: CompanyBrainFailureKind | null;
  jobId: string | null;
  lastAttemptAt: Date | null;
  state: CompanyBrainResearchState;
  submittedAt: Date | null;
}>;

export type CompanyBrainView = Readonly<{
  brainId: string | null;
  companyId: string;
  content: CompanyBrainContentView;
  lockVersion: number | null;
  refresh: CompanyBrainRefreshView;
  research: CompanyBrainResearchView;
}>;

export type CompanyBrainRefreshView = Readonly<{
  dueAt: Date | null;
  state:
    | "active"
    | "due"
    | "human_owned"
    | "legacy_available"
    | "not_available"
    | "not_due"
    | "retryable";
  terminalJobId: string | null;
}>;

export type LoadCompanyBrainStateResult =
  | Readonly<{ error: CompanyReadError; ok: false }>
  | Readonly<{ ok: true; view: CompanyBrainView }>;

export type LoadCompanyRolesResult =
  | Readonly<{ error: CompanyReadError; ok: false }>
  | Readonly<{ ok: true; roles: readonly CompanyRoleSnapshot[] }>;

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

const forbidden = Object.freeze({
  code: "company_forbidden" as const,
  kind: "forbidden" as const,
});
const notFound = Object.freeze({
  code: "company_not_found" as const,
  kind: "not_found" as const,
});

function validActor(actor: CompanyReadActor): boolean {
  return (
    canonicalUuidPattern.test(actor.actorAuthUserId) &&
    canonicalUuidPattern.test(actor.actorMemberId)
  );
}

function mapOutcome<T>(
  result: CompanyReadPortResult<T>,
): CompanyReadError | null {
  if (result.outcome === "actor_forbidden") return forbidden;
  if (result.outcome === "not_found") return notFound;
  return null;
}

function failureKind(errorCode: string | null): CompanyBrainFailureKind {
  if (errorCode === "configuration_unavailable") return "configuration";
  if (errorCode === "provider_authentication_failed") return "authentication";
  if (errorCode === "provider_permission_denied") return "permission";
  if (errorCode === "provider_credits_exhausted") return "credits";
  if (errorCode === "provider_refused") return "refused";
  if (
    errorCode === "company_brain_output_invalid" ||
    errorCode === "company_brain_sources_invalid"
  ) {
    return "validation";
  }
  if (
    errorCode === "dispatch_dead_lettered" ||
    errorCode === "workflow_start_unavailable"
  ) {
    return "delivery";
  }
  if (
    errorCode === "automatic_retries_exhausted" ||
    errorCode === "workflow_retries_exhausted"
  ) {
    return "exhausted";
  }
  return "unknown";
}

function researchView(
  job: CompanyBrainJobSnapshot | null,
  content: CompanyBrainContentView,
  asOf: Date,
): CompanyBrainResearchView {
  if (job === null) {
    return Object.freeze({
      attemptCount: 0,
      failureKind: null,
      jobId: null,
      lastAttemptAt: null,
      state: content.state === "absent" ? "not_started" : "idle",
      submittedAt: null,
    });
  }

  const lastAttemptAt = job.heartbeatAt ?? job.startedAt ?? job.completedAt;
  let state: CompanyBrainResearchState;
  if (job.status === "pending") {
    state = job.executionAttemptCount > 0 ? "retrying" : "pending";
  } else if (job.status === "processing") {
    state =
      job.leaseExpiresAt !== null && job.leaseExpiresAt <= asOf
        ? "retrying"
        : "processing";
  } else if (job.status === "dead_lettered") {
    state = "dead_lettered";
  } else if (job.status === "failed") {
    state = "failed";
  } else if (
    job.status === "cancelled" &&
    job.errorCode === "stale_superseded"
  ) {
    state = "stale";
  } else if (job.status === "cancelled") {
    state = "failed";
  } else {
    state = "idle";
  }

  return Object.freeze({
    attemptCount: job.executionAttemptCount,
    failureKind:
      state === "failed" || state === "dead_lettered"
        ? failureKind(job.errorCode)
        : null,
    jobId: job.jobId,
    lastAttemptAt,
    state,
    submittedAt: job.createdAt,
  });
}

function contentView(
  snapshot: CompanyBrainReadSnapshot,
): CompanyBrainContentView {
  const version = snapshot.currentVersion;
  if (version === null) return Object.freeze({ state: "absent" });
  const coverage = Object.fromEntries(
    version.sections.map((section) => [section.section, section.coverage]),
  ) as Record<CompanyBrainSection, CompanyBrainCoverage>;
  const state =
    version.schemaVersion === 1
      ? "legacy_unverified"
      : deriveCompanyBrainContentState(
          coverage,
          version.schemaVersion === 2
            ? companyBrainLegacySections
            : companyBrainSections,
        );
  return Object.freeze({
    createdAt: version.createdAt,
    schemaVersion: version.schemaVersion,
    sections: version.sections,
    state,
    versionId: version.versionId,
    versionNumber: version.versionNumber,
  });
}

function refreshView(
  snapshot: CompanyBrainReadSnapshot,
  content: CompanyBrainContentView,
  research: CompanyBrainResearchView,
  asOf: Date,
): CompanyBrainRefreshView {
  if (content.state === "absent") {
    return Object.freeze({
      dueAt: null,
      state: "not_available",
      terminalJobId: null,
    });
  }
  if (
    research.state === "pending" ||
    research.state === "processing" ||
    research.state === "retrying"
  ) {
    return Object.freeze({ dueAt: null, state: "active", terminalJobId: null });
  }
  const hasMachine = content.sections.some(
    (section) => section.provenance === "ai_researched",
  );
  const hasLegacy = content.sections.some(
    (section) => section.provenance === "legacy_unverified",
  );
  if (!hasMachine && !hasLegacy) {
    return Object.freeze({
      dueAt: null,
      state: "human_owned",
      terminalJobId: null,
    });
  }
  if (
    research.state === "failed" ||
    research.state === "dead_lettered" ||
    research.state === "stale"
  ) {
    return Object.freeze({
      dueAt: null,
      state: "retryable",
      terminalJobId: research.jobId,
    });
  }
  const machineDates = content.sections
    .filter((section) => section.provenance === "ai_researched")
    .map((section) => section.researchedAt)
    .filter((value): value is Date => value !== null);
  if (!hasMachine) {
    return Object.freeze({
      dueAt: null,
      state: hasLegacy ? "legacy_available" : "human_owned",
      terminalJobId: null,
    });
  }
  const successfulJobAt =
    snapshot.latestJob?.status === "succeeded"
      ? snapshot.latestJob.completedAt
      : null;
  const latest = [
    ...machineDates,
    ...(successfulJobAt === null ? [] : [successfulJobAt]),
  ].sort((left, right) => right.getTime() - left.getTime())[0];
  if (latest === undefined) {
    return Object.freeze({
      dueAt: null,
      state: "not_available",
      terminalJobId: null,
    });
  }
  const dueAt = nextCompanyBrainRefreshDueAt(latest);
  return Object.freeze({
    dueAt,
    state: dueAt <= asOf ? "due" : "not_due",
    terminalJobId: null,
  });
}

export async function loadCompanyIdentity(
  companies: CompanyBrainReadPort,
  query: CompanyReadActor & Readonly<{ slug: string }>,
): Promise<LoadCompanyIdentityResult> {
  if (
    !validActor(query) ||
    query.slug.trim() === "" ||
    query.slug.length > 200
  ) {
    return Object.freeze({ error: notFound, ok: false });
  }
  const result = await companies.loadCompanyIdentity({
    ...query,
    slug: query.slug.trim(),
  });
  const error = mapOutcome(result);
  return error === null && result.outcome === "loaded"
    ? Object.freeze({ identity: result.value, ok: true })
    : Object.freeze({ error: error ?? notFound, ok: false });
}

export async function loadCompanyIdentityById(
  companies: Pick<CompanyBrainReadPort, "loadCompanyIdentityById">,
  query: CompanyReadActor & Readonly<{ companyId: string }>,
): Promise<LoadCompanyIdentityResult> {
  if (!validActor(query) || !canonicalUuidPattern.test(query.companyId)) {
    return Object.freeze({ error: notFound, ok: false });
  }
  const result = await companies.loadCompanyIdentityById(query);
  const error = mapOutcome(result);
  return error === null && result.outcome === "loaded"
    ? Object.freeze({ identity: result.value, ok: true })
    : Object.freeze({ error: error ?? notFound, ok: false });
}

export async function loadCompanyBrainState(
  companies: Pick<CompanyBrainReadPort, "loadCompanyBrain">,
  query: CompanyReadActor & Readonly<{ asOf: Date; companyId: string }>,
): Promise<LoadCompanyBrainStateResult> {
  if (
    !validActor(query) ||
    !canonicalUuidPattern.test(query.companyId) ||
    !(query.asOf instanceof Date) ||
    Number.isNaN(query.asOf.getTime())
  ) {
    return Object.freeze({ error: notFound, ok: false });
  }
  const result = await companies.loadCompanyBrain(query);
  const error = mapOutcome(result);
  if (error !== null || result.outcome !== "loaded") {
    return Object.freeze({ error: error ?? notFound, ok: false });
  }
  const content = contentView(result.value);
  const research = researchView(result.value.latestJob, content, query.asOf);
  return Object.freeze({
    ok: true,
    view: Object.freeze({
      brainId: result.value.brainId,
      companyId: result.value.companyId,
      content,
      lockVersion: result.value.lockVersion,
      refresh: refreshView(result.value, content, research, query.asOf),
      research,
    }),
  });
}

export async function loadCompanyRoles(
  companies: Pick<CompanyBrainReadPort, "loadCompanyRoles">,
  query: CompanyReadActor & Readonly<{ companyId: string }>,
): Promise<LoadCompanyRolesResult> {
  if (!validActor(query) || !canonicalUuidPattern.test(query.companyId)) {
    return Object.freeze({ error: notFound, ok: false });
  }
  const result = await companies.loadCompanyRoles(query);
  const error = mapOutcome(result);
  return error === null && result.outcome === "loaded"
    ? Object.freeze({ ok: true, roles: result.value })
    : Object.freeze({ error: error ?? notFound, ok: false });
}

export const companyBrainReadSections = companyBrainSections;
