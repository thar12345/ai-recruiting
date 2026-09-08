import type { ContactEnrichmentDiscoveryOutcome } from "@provena/application";
import { prepareCrustContactEnrichmentRequest } from "@provena/integrations/outreach/crust/contract";
import type {
  CrustContactProbeResult,
  CrustProbeFixture,
} from "@provena/integrations/outreach/crust";

export type CrustProbeRequest = Readonly<{
  phase: "preview" | "discovery" | "contact";
  profileUrl?: string;
  fixtureName?: string;
}>;

export type CrustProbePaidBound =
  | Readonly<{ kind: "unavailable" }>
  | Readonly<{
      kind: "reviewed_request_bound";
      maximumMatchedPeople: 1;
      creditsPerMatchedPerson: number;
      /** Identifier of reviewed provider/account evidence, never a user CLI flag. */
      evidenceReference: string;
    }>;

/** No current provider evidence establishes the total bound for plural matches. */
export const checkedCrustProbePaidBound: CrustProbePaidBound = Object.freeze({
  kind: "unavailable",
});

export type CrustProbeDependencies = Readonly<{
  fetchApi: typeof fetch;
  loadConfig: () =>
    Readonly<{ apiKey?: string }> | Promise<Readonly<{ apiKey?: string }>>;
  paidBound: CrustProbePaidBound;
  interactive: boolean;
  confirmPaid: () => Promise<boolean>;
  now: () => number;
  evidenceSource: "synthetic" | "operator_observation";
  writeFixture?: (name: string, fixture: CrustProbeFixture) => Promise<void>;
}>;

export function parseCrustProbeArguments(
  args: readonly string[],
): CrustProbeRequest | null {
  if (args.length === 0 || (args.length === 1 && args[0] === "--dry-run"))
    return { phase: "preview" };
  if (args.length === 1 && args[0] === "--phase-a")
    return { phase: "discovery" };
  if (args[0] !== "--enrich" || (args.length !== 2 && args.length !== 4))
    return null;
  const profileUrl = args[1];
  if (!profileUrl || !prepareCrustContactEnrichmentRequest({ profileUrl }))
    return null;
  if (args.length === 2) return { phase: "contact", profileUrl };
  const fixtureName = args[3];
  if (
    args[2] !== "--fixture-name" ||
    !fixtureName ||
    !/^[a-z0-9][a-z0-9-]{0,79}\.json$/.test(fixtureName)
  )
    return null;
  return { phase: "contact", profileUrl, fixtureName };
}

function safeDiscovery(outcome: ContactEnrichmentDiscoveryOutcome) {
  return {
    outcome: outcome.outcome,
    errorCode: outcome.outcome === "failed" ? outcome.errorCode : null,
    access:
      outcome.outcome === "available"
        ? {
            personalEmailGranted: outcome.value.personalEmailGranted,
            personalEmailStatusGranted:
              outcome.value.personalEmailStatusGranted,
            effectiveRateLimitRpm: outcome.value.effectiveRateLimitRpm,
            tokenLimitRpm: outcome.value.tokenLimitRpm,
          }
        : outcome.observedAccess,
    creditsRemaining:
      outcome.outcome === "available"
        ? outcome.value.creditsRemaining
        : outcome.creditsRemaining,
    receipts: outcome.receipts.map((receipt) => ({
      endpoint: receipt.endpoint,
      httpStatus: receipt.httpStatus,
      creditsUsed: receipt.metadata.creditsUsed,
      requestIdPresent: receipt.metadata.requestId === null ? null : true,
      retryAfterMs: receipt.metadata.retryAfterMs,
      rateRemaining: receipt.metadata.rateRemaining,
    })),
  };
}

/**
 * Import-inert orchestration. The caller injects fetch; no global transport,
 * credential read, output, or artifact write occurs merely by importing it.
 */
export async function runCrustDataProbe(
  source: CrustProbeRequest,
  dependencies: CrustProbeDependencies,
) {
  const request = Object.freeze({ ...source });
  const deps = Object.freeze({
    ...dependencies,
    paidBound: Object.freeze({ ...dependencies.paidBound }),
  });
  const startedAt = deps.now();
  let discovery: ReturnType<typeof safeDiscovery> | null = null;
  let contact: CrustContactProbeResult | null = null;
  let fixtureWritten = false;
  const safeContact = () => {
    if (contact === null) return null;
    const { shape, ...facts } = contact;
    if (shape === null) return { ...facts, shape: null };
    const { fixture, ...shapeFacts } = shape;
    return {
      ...facts,
      shape: { ...shapeFacts, fixtureAvailable: fixture !== null },
    };
  };
  const finish = (code: string, exitCode: number) => ({
    exitCode,
    report: {
      schemaVersion: 1,
      evidenceSource:
        discovery === null && contact === null
          ? "no_provider_observation"
          : deps.evidenceSource,
      observedAt: new Date(startedAt).toISOString(),
      phase: request.phase,
      code,
      discovery,
      contact: safeContact(),
      fixtureWritten,
      paidBoundStatus: deps.paidBound.kind,
      // A response/header is retrospective evidence, never a pre-dispatch cost limit.
      paidRepeatAuthorized: false,
    },
  });
  if (request.phase === "preview") return finish("preview_no_requests", 0);
  if (
    request.fixtureName !== undefined &&
    !/^[a-z0-9][a-z0-9-]{0,79}\.json$/.test(request.fixtureName)
  )
    return finish("invalid_request", 2);
  if (request.phase === "contact") {
    const proof = deps.paidBound;
    if (
      proof.kind !== "reviewed_request_bound" ||
      proof.maximumMatchedPeople !== 1 ||
      !Number.isFinite(proof.creditsPerMatchedPerson) ||
      proof.creditsPerMatchedPerson <= 0 ||
      proof.creditsPerMatchedPerson > 2 ||
      !/^[a-zA-Z0-9._:-]{1,120}$/.test(proof.evidenceReference)
    )
      return finish("paid_bound_unproved", 2);
    if (
      !request.profileUrl ||
      !prepareCrustContactEnrichmentRequest({ profileUrl: request.profileUrl })
    )
      return finish("invalid_request", 2);
    if (!deps.interactive || !(await deps.confirmPaid()))
      return finish("paid_authorization_absent", 2);
  }
  let apiKey: string | undefined;
  try {
    apiKey = (await deps.loadConfig()).apiKey;
  } catch {
    return finish("configuration_invalid", 2);
  }
  if (!apiKey?.trim()) return finish("provider_not_configured", 2);
  // The supported manual runtime uses --conditions=react-server. The guarded
  // factories are loaded only after mode/authorization/configuration checks.
  const { createCrustAccountDiscovery, createCrustContactProbe } =
    await import("@provena/integrations/outreach/crust");
  const context = () => ({
    correlationId: "manual-crust-probe",
    deadline: new Date(deps.now() + 30_000),
    tokenLimitRpm: null,
  });
  const observed = await createCrustAccountDiscovery({
    apiKey,
    fetchApi: deps.fetchApi,
    now: deps.now,
    random: () => 0,
  }).discover(context());
  discovery = safeDiscovery(observed);
  if (observed.outcome !== "available") return finish(observed.errorCode, 2);
  if (request.phase === "discovery") return finish("discovery_complete", 0);
  if (observed.value.creditsRemaining === null)
    return finish("credit_balance_unknown", 2);
  const proof = deps.paidBound;
  if (
    proof.kind !== "reviewed_request_bound" ||
    observed.value.creditsRemaining < proof.creditsPerMatchedPerson
  )
    return finish("credit_balance_insufficient", 2);
  if (
    observed.value.effectiveRateLimitRpm === 0 ||
    observed.value.tokenLimitRpm === 0
  )
    return finish("rate_capacity_unavailable", 2);
  const profileUrl = request.profileUrl;
  if (!profileUrl) return finish("invalid_request", 2);
  contact = await createCrustContactProbe({
    apiKey,
    fetchApi: deps.fetchApi,
    now: deps.now,
    random: () => 0,
  }).observe({ profileUrl }, context());
  if (
    (contact.creditsUsed !== null && contact.creditsUsed > 2) ||
    (contact.shape?.matchesCount !== null &&
      contact.shape?.matchesCount !== undefined &&
      contact.shape.matchesCount > proof.maximumMatchedPeople)
  )
    return finish("paid_bound_violated_no_repeat", 3);
  if (contact.outcome === "ambiguous")
    return finish("possible_spend_no_repeat", 3);
  if (contact.outcome !== "accepted")
    return finish(contact.errorCode ?? "contact_failed", 2);
  if (request.fixtureName && contact.shape?.fixture) {
    if (!deps.writeFixture) return finish("fixture_writer_unavailable", 2);
    try {
      await deps.writeFixture(request.fixtureName, contact.shape.fixture);
      fixtureWritten = true;
    } catch {
      return finish("fixture_write_failed_no_repeat", 3);
    }
  }
  if (
    contact.creditsUsed === null ||
    !contact.shape?.validatedEnvelope ||
    (contact.shape.unrecognizedStatusCount ?? 0) > 0
  )
    return finish("contact_observed_with_gaps_no_repeat", 2);
  return finish("contact_observed_no_repeat", 0);
}
