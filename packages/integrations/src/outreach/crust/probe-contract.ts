import type {
  ContactEnrichmentErrorCode,
  ContactEnrichmentOutcome,
} from "@provena/application";
import { mapContactProviderStatus } from "@provena/domain";
import {
  contactEnrichmentEnvelopeSchema,
  parseContactEnrichmentResponse,
} from "./response.ts";

const replacementUrl = "https://www.linkedin.com/in/provena-synthetic-probe";
const knownHeaderNames = [
  "x-credits-used",
  "x-request-id",
  "x-ratelimit-limit",
  "x-ratelimit-remaining",
  "x-ratelimit-reset",
] as const;

export type CrustProbeFixture = Readonly<{
  schemaVersion: 1;
  kind: "sanitized_projection";
  request: Readonly<{ profileUrl: string }>;
  responseMetadata: Readonly<{
    /** Allowlisted names only; response values and request identifiers are discarded. */
    headerNames: readonly string[];
  }>;
  response: readonly Readonly<{
    matched_on: string;
    match_type: "professional_network_profile_url";
    match_status?: "matched" | "not_found" | "redacted";
    matches: readonly Readonly<{
      confidence_score: number;
      person_data: Readonly<{
        contact: Readonly<{
          personal_emails: readonly Readonly<{
            email: string;
            status?: string;
          }>[];
          business_emails?: readonly null[];
        }>;
      }>;
    }>[];
  }>[];
}>;

export type CrustProbeShape = Readonly<{
  validatedEnvelope: boolean;
  /** Known schema paths only. Unknown property names are never exported. */
  validatedPaths: readonly string[];
  requestAssociation: "equivalent" | "unverified";
  matchedOnExactlyAsRequested: boolean | null;
  matchesCount: number | null;
  confidenceValues: readonly number[];
  personalCount: number | null;
  statusFieldOnEveryAddress: boolean | null;
  knownStatusValues: readonly string[];
  unrecognizedStatusCount: number | null;
  businessArrayPresent: boolean | null;
  headerNames: readonly string[];
  fixture: CrustProbeFixture | null;
}>;

/** Sensitive input is reduced here; neither arbitrary keys nor string values cross. */
export function summarizeCrustProbeResponse(
  input: Readonly<{ body: unknown; profileUrl: string; headers: Headers }>,
): CrustProbeShape {
  const headerNames = knownHeaderNames.filter((name) =>
    input.headers.has(name),
  );
  const parsed = contactEnrichmentEnvelopeSchema.safeParse(input.body);
  if (
    !parsed.success ||
    parseContactEnrichmentResponse(input.body, input.profileUrl) === null
  )
    return {
      validatedEnvelope: false,
      validatedPaths: [],
      requestAssociation: "unverified",
      matchedOnExactlyAsRequested: null,
      matchesCount: null,
      confidenceValues: [],
      personalCount: null,
      statusFieldOnEveryAddress: null,
      knownStatusValues: [],
      unrecognizedStatusCount: null,
      businessArrayPresent: null,
      headerNames,
      fixture: null,
    };
  const envelope = parsed.data[0];
  if (!envelope) throw new Error("Validated probe envelope is absent");
  const addresses = envelope.matches.flatMap(
    (match) => match.person_data.contact.personal_emails,
  );
  const mappedStatuses = addresses.map(
    (address) => mapContactProviderStatus(address.status).providerStatus,
  );
  const paths = ["matched_on", "match_type", "matches"];
  if (envelope.match_status !== undefined) paths.push("match_status");
  if (envelope.matches.length > 0)
    paths.push(
      "matches[].confidence_score",
      "matches[].person_data.contact.personal_emails",
    );
  if (addresses.length > 0)
    paths.push("matches[].person_data.contact.personal_emails[].email");
  if (addresses.some((address) => Object.hasOwn(address, "status")))
    paths.push("matches[].person_data.contact.personal_emails[].status");
  const businessArrayPresent = envelope.matches.some(
    (match) => match.person_data.contact.business_emails !== undefined,
  );
  if (businessArrayPresent)
    paths.push("matches[].person_data.contact.business_emails");
  return {
    validatedEnvelope: true,
    validatedPaths: paths,
    requestAssociation: "equivalent",
    matchedOnExactlyAsRequested: envelope.matched_on === input.profileUrl,
    matchesCount: envelope.matches.length,
    confidenceValues: [
      ...new Set(envelope.matches.map((match) => match.confidence_score)),
    ],
    personalCount: addresses.length,
    statusFieldOnEveryAddress:
      addresses.length === 0
        ? null
        : addresses.every((address) => Object.hasOwn(address, "status")),
    knownStatusValues: [
      ...new Set(mappedStatuses.filter((status) => status !== "unrecognized")),
    ],
    unrecognizedStatusCount: mappedStatuses.filter(
      (status) => status === "unrecognized",
    ).length,
    businessArrayPresent,
    headerNames,
    fixture: {
      schemaVersion: 1,
      kind: "sanitized_projection",
      request: { profileUrl: replacementUrl },
      responseMetadata: { headerNames },
      response: [
        {
          matched_on: replacementUrl,
          match_type: "professional_network_profile_url",
          ...(envelope.match_status === undefined
            ? {}
            : { match_status: envelope.match_status }),
          matches: envelope.matches.map((match, matchIndex) => ({
            confidence_score: match.confidence_score,
            person_data: {
              contact: {
                personal_emails: match.person_data.contact.personal_emails.map(
                  (address, index) => ({
                    email: `probe-${matchIndex}-${index}@example.test`,
                    ...(Object.hasOwn(address, "status")
                      ? {
                          status:
                            mapContactProviderStatus(address.status)
                              .providerStatus === "unrecognized"
                              ? "probe_redacted_unrecognized"
                              : mapContactProviderStatus(address.status)
                                  .providerStatus,
                        }
                      : {}),
                  }),
                ),
                ...(match.person_data.contact.business_emails === undefined
                  ? {}
                  : {
                      business_emails:
                        match.person_data.contact.business_emails.map(
                          () => null,
                        ),
                    }),
              },
            },
          })),
        },
      ],
    },
  };
}

export type CrustContactProbeResult = Readonly<{
  outcome: ContactEnrichmentOutcome["outcome"];
  errorCode: ContactEnrichmentErrorCode | null;
  dispatched: boolean;
  httpStatus: number | null;
  creditsUsed: number | null;
  requestIdPresent: boolean | null;
  retryAfterMs: number | null;
  rateRemaining: number | null;
  shape: CrustProbeShape | null;
}>;
