const eventTypePattern = /^[a-z][a-z0-9_]{0,119}$/u;
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;

export type InstantlyDeliveryIdentityFields = Readonly<{
  eventType: string;
  leadEmail: string | null;
  occurredAt: Date;
  providerCampaignId: string | null;
  providerEmailId: string | null;
  stepOrdinal: number | null;
}>;

function normalizedIdentity(
  input: InstantlyDeliveryIdentityFields,
): InstantlyDeliveryIdentityFields | null {
  const leadEmail = input.leadEmail?.trim().toLowerCase() ?? null;
  const providerCampaignId = input.providerCampaignId?.toLowerCase() ?? null;
  if (
    !eventTypePattern.test(input.eventType) ||
    !Number.isFinite(input.occurredAt.valueOf()) ||
    (leadEmail !== null &&
      (leadEmail.length > 320 || !emailPattern.test(leadEmail))) ||
    (providerCampaignId !== null && !uuidPattern.test(providerCampaignId)) ||
    (input.providerEmailId !== null &&
      (input.providerEmailId.length < 1 ||
        input.providerEmailId.length > 255)) ||
    (input.stepOrdinal !== null &&
      (!Number.isInteger(input.stepOrdinal) ||
        input.stepOrdinal < 0 ||
        input.stepOrdinal > 10_000))
  ) {
    return null;
  }
  return Object.freeze({ ...input, leadEmail, providerCampaignId });
}

export function canonicalInstantlyDeliveryIdentity(
  input: InstantlyDeliveryIdentityFields,
): string {
  const checked = normalizedIdentity(input);
  if (checked === null) {
    throw new TypeError("invalid_instantly_delivery_identity");
  }
  return JSON.stringify({
    namespace: "instantly-delivery-v1",
    event_type: checked.eventType,
    timestamp: checked.occurredAt.toISOString(),
    campaign_id: checked.providerCampaignId,
    lead_email: checked.leadEmail,
    step: checked.stepOrdinal,
    email_id: checked.providerEmailId,
  });
}

export async function deriveInstantlyDeliveryKey(
  input: InstantlyDeliveryIdentityFields,
): Promise<string> {
  const source = new TextEncoder().encode(
    canonicalInstantlyDeliveryIdentity(input),
  );
  const digest = await globalThis.crypto.subtle.digest("SHA-256", source);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}
