import {
  checkSendingDayControl,
  checkScopedSendingAuthority,
  parseScopedSendingAuthority,
  type ScopedSendingAuthority,
  deriveSendingDayAllowance,
  parseSendingControlIntent,
  parseSendingControlFence,
  parseSendingDayPolicy,
  resolveSendingDayWindow,
  sameSendingControlIntent,
  sendingDayProofRequirements,
  sendingPolicyDayAt,
  type SendingControlFence,
  type SendingControlIntent,
  type SendingDayAuthorizationSnapshot,
  type SendingDayPolicy,
  type SendingDayProofRequirement,
  type SendingHistoryDay,
  type SendingWindow,
} from "@provena/domain";

import type { CampaignBodySanitizerPort } from "./campaign-copy.ts";
import {
  campaignNewLeadCeiling,
  type SendingCampaignDay,
  type SendingCampaignPort,
} from "./sending-campaign-port.ts";
import {
  executeSendingControl,
  type ExecuteSendingControlResult,
  type SendingControlEffect,
  type SendingControlObservation,
  type SendingControlReceipt,
  type SendingControlRefusal,
  type SendingControlStore,
} from "./sending-controls.ts";
import {
  serializeProviderCampaign,
  type ProviderCampaignCopyInput,
  type ProviderCampaignSerialization,
} from "./sending/serialize-campaign.ts";

export const sendingDayAuthorizationCallers = Object.freeze([
  "launch",
  "join",
  "daily_opening",
  "resume",
  "resume_sends",
] as const);
export type SendingDayAuthorizationCaller =
  (typeof sendingDayAuthorizationCallers)[number];
export type SendingDayAuthorizationRequest = Readonly<{
  providerCampaignId: string;
  requestOutboxId: string;
  caller: SendingDayAuthorizationCaller;
  correlationId: string;
}>;
export type SendingDaySettlementContinuation = Readonly<{
  intent: SendingControlIntent;
  fence: SendingControlFence;
}>;

/** Immutable source of a queued day control, not provider evidence or permission.
 * The full history begins at the canonical first possible send day; a convenient
 * recent page cannot establish a ramp restart. Current-day sends are separate. */
export type SendingDayPolicySource = Readonly<{
  externalId: string;
  mailboxEmail: string;
  policyRevision: string;
  policyDay: string;
  policy: SendingDayPolicy;
  firstPossibleSendDay: string;
  history: readonly SendingHistoryDay[];
  providerReportedCap: number | null;
  totalAllowance: number;
  copy: ProviderCampaignCopyInput;
}>;
export type SendingDayControlSource =
  | SendingDayPolicySource
  | Readonly<{
      /** Pausing must not depend on healthy copy/history or activation proof. */
      externalId: string;
      mailboxEmail: string;
    }>;

/** Loaded afresh between controls; never hash mutable gates into a request or
 * turn these application operands into a replacement for M9's locked recheck. */
export type SendingDaySafety = Readonly<{
  countsComplete: boolean;
  priorOutcomesComplete: boolean;
  unresolvedControl: boolean;
  lifecycleReady: boolean;
  reviewCurrent: boolean;
  campaignHeld: boolean;
  mailboxHeld: boolean;
  remainingObligationsComplete: boolean;
  /** Exact prior owned inactive readback or independently proven day expiry. */
  inactivity: "confirmed" | "verified_expiry" | "unavailable";
  authorization: SendingDayAuthorizationSnapshot | null;
}> &
  (
    | Readonly<{
        verifiedCapabilities: readonly SendingDayProofRequirement[];
        scopedAuthority?: never;
      }>
    | Readonly<{
        scopedAuthority: ScopedSendingAuthority;
        verifiedCapabilities?: never;
      }>
  );

export type SendingDayControlStep = Readonly<{
  outcome: "control";
  request: SendingDayAuthorizationRequest;
  intent: SendingControlIntent;
  source: SendingDayControlSource;
  safety: SendingDaySafety | null;
}>;
export type SendingDayReadback = Readonly<{
  authorization: SendingDayAuthorizationSnapshot;
  externalId: string;
  sourceVersionId: string;
  payloadSha256: string;
}>;

/** M9 owns request allocation and progression, including a distinct authorize_day
 * transition UUID for configure_day versus the edited-Resume update UUID. It
 * loads the actual trigger association and next immutable head after every
 * settlement. No queue allocation or actor/health-hold mutation occurs here.
 *
 * Settle is the SAME atomic queue/effect/business settlement as SND05, extended
 * only with validated safe readback. It compares both fences, full input hash,
 * day/generation/policy/source association and fresh protected facts before
 * installing authorization. An expired/stale completion is evidence only. A
 * separate proof write, unconditional success projection or generic effect
 * completion after this call would violate the contract.
 *
 * The next load and ordinary control recheck must consume this persisted proof;
 * the application never feeds its in-memory readback straight into activation.
 * Resume sends while Role-paused returns a closed result without a provider
 * control: the Member command alone clears its eligible health hold. Follow-up
 * renewal has no queue-count/capacity or first-Launch eligible-member operand. */
export interface SendingDayAuthorizationStore {
  loadNext(request: SendingDayAuthorizationRequest): Promise<
    | SendingDayControlStep
    | Readonly<{
        outcome: "complete" | "waiting_window" | "blocked";
        request: SendingDayAuthorizationRequest;
      }>
  >;
  settle(
    input: Readonly<{
      intent: SendingControlIntent;
      fence: SendingControlFence;
      observation: SendingControlObservation;
      correlationId: string;
      readback: SendingDayReadback | null;
    }>,
  ): Promise<
    | Readonly<{ outcome: "settled"; receipt: SendingControlReceipt }>
    | Readonly<{ outcome: "stale" }>
  >;
}

export type EnsureSendingDayAuthorizationResult =
  | Readonly<{
      outcome:
        "complete" | "waiting_window" | "blocked" | "unavailable" | "continue";
    }>
  | Readonly<{
      outcome: "control_result";
      intent: SendingControlIntent;
      result: Exclude<
        ExecuteSendingControlResult,
        { outcome: "settlement_unknown" }
      >;
    }>
  | Readonly<{
      outcome: "settlement_unknown";
      continuation: SendingDaySettlementContinuation;
    }>;

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : null;
}
function exact(value: Record<string, unknown>, keys: readonly string[]) {
  return (
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}
function uuid(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(
      value,
    )
  );
}
function natural(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
function parseRequest(value: unknown): SendingDayAuthorizationRequest | null {
  const item = record(value);
  const caller = sendingDayAuthorizationCallers.find(
    (caller) => caller === item?.caller,
  );
  return item !== null &&
    exact(item, [
      "providerCampaignId",
      "requestOutboxId",
      "caller",
      "correlationId",
    ]) &&
    caller !== undefined &&
    uuid(item.providerCampaignId) &&
    uuid(item.requestOutboxId) &&
    uuid(item.correlationId)
    ? Object.freeze({
        providerCampaignId: item.providerCampaignId,
        requestOutboxId: item.requestOutboxId,
        caller,
        correlationId: item.correlationId,
      })
    : null;
}
function sameRequest(
  left: SendingDayAuthorizationRequest,
  right: SendingDayAuthorizationRequest,
) {
  return (
    left.providerCampaignId === right.providerCampaignId &&
    left.requestOutboxId === right.requestOutboxId &&
    left.caller === right.caller &&
    left.correlationId === right.correlationId
  );
}

function address(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 320 &&
    /^[^\s<>@\p{Cc}]+@[^\s<>@\p{Cc}]+\.[^\s<>@\p{Cc}]+$/u.test(value)
  );
}
function text(value: unknown): value is string {
  return (
    typeof value === "string" && value.length > 0 && value.length <= 32_768
  );
}
function parseCopy(
  value: unknown,
  inboxId: string,
): ProviderCampaignCopyInput | null {
  const copy = record(value),
    sender = record(copy?.sender);
  if (
    copy === null ||
    !exact(copy, [
      "versionId",
      "steps",
      "sender",
      "roleTitle",
      ...(Object.hasOwn(copy, "providerLimits") ? ["providerLimits"] : []),
    ]) ||
    !uuid(copy.versionId) ||
    !text(copy.roleTitle) ||
    sender === null ||
    !exact(sender, [
      "inboxId",
      "firstName",
      "lastName",
      "title",
      "companyName",
    ]) ||
    sender.inboxId !== inboxId ||
    !text(sender.firstName) ||
    !text(sender.lastName) ||
    !text(sender.title) ||
    !text(sender.companyName) ||
    !Array.isArray(copy.steps) ||
    copy.steps.length < 2 ||
    copy.steps.length > 3
  )
    return null;
  const steps: ProviderCampaignCopyInput["steps"][number][] = [];
  for (const raw of copy.steps) {
    const step = record(raw);
    if (
      step === null ||
      !exact(step, ["id", "position", "dayOffset", "subject", "body"]) ||
      !uuid(step.id) ||
      !natural(step.position) ||
      !natural(step.dayOffset) ||
      (step.subject !== null && step.subject !== "" && !text(step.subject)) ||
      !text(step.body)
    )
      return null;
    steps.push(
      Object.freeze({
        id: step.id,
        position: step.position,
        dayOffset: step.dayOffset,
        subject: step.subject,
        body: step.body,
      }),
    );
  }
  const limits = record(copy.providerLimits);
  if (
    Object.hasOwn(copy, "providerLimits") &&
    (limits === null ||
      !exact(limits, ["bodyMaximumCharacters", "subjectMaximumCharacters"]) ||
      !natural(limits.bodyMaximumCharacters) ||
      limits.bodyMaximumCharacters === 0 ||
      !natural(limits.subjectMaximumCharacters) ||
      limits.subjectMaximumCharacters === 0)
  )
    return null;
  const providerLimits =
    limits !== null &&
    natural(limits.bodyMaximumCharacters) &&
    natural(limits.subjectMaximumCharacters)
      ? Object.freeze({
          bodyMaximumCharacters: limits.bodyMaximumCharacters,
          subjectMaximumCharacters: limits.subjectMaximumCharacters,
        })
      : undefined;
  return Object.freeze({
    versionId: copy.versionId,
    roleTitle: copy.roleTitle,
    sender: Object.freeze({
      inboxId,
      firstName: sender.firstName,
      lastName: sender.lastName,
      title: sender.title,
      companyName: sender.companyName,
    }),
    steps: Object.freeze(steps),
    ...(providerLimits === undefined ? {} : { providerLimits }),
  });
}

function parseSource(
  value: unknown,
  intent: SendingControlIntent,
): SendingDayControlSource | null {
  const item = record(value);
  if (item === null || !uuid(item.externalId) || !address(item.mailboxEmail))
    return null;
  if (intent.operation === "pause")
    return exact(item, ["externalId", "mailboxEmail"])
      ? Object.freeze({
          externalId: item.externalId,
          mailboxEmail: item.mailboxEmail,
        })
      : null;
  if (
    !exact(item, [
      "externalId",
      "mailboxEmail",
      "policyRevision",
      "policyDay",
      "policy",
      "firstPossibleSendDay",
      "history",
      "providerReportedCap",
      "totalAllowance",
      "copy",
    ]) ||
    !text(item.policyRevision) ||
    typeof item.policyDay !== "string" ||
    typeof item.firstPossibleSendDay !== "string" ||
    !Array.isArray(item.history) ||
    !natural(item.totalAllowance) ||
    item.totalAllowance > 150 ||
    (item.providerReportedCap !== null && !natural(item.providerReportedCap))
  )
    return null;
  const policy = parseSendingDayPolicy(item.policy),
    copy = parseCopy(item.copy, intent.sendingInboxId);
  // The existing SND03 adapter accepts HH:mm through 23:59 and totals <=150.
  // Never produce a wider wire input than that reviewed port can represent.
  if (
    policy.status !== "available" ||
    policy.value.windowEndMinute >= 1440 ||
    copy === null
  )
    return null;
  const history: SendingHistoryDay[] = [];
  for (const raw of item.history) {
    const row = record(raw);
    if (
      row === null ||
      !exact(row, ["day", "complete", "sentCount", "allowance"]) ||
      typeof row.day !== "string" ||
      typeof row.complete !== "boolean" ||
      !natural(row.sentCount) ||
      !natural(row.allowance)
    )
      return null;
    history.push(
      Object.freeze({
        day: row.day,
        complete: row.complete,
        sentCount: row.sentCount,
        allowance: row.allowance,
      }),
    );
  }
  return Object.freeze({
    externalId: item.externalId,
    mailboxEmail: item.mailboxEmail,
    policyRevision: item.policyRevision,
    policyDay: item.policyDay,
    policy: policy.value,
    firstPossibleSendDay: item.firstPossibleSendDay,
    history: Object.freeze(history),
    providerReportedCap: item.providerReportedCap,
    totalAllowance: item.totalAllowance,
    copy,
  });
}

function parseAuthorization(
  value: unknown,
): SendingDayAuthorizationSnapshot | null {
  const item = record(value),
    window = record(item?.window);
  if (
    item === null ||
    !exact(item, [
      "mailboxId",
      "providerCampaignId",
      "policyRevision",
      "generation",
      "totalAllowance",
      "window",
      "verifiedAt",
      "providerState",
    ]) ||
    !uuid(item.mailboxId) ||
    !uuid(item.providerCampaignId) ||
    !text(item.policyRevision) ||
    !natural(item.generation) ||
    item.generation === 0 ||
    !natural(item.totalAllowance) ||
    item.totalAllowance > 150 ||
    item.totalAllowance === 0 ||
    !natural(item.verifiedAt) ||
    item.verifiedAt === 0 ||
    (item.providerState !== "inactive" && item.providerState !== "active") ||
    window === null ||
    !exact(window, ["policyDay", "timeZone", "opensAt", "closesAt"]) ||
    typeof window.policyDay !== "string" ||
    !text(window.timeZone) ||
    !natural(window.opensAt) ||
    !natural(window.closesAt) ||
    window.opensAt >= window.closesAt
  )
    return null;
  return Object.freeze({
    mailboxId: item.mailboxId,
    providerCampaignId: item.providerCampaignId,
    policyRevision: item.policyRevision,
    generation: item.generation,
    totalAllowance: item.totalAllowance,
    verifiedAt: item.verifiedAt,
    providerState: item.providerState,
    window: Object.freeze({
      policyDay: window.policyDay,
      timeZone: window.timeZone,
      opensAt: window.opensAt,
      closesAt: window.closesAt,
    }),
  });
}
function parseSafety(value: unknown): SendingDaySafety | null {
  const item = record(value);
  const scoped = item !== null && Object.hasOwn(item, "scopedAuthority");
  if (
    item === null ||
    !exact(item, [
      scoped ? "scopedAuthority" : "verifiedCapabilities",
      "countsComplete",
      "priorOutcomesComplete",
      "unresolvedControl",
      "lifecycleReady",
      "reviewCurrent",
      "campaignHeld",
      "mailboxHeld",
      "remainingObligationsComplete",
      "inactivity",
      "authorization",
    ]) ||
    (!scoped && !Array.isArray(item.verifiedCapabilities)) ||
    ![
      item.countsComplete,
      item.priorOutcomesComplete,
      item.unresolvedControl,
      item.lifecycleReady,
      item.reviewCurrent,
      item.campaignHeld,
      item.mailboxHeld,
      item.remainingObligationsComplete,
    ].every((v) => typeof v === "boolean") ||
    (item.inactivity !== "confirmed" &&
      item.inactivity !== "verified_expiry" &&
      item.inactivity !== "unavailable")
  )
    return null;
  const scopedAuthority = scoped
    ? parseScopedSendingAuthority(item.scopedAuthority)
    : null;
  const capabilities = scoped
    ? []
    : (item.verifiedCapabilities as unknown[]).filter(
        (v): v is SendingDayProofRequirement =>
          sendingDayProofRequirements.some((known) => known === v),
      );
  if (
    scoped
      ? scopedAuthority === null
      : capabilities.length !==
          (item.verifiedCapabilities as unknown[]).length ||
        new Set(capabilities).size !== capabilities.length
  )
    return null;
  const authorization = parseAuthorization(item.authorization);
  if (item.authorization !== null && authorization === null) return null;
  return Object.freeze({
    ...(scopedAuthority === null
      ? { verifiedCapabilities: Object.freeze(capabilities) }
      : { scopedAuthority }),
    countsComplete: item.countsComplete === true,
    priorOutcomesComplete: item.priorOutcomesComplete === true,
    unresolvedControl: item.unresolvedControl === true,
    lifecycleReady: item.lifecycleReady === true,
    reviewCurrent: item.reviewCurrent === true,
    campaignHeld: item.campaignHeld === true,
    mailboxHeld: item.mailboxHeld === true,
    remainingObligationsComplete: item.remainingObligationsComplete === true,
    inactivity: item.inactivity,
    authorization,
  });
}

export type PreparedSendingDayControl = Readonly<{
  intent: SendingControlIntent;
  source: SendingDayControlSource;
  serialization: ProviderCampaignSerialization | null;
}>;

/** Pure private-payload preparation. The returned source/copy must never be an
 * event or durable step result. M9 binds this complete digest independently. */
export async function prepareSendingDayControlInput(
  rawInput: unknown,
  sanitizer: CampaignBodySanitizerPort,
): Promise<PreparedSendingDayControl | null> {
  const input = record(rawInput),
    identity = record(input?.identity);
  if (
    input === null ||
    !exact(input, ["identity", "source"]) ||
    identity === null ||
    Object.hasOwn(identity, "requestHash")
  )
    return null;
  const intent = parseSendingControlIntent({
    ...identity,
    requestHash: "0".repeat(64),
  });
  if (
    intent === null ||
    !["pause", "update", "configure_day", "activate"].includes(
      intent.operation,
    ) ||
    intent.subject.kind !== "provider_campaign_transition"
  )
    return null;
  const source = parseSource(input.source, intent);
  if (source === null) return null;
  const serialized =
    "copy" in source
      ? await serializeProviderCampaign(source.copy, sanitizer)
      : null;
  if (serialized !== null && !serialized.ok) return null;
  const serialization = serialized?.ok ? serialized.value : null;
  const identityWithoutHash = Object.fromEntries(
    Object.entries(intent).filter(([key]) => key !== "requestHash"),
  );
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(
      JSON.stringify({
        version: "sending-day-control-v1",
        identity: identityWithoutHash,
        source,
        serializerVersion: serialization?.serializerVersion ?? null,
        payloadSha256: serialization?.payloadSha256 ?? null,
        stopOnReply: true,
        openTracking: false,
        linkTracking: false,
        unsubscribeHeader: false,
        dailyMaxLeads: campaignNewLeadCeiling(
          "totalAllowance" in source ? source.totalAllowance : 0,
        ),
      }),
    ),
  );
  const requestHash = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return Object.freeze({
    intent: Object.freeze({ ...intent, requestHash }),
    source,
    serialization,
  });
}

function sameValue(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (Array.isArray(left) && Array.isArray(right))
    return (
      left.length === right.length &&
      left.every((v: unknown, i) => sameValue(v, right[i]))
    );
  const a = record(left),
    b = record(right);
  return (
    a !== null &&
    b !== null &&
    exact(a, Object.keys(b)) &&
    Object.keys(a).every((key) => sameValue(a[key], b[key]))
  );
}
function controlIdentity(intent: SendingControlIntent) {
  return Object.fromEntries(
    Object.entries(intent).filter(([key]) => key !== "requestHash"),
  );
}
function allowsCaller(
  intent: SendingControlIntent,
  request: SendingDayAuthorizationRequest,
) {
  if (
    intent.providerCampaignId !== request.providerCampaignId ||
    intent.subject.kind !== "provider_campaign_transition"
  )
    return false;
  const kind = intent.subject.transitionKind;
  if (intent.operation === "configure_day") return kind === "authorize_day";
  if (request.caller === "daily_opening") return kind === "authorize_day";
  return kind === request.caller;
}
function sameResource(a: SendingControlIntent, b: SendingControlIntent) {
  return (
    a.providerCampaignId === b.providerCampaignId &&
    a.campaignId === b.campaignId &&
    a.roleId === b.roleId &&
    a.companyId === b.companyId &&
    a.sendingInboxId === b.sendingInboxId &&
    a.providerConnectionId === b.providerConnectionId &&
    a.desiredGeneration === b.desiredGeneration
  );
}
function model(
  source: SendingDayPolicySource,
  scopedAuthority?: ScopedSendingAuthority,
): SendingWindow | null {
  const allowance = deriveSendingDayAllowance(source),
    window = resolveSendingDayWindow(source.policyDay, source.policy);
  // A scoped grant can lower the policy allowance, never raise it. Its exact
  // identity, copy, day and allowance are checked separately before dispatch.
  return allowance.status === "available" &&
    allowance.value.totalAllowance > 0 &&
    Math.min(
      allowance.value.totalAllowance,
      scopedAuthority?.totalAllowance ?? allowance.value.totalAllowance,
    ) === source.totalAllowance &&
    window.status === "available"
    ? window.value
    : null;
}
function dayInput(source: SendingDayPolicySource): SendingCampaignDay {
  const hhmm = (minute: number) =>
    `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
  return Object.freeze({
    policyDay: source.policyDay,
    timezone: source.policy.timeZone,
    from: hhmm(source.policy.windowStartMinute),
    to: hhmm(source.policy.windowEndMinute),
    totalDailyLimit: source.totalAllowance,
  });
}

/** Additional necessary local checks, evaluated after the protected recheck's
 * await. They never replace its locked current proof/hold/owner validation. */
function localReadiness(
  prepared: PreparedSendingDayControl,
  safety: SendingDaySafety | null,
  now: Date,
): { reason: SendingControlRefusal } | { window: SendingWindow | null } {
  const { intent, source } = prepared;
  if (intent.operation === "pause") return { window: null };
  if (!("copy" in source) || safety === null)
    return { reason: "day_authorization_required" };
  const window = model(source, safety.scopedAuthority),
    day = sendingPolicyDayAt(now, source.policy.timeZone);
  if (
    window === null ||
    day.status !== "available" ||
    day.value !== source.policyDay ||
    now.valueOf() >= window.closesAt
  )
    return { reason: "day_authorization_required" };
  if (!safety.lifecycleReady) return { reason: "lifecycle_unavailable" };
  if (!safety.reviewCurrent) return { reason: "review_required" };
  if (safety.campaignHeld || safety.mailboxHeld) return { reason: "held" };
  if (safety.unresolvedControl) return { reason: "predecessor_unresolved" };
  const scopedContext = {
    campaignId: intent.campaignId,
    providerCampaignId: intent.providerCampaignId,
    sendingInboxId: intent.sendingInboxId,
    providerConnectionId: intent.providerConnectionId,
    sourceVersionId: source.copy.versionId,
    payloadSha256: prepared.serialization?.payloadSha256 ?? "",
    policyDay: source.policyDay,
    opensAt: window.opensAt,
    closesAt: window.closesAt,
    totalAllowance: source.totalAllowance,
  };
  const proof =
    "scopedAuthority" in safety
      ? safety.scopedAuthority !== undefined &&
        source.copy.steps.length === 3 &&
        safety.inactivity !== "verified_expiry" &&
        checkScopedSendingAuthority(safety.scopedAuthority, {
          ...scopedContext,
          now: now.valueOf(),
        })
      : sendingDayProofRequirements.every((proof) =>
          safety.verifiedCapabilities.includes(proof),
        );
  if (
    !safety.countsComplete ||
    !safety.priorOutcomesComplete ||
    !safety.remainingObligationsComplete ||
    !proof
  )
    return { reason: "day_authorization_required" };
  if (intent.operation === "activate") {
    const check = checkSendingDayControl({
      now,
      policy: source.policy,
      mailboxId: intent.sendingInboxId,
      providerCampaignId: intent.providerCampaignId,
      policyRevision: source.policyRevision,
      desiredGeneration: intent.desiredGeneration,
      totalAllowance: source.totalAllowance,
      operation: "activate",
      countsComplete: safety.countsComplete,
      priorOutcomesComplete: safety.priorOutcomesComplete,
      unresolvedControl: safety.unresolvedControl,
      lifecycleReady: safety.lifecycleReady,
      reviewCurrent: safety.reviewCurrent,
      campaignHeld: safety.campaignHeld,
      mailboxHeld: safety.mailboxHeld,
      authorization: safety.authorization,
      ...("scopedAuthority" in safety && safety.scopedAuthority !== undefined
        ? { scopedAuthority: safety.scopedAuthority, scopedContext }
        : { verifiedCapabilities: safety.verifiedCapabilities ?? [] }),
    });
    return check.status === "eligible"
      ? { window }
      : { reason: "day_authorization_required" };
  }
  if (safety.inactivity === "unavailable")
    return { reason: "day_authorization_required" };
  // Expiry is a protected, independently proven property. A Completed status or
  // an old local pause request alone is not this evidence. M9 validates the
  // actual prior provider configuration and absence of conflicting controls.
  return { window };
}

function snapshotMatches(
  raw: unknown,
  prepared: PreparedSendingDayControl,
  requireDayConfiguration = true,
): boolean {
  const value = record(raw),
    { intent, source, serialization } = prepared;
  if (
    value === null ||
    !exact(value, [
      "id",
      "name",
      "status",
      "rawStatus",
      "mailboxEmails",
      "dailyLimit",
      "dailyMaxLeads",
      "day",
      "stopOnReply",
      "openTracking",
      "linkTracking",
      "unsubscribeHeader",
      "sequences",
      ...(Object.hasOwn(value, "evergreen") ? ["evergreen"] : []),
    ]) ||
    value.id !== source.externalId ||
    value.name !== `provena:${intent.campaignId}:${intent.sendingInboxId}` ||
    !Array.isArray(value.mailboxEmails) ||
    value.mailboxEmails.length !== 1 ||
    typeof value.mailboxEmails[0] !== "string" ||
    value.mailboxEmails[0].toLowerCase() !== source.mailboxEmail.toLowerCase()
  )
    return false;
  if (intent.operation === "pause")
    return value.status === "paused" && value.rawStatus === 2;
  if (Object.hasOwn(value, "evergreen") && value.evergreen !== false)
    return false;
  const stateMatches =
    intent.operation === "activate"
      ? value.status === "active" && value.rawStatus === 1
      : (value.status === "draft" && value.rawStatus === 0) ||
        (value.status === "paused" && value.rawStatus === 2);
  if (
    !stateMatches ||
    !("copy" in source) ||
    serialization === null ||
    !sameValue(value.sequences, serialization.sequences)
  )
    return false;
  // The Resume update changes copy while inactive. Its day configuration is a
  // separate authorize_day effect and may still refer to the prior day here.
  if (intent.operation === "update" || !requireDayConfiguration) return true;
  return (
    value.dailyLimit === source.totalAllowance &&
    value.dailyMaxLeads === campaignNewLeadCeiling(source.totalAllowance) &&
    sameValue(value.day, dayInput(source)) &&
    value.stopOnReply === true &&
    value.openTracking === false &&
    value.linkTracking === false &&
    value.unsubscribeHeader === false
  );
}

type DayProvider = Pick<
  SendingCampaignPort,
  | "pauseCampaign"
  | "updateCampaignSequence"
  | "configureCampaignDay"
  | "activateCampaign"
  | "readCampaign"
  | "listCampaignLeads"
  | "listCampaignSubsequences"
>;
function bindEffect(
  prepared: PreparedSendingDayControl,
  provider: DayProvider,
  clock: Readonly<{ now(): Date }>,
  observe: (readback: SendingDayReadback) => void,
  scopedAuthority?: ScopedSendingAuthority,
): SendingControlEffect {
  const { intent, source, serialization } = prepared;
  const uncertain = () => ({
    state: "indeterminate" as const,
    reasonCode: "day_readback_unverified",
  });
  return {
    intent,
    perform: async (context) => {
      const options = {
        ...context,
        deadline: new Date(context.deadline.valueOf()),
      };
      const result =
        intent.operation === "pause"
          ? await provider.pauseCampaign(source.externalId, options)
          : intent.operation === "activate"
            ? await provider.activateCampaign(source.externalId, options)
            : intent.operation === "update" && serialization !== null
              ? await provider.updateCampaignSequence(
                  { campaignId: source.externalId, copy: serialization },
                  options,
                )
              : intent.operation === "configure_day" && "copy" in source
                ? await provider.configureCampaignDay(
                    { campaignId: source.externalId, day: dayInput(source) },
                    options,
                  )
                : null;
      const raw = record(result),
        value = record(raw?.value);
      if (
        raw?.outcome === "not_dispatched" &&
        exact(raw, ["outcome", "reasonCode"]) &&
        typeof raw.reasonCode === "string" &&
        raw.reasonCode.length > 0
      )
        return { outcome: "not_dispatched", reasonCode: raw.reasonCode };
      if (
        raw?.outcome === "accepted" &&
        exact(raw, ["outcome", "value"]) &&
        value !== null &&
        uuid(value.id)
      )
        return { outcome: "accepted", externalId: value.id };
      const kinds = [
        "conflict",
        "invalid_request",
        "permanent",
        "rate_limited",
        "transient",
        "unauthorized",
        "unknown",
      ] as const;
      const kind = kinds.find((known) => known === raw?.kind);
      if (
        raw?.outcome === "rejected" &&
        exact(raw, [
          "outcome",
          "errorCode",
          "kind",
          "retryable",
          ...(Object.hasOwn(raw, "retryAfterMs") ? ["retryAfterMs"] : []),
        ]) &&
        (!Object.hasOwn(raw, "retryAfterMs") ||
          raw.retryAfterMs === null ||
          (typeof raw.retryAfterMs === "number" &&
            Number.isSafeInteger(raw.retryAfterMs) &&
            raw.retryAfterMs >= 0)) &&
        typeof raw.errorCode === "string" &&
        kind !== undefined &&
        typeof raw.retryable === "boolean"
      )
        return {
          outcome: "rejected",
          errorCode: "day_control_rejected",
          kind,
          retryable: raw.retryable,
        };
      return { outcome: "ambiguous", reasonCode: "day_control_unknown" };
    },
    reconcile: async (context, acceptedId, authorizeInactiveCampaignRepair) => {
      const before = clock.now().valueOf();
      let deadline = context.deadline.valueOf();
      const inTime = () => {
        const now = clock.now().valueOf();
        return (
          Number.isFinite(before) &&
          Number.isFinite(now) &&
          now >= before &&
          now < deadline
        );
      };
      const readContext = () => ({ ...context, deadline: new Date(deadline) });
      if (
        !inTime() ||
        (acceptedId !== null && acceptedId !== source.externalId)
      )
        return uncertain();
      let raw = record(
        await provider.readCampaign(source.externalId, readContext()),
      );
      if (
        !inTime() ||
        raw?.outcome !== "accepted" ||
        !exact(raw, ["outcome", "value"])
      )
        return uncertain();
      if (!snapshotMatches(raw.value, prepared)) {
        // Only a scoped, still-empty inactive campaign can reassert the frozen
        // day configuration. Original ambiguity remains until strict readback;
        // this never authorizes activation, lead upload, or a replacement effect.
        const safeInactiveCopy = (value: unknown) => {
          const snapshot = record(value);
          return (
            snapshotMatches(value, prepared, false) &&
            snapshot?.evergreen === false &&
            snapshot.stopOnReply === true &&
            snapshot.openTracking === false &&
            snapshot.linkTracking === false &&
            snapshot.unsubscribeHeader === false
          );
        };
        if (
          intent.operation !== "configure_day" ||
          scopedAuthority === undefined ||
          !("copy" in source) ||
          authorizeInactiveCampaignRepair === undefined ||
          provider.listCampaignLeads === undefined ||
          provider.listCampaignSubsequences === undefined ||
          !safeInactiveCopy(raw.value)
        )
          return uncertain();
        for (const inventory of [
          provider.listCampaignSubsequences,
          provider.listCampaignLeads,
        ]) {
          let cursor: string | null = null;
          const previousCursors: string[] = [];
          let exhausted = false;
          for (let pageNumber = 0; pageNumber < 3; pageNumber++) {
            if (!inTime()) return uncertain();
            const result = record(
              await inventory(
                {
                  campaignId: source.externalId,
                  cursor,
                  previousCursors: [...previousCursors],
                  limit: 100,
                },
                readContext(),
              ),
            );
            const page = record(result?.value);
            if (
              !inTime() ||
              result?.outcome !== "accepted" ||
              !exact(result, ["outcome", "value"]) ||
              page === null ||
              !exact(page, ["items", "nextCursor", "pagination"]) ||
              !Array.isArray(page.items) ||
              page.items.length !== 0
            )
              return uncertain();
            if (page.pagination === "exhausted" && page.nextCursor === null) {
              exhausted = true;
              break;
            }
            if (
              page.pagination !== "more" ||
              typeof page.nextCursor !== "string" ||
              page.nextCursor.length === 0 ||
              page.nextCursor.length > 2048 ||
              previousCursors.includes(page.nextCursor)
            )
              return uncertain();
            cursor = page.nextCursor;
            previousCursors.push(cursor);
          }
          if (!exhausted) return uncertain();
        }
        if (!inTime()) return uncertain();
        const current = record(
          await provider.readCampaign(source.externalId, readContext()),
        );
        if (
          !inTime() ||
          current?.outcome !== "accepted" ||
          !exact(current, ["outcome", "value"]) ||
          !safeInactiveCopy(current.value)
        )
          return uncertain();
        // The callback rechecks owner/lifecycle and earns fresh scoped admission
        // after all provider reads, immediately before the corrective PATCH.
        const repairDeadline = await authorizeInactiveCampaignRepair();
        if (
          typeof repairDeadline !== "number" ||
          !Number.isFinite(repairDeadline)
        )
          return uncertain();
        deadline = Math.min(deadline, repairDeadline);
        if (!inTime()) return uncertain();
        const configured = record(
          await provider.configureCampaignDay(
            { campaignId: source.externalId, day: dayInput(source) },
            readContext(),
          ),
        );
        if (
          !inTime() ||
          configured?.outcome !== "accepted" ||
          !exact(configured, ["outcome", "value"]) ||
          record(configured.value)?.id !== source.externalId
        )
          return uncertain();
        raw = record(
          await provider.readCampaign(source.externalId, readContext()),
        );
        if (
          !inTime() ||
          raw?.outcome !== "accepted" ||
          !exact(raw, ["outcome", "value"]) ||
          !snapshotMatches(raw.value, prepared)
        )
          return uncertain();
      }
      const after = clock.now().valueOf();
      if (
        (intent.operation === "configure_day" ||
          intent.operation === "activate") &&
        "copy" in source &&
        serialization !== null
      ) {
        const window = model(source, scopedAuthority),
          day = sendingPolicyDayAt(new Date(after), source.policy.timeZone);
        // Historical matching readback remains evidence, but cannot install a
        // current-day authorization after an expired day/window.
        if (
          window !== null &&
          day.status === "available" &&
          day.value === source.policyDay &&
          after < window.closesAt
        )
          observe(
            Object.freeze({
              authorization: Object.freeze({
                mailboxId: intent.sendingInboxId,
                providerCampaignId: intent.providerCampaignId,
                policyRevision: source.policyRevision,
                generation: intent.desiredGeneration,
                totalAllowance: source.totalAllowance,
                window,
                verifiedAt: after,
                providerState:
                  intent.operation === "activate" ? "active" : "inactive",
              }),
              externalId: source.externalId,
              sourceVersionId: serialization.sourceVersionId,
              payloadSha256: serialization.payloadSha256,
            }),
          );
      }
      return {
        state: "confirmed",
        externalId: source.externalId,
        observedAt: new Date(after),
      };
    },
  };
}

function publicResult(
  intent: SendingControlIntent,
  result: ExecuteSendingControlResult,
): EnsureSendingDayAuthorizationResult {
  return result.outcome === "settlement_unknown"
    ? {
        outcome: "settlement_unknown",
        continuation: Object.freeze({ intent, fence: result.settlementFence }),
      }
    : { outcome: "control_result", intent, result };
}

/** Sensitive-step orchestration only. The injected M9 owner allocates every
 * request and rechecks/persists the complete authorization; this function has no
 * runtime composition or activation permission of its own. At most four queued
 * controls are visited, with no polling/sleep, allocation, lead call or retry.
 * A continuation can only read an exact previous settlement, before mutable
 * preflight. Provider ambiguity remains a durable liability, never absence.
 * `complete` is M9's current request disposition, not a reusable send permit. */
export async function ensureProviderCampaignDayAuthorization(
  ports: Readonly<{
    days: SendingDayAuthorizationStore;
    controls: SendingControlStore;
    provider: DayProvider;
    sanitizer: CampaignBodySanitizerPort;
  }>,
  rawInput: unknown,
  clock: Readonly<{ now(): Date }>,
): Promise<EnsureSendingDayAuthorizationResult> {
  const input = record(rawInput),
    request = parseRequest(input?.request);
  if (
    input === null ||
    !exact(input, ["request", "priorUnknownSettlement"]) ||
    request === null
  )
    return { outcome: "unavailable" };
  if (input.priorUnknownSettlement !== null) {
    const prior = record(input.priorUnknownSettlement),
      intent = parseSendingControlIntent(prior?.intent),
      fence = parseSendingControlFence(prior?.fence);
    if (
      prior === null ||
      !exact(prior, ["intent", "fence"]) ||
      intent === null ||
      fence === null ||
      !allowsCaller(intent, request)
    )
      return { outcome: "unavailable" };
    const result = await executeSendingControl(
      {
        store: ports.controls,
        effect: {
          intent,
          perform: async () => ({
            outcome: "ambiguous",
            reasonCode: "settlement_read_only",
          }),
          reconcile: async () => ({
            state: "indeterminate",
            reasonCode: "settlement_read_only",
          }),
        },
      },
      {
        intent,
        correlationId: request.correlationId,
        priorUnknownSettlement: fence,
      },
      clock,
    );
    return publicResult(intent, result);
  }
  let previous: SendingControlIntent | null = null;
  const requests = new Set<string>(),
    updateSubjects = new Map<string, string>();
  try {
    for (let index = 0; index < 4; index++) {
      const loaded = record(await ports.days.loadNext(request)),
        loadedRequest = parseRequest(loaded?.request);
      if (
        loaded === null ||
        loadedRequest === null ||
        !sameRequest(request, loadedRequest)
      )
        return { outcome: "unavailable" };
      if (
        (loaded.outcome === "complete" ||
          loaded.outcome === "waiting_window" ||
          loaded.outcome === "blocked") &&
        exact(loaded, ["outcome", "request"])
      )
        return { outcome: loaded.outcome };
      const intent = parseSendingControlIntent(loaded.intent);
      if (
        loaded.outcome !== "control" ||
        !exact(loaded, ["outcome", "request", "intent", "source", "safety"]) ||
        intent === null ||
        !allowsCaller(intent, request) ||
        requests.has(intent.requestId) ||
        (previous !== null &&
          (!sameResource(intent, previous) ||
            intent.controlOrdinal <= previous.controlOrdinal))
      )
        return { outcome: "unavailable" };
      if (
        intent.operation === "update" ||
        intent.operation === "configure_day"
      ) {
        const prior = updateSubjects.get(intent.subject.id);
        if (prior !== undefined && prior !== intent.operation)
          return { outcome: "unavailable" };
        updateSubjects.set(intent.subject.id, intent.operation);
      }
      const safety = parseSafety(loaded.safety);
      // Unavailable current gates cannot erase an old reconciliation liability.
      // Perform mode still refuses null in localReadiness after its claim;
      // malformed non-null evidence is never a valid boundary value.
      if (loaded.safety !== null && safety === null)
        return { outcome: "unavailable" };
      const prepared = await prepareSendingDayControlInput(
        { identity: controlIdentity(intent), source: loaded.source },
        ports.sanitizer,
      );
      if (
        prepared === null ||
        !sameSendingControlIntent(intent, prepared.intent)
      )
        return { outcome: "unavailable" };
      let readback: SendingDayReadback | null = null;
      const store: SendingControlStore = {
        ...(ports.controls.admissionPolicy === undefined
          ? {}
          : { admissionPolicy: ports.controls.admissionPolicy }),
        admit: (value) => ports.controls.admit(value),
        claim: (value) => ports.controls.claim(value),
        readSettlement: (value) => ports.controls.readSettlement(value),
        recheck: async (value) => {
          const ready = await ports.controls.recheck(value);
          if (ready.outcome !== "ready") return ready;
          const local = localReadiness(prepared, safety, clock.now());
          return "reason" in local
            ? { outcome: "blocked", reason: local.reason }
            : {
                ...ready,
                validUntil: Math.min(
                  ready.validUntil,
                  local.window?.closesAt ?? ready.validUntil,
                ),
              };
        },
        settle: (value) =>
          ports.days.settle({
            ...value,
            readback:
              value.observation.resolution === "confirmed" &&
              value.observation.externalId === prepared.source.externalId
                ? readback
                : null,
          }),
      };
      const result = await executeSendingControl(
        {
          store,
          effect: bindEffect(
            prepared,
            ports.provider,
            clock,
            (value) => {
              readback = value;
            },
            safety?.scopedAuthority,
          ),
        },
        {
          intent,
          correlationId: request.correlationId,
          priorUnknownSettlement: null,
        },
        clock,
      );
      // An existing undispatched activation can predate the window-aware
      // loader. Its refusal is settled before reporting an ordinary wait;
      // reconciliation and unknown settlements must retain their liabilities.
      if (
        result.outcome === "blocked" &&
        result.reason === "day_authorization_required" &&
        intent.operation === "activate" &&
        "copy" in prepared.source
      ) {
        const window = model(prepared.source, safety?.scopedAuthority);
        const now = clock.now();
        const day = sendingPolicyDayAt(now, prepared.source.policy.timeZone);
        if (
          window !== null &&
          day.status === "available" &&
          day.value === prepared.source.policyDay &&
          now.valueOf() < window.opensAt
        )
          return { outcome: "waiting_window" };
      }
      if (
        result.outcome !== "settled" ||
        result.resolution !== "confirmed" ||
        result.projection !== "current"
      )
        return publicResult(intent, result);
      requests.add(intent.requestId);
      previous = intent;
    }
    // M9 retains durable work; the same trigger may continue by loading its next
    // head. This bounded exit invents no successor or transport retry allowance.
    return { outcome: "continue" };
  } catch {
    return { outcome: "unavailable" };
  }
}
