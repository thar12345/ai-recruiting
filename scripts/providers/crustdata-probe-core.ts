import type { ContactEnrichmentDiscoveryOutcome } from "@provena/application";
import { normalizeCompanyWebsiteDomain } from "@provena/domain";
import { prepareCrustContactEnrichmentRequest } from "@provena/integrations/outreach/crust/contract";
import type {
  CrustContactProbeResult,
  CrustProbeFixture,
} from "@provena/integrations/outreach/crust";
import type {
  CrustCompanyHistoryFetchOutcome,
  CrustCompanyHistoryIdentifyOutcome,
} from "@provena/integrations/crust";

export type CrustProbeRequest = Readonly<{
  phase: "preview" | "discovery" | "contact" | "company_history";
  profileUrl?: string;
  fixtureName?: string;
  /** Held in memory only: no report field repeats it. */
  companyName?: string;
  /** Raw operator input; validated in the run so a typo answers invalid_request. */
  domain?: string;
  dryRun?: boolean;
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

export type CrustCompanyHistoryProbeBound =
  | Readonly<{ kind: "unavailable" }>
  | Readonly<{
      kind: "reviewed_request_bound";
      maximumCompanies: 1;
      creditsPerCompany: number;
      /** Identifier of reviewed provider/account evidence, never a user CLI flag. */
      evidenceReference: string;
    }>;

/**
 * The 2026-09-26 owner-authorised probe recorded in
 * `packages/integrations/src/crust/company-enrich.ts`: 2 real ids cost 4.0
 * credits, so 2 per company. It covered `headcount` with `funding`, not
 * `headcount` alone; the probe reports what this body actually costs.
 */
export const checkedCrustCompanyHistoryProbeBound: CrustCompanyHistoryProbeBound =
  Object.freeze({
    kind: "reviewed_request_bound",
    maximumCompanies: 1,
    creditsPerCompany: 2,
    evidenceReference: "pro-302-step-0-2026-09-26",
  });

export type CrustProbeDependencies = Readonly<{
  fetchApi: typeof fetch;
  loadConfig: () =>
    Readonly<{ apiKey?: string }> | Promise<Readonly<{ apiKey?: string }>>;
  paidBound: CrustProbePaidBound;
  companyHistoryBound: CrustCompanyHistoryProbeBound;
  interactive: boolean;
  confirmPaid: (phase: "contact" | "company_history") => Promise<boolean>;
  now: () => number;
  evidenceSource: "synthetic" | "operator_observation";
  writeFixture?: (name: string, fixture: CrustProbeFixture) => Promise<void>;
}>;

function parseCompanyHistoryArguments(
  args: readonly string[],
): CrustProbeRequest | null {
  const dryRun = args.includes("--dry-run");
  const rest = args.filter((arg) => arg !== "--dry-run");
  if (args.length - rest.length > 1) return null;
  const domainIndex = rest.indexOf("--domain");
  const rawDomain = domainIndex === -1 ? undefined : rest[domainIndex + 1];
  if (domainIndex !== -1) {
    if (
      rawDomain === undefined ||
      rawDomain.startsWith("--") ||
      rest.indexOf("--domain", domainIndex + 1) !== -1
    )
      return null;
    rest.splice(domainIndex, 2);
  }
  if (rest.length !== 2) return null;
  const [flag, rawName] = rest;
  const companyName = rawName?.trim();
  if (
    flag !== "--company-history" ||
    !companyName ||
    companyName.length > 200 ||
    companyName.startsWith("--")
  )
    return null;
  return {
    phase: "company_history",
    companyName,
    ...(rawDomain !== undefined && { domain: rawDomain }),
    ...(dryRun && { dryRun }),
  };
}

export function parseCrustProbeArguments(
  args: readonly string[],
): CrustProbeRequest | null {
  if (args.includes("--company-history"))
    return parseCompanyHistoryArguments(args);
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

type EndpointAccess = "granted" | "denied" | "unknown";

/** Counts, dates and statuses only: no name, body, credential or request id. */
type CompanyHistoryObservation = {
  /** Whether a domain was given; the domain text itself is never reported. */
  domainGiven: boolean;
  endpointAccess: Readonly<{
    httpStatus: number | null;
    identify: EndpointAccess | null;
    enrich: EndpointAccess | null;
  }> | null;
  identify: Pick<
    CrustCompanyHistoryIdentifyOutcome,
    | "httpStatus"
    | "creditsUsedMilli"
    | "topConfidence"
    | "candidatesAtOrAboveFloor"
    | "candidatesWithMatchingDomain"
    | "industriesPresent"
    | "industryCount"
  > | null;
  enrich:
    | (Pick<
        CrustCompanyHistoryFetchOutcome,
        "httpStatus" | "creditsUsedMilli" | "envelopeAccepted" | "diagnostics"
      > &
        HeadcountHistorySummary)
    | null;
};

export type HeadcountHistorySummary = Readonly<{
  pointCount: number;
  firstObservedOn: string | null;
  lastObservedOn: string | null;
  spanYears: number | null;
  medianSpacingDays: number | null;
}>;

const millisecondsPerDay = 86_400_000;

function dayNumber(isoDate: string): number {
  return Date.parse(`${isoDate}T00:00:00.000Z`) / millisecondsPerDay;
}

/** Points arrive sorted by date from the adapter's parser. */
export function summarizeHeadcountHistory(
  points: readonly Readonly<{ observedOn: string }>[],
): HeadcountHistorySummary {
  const first = points[0]?.observedOn ?? null;
  const last = points[points.length - 1]?.observedOn ?? null;
  const spacings = points
    .slice(1)
    .map(
      (point, index) =>
        dayNumber(point.observedOn) -
        dayNumber(points[index]?.observedOn ?? point.observedOn),
    )
    .sort((left, right) => left - right);
  const middle = Math.floor(spacings.length / 2);
  return {
    pointCount: points.length,
    firstObservedOn: first,
    lastObservedOn: last,
    spanYears:
      first === null || last === null
        ? null
        : Math.round(((dayNumber(last) - dayNumber(first)) / 365.25) * 100) /
          100,
    medianSpacingDays:
      spacings.length === 0
        ? null
        : spacings.length % 2 === 1
          ? (spacings[middle] ?? null)
          : ((spacings[middle - 1] ?? 0) + (spacings[middle] ?? 0)) / 2,
  };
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
    companyHistoryBound: Object.freeze({ ...dependencies.companyHistoryBound }),
  });
  const startedAt = deps.now();
  let discovery: ReturnType<typeof safeDiscovery> | null = null;
  let contact: CrustContactProbeResult | null = null;
  let fixtureWritten = false;
  const history: CompanyHistoryObservation = {
    domainGiven: request.domain !== undefined,
    endpointAccess: null,
    identify: null,
    enrich: null,
  };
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
        discovery === null &&
        contact === null &&
        history.endpointAccess === null &&
        history.identify === null &&
        history.enrich === null
          ? "no_provider_observation"
          : deps.evidenceSource,
      observedAt: new Date(startedAt).toISOString(),
      phase: request.phase,
      code,
      discovery,
      contact: safeContact(),
      companyHistory: request.phase === "company_history" ? history : null,
      fixtureWritten,
      paidBoundStatus:
        request.phase === "company_history"
          ? deps.companyHistoryBound.kind
          : deps.paidBound.kind,
      // A response/header is retrospective evidence, never a pre-dispatch cost limit.
      paidRepeatAuthorized: false,
    },
  });
  if (request.phase === "preview") return finish("preview_no_requests", 0);
  if (request.phase === "company_history") {
    const domain =
      request.domain === undefined
        ? null
        : normalizeCompanyWebsiteDomain(request.domain);
    if (request.domain !== undefined && domain === null)
      return finish("invalid_request", 2);
    if (request.dryRun) return finish("company_history_preview_no_requests", 0);
    const bound = deps.companyHistoryBound;
    if (
      bound.kind !== "reviewed_request_bound" ||
      bound.maximumCompanies !== 1 ||
      !Number.isFinite(bound.creditsPerCompany) ||
      bound.creditsPerCompany <= 0 ||
      bound.creditsPerCompany > 2 ||
      !/^[a-zA-Z0-9._:-]{1,120}$/.test(bound.evidenceReference)
    )
      return finish("paid_bound_unproved", 2);
    const companyName = request.companyName;
    if (!companyName) return finish("invalid_request", 2);
    // The paid step needs a typed phrase, so refuse before the free reads too.
    if (!deps.interactive) return finish("paid_authorization_absent", 2);
    let companyApiKey: string | undefined;
    try {
      companyApiKey = (await deps.loadConfig()).apiKey;
    } catch {
      return finish("configuration_invalid", 2);
    }
    if (!companyApiKey?.trim()) return finish("provider_not_configured", 2);
    const { createCrustCompanyHistoryProbe } =
      await import("@provena/integrations/crust");
    const probe = createCrustCompanyHistoryProbe({
      apiKey: companyApiKey,
      fetchApi: deps.fetchApi,
      now: deps.now,
      random: () => 0,
    });
    const callContext = () => ({
      correlationId: "manual-crust-probe",
      deadline: new Date(deps.now() + 30_000),
    });
    const access = await probe.readEndpointAccess(callContext());
    if (access.outcome !== "available") {
      history.endpointAccess = {
        httpStatus: access.httpStatus,
        identify: null,
        enrich: null,
      };
      return finish(access.errorCode, 2);
    }
    history.endpointAccess = {
      httpStatus: access.httpStatus,
      identify: access.grants.identify,
      enrich: access.grants.enrich,
    };
    if (
      access.grants.identify !== "granted" ||
      access.grants.enrich !== "granted"
    )
      return finish("endpoint_not_granted", 2);
    const identified = await probe.identify(companyName, domain, callContext());
    history.identify = {
      httpStatus: identified.httpStatus,
      creditsUsedMilli: identified.creditsUsedMilli,
      topConfidence: identified.topConfidence,
      candidatesAtOrAboveFloor: identified.candidatesAtOrAboveFloor,
      candidatesWithMatchingDomain: identified.candidatesWithMatchingDomain,
      industriesPresent: identified.industriesPresent,
      industryCount: identified.industryCount,
    };
    if ((identified.creditsUsedMilli ?? 0) > 0)
      return finish("identify_credits_reported_no_paid_call", 3);
    if (identified.outcome !== "accepted")
      return finish(identified.errorCode ?? "identify_failed", 2);
    if (identified.resolvedCompanyId === null)
      return finish("unresolved_no_paid_call", 2);
    if (!(await deps.confirmPaid("company_history")))
      return finish("paid_authorization_absent", 2);
    const fetched = await probe.fetchHistory(
      identified.resolvedCompanyId,
      callContext(),
    );
    history.enrich = {
      httpStatus: fetched.httpStatus,
      creditsUsedMilli: fetched.creditsUsedMilli,
      envelopeAccepted: fetched.envelopeAccepted,
      diagnostics: fetched.diagnostics,
      ...summarizeHeadcountHistory(fetched.points),
    };
    if (
      fetched.creditsUsedMilli !== null &&
      fetched.creditsUsedMilli > bound.creditsPerCompany * 1000
    )
      return finish("paid_bound_violated_no_repeat", 3);
    if (fetched.outcome === "ambiguous")
      return finish("possible_spend_no_repeat", 3);
    if (fetched.outcome !== "accepted")
      return finish(fetched.errorCode ?? "company_history_failed", 2);
    if (fetched.creditsUsedMilli === null || fetched.points.length === 0)
      return finish("company_history_observed_with_gaps_no_repeat", 2);
    return finish("company_history_observed_no_repeat", 0);
  }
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
    if (!deps.interactive || !(await deps.confirmPaid("contact")))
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
