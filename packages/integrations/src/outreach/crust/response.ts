import {
  mapContactProviderStatus,
  normalizeSuppressionEmail,
  normalizeSuppressionLinkedInUrl,
  type ContactEnrichmentValue,
} from "@provena/domain";
import { z } from "zod";

export const contactEnrichmentRequestSchema = z.strictObject({
  profileUrl: z
    .string()
    .min(1)
    .max(4096)
    .refine((url) => normalizeSuppressionLinkedInUrl(url).ok),
});

const personalEmailSchema = z.object({
  email: z
    .string()
    .max(254)
    .refine((email) => normalizeSuppressionEmail(email).ok),
  // Missing/novel/unsafe values become a closed unrecognized token, not raw provenance.
  status: z.unknown().optional(),
});

export const contactEnrichmentEnvelopeSchema = z
  .array(
    z.object({
      matched_on: z.string().min(1).max(4096),
      match_type: z.literal("professional_network_profile_url"),
      match_status: z.enum(["matched", "not_found", "redacted"]).optional(),
      matches: z
        .array(
          z.object({
            confidence_score: z.number().min(0).max(1),
            person_data: z.object({
              contact: z.object({
                personal_emails: z.array(personalEmailSchema).max(50),
                // Only the count crosses this boundary; no business email is copied or validated as personal.
                business_emails: z.array(z.unknown()).max(100).optional(),
              }),
            }),
          }),
        )
        .max(50),
    }),
  )
  .length(1);

export const emptyContactEnrichmentValue: ContactEnrichmentValue =
  Object.freeze({
    identityMatch: "none",
    personalObservations: [],
    discardedBusinessCount: 0,
    unrecognizedStatusCount: 0,
  });

/** Documented/synthetic contract, not proof that this account has endpoint access. */
export function parseContactEnrichmentResponse(
  input: unknown,
  requestedProfileUrl: string,
): ContactEnrichmentValue | null {
  const parsed = contactEnrichmentEnvelopeSchema.safeParse(input);
  if (!parsed.success) return null;
  const envelope = parsed.data[0];
  if (!envelope) return null;
  const requested = normalizeSuppressionLinkedInUrl(requestedProfileUrl);
  const matched = normalizeSuppressionLinkedInUrl(envelope.matched_on);
  if (
    !requested.ok ||
    !matched.ok ||
    requested.value.normalizedValue !== matched.value.normalizedValue
  )
    return null;
  if (
    (envelope.match_status === "not_found" ||
      envelope.match_status === "redacted") &&
    envelope.matches.length !== 0
  )
    return null;
  if (envelope.match_status === "matched" && envelope.matches.length === 0)
    return null;
  if (envelope.matches.length === 0) return emptyContactEnrichmentValue;
  const match = envelope.matches[0];
  if (!match || envelope.matches.length !== 1 || match.confidence_score !== 1) {
    return { ...emptyContactEnrichmentValue, identityMatch: "uncertain" };
  }
  const personalObservations = match.person_data.contact.personal_emails.map(
    (item) => {
      const normalized = normalizeSuppressionEmail(item.email);
      // The schema already checked this; retaining the check avoids a boundary cast.
      if (!normalized.ok) return null;
      return {
        emailAddress: item.email,
        normalizedValue: normalized.value.normalizedValue,
        ...mapContactProviderStatus(item.status),
      };
    },
  );
  if (personalObservations.some((item) => item === null)) return null;
  const observations = personalObservations.filter((item) => item !== null);
  return {
    identityMatch: "matched",
    personalObservations: observations,
    discardedBusinessCount:
      match.person_data.contact.business_emails?.length ?? 0,
    unrecognizedStatusCount: observations.filter(
      (item) => item.providerStatus === "unrecognized",
    ).length,
  };
}
