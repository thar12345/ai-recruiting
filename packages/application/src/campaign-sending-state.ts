const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

const campaignStatuses = [
  "draft",
  "ready",
  "launched",
  "paused",
  "archived",
] as const;
const launchStates = [
  "queued",
  "creating",
  "created",
  "activating",
  "live",
  "pausing",
  "paused",
  "resuming",
  "stopped",
  "failed",
  "missing",
] as const;
const desiredStates = ["inactive", "active", "paused", "stopped"] as const;
const observedStates = [
  "inactive",
  "active",
  "paused",
  "stopped",
  "missing",
] as const;
const transitionKinds = [
  "launch",
  "join",
  "pause",
  "resume",
  "stop",
  "halt",
  "resume_sends",
  "authorize_day",
] as const;
const transitionSteps = [
  "create",
  "serialise",
  "configure_day",
  "verify_day",
  "activate",
  "pause",
  "update",
] as const;
const transitionStates = [
  "pending",
  "running",
  "ambiguous",
  "done",
  "failed",
  "superseded",
] as const;
const authorizationStates = [
  "unverified",
  "waiting_window",
  "configuring",
  "confirmed",
  "expired",
  "blocked",
] as const;

type KnownOrUnknown<T extends string> =
  | Readonly<{ kind: "known"; value: T }>
  | Readonly<{ kind: "unknown"; raw: string }>;

export type ProviderCampaignTransitionProgress = Readonly<{
  id: string;
  kind: KnownOrUnknown<(typeof transitionKinds)[number]>;
  step: KnownOrUnknown<(typeof transitionSteps)[number]>;
  state: KnownOrUnknown<(typeof transitionStates)[number]>;
  failureCode: string | null;
  desiredGeneration: number;
  createdAt: string;
  settledAt: string | null;
}>;

export type ProviderCampaignLaunchProgress = Readonly<{
  id: string;
  sendingInboxId: string;
  mailboxEmail: string;
  launchState: KnownOrUnknown<(typeof launchStates)[number]>;
  serializedVersion: Readonly<{ id: string; number: number }> | null;
  desiredGeneration: number;
  desiredState: KnownOrUnknown<(typeof desiredStates)[number]>;
  observedGeneration: number | null;
  observedState: KnownOrUnknown<(typeof observedStates)[number]> | null;
  lastReconciledAt: string | null;
  /** When recovery last recorded a mapped Instantly status; failed reads never move it. */
  lastStatusReadAt: string | null;
  mailboxHealthHalt: Readonly<{
    haltedAt: string;
    reason: "bounce_rate" | "complaint_rate";
    waitingCandidateCount: number;
  }> | null;
  currentEvidence: Readonly<{
    generation: boolean;
    serializedVersion: boolean;
    authorizationWindow: boolean;
    /** Instantly was read back at the current desired generation within the last hour. */
    statusReadback: boolean;
  }>;
  authorization: Readonly<{
    state: KnownOrUnknown<(typeof authorizationStates)[number]>;
    ledgerDay: string | null;
    transitionId: string | null;
    confirmedDailyLimit: number | null;
    windowStartAt: string | null;
    windowEndAt: string | null;
    confirmedAt: string | null;
  }>;
  latestTransition: ProviderCampaignTransitionProgress | null;
}>;

export type CampaignSendingState = Readonly<{
  roleId: string;
  campaignId: string | null;
  campaignStatus: KnownOrUnknown<(typeof campaignStatuses)[number]> | null;
  currentVersionId: string | null;
  launchedVersionId: string | null;
  observedAt: string;
  sendingApprovalRecorded: boolean;
  providerCampaigns: readonly ProviderCampaignLaunchProgress[];
}>;
export type CampaignSendingStateRead =
  | Readonly<{ kind: "available"; value: CampaignSendingState }>
  | Readonly<{ kind: "not_found" }>
  | Readonly<{ kind: "unavailable" }>;
export type CampaignSendingStateQuery = Readonly<{
  actorMemberId: string;
  actorAuthUserId: string;
  roleId: string;
}>;
export interface CampaignSendingStatePort {
  loadCampaignSendingState(
    query: CampaignSendingStateQuery,
  ): Promise<CampaignSendingStateRead>;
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
function uuid(value: unknown): value is string {
  return typeof value === "string" && uuidPattern.test(value);
}
function timestamp(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}
function date(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/u.test(value);
}
function positive(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1;
}
function boundedCode(value: unknown): value is string {
  return typeof value === "string" && /^[a-z0-9][a-z0-9_]{0,63}$/u.test(value);
}
function storedEnum<T extends string>(
  value: unknown,
  known: readonly T[],
): KnownOrUnknown<T> | null {
  if (typeof value !== "string" || value.length === 0 || value.length > 100)
    return null;
  return known.includes(value as T)
    ? { kind: "known", value: value as T }
    : { kind: "unknown", raw: value };
}

export function parseCampaignSendingStateQuery(
  value: unknown,
): CampaignSendingStateQuery | null {
  const item = record(value);
  return item !== null &&
    exact(item, ["actorMemberId", "actorAuthUserId", "roleId"]) &&
    uuid(item.actorMemberId) &&
    uuid(item.actorAuthUserId) &&
    uuid(item.roleId)
    ? Object.freeze({
        actorMemberId: item.actorMemberId,
        actorAuthUserId: item.actorAuthUserId,
        roleId: item.roleId,
      })
    : null;
}

function parseTransition(
  value: unknown,
): ProviderCampaignTransitionProgress | null {
  const item = record(value);
  if (
    item === null ||
    !exact(item, [
      "id",
      "kind",
      "step",
      "state",
      "failureCode",
      "desiredGeneration",
      "createdAt",
      "settledAt",
    ]) ||
    !uuid(item.id) ||
    !positive(item.desiredGeneration) ||
    !timestamp(item.createdAt) ||
    (item.failureCode !== null && !boundedCode(item.failureCode)) ||
    (item.settledAt !== null && !timestamp(item.settledAt))
  )
    return null;
  const kind = storedEnum(item.kind, transitionKinds);
  const step = storedEnum(item.step, transitionSteps);
  const state = storedEnum(item.state, transitionStates);
  const stateValue = state?.kind === "known" ? state.value : null;
  return kind === null ||
    step === null ||
    state === null ||
    (state?.kind === "known" &&
      ((stateValue === "failed") !== (item.failureCode !== null) ||
        ["done", "failed", "superseded"].includes(stateValue ?? "") !==
          (item.settledAt !== null)))
    ? null
    : Object.freeze({
        id: item.id,
        kind,
        step,
        state,
        failureCode: item.failureCode as string | null,
        desiredGeneration: item.desiredGeneration,
        createdAt: item.createdAt,
        settledAt: item.settledAt as string | null,
      });
}

function parseProvider(value: unknown): ProviderCampaignLaunchProgress | null {
  const item = record(value);
  if (
    item === null ||
    !exact(item, [
      "id",
      "sendingInboxId",
      "mailboxEmail",
      "launchState",
      "serializedVersion",
      "desiredGeneration",
      "desiredState",
      "observedGeneration",
      "observedState",
      "lastReconciledAt",
      "lastStatusReadAt",
      "mailboxHealthHalt",
      "currentEvidence",
      "authorization",
      "latestTransition",
    ]) ||
    !uuid(item.id) ||
    !uuid(item.sendingInboxId) ||
    typeof item.mailboxEmail !== "string" ||
    item.mailboxEmail.length === 0 ||
    item.mailboxEmail.length > 320 ||
    !positive(item.desiredGeneration) ||
    (item.observedGeneration !== null && !positive(item.observedGeneration)) ||
    (item.lastReconciledAt !== null && !timestamp(item.lastReconciledAt)) ||
    (item.lastStatusReadAt !== null && !timestamp(item.lastStatusReadAt))
  )
    return null;
  const launchState = storedEnum(item.launchState, launchStates);
  const desiredState = storedEnum(item.desiredState, desiredStates);
  const observedState =
    item.observedState === null
      ? null
      : storedEnum(item.observedState, observedStates);
  const serialized =
    item.serializedVersion === null ? null : record(item.serializedVersion);
  const authorization = record(item.authorization);
  const halt =
    item.mailboxHealthHalt === null ? null : record(item.mailboxHealthHalt);
  const currentEvidence = record(item.currentEvidence);
  const transition =
    item.latestTransition === null
      ? null
      : parseTransition(item.latestTransition);
  if (
    launchState === null ||
    desiredState === null ||
    (item.observedState !== null && observedState === null) ||
    (serialized !== null &&
      (!exact(serialized, ["id", "number"]) ||
        !uuid(serialized.id) ||
        !positive(serialized.number))) ||
    authorization === null ||
    currentEvidence === null ||
    (item.mailboxHealthHalt !== null &&
      (halt === null ||
        !exact(halt, ["haltedAt", "reason", "waitingCandidateCount"]) ||
        !timestamp(halt.haltedAt) ||
        !["bounce_rate", "complaint_rate"].includes(halt.reason as string) ||
        typeof halt.waitingCandidateCount !== "number" ||
        !Number.isSafeInteger(halt.waitingCandidateCount) ||
        halt.waitingCandidateCount < 0)) ||
    !exact(currentEvidence, [
      "generation",
      "serializedVersion",
      "authorizationWindow",
      "statusReadback",
    ]) ||
    !Object.values(currentEvidence).every(
      (value) => typeof value === "boolean",
    ) ||
    !exact(authorization, [
      "state",
      "ledgerDay",
      "transitionId",
      "confirmedDailyLimit",
      "windowStartAt",
      "windowEndAt",
      "confirmedAt",
    ]) ||
    (item.latestTransition !== null && transition === null)
  )
    return null;
  const authState = storedEnum(authorization.state, authorizationStates);
  const confirmed =
    authState?.kind === "known" && authState.value === "confirmed";
  const completeConfirmation =
    authorization.ledgerDay !== null &&
    authorization.transitionId !== null &&
    authorization.confirmedDailyLimit !== null &&
    authorization.windowStartAt !== null &&
    authorization.windowEndAt !== null &&
    authorization.confirmedAt !== null;
  if (
    authState === null ||
    (authorization.ledgerDay !== null && !date(authorization.ledgerDay)) ||
    (authorization.transitionId !== null &&
      !uuid(authorization.transitionId)) ||
    (authorization.confirmedDailyLimit !== null &&
      !positive(authorization.confirmedDailyLimit)) ||
    [
      authorization.windowStartAt,
      authorization.windowEndAt,
      authorization.confirmedAt,
    ].some((v) => v !== null && !timestamp(v)) ||
    (authState.kind === "known" &&
      ((confirmed && !completeConfirmation) ||
        (!confirmed && authorization.confirmedAt !== null))) ||
    (authorization.windowStartAt !== null &&
      authorization.windowEndAt !== null &&
      Date.parse(authorization.windowStartAt as string) >=
        Date.parse(authorization.windowEndAt as string)) ||
    (item.observedGeneration === null) !== (item.observedState === null) ||
    (item.observedGeneration !== null &&
      (item.observedGeneration as number) > item.desiredGeneration) ||
    (currentEvidence.generation &&
      item.observedGeneration !== item.desiredGeneration) ||
    (currentEvidence.authorizationWindow && !confirmed) ||
    (currentEvidence.statusReadback && item.lastStatusReadAt === null)
  )
    return null;
  return Object.freeze({
    id: item.id,
    sendingInboxId: item.sendingInboxId,
    mailboxEmail: item.mailboxEmail,
    launchState,
    serializedVersion:
      serialized === null
        ? null
        : Object.freeze({
            id: serialized.id as string,
            number: serialized.number as number,
          }),
    desiredGeneration: item.desiredGeneration,
    desiredState,
    observedGeneration: item.observedGeneration as number | null,
    observedState,
    lastReconciledAt: item.lastReconciledAt as string | null,
    lastStatusReadAt: item.lastStatusReadAt as string | null,
    mailboxHealthHalt:
      halt === null
        ? null
        : Object.freeze({
            haltedAt: halt.haltedAt as string,
            reason: halt.reason as "bounce_rate" | "complaint_rate",
            waitingCandidateCount: halt.waitingCandidateCount as number,
          }),
    currentEvidence: Object.freeze({
      generation: currentEvidence.generation as boolean,
      serializedVersion: currentEvidence.serializedVersion as boolean,
      authorizationWindow: currentEvidence.authorizationWindow as boolean,
      statusReadback: currentEvidence.statusReadback as boolean,
    }),
    authorization: Object.freeze({
      state: authState,
      ledgerDay: authorization.ledgerDay as string | null,
      transitionId: authorization.transitionId as string | null,
      confirmedDailyLimit: authorization.confirmedDailyLimit as number | null,
      windowStartAt: authorization.windowStartAt as string | null,
      windowEndAt: authorization.windowEndAt as string | null,
      confirmedAt: authorization.confirmedAt as string | null,
    }),
    latestTransition: transition,
  });
}

export function parseCampaignSendingState(
  value: unknown,
  query: CampaignSendingStateQuery,
): CampaignSendingStateRead {
  const item = record(value);
  if (
    item !== null &&
    exact(item, ["outcome"]) &&
    item.outcome === "role_not_found"
  )
    return Object.freeze({ kind: "not_found" });
  if (
    item === null ||
    !exact(item, [
      "outcome",
      "roleId",
      "campaignId",
      "campaignStatus",
      "currentVersionId",
      "launchedVersionId",
      "observedAt",
      "sendingApprovalRecorded",
      "providerCampaigns",
    ]) ||
    item.outcome !== "loaded" ||
    item.roleId !== query.roleId ||
    !timestamp(item.observedAt) ||
    typeof item.sendingApprovalRecorded !== "boolean" ||
    (item.campaignId !== null && !uuid(item.campaignId)) ||
    (item.currentVersionId !== null && !uuid(item.currentVersionId)) ||
    (item.launchedVersionId !== null && !uuid(item.launchedVersionId)) ||
    !Array.isArray(item.providerCampaigns)
  )
    return Object.freeze({ kind: "unavailable" });
  const campaignStatus =
    item.campaignStatus === null
      ? null
      : storedEnum(item.campaignStatus, campaignStatuses);
  const providers = item.providerCampaigns.map(parseProvider);
  if (
    (item.campaignStatus !== null && campaignStatus === null) ||
    providers.some((provider) => provider === null) ||
    (item.campaignId === null) !== (item.campaignStatus === null) ||
    (item.campaignId === null &&
      (item.currentVersionId !== null || item.launchedVersionId !== null)) ||
    new Set(providers.map((provider) => provider?.id)).size !==
      providers.length ||
    new Set(providers.map((provider) => provider?.sendingInboxId)).size !==
      providers.length
  )
    return Object.freeze({ kind: "unavailable" });
  return Object.freeze({
    kind: "available",
    value: Object.freeze({
      roleId: query.roleId,
      campaignId: item.campaignId as string | null,
      campaignStatus,
      currentVersionId: item.currentVersionId as string | null,
      launchedVersionId: item.launchedVersionId as string | null,
      observedAt: item.observedAt,
      sendingApprovalRecorded: item.sendingApprovalRecorded,
      providerCampaigns: Object.freeze(
        providers as ProviderCampaignLaunchProgress[],
      ),
    }),
  });
}
