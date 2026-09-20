import { deriveProviderEffectIdentity } from "../provider-effect.ts";

export const sendingControlTransitionKinds = Object.freeze([
  "launch",
  "join",
  "pause",
  "resume",
  "stop",
  "halt",
  "resume_sends",
  "authorize_day",
] as const);
export type SendingControlTransitionKind =
  (typeof sendingControlTransitionKinds)[number];

export const sendingControlOperations = Object.freeze([
  "create",
  "update",
  "configure_day",
  "activate",
  "pause",
  "leads_add",
  "lead_stop",
  "lead_resume",
] as const);
export type SendingControlOperation = (typeof sendingControlOperations)[number];
export type SendingControlSubject =
  | Readonly<{
      kind: "provider_campaign_transition";
      id: string;
      transitionKind: SendingControlTransitionKind;
    }>
  | Readonly<{
      kind:
        | "send_release_batch"
        | "enrollment_control_transition"
        | "scoped_sending_stop";
      id: string;
    }>;

/** Immutable queue metadata only. Copy, addresses and policy snapshots stay in
 * protected subject rows; their canonical full-input digest is requestHash. */
export type SendingControlIntent = Readonly<{
  requestId: string;
  providerCampaignId: string;
  campaignId: string;
  roleId: string;
  companyId: string;
  sendingInboxId: string;
  providerConnectionId: string;
  controlOrdinal: number;
  desiredGeneration: number;
  subject: SendingControlSubject;
  operation: SendingControlOperation;
  requestHash: string;
}>;

/** Both the resource owner and its effect must still match under M9's locks.
 * A lease deadline is local authority, not proof a remote request has stopped. */
export type SendingControlFence = Readonly<{
  ownerToken: string;
  ownerGeneration: number;
  effectToken: string;
  effectGeneration: number;
  acquiredAt: number;
  expiresAt: number;
}>;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
function uuid(value: unknown): value is string {
  return typeof value === "string" && uuidPattern.test(value);
}
function positive(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}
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
function member<T extends string>(
  value: unknown,
  values: readonly T[],
): value is T {
  return typeof value === "string" && values.some((item) => item === value);
}
function parseSubject(value: unknown): SendingControlSubject | null {
  const item = record(value);
  if (item === null || !uuid(item.id)) return null;
  if (
    item.kind === "provider_campaign_transition" &&
    exact(item, ["kind", "id", "transitionKind"]) &&
    member(item.transitionKind, sendingControlTransitionKinds)
  )
    return Object.freeze({
      kind: item.kind,
      id: item.id,
      transitionKind: item.transitionKind,
    });
  if (
    (item.kind === "send_release_batch" ||
      item.kind === "enrollment_control_transition" ||
      item.kind === "scoped_sending_stop") &&
    exact(item, ["kind", "id"])
  )
    return Object.freeze({ kind: item.kind, id: item.id });
  return null;
}

function subjectAllows(
  subject: SendingControlSubject,
  operation: SendingControlOperation,
) {
  if (subject.kind === "scoped_sending_stop") return operation === "pause";
  if (subject.kind === "send_release_batch") return operation === "leads_add";
  if (subject.kind === "enrollment_control_transition")
    return operation === "lead_stop" || operation === "lead_resume";
  if (subject.kind !== "provider_campaign_transition") return false;
  switch (operation) {
    case "create":
      return (
        subject.transitionKind === "launch" || subject.transitionKind === "join"
      );
    case "update":
      return subject.transitionKind === "resume";
    case "configure_day":
      return subject.transitionKind === "authorize_day";
    case "activate":
      return [
        "launch",
        "join",
        "resume",
        "resume_sends",
        "authorize_day",
      ].includes(subject.transitionKind);
    case "pause":
      return ["pause", "stop", "halt", "resume", "authorize_day"].includes(
        subject.transitionKind,
      );
    default:
      return false;
  }
}

export function parseSendingControlIntent(
  input: unknown,
): SendingControlIntent | null {
  const item = record(input);
  if (
    item === null ||
    !exact(item, [
      "requestId",
      "providerCampaignId",
      "campaignId",
      "roleId",
      "companyId",
      "sendingInboxId",
      "providerConnectionId",
      "controlOrdinal",
      "desiredGeneration",
      "subject",
      "operation",
      "requestHash",
    ]) ||
    !uuid(item.requestId) ||
    !uuid(item.providerCampaignId) ||
    !uuid(item.campaignId) ||
    !uuid(item.roleId) ||
    !uuid(item.companyId) ||
    !uuid(item.sendingInboxId) ||
    !uuid(item.providerConnectionId) ||
    !positive(item.controlOrdinal) ||
    !positive(item.desiredGeneration) ||
    !member(item.operation, sendingControlOperations) ||
    typeof item.requestHash !== "string" ||
    !/^[a-f0-9]{64}$/u.test(item.requestHash)
  )
    return null;
  const subject = parseSubject(item.subject);
  if (subject === null || !subjectAllows(subject, item.operation)) return null;
  return Object.freeze({
    requestId: item.requestId,
    providerCampaignId: item.providerCampaignId,
    campaignId: item.campaignId,
    roleId: item.roleId,
    companyId: item.companyId,
    sendingInboxId: item.sendingInboxId,
    providerConnectionId: item.providerConnectionId,
    controlOrdinal: item.controlOrdinal,
    desiredGeneration: item.desiredGeneration,
    subject,
    operation: item.operation,
    requestHash: item.requestHash,
  });
}

export function parseSendingControlFence(
  input: unknown,
): SendingControlFence | null {
  const item = record(input);
  if (
    item === null ||
    !exact(item, [
      "ownerToken",
      "ownerGeneration",
      "effectToken",
      "effectGeneration",
      "acquiredAt",
      "expiresAt",
    ]) ||
    !uuid(item.ownerToken) ||
    !uuid(item.effectToken) ||
    !positive(item.ownerGeneration) ||
    !positive(item.effectGeneration) ||
    !positive(item.acquiredAt) ||
    !positive(item.expiresAt) ||
    item.expiresAt <= item.acquiredAt
  )
    return null;
  return Object.freeze({
    ownerToken: item.ownerToken,
    ownerGeneration: item.ownerGeneration,
    effectToken: item.effectToken,
    effectGeneration: item.effectGeneration,
    acquiredAt: item.acquiredAt,
    expiresAt: item.expiresAt,
  });
}

export function sameSendingControlIntent(
  left: SendingControlIntent,
  right: SendingControlIntent,
): boolean {
  const a = parseSendingControlIntent(left),
    b = parseSendingControlIntent(right);
  return a !== null && b !== null && JSON.stringify(a) === JSON.stringify(b);
}

export function sameSendingControlFence(
  left: SendingControlFence,
  right: SendingControlFence,
): boolean {
  return (
    left.ownerToken === right.ownerToken &&
    left.ownerGeneration === right.ownerGeneration &&
    left.effectToken === right.effectToken &&
    left.effectGeneration === right.effectGeneration &&
    left.acquiredAt === right.acquiredAt &&
    left.expiresAt === right.expiresAt
  );
}

const effectNames = Object.freeze({
  create: "instantly_campaign_create",
  update: "instantly_campaign_update",
  // Day configuration has its own authorize_day subject, not the resume UUID.
  configure_day: "instantly_campaign_update",
  activate: "instantly_campaign_activate",
  pause: "instantly_campaign_pause",
  leads_add: "instantly_leads_add",
  lead_stop: "instantly_lead_stop",
  lead_resume: "instantly_lead_resume",
} as const);

export function deriveSendingControlEffect(input: unknown) {
  const intent = parseSendingControlIntent(input);
  if (intent === null) return null;
  const effect = deriveProviderEffectIdentity({
    effectName: effectNames[intent.operation],
    subjectId: intent.subject.id,
    provider: "instantly",
  });
  return effect.ok ? effect.value : null;
}

export type SendingControlResolution =
  | "confirmed"
  | "absent"
  | "rejected_retryable"
  | "rejected_permanently"
  | "ambiguous"
  | "not_dispatched";

/** A stale confirmed mutation is evidence for compensation, never a new current
 * projection. Absence/rejection can reopen only this effect; unknown cannot. */
export function planSendingControlSettlement(
  resolution: SendingControlResolution,
  current: boolean,
) {
  return Object.freeze({
    projectCurrent: resolution === "confirmed" && current,
    retainLiability:
      resolution === "ambiguous" || (resolution === "confirmed" && !current),
    retryPermitted:
      current &&
      (resolution === "absent" ||
        resolution === "rejected_retryable" ||
        resolution === "not_dispatched"),
  });
}
