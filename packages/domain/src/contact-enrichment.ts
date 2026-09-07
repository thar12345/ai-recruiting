/** Crust's closed, per-address verdict. Untrusted tokens are never persisted. */
export type ContactProviderStatus =
  "deliverable" | "catch_all" | "unknown" | "invalid" | "unrecognized";

export type ContactVerification =
  "verified" | "risky" | "unverified" | "invalid";

export type PersonalEmailObservation = Readonly<{
  /** Sensitive server-side data; never an event, log, or workflow step result. */
  emailAddress: string;
  normalizedValue: string;
  providerStatus: ContactProviderStatus;
  verification: ContactVerification;
}>;

export type ContactEnrichmentValue = Readonly<{
  identityMatch: "matched" | "none" | "uncertain";
  personalObservations: readonly PersonalEmailObservation[];
  discardedBusinessCount: number;
  unrecognizedStatusCount: number;
}>;

export function mapContactProviderStatus(status: unknown): Readonly<{
  providerStatus: ContactProviderStatus;
  verification: ContactVerification;
}> {
  switch (status) {
    case "deliverable":
      return { providerStatus: status, verification: "verified" };
    case "catch_all":
      return { providerStatus: status, verification: "risky" };
    case "unknown":
      return { providerStatus: status, verification: "unverified" };
    case "invalid":
      return { providerStatus: status, verification: "invalid" };
    default:
      return { providerStatus: "unrecognized", verification: "unverified" };
  }
}

export type ContactVerificationWrite =
  | Readonly<{ kind: "preserve" }>
  | Readonly<{
      kind: "record";
      verification: ContactVerification;
      invalidationReason: "provider_invalid" | null;
      /** The caller supplies its authoritative completion time, never provider time. */
      refreshVerifiedAt: boolean;
    }>;

/** Decide an upsert only after loading the person's contact row under its guard. */
export function decideContactVerificationWrite(
  existing: Readonly<{
    verification: ContactVerification;
    invalidated: boolean;
    selectedAnywhere: boolean;
  }> | null,
  observed: ContactProviderStatus,
): ContactVerificationWrite {
  if (
    existing &&
    (existing.invalidated ||
      existing.verification === "invalid" ||
      observed === "invalid" ||
      (existing.verification === "verified" &&
        existing.selectedAnywhere &&
        observed !== "deliverable"))
  ) {
    return { kind: "preserve" };
  }
  return {
    kind: "record",
    verification: mapContactProviderStatus(observed).verification,
    invalidationReason: observed === "invalid" ? "provider_invalid" : null,
    refreshVerifiedAt: observed === "deliverable",
  };
}

/** Paid selection uses this response's ordered deliverable observations only. */
export function selectEnrichedPersonalEmail(
  personId: string,
  value: ContactEnrichmentValue,
  resultingContacts: readonly Readonly<{
    id: string;
    personId: string;
    normalizedValue: string;
    addressType: "personal" | "business" | "unknown";
    verification: ContactVerification;
    invalidated: boolean;
  }>[],
): string | null {
  if (value.identityMatch !== "matched") return null;
  for (const observation of value.personalObservations) {
    if (observation.providerStatus !== "deliverable") continue;
    const selected = resultingContacts.find(
      (contact) =>
        contact.personId === personId &&
        contact.normalizedValue === observation.normalizedValue &&
        contact.addressType === "personal" &&
        contact.verification === "verified" &&
        !contact.invalidated,
    );
    if (selected) return selected.id;
  }
  return null;
}

export type ContactEnrichmentDisposition =
  "verified_personal" | "unverified" | "invalid" | "work_only" | "not_found";

/** Provider failures have no disposition: callers must keep the member pending. */
export function classifyContactEnrichment(
  value: ContactEnrichmentValue,
  selectedContactMethodId: string | null,
): ContactEnrichmentDisposition {
  if (value.identityMatch !== "matched") return "not_found";
  if (
    selectedContactMethodId !== null &&
    value.personalObservations.some(
      (item) => item.providerStatus === "deliverable",
    )
  )
    return "verified_personal";
  if (value.personalObservations.length > 0) {
    return value.personalObservations.every(
      (item) => item.providerStatus === "invalid",
    )
      ? "invalid"
      : "unverified";
  }
  return value.discardedBusinessCount > 0 ? "work_only" : "not_found";
}
