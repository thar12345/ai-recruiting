import {
  normalizeInboxLocalPart,
  normalizeSendingIdentity,
  normalizeSendingDomainName,
} from "./sending-identity.ts";

/**
 * Portable claims for one deliberately bounded live-provider acceptance run.
 *
 * This module only defines data and canonical bytes. Signing belongs to the
 * Node integration adapter. A permit is an additional authorization operand;
 * it never replaces the ordinary Member, database, release-gate, or provider
 * checks at an effect boundary.
 */

/**
 * Deliberately distinct from the zero-authority preview/snapshot scaffold's
 * `provena-local-outreach-acceptance` audience. A snapshot cannot be relabelled
 * or verified as a permit: conversion must validate its private source again,
 * build these closed claims, and sign the permit-specific domain-separated
 * bytes in the server-only adapter.
 */
export const liveLocalOutreachPermitAudience =
  "provena-live-local-outreach" as const;
export const liveLocalOutreachPermitSchemaVersion = 1 as const;
export const liveLocalOutreachPermitMaximumTtlMs = 15 * 60 * 1_000;
export const liveLocalOutreachPermitPhases = [
  "contact_enrichment",
  "outreach_execution",
  "sending_setup",
] as const;

export type LiveLocalOutreachPermitPhase =
  (typeof liveLocalOutreachPermitPhases)[number];

export const liveLocalOutreachCapabilities = [
  "campaign_mutation",
  "contact_enrichment",
  "email_send",
  "instantly_order",
  "recipient_release",
] as const;

export type LiveLocalOutreachCapability =
  (typeof liveLocalOutreachCapabilities)[number];

export const liveLocalOutreachAbsoluteBounds = Object.freeze({
  campaignMutations: 5,
  contactEnrichmentCalls: 3,
  contactEnrichmentCredits: 6,
  orders: 1,
  recipients: 3,
  sends: 9,
});

export const liveLocalOutreachCampaignMutationOperations = [
  "activate",
  "configureDay",
  "create",
  "pause",
  "update",
] as const;

export type LiveLocalOutreachCampaignMutationOperation =
  (typeof liveLocalOutreachCampaignMutationOperations)[number];

export type LiveLocalOutreachCampaignMutationBounds = Readonly<
  Record<LiveLocalOutreachCampaignMutationOperation, 0 | 1>
>;

export type LiveLocalOutreachPermitBounds = Readonly<{
  campaignMutations: number;
  contactEnrichmentCalls: number;
  /**
   * Operator-authorized liability ceiling. This is not evidence that Crustdata
   * can enforce the ceiling for a request with plural matches; provider-side
   * cost proof is still required immediately before the paid HTTP effect.
   */
  contactEnrichmentCredits: number;
  orders: number;
  recipients: number;
  sends: number;
}>;

export type LiveLocalOutreachPermitSubject = Readonly<{
  candidacyId: string;
  personId: string;
  /** Domain-separated keyed digest only; the private address stays outside claims. */
  testRecipient: Readonly<{ digest: string; kind: "hmac-sha256" }>;
}>;

type LiveLocalOutreachPermitBaseClaimsV1 = Readonly<{
  actorMemberId: string;
  audience: typeof liveLocalOutreachPermitAudience;
  bounds: LiveLocalOutreachPermitBounds;
  campaignId: string;
  campaignMutationBounds?: LiveLocalOutreachCampaignMutationBounds;
  campaignVersionId?: string;
  capabilities: readonly LiveLocalOutreachCapability[];
  companyId: string;
  databaseIdentity: string;
  expiresAt: string;
  issuedAt: string;
  roleId: string;
  /**
   * Immutable ledger identity for one issuance. Pausing is enforced by the
   * database ledger, not by changing these signed bytes. Reissuing requires a
   * fresh runId, timestamps, signature and independent counters.
   */
  runId: string;
  schemaVersion: typeof liveLocalOutreachPermitSchemaVersion;
  subjects: readonly LiveLocalOutreachPermitSubject[];
}>;

export type LiveLocalOutreachPermitClaimsV1 =
  | (LiveLocalOutreachPermitBaseClaimsV1 &
      Readonly<{
        phase: "sending_setup";
        campaignMutationBounds?: never;
        campaignVersionId?: never;
        sendingInboxId?: never;
        sendingPlanDigest: string;
      }>)
  | (LiveLocalOutreachPermitBaseClaimsV1 &
      Readonly<{
        phase: "contact_enrichment";
        campaignMutationBounds?: never;
        campaignVersionId?: never;
        sendingInboxId?: never;
        sendingPlanDigest?: never;
      }>)
  | (LiveLocalOutreachPermitBaseClaimsV1 &
      Readonly<{
        campaignMutationBounds?: LiveLocalOutreachCampaignMutationBounds;
        campaignVersionId: string;
        phase: "outreach_execution";
        sendingInboxId: string;
        sendingPlanDigest?: never;
      }>);

export type LiveLocalSendingPlanV1 = Readonly<{
  domainName: string;
  mailboxes: readonly Readonly<{
    firstName: string;
    lastName: string;
    localPart: string;
    title: string;
  }>[];
  orderType: "dfy";
  product: "google";
  schemaVersion: 1;
}>;

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const sha256IdentityPattern = /^sha256:[0-9a-f]{64}$/;
const keyedRecipientDigestPattern = /^hmac-sha256:[0-9a-f]{64}$/;
const canonicalEmailPattern =
  /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

const claimKeys = [
  "actorMemberId",
  "audience",
  "bounds",
  "campaignId",
  "campaignMutationBounds",
  "campaignVersionId",
  "capabilities",
  "companyId",
  "databaseIdentity",
  "expiresAt",
  "issuedAt",
  "phase",
  "roleId",
  "runId",
  "schemaVersion",
  "sendingInboxId",
  "sendingPlanDigest",
  "subjects",
] as const;
const requiredClaimKeys = claimKeys.filter(
  (key) =>
    key !== "campaignMutationBounds" &&
    key !== "campaignVersionId" &&
    key !== "sendingInboxId" &&
    key !== "sendingPlanDigest",
);
const boundKeys = [
  "campaignMutations",
  "contactEnrichmentCalls",
  "contactEnrichmentCredits",
  "orders",
  "recipients",
  "sends",
] as const;
const campaignMutationBoundKeys = liveLocalOutreachCampaignMutationOperations;
const subjectKeys = ["candidacyId", "personId", "testRecipient"] as const;
const sendingPlanKeys = [
  "domainName",
  "mailboxes",
  "orderType",
  "product",
  "schemaVersion",
] as const;
const sendingPlanMailboxKeys = [
  "firstName",
  "lastName",
  "localPart",
  "title",
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
  required: readonly string[] = allowed,
): boolean {
  const keys = Object.keys(value);
  return (
    keys.every((key) => allowed.includes(key)) &&
    required.every((key) => Object.hasOwn(value, key))
  );
}

function isCanonicalUuid(value: unknown): value is string {
  return typeof value === "string" && canonicalUuidPattern.test(value);
}

function isCanonicalInstant(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const milliseconds = Date.parse(value);
  return (
    Number.isFinite(milliseconds) &&
    new Date(milliseconds).toISOString() === value
  );
}

/**
 * Normalize the order plus the complete Provena sender identity whose digest a
 * setup permit binds. Title is included even though the provider order endpoint
 * does not accept it: Provena uses it in every composed sender closing. Names,
 * titles and the domain remain private digest input and never enter claims.
 */
export function parseLiveLocalSendingPlanV1(
  input: unknown,
): LiveLocalSendingPlanV1 | null {
  if (!isRecord(input) || !hasExactKeys(input, sendingPlanKeys)) return null;
  const domain = normalizeSendingDomainName(input.domainName);
  if (
    input.schemaVersion !== 1 ||
    input.orderType !== "dfy" ||
    input.product !== "google" ||
    !domain.ok ||
    !Array.isArray(input.mailboxes) ||
    input.mailboxes.length < 1 ||
    input.mailboxes.length > 3
  )
    return null;
  const mailboxes: Array<LiveLocalSendingPlanV1["mailboxes"][number]> = [];
  const localParts = new Set<string>();
  for (const item of input.mailboxes) {
    if (!isRecord(item) || !hasExactKeys(item, sendingPlanMailboxKeys))
      return null;
    const localPart = normalizeInboxLocalPart(item.localPart);
    const identity = normalizeSendingIdentity({
      firstName: item.firstName,
      lastName: item.lastName,
      title: item.title,
    });
    if (!localPart.ok || !identity.ok) return null;
    if (localParts.has(localPart.value)) return null;
    localParts.add(localPart.value);
    mailboxes.push(
      Object.freeze({
        firstName: identity.value.firstName,
        lastName: identity.value.lastName,
        localPart: localPart.value,
        title: identity.value.title,
      }),
    );
  }
  return Object.freeze({
    domainName: domain.value,
    mailboxes: Object.freeze(
      mailboxes.sort((left, right) =>
        left.localPart < right.localPart
          ? -1
          : left.localPart > right.localPart
            ? 1
            : 0,
      ),
    ),
    orderType: "dfy",
    product: "google",
    schemaVersion: 1,
  });
}

function parseBounds(value: unknown): LiveLocalOutreachPermitBounds | null {
  if (!isRecord(value) || !hasExactKeys(value, boundKeys)) return null;
  for (const key of boundKeys) {
    const item = value[key];
    if (
      typeof item !== "number" ||
      !Number.isSafeInteger(item) ||
      item < 0 ||
      item > liveLocalOutreachAbsoluteBounds[key]
    )
      return null;
  }
  return Object.freeze({
    campaignMutations: value.campaignMutations as number,
    contactEnrichmentCalls: value.contactEnrichmentCalls as number,
    contactEnrichmentCredits: value.contactEnrichmentCredits as number,
    orders: value.orders as number,
    recipients: value.recipients as number,
    sends: value.sends as number,
  });
}

function parseCampaignMutationBounds(
  value: unknown,
): LiveLocalOutreachCampaignMutationBounds | null {
  if (!isRecord(value) || !hasExactKeys(value, campaignMutationBoundKeys))
    return null;
  for (const key of campaignMutationBoundKeys) {
    if (value[key] !== 0 && value[key] !== 1) return null;
  }
  return Object.freeze({
    activate: value.activate as 0 | 1,
    configureDay: value.configureDay as 0 | 1,
    create: value.create as 0 | 1,
    pause: value.pause as 0 | 1,
    update: value.update as 0 | 1,
  });
}

function parseRecipient(
  value: unknown,
): LiveLocalOutreachPermitSubject["testRecipient"] | null {
  if (
    !isRecord(value) ||
    value.kind !== "hmac-sha256" ||
    !hasExactKeys(value, ["digest", "kind"]) ||
    typeof value.digest !== "string" ||
    !keyedRecipientDigestPattern.test(value.digest)
  )
    return null;
  return Object.freeze({ digest: value.digest, kind: "hmac-sha256" });
}

/** Canonical form the immediate private boundary SHA-256s for claim matching. */
export function canonicalLiveLocalTestRecipientAddress(
  input: string,
): string | null {
  const canonical = input.trim().normalize("NFC").toLowerCase();
  return canonical.length <= 254 && canonicalEmailPattern.test(canonical)
    ? canonical
    : null;
}

function recipientIdentity(subject: LiveLocalOutreachPermitSubject): string {
  return subject.testRecipient.digest;
}

function parseSubjects(
  value: unknown,
): readonly LiveLocalOutreachPermitSubject[] | null {
  // The acceptance snapshot and durable ledger both bind one exact
  // three-candidate cohort. No phase may silently authorize a partial cohort.
  if (!Array.isArray(value) || value.length !== 3) return null;
  const subjects: LiveLocalOutreachPermitSubject[] = [];
  const candidacyIds = new Set<string>();
  const personIds = new Set<string>();
  const recipients = new Set<string>();
  for (const item of value) {
    if (!isRecord(item) || !hasExactKeys(item, subjectKeys)) return null;
    if (!isCanonicalUuid(item.candidacyId) || !isCanonicalUuid(item.personId))
      return null;
    const testRecipient = parseRecipient(item.testRecipient);
    if (testRecipient === null) return null;
    const subject = Object.freeze({
      candidacyId: item.candidacyId,
      personId: item.personId,
      testRecipient,
    });
    const recipient = recipientIdentity(subject);
    if (
      candidacyIds.has(subject.candidacyId) ||
      personIds.has(subject.personId) ||
      recipients.has(recipient)
    )
      return null;
    candidacyIds.add(subject.candidacyId);
    personIds.add(subject.personId);
    recipients.add(recipient);
    subjects.push(subject);
  }
  return Object.freeze(
    subjects.sort((left, right) =>
      left.candidacyId < right.candidacyId
        ? -1
        : left.candidacyId > right.candidacyId
          ? 1
          : 0,
    ),
  );
}

function parseCapabilities(
  value: unknown,
): readonly LiveLocalOutreachCapability[] | null {
  if (!Array.isArray(value) || value.length < 1) return null;
  const capabilities = value.filter(
    (item): item is LiveLocalOutreachCapability =>
      typeof item === "string" &&
      liveLocalOutreachCapabilities.includes(
        item as LiveLocalOutreachCapability,
      ),
  );
  if (
    capabilities.length !== value.length ||
    new Set(capabilities).size !== value.length
  )
    return null;
  return Object.freeze([...capabilities].sort());
}

function capabilitiesMatchBounds(
  capabilities: readonly LiveLocalOutreachCapability[],
  bounds: LiveLocalOutreachPermitBounds,
): boolean {
  const required: Readonly<Record<LiveLocalOutreachCapability, number>> = {
    campaign_mutation: bounds.campaignMutations,
    contact_enrichment: Math.max(
      bounds.contactEnrichmentCalls,
      bounds.contactEnrichmentCredits,
    ),
    email_send: bounds.sends,
    instantly_order: bounds.orders,
    recipient_release: bounds.recipients,
  };
  return liveLocalOutreachCapabilities.every(
    (capability) =>
      capabilities.includes(capability) === required[capability] > 0,
  );
}

/** Parse, close, and deterministically order an untrusted v1 claims object. */
export function parseLiveLocalOutreachPermitClaimsV1(
  input: unknown,
): LiveLocalOutreachPermitClaimsV1 | null {
  if (!isRecord(input) || !hasExactKeys(input, claimKeys, requiredClaimKeys))
    return null;
  const hasSendingInboxId = Object.hasOwn(input, "sendingInboxId");
  const hasSendingPlanDigest = Object.hasOwn(input, "sendingPlanDigest");
  const hasCampaignMutationBounds = Object.hasOwn(
    input,
    "campaignMutationBounds",
  );
  const hasCampaignVersionId = Object.hasOwn(input, "campaignVersionId");
  if (
    input.schemaVersion !== liveLocalOutreachPermitSchemaVersion ||
    input.audience !== liveLocalOutreachPermitAudience ||
    !isCanonicalUuid(input.actorMemberId) ||
    !isCanonicalUuid(input.runId) ||
    !isCanonicalUuid(input.companyId) ||
    !isCanonicalUuid(input.roleId) ||
    !isCanonicalUuid(input.campaignId) ||
    !liveLocalOutreachPermitPhases.includes(
      input.phase as LiveLocalOutreachPermitPhase,
    ) ||
    typeof input.databaseIdentity !== "string" ||
    !sha256IdentityPattern.test(input.databaseIdentity) ||
    !isCanonicalInstant(input.issuedAt) ||
    !isCanonicalInstant(input.expiresAt)
  )
    return null;

  const issuedAtMs = Date.parse(input.issuedAt);
  const expiresAtMs = Date.parse(input.expiresAt);
  if (
    expiresAtMs <= issuedAtMs ||
    expiresAtMs - issuedAtMs > liveLocalOutreachPermitMaximumTtlMs
  )
    return null;

  const bounds = parseBounds(input.bounds);
  const capabilities = parseCapabilities(input.capabilities);
  const subjects = parseSubjects(input.subjects);
  const campaignMutationBounds = hasCampaignMutationBounds
    ? parseCampaignMutationBounds(input.campaignMutationBounds)
    : null;
  const campaignMutationTotal = campaignMutationBounds
    ? campaignMutationBoundKeys.reduce(
        (total, key) => total + campaignMutationBounds[key],
        0,
      )
    : 0;
  if (
    bounds === null ||
    capabilities === null ||
    subjects === null ||
    !capabilitiesMatchBounds(capabilities, bounds) ||
    hasCampaignMutationBounds !== capabilities.includes("campaign_mutation") ||
    (hasCampaignMutationBounds && campaignMutationBounds === null) ||
    bounds.campaignMutations !== campaignMutationTotal ||
    bounds.contactEnrichmentCalls > subjects.length ||
    bounds.recipients > subjects.length ||
    bounds.sends > subjects.length * 3 ||
    bounds.contactEnrichmentCredits > subjects.length * 2 ||
    (bounds.contactEnrichmentCalls === 0) !==
      (bounds.contactEnrichmentCredits === 0) ||
    bounds.contactEnrichmentCredits < bounds.contactEnrichmentCalls
  )
    return null;

  // Every retry consumes the same signed ceilings. There is no hidden retry
  // allowance: a replacement CE call displaces another subject's call, and
  // three sends per subject is the complete maximum sequence liability. A
  // paused ledger run must refuse new reservations; an already-reserved effect
  // may only be settled/reconciled. Resuming authority requires a newly signed
  // permit with a fresh runId rather than mutating or extending these claims.

  if (input.phase === "sending_setup") {
    if (
      hasCampaignMutationBounds ||
      hasCampaignVersionId ||
      hasSendingInboxId ||
      !hasSendingPlanDigest ||
      typeof input.sendingPlanDigest !== "string" ||
      !sha256IdentityPattern.test(input.sendingPlanDigest) ||
      capabilities.length !== 1 ||
      capabilities[0] !== "instantly_order"
    )
      return null;
  } else if (input.phase === "contact_enrichment") {
    if (
      hasCampaignMutationBounds ||
      hasCampaignVersionId ||
      hasSendingInboxId ||
      hasSendingPlanDigest ||
      subjects.length !== 3 ||
      capabilities.length !== 1 ||
      capabilities[0] !== "contact_enrichment" ||
      bounds.contactEnrichmentCalls < 1 ||
      bounds.contactEnrichmentCalls > subjects.length ||
      bounds.contactEnrichmentCredits < bounds.contactEnrichmentCalls ||
      bounds.contactEnrichmentCredits > subjects.length * 2 ||
      bounds.orders !== 0 ||
      bounds.campaignMutations !== 0 ||
      bounds.recipients !== 0 ||
      bounds.sends !== 0
    )
      return null;
  } else if (
    input.phase !== "outreach_execution" ||
    !hasCampaignVersionId ||
    !isCanonicalUuid(input.campaignVersionId) ||
    !hasSendingInboxId ||
    !isCanonicalUuid(input.sendingInboxId) ||
    hasSendingPlanDigest ||
    capabilities.includes("instantly_order") ||
    capabilities.includes("contact_enrichment")
  ) {
    return null;
  }

  const base = {
    actorMemberId: input.actorMemberId,
    audience: liveLocalOutreachPermitAudience,
    bounds,
    campaignId: input.campaignId,
    capabilities,
    companyId: input.companyId,
    databaseIdentity: input.databaseIdentity,
    expiresAt: input.expiresAt,
    issuedAt: input.issuedAt,
    phase: input.phase,
    roleId: input.roleId,
    runId: input.runId,
    schemaVersion: liveLocalOutreachPermitSchemaVersion,
    subjects,
  } as const;
  if (input.phase === "sending_setup") {
    return Object.freeze({
      ...base,
      phase: "sending_setup",
      sendingPlanDigest: input.sendingPlanDigest as string,
    });
  }
  if (input.phase === "contact_enrichment") {
    return Object.freeze({ ...base, phase: "contact_enrichment" });
  }
  return Object.freeze({
    ...base,
    ...(campaignMutationBounds === null ? {} : { campaignMutationBounds }),
    campaignVersionId: input.campaignVersionId as string,
    phase: "outreach_execution",
    sendingInboxId: input.sendingInboxId as string,
  });
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value === "boolean" || typeof value === "string")
    return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value))
      throw new TypeError("invalid_canonical_number");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (isRecord(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
      .join(",")}}`;
  }
  throw new TypeError("invalid_canonical_value");
}

/** UTF-8 bytes signed by the server-only crypto adapter. */
export function canonicalLiveLocalOutreachPermitClaimsBytes(
  input: LiveLocalOutreachPermitClaimsV1,
): Uint8Array {
  const claims = parseLiveLocalOutreachPermitClaimsV1(input);
  if (claims === null) throw new TypeError("invalid_live_local_permit_claims");
  return new TextEncoder().encode(canonicalJson(claims));
}

/** UTF-8 canonical plan bytes used only as input to a server-side digest. */
export function canonicalLiveLocalSendingPlanBytes(
  input: LiveLocalSendingPlanV1,
): Uint8Array {
  const plan = parseLiveLocalSendingPlanV1(input);
  if (plan === null) throw new TypeError("invalid_live_local_sending_plan");
  return new TextEncoder().encode(canonicalJson(plan));
}
