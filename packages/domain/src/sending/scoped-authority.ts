/** A protected, current-day projection of a separately approved scoped grant.
 * It is not a provider capability claim or a bearer permit. SQL must recheck
 * the current grant and actual effect ownership at every dispatch boundary. */
export type ScopedSendingAuthority = Readonly<{
  kind: "scoped_acceptance_v1";
  grantId: string;
  generation: number;
  campaignId: string;
  providerCampaignId: string;
  sendingInboxId: string;
  providerConnectionId: string;
  sourceVersionId: string;
  payloadSha256: string;
  memberIds: readonly string[];
  policyDay: string;
  opensAt: number;
  closesAt: number;
  validUntil: number;
  totalAllowance: number;
  lifetimeLiabilityLimit: number;
}>;

export type ScopedSendingAuthorityContext = Readonly<
  Pick<
    ScopedSendingAuthority,
    | "campaignId"
    | "providerCampaignId"
    | "sendingInboxId"
    | "providerConnectionId"
    | "sourceVersionId"
    | "payloadSha256"
    | "policyDay"
    | "opensAt"
    | "closesAt"
    | "totalAllowance"
  > & { now: number }
>;

const keys = [
  "kind",
  "grantId",
  "generation",
  "campaignId",
  "providerCampaignId",
  "sendingInboxId",
  "providerConnectionId",
  "sourceVersionId",
  "payloadSha256",
  "memberIds",
  "policyDay",
  "opensAt",
  "closesAt",
  "validUntil",
  "totalAllowance",
  "lifetimeLiabilityLimit",
] as const;
const uuid = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
    value,
  );
const positive = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;
const instant = (value: unknown): value is number =>
  positive(value) && Number.isFinite(new Date(value).getTime());

export function parseScopedSendingAuthority(
  value: unknown,
): ScopedSendingAuthority | null {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    return null;
  const row = value as Record<string, unknown>;
  if (
    Object.keys(row).length !== keys.length ||
    !keys.every((key) => Object.hasOwn(row, key)) ||
    row.kind !== "scoped_acceptance_v1" ||
    ![
      row.grantId,
      row.campaignId,
      row.providerCampaignId,
      row.sendingInboxId,
      row.providerConnectionId,
      row.sourceVersionId,
    ].every(uuid) ||
    !positive(row.generation) ||
    typeof row.payloadSha256 !== "string" ||
    !/^[a-f0-9]{64}$/.test(row.payloadSha256) ||
    !Array.isArray(row.memberIds) ||
    row.memberIds.length < 1 ||
    row.memberIds.length > 4 ||
    !row.memberIds.every(uuid) ||
    new Set(row.memberIds).size !== row.memberIds.length ||
    row.lifetimeLiabilityLimit !== row.memberIds.length * 3 ||
    !positive(row.totalAllowance) ||
    row.totalAllowance > 30 ||
    !instant(row.opensAt) ||
    !instant(row.closesAt) ||
    !instant(row.validUntil) ||
    row.opensAt >= row.closesAt ||
    row.closesAt > row.validUntil ||
    row.closesAt - row.opensAt > 86_400_000 ||
    typeof row.policyDay !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(row.policyDay)
  )
    return null;
  const day = new Date(`${row.policyDay}T00:00:00.000Z`);
  if (
    !Number.isFinite(day.getTime()) ||
    day.toISOString().slice(0, 10) !== row.policyDay
  )
    return null;
  return Object.freeze({
    ...row,
    memberIds: Object.freeze([...row.memberIds]),
  }) as ScopedSendingAuthority;
}

/** Compare protected scope to the actual prepared operation, with a fresh clock.
 * This necessary local check never replaces durable admission or proves remote
 * enforcement of a cap, window or lifetime physical-send bound. */
export function checkScopedSendingAuthority(
  value: unknown,
  context: ScopedSendingAuthorityContext,
): boolean {
  const authority = parseScopedSendingAuthority(value);
  return (
    authority !== null &&
    Number.isFinite(context.now) &&
    context.now >= authority.opensAt &&
    context.now < authority.closesAt &&
    context.now < authority.validUntil &&
    (
      [
        "campaignId",
        "providerCampaignId",
        "sendingInboxId",
        "providerConnectionId",
        "sourceVersionId",
        "payloadSha256",
        "policyDay",
        "opensAt",
        "closesAt",
        "totalAllowance",
      ] as const
    ).every((key) => authority[key] === context[key])
  );
}
