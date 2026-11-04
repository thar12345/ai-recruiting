import {
  parseSendingControlIntent,
  sameSendingControlIntent,
  type ProviderReconciliationOutcome,
  type SendingControlIntent,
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
  type SendingControlRefusal,
  type SendingControlStore,
} from "./sending-controls.ts";
import {
  serializeProviderCampaign,
  type ProviderCampaignCopyInput,
  type ProviderCampaignSerialization,
  type ProviderCampaignSerializationResult,
} from "./sending/serialize-campaign.ts";

export type SendingLaunchSource = Readonly<{
  copy: ProviderCampaignCopyInput;
  mailboxEmail: string;
  /** Frozen initial configuration only. SND07 must authorize today's window. */
  day: SendingCampaignDay;
}>;
export type SendingLaunchIdentity = Omit<SendingControlIntent, "requestHash">;
type CreateInput = Parameters<SendingCampaignPort["createCampaign"]>[0];
type CopyRefusal = Extract<ProviderCampaignSerializationResult, { ok: false }>;
export type PreparedSendingLaunch = Readonly<{
  intent: SendingControlIntent;
  source: SendingLaunchSource;
  serialization: ProviderCampaignSerialization;
  createInput: CreateInput;
}>;
export type PrepareSendingLaunchResult =
  | Readonly<{ outcome: "prepared"; value: PreparedSendingLaunch }>
  | Readonly<{
      outcome: "copy_refused";
      code: CopyRefusal["code"];
      stepNumber: number | null;
    }>
  | Readonly<{ outcome: "unavailable" }>;

/** Future M9 implementation: load the exact immutable transition, including its
 * set-once external ID, or the accepted ID retained in ambiguous effect evidence.
 * Conflicting candidate IDs are refused, never guessed or rebound. Cold/held/
 * retired/missing mailboxes are refused; joins do
 * not reapply the first-Launch eligible-member gate. SQL owns same-Role/Company
 * association, one non-retired campaign per mailbox and the three-mailbox bound.
 * recordSerialization compares current generation/full intent and appends or
 * replays immutable source-version, mapping and payload evidence before HTTP.
 * The control store must atomically finalize created mapping, serialization
 * acknowledgement, queue/effect evidence and projection under both fences.
 * These ports are uncomposed; no separate unfenced business finalizer is called. */
export interface SendingLaunchStore {
  readonly bindsPreparedRequestHash?: true;
  load(
    input: Readonly<{
      intent: SendingControlIntent;
      correlationId: string;
    }>,
  ): Promise<
    | Readonly<{
        outcome: "loaded";
        intent: SendingControlIntent;
        source: SendingLaunchSource;
        externalId: string | null;
      }>
    | Readonly<{ outcome: "blocked"; reason: SendingControlRefusal }>
  >;
  recordSerialization(
    input: Readonly<{
      intent: SendingControlIntent;
      source: SendingLaunchSource;
      serialization: ProviderCampaignSerialization;
      preparedRequestHash: string;
      correlationId: string;
    }>,
  ): Promise<
    | Readonly<{
        outcome: "recorded";
        intent: SendingControlIntent;
        payloadSha256: string;
        preparedRequestHash?: string;
      }>
    | Readonly<{ outcome: "blocked"; reason: SendingControlRefusal }>
  >;
}

export type RunSendingLaunchResult =
  | ExecuteSendingControlResult
  | Extract<PrepareSendingLaunchResult, { outcome: "copy_refused" }>;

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
function text(value: unknown): value is string {
  return (
    typeof value === "string" && value.length > 0 && value.length <= 32_768
  );
}
function parseDay(value: unknown): SendingCampaignDay | null {
  const item = record(value);
  if (
    item === null ||
    !exact(item, ["policyDay", "timezone", "from", "to", "totalDailyLimit"]) ||
    typeof item.policyDay !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/u.test(item.policyDay) ||
    typeof item.timezone !== "string" ||
    item.timezone.length === 0 ||
    item.timezone.length > 100 ||
    typeof item.from !== "string" ||
    !/^([01]\d|2[0-3]):[0-5]\d$/u.test(item.from) ||
    typeof item.to !== "string" ||
    !/^([01]\d|2[0-3]):[0-5]\d$/u.test(item.to) ||
    item.from >= item.to ||
    typeof item.totalDailyLimit !== "number" ||
    !Number.isSafeInteger(item.totalDailyLimit) ||
    item.totalDailyLimit < 1 ||
    item.totalDailyLimit > 150
  )
    return null;
  const date = new Date(`${item.policyDay}T00:00:00Z`);
  if (
    !Number.isFinite(date.valueOf()) ||
    date.toISOString().slice(0, 10) !== item.policyDay
  )
    return null;
  try {
    new Intl.DateTimeFormat("en", { timeZone: item.timezone });
  } catch {
    return null;
  }
  return Object.freeze({
    policyDay: item.policyDay,
    timezone: item.timezone,
    from: item.from,
    to: item.to,
    totalDailyLimit: item.totalDailyLimit,
  });
}
function parseSource(
  value: unknown,
  inboxId: string,
): SendingLaunchSource | null {
  const item = record(value),
    copy = record(item?.copy),
    sender = record(copy?.sender);
  const day = parseDay(item?.day);
  if (
    item === null ||
    !exact(item, ["copy", "mailboxEmail", "day"]) ||
    day === null ||
    typeof item.mailboxEmail !== "string" ||
    item.mailboxEmail.length > 320 ||
    !/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/u.test(item.mailboxEmail) ||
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
      typeof step.position !== "number" ||
      !Number.isSafeInteger(step.position) ||
      typeof step.dayOffset !== "number" ||
      !Number.isSafeInteger(step.dayOffset) ||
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
      typeof limits.bodyMaximumCharacters !== "number" ||
      !Number.isSafeInteger(limits.bodyMaximumCharacters) ||
      limits.bodyMaximumCharacters < 1 ||
      typeof limits.subjectMaximumCharacters !== "number" ||
      !Number.isSafeInteger(limits.subjectMaximumCharacters) ||
      limits.subjectMaximumCharacters < 1)
  )
    return null;
  const providerLimits =
    limits !== null &&
    typeof limits.bodyMaximumCharacters === "number" &&
    typeof limits.subjectMaximumCharacters === "number"
      ? Object.freeze({
          bodyMaximumCharacters: limits.bodyMaximumCharacters,
          subjectMaximumCharacters: limits.subjectMaximumCharacters,
        })
      : undefined;
  return Object.freeze({
    mailboxEmail: item.mailboxEmail,
    day,
    copy: Object.freeze({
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
    }),
  });
}
const unavailable = () => ({ outcome: "unavailable" }) as const;
const uncertain = (): ProviderReconciliationOutcome => ({
  state: "indeterminate",
  reasonCode: "campaign_readback_unavailable",
});
const refusals: readonly SendingControlRefusal[] = [
  "in_flight",
  "stale",
  "fingerprint_conflict",
  "predecessor_unresolved",
  "missing",
  "held",
  "review_required",
  "lifecycle_unavailable",
  "day_authorization_required",
];
function blocked(
  raw: Record<string, unknown> | null,
): Extract<ExecuteSendingControlResult, { outcome: "blocked" }> | null {
  const reason = refusals.find((reason) => reason === raw?.reason);
  return raw?.outcome === "blocked" &&
    exact(raw, ["outcome", "reason"]) &&
    reason !== undefined
    ? { outcome: "blocked", reason }
    : null;
}

function controlIdentity(intent: SendingControlIntent): SendingLaunchIdentity {
  return {
    requestId: intent.requestId,
    providerCampaignId: intent.providerCampaignId,
    campaignId: intent.campaignId,
    roleId: intent.roleId,
    companyId: intent.companyId,
    sendingInboxId: intent.sendingInboxId,
    providerConnectionId: intent.providerConnectionId,
    controlOrdinal: intent.controlOrdinal,
    desiredGeneration: intent.desiredGeneration,
    subject: intent.subject,
    operation: intent.operation,
  };
}

/** Pure private-payload preparation, not a durable step result. The canonical
 * hash includes full control identity, pinned source, serializer output identity
 * and fixed create switches.
 * M9 must independently bind this exact digest to its immutable subject. */
export async function prepareSendingLaunchInput(
  rawInput: unknown,
  sanitizer: CampaignBodySanitizerPort,
): Promise<PrepareSendingLaunchResult> {
  const input = record(rawInput),
    identity = record(input?.identity);
  if (
    input === null ||
    !exact(input, ["identity", "source"]) ||
    identity === null ||
    Object.hasOwn(identity, "requestHash")
  )
    return unavailable();
  const intent = parseSendingControlIntent({
    ...identity,
    requestHash: "0".repeat(64),
  });
  if (intent === null || intent.operation !== "create") return unavailable();
  const source = parseSource(input.source, intent.sendingInboxId);
  if (source === null) return unavailable();
  const serialization = await serializeProviderCampaign(source.copy, sanitizer);
  if (!serialization.ok)
    return {
      outcome: "copy_refused",
      code: serialization.code,
      stepNumber: serialization.stepNumber,
    };
  // Explicit property order makes request identity independent of object order.
  const bytes = new TextEncoder().encode(
    JSON.stringify({
      version: "sending-launch-v1",
      identity: controlIdentity(intent),
      source,
      serializerVersion: serialization.value.serializerVersion,
      payloadSha256: serialization.value.payloadSha256,
      targetState: "draft",
      stopOnReply: true,
      openTracking: false,
      linkTracking: false,
      unsubscribeHeader: false,
      dailyMaxLeads: campaignNewLeadCeiling(source.day.totalDailyLimit),
    }),
  );
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const requestHash = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return Object.freeze({
    outcome: "prepared",
    value: Object.freeze({
      intent: Object.freeze({ ...intent, requestHash }),
      source,
      serialization: serialization.value,
      createInput: Object.freeze({
        name: `provena:${intent.campaignId}:${intent.sendingInboxId}`,
        mailboxEmail: source.mailboxEmail,
        copy: serialization.value,
        day: source.day,
      }),
    }),
  });
}

function sameValue(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (Array.isArray(left) && Array.isArray(right))
    return (
      left.length === right.length &&
      left.every((value: unknown, index) => sameValue(value, right[index]))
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
export const inactiveCampaignMismatchFields = [
  "shape",
  "id",
  "name",
  "status",
  "rawStatus",
  "mailboxEmails",
  "dailyLimit",
  "dailyMaxLeads",
  "evergreen",
  "day",
  "stopOnReply",
  "openTracking",
  "linkTracking",
  "unsubscribeHeader",
  "sequences",
] as const;
export type InactiveCampaignMismatchField =
  (typeof inactiveCampaignMismatchFields)[number];
export type SendingLaunchReadbackTelemetry = Readonly<{
  recordMismatch(
    fields: readonly InactiveCampaignMismatchField[],
  ): void | Promise<void>;
}>;

/** Closed, value-free diagnostic for an inactive campaign readback. The
 * returned labels are safe to record; the provider snapshot and expected copy
 * must remain inside the sensitive worker step that performed the comparison. */
export function inactiveCampaignReadbackMismatchFields(
  raw: unknown,
  id: string,
  input: CreateInput,
): readonly InactiveCampaignMismatchField[] {
  const item = record(raw);
  if (
    item === null ||
    !exact(item, [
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
      ...(Object.hasOwn(item, "evergreen") ? ["evergreen"] : []),
    ])
  )
    return ["shape"];

  const mismatches: InactiveCampaignMismatchField[] = [];
  if (item.id !== id) mismatches.push("id");
  if (item.name !== input.name) mismatches.push("name");
  if (item.status !== "draft") mismatches.push("status");
  if (item.rawStatus !== 0) mismatches.push("rawStatus");
  if (
    !Array.isArray(item.mailboxEmails) ||
    item.mailboxEmails.length !== 1 ||
    typeof item.mailboxEmails[0] !== "string" ||
    item.mailboxEmails[0].toLowerCase() !== input.mailboxEmail.toLowerCase()
  )
    mismatches.push("mailboxEmails");
  if (item.dailyLimit !== input.day.totalDailyLimit)
    mismatches.push("dailyLimit");
  if (item.dailyMaxLeads !== campaignNewLeadCeiling(input.day.totalDailyLimit))
    mismatches.push("dailyMaxLeads");
  if (Object.hasOwn(item, "evergreen") && item.evergreen !== false)
    mismatches.push("evergreen");
  if (!sameValue(item.day, input.day)) mismatches.push("day");
  if (item.stopOnReply !== true) mismatches.push("stopOnReply");
  if (item.openTracking !== false) mismatches.push("openTracking");
  if (item.linkTracking !== false) mismatches.push("linkTracking");
  if (item.unsubscribeHeader !== false) mismatches.push("unsubscribeHeader");
  if (!sameValue(item.sequences, input.copy.sequences))
    mismatches.push("sequences");
  return mismatches;
}

type LaunchProvider = Pick<
  SendingCampaignPort,
  "createCampaign" | "updateCampaignSequence" | "readCampaign" | "listCampaigns"
>;
function createEffect(
  prepared: PreparedSendingLaunch,
  externalId: string | null,
  provider: LaunchProvider,
  clock: Readonly<{ now(): Date }>,
  telemetry?: SendingLaunchReadbackTelemetry,
): SendingControlEffect {
  const input = prepared.createInput;
  let mayReassertCreatedDraft = false;
  return {
    intent: prepared.intent,
    perform: async (context) => {
      // Even a defective perform-mode claim cannot recreate an identified object.
      if (externalId !== null)
        return {
          outcome: "ambiguous",
          reasonCode: "campaign_already_identified",
        };
      mayReassertCreatedDraft = true;
      const raw = record(
        await provider.createCampaign(input, {
          ...context,
          deadline: new Date(context.deadline.valueOf()),
        }),
      );
      if (
        raw?.outcome === "not_dispatched" &&
        exact(raw, ["outcome", "reasonCode"]) &&
        typeof raw.reasonCode === "string" &&
        raw.reasonCode.length > 0
      )
        return { outcome: "not_dispatched", reasonCode: raw.reasonCode };
      if (raw?.outcome === "accepted" && exact(raw, ["outcome", "value"])) {
        const value = record(raw.value);
        return value !== null && uuid(value.id)
          ? { outcome: "accepted", externalId: value.id }
          : { outcome: "ambiguous", reasonCode: "campaign_create_unverified" };
      }
      // The existing executor validates exact rejection kinds and outcomes.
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
        typeof raw.kind === "string" &&
        [
          "conflict",
          "invalid_request",
          "permanent",
          "rate_limited",
          "transient",
          "unauthorized",
          "unknown",
        ].includes(raw.kind) &&
        typeof raw.retryable === "boolean"
      ) {
        const kinds = [
          "conflict",
          "invalid_request",
          "permanent",
          "rate_limited",
          "transient",
          "unauthorized",
          "unknown",
        ] as const;
        const kind = kinds.find((kind) => kind === raw.kind);
        if (kind !== undefined)
          return {
            outcome: "rejected",
            errorCode: "campaign_create_rejected",
            kind,
            retryable: raw.retryable,
          };
      }
      return { outcome: "ambiguous", reasonCode: "campaign_create_unknown" };
    },
    reconcile: async (
      context,
      acceptedExternalId,
      authorizeInactiveDraftRepair,
    ) => {
      const started = clock.now().valueOf();
      let deadline = context.deadline.valueOf();
      const readContext = () => ({ ...context, deadline: new Date(deadline) });
      const inTime = () => {
        const now = clock.now().valueOf();
        return (
          Number.isFinite(started) &&
          Number.isFinite(now) &&
          now >= started &&
          now < deadline
        );
      };
      if (
        !inTime() ||
        (externalId !== null &&
          acceptedExternalId !== null &&
          externalId !== acceptedExternalId)
      )
        return uncertain();
      let id = externalId ?? acceptedExternalId;
      if (id === null) {
        let cursor: string | null = null;
        const previousCursors: string[] = [],
          ids = new Set<string>();
        let exhausted = false;
        // This bound limits work, not proof. Partial or zero-match traversal can
        // never turn a possibly accepted create into permission to recreate it.
        for (let pageNumber = 0; pageNumber < 10; pageNumber++) {
          if (!inTime()) return uncertain();
          const result = record(
            await provider.listCampaigns(
              {
                name: input.name,
                cursor,
                previousCursors: [...previousCursors],
                limit: 100,
              },
              readContext(),
            ),
          );
          const page = record(result?.value);
          if (
            result?.outcome !== "accepted" ||
            !exact(result, ["outcome", "value"]) ||
            page === null ||
            !exact(page, ["items", "nextCursor", "pagination"]) ||
            !Array.isArray(page.items) ||
            page.items.length > 100
          )
            return uncertain();
          for (const raw of page.items) {
            const candidate = record(raw);
            if (
              candidate === null ||
              !uuid(candidate.id) ||
              typeof candidate.name !== "string" ||
              candidate.name.length === 0 ||
              candidate.name.length > 512 ||
              ids.has(candidate.id)
            )
              return uncertain();
            ids.add(candidate.id);
            if (candidate.name === input.name) {
              if (id !== null) return uncertain();
              id = candidate.id;
            }
          }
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
        if (!exhausted || id === null) return uncertain();
      }
      if (!inTime()) return uncertain();
      const result = record(await provider.readCampaign(id, readContext()));
      if (
        !inTime() ||
        result?.outcome !== "accepted" ||
        !exact(result, ["outcome", "value"])
      )
        return uncertain();
      const mismatches = inactiveCampaignReadbackMismatchFields(
        result.value,
        id,
        input,
      );
      if (mismatches.length > 0) {
        try {
          const recorded = telemetry?.recordMismatch(mismatches);
          if (recorded !== undefined)
            void Promise.resolve(recorded).catch(() => {});
        } catch {
          // Readback diagnostics must never change the fail-closed launch result.
        }
        const safeSwitchFields: readonly InactiveCampaignMismatchField[] = [
          "evergreen",
          "stopOnReply",
          "openTracking",
          "linkTracking",
          "unsubscribeHeader",
        ];
        // Instantly may accept the create while retaining account defaults for
        // one or more safety switches. Only an otherwise exact, inactive
        // campaign is eligible for this bounded correction. Re-send the full
        // safe switch set together with the frozen sequence, then require a
        // fresh, literal readback; provider nulls and contrary booleans remain
        // unknown rather than being normalized into the requested values.
        if (!mismatches.every((field) => safeSwitchFields.includes(field)))
          return uncertain();
        if (!mayReassertCreatedDraft) {
          // Read-only recovery remains possible under holds. A corrective PATCH
          // needs fresh current authority after the exact draft was identified.
          const repairDeadline = await authorizeInactiveDraftRepair?.();
          if (
            typeof repairDeadline !== "number" ||
            !Number.isFinite(repairDeadline)
          )
            return uncertain();
          deadline = Math.min(deadline, repairDeadline);
        }
        if (!inTime()) return uncertain();
        const updated = record(
          await provider.updateCampaignSequence(
            { campaignId: id, copy: input.copy },
            readContext(),
          ),
        );
        if (
          !inTime() ||
          updated?.outcome !== "accepted" ||
          !exact(updated, ["outcome", "value"])
        )
          return uncertain();
        const reread = record(await provider.readCampaign(id, readContext()));
        if (
          !inTime() ||
          reread?.outcome !== "accepted" ||
          !exact(reread, ["outcome", "value"])
        )
          return uncertain();
        if (
          inactiveCampaignReadbackMismatchFields(reread.value, id, input)
            .length > 0
        )
          return uncertain();
      }
      return { state: "confirmed", externalId: id, observedAt: clock.now() };
    },
  };
}

/** Run inside a sensitive worker step. No source/address leaves this result.
 * A confirmed settlement is historical inactive preparation evidence, never a
 * current authorization or an instruction to activate. SND07 must freshly gate
 * every activation. Retry the public unknown-settlement handle before any
 * mutable load; provider uncertainty and local commit uncertainty stay distinct. */
export async function runSendingLaunch(
  ports: Readonly<{
    launch: SendingLaunchStore;
    controls: SendingControlStore;
    provider: LaunchProvider;
    sanitizer: CampaignBodySanitizerPort;
    readbackTelemetry?: SendingLaunchReadbackTelemetry;
  }>,
  rawInput: unknown,
  clock: Readonly<{ now(): Date }>,
): Promise<RunSendingLaunchResult> {
  const input = record(rawInput);
  if (
    input === null ||
    !exact(input, ["intent", "correlationId", "priorUnknownSettlement"]) ||
    !uuid(input.correlationId)
  )
    return unavailable();
  const intent = parseSendingControlIntent(input.intent);
  if (intent === null || intent.operation !== "create") return unavailable();
  if (input.priorUnknownSettlement !== null)
    return executeSendingControl(
      {
        store: ports.controls,
        effect: {
          intent,
          perform: async () => ({
            outcome: "ambiguous",
            reasonCode: "settlement_read_only",
          }),
          reconcile: async () => uncertain(),
        },
      },
      input,
      clock,
    );
  try {
    const loaded = record(
      await ports.launch.load({ intent, correlationId: input.correlationId }),
    );
    const refusal = blocked(loaded);
    if (refusal !== null) return refusal;
    const loadedIntent = parseSendingControlIntent(loaded?.intent);
    if (
      loaded?.outcome !== "loaded" ||
      !exact(loaded, ["outcome", "intent", "source", "externalId"]) ||
      loadedIntent === null ||
      !sameSendingControlIntent(intent, loadedIntent) ||
      (loaded.externalId !== null && !uuid(loaded.externalId))
    )
      return unavailable();
    const prepared = await prepareSendingLaunchInput(
      { identity: controlIdentity(intent), source: loaded.source },
      ports.sanitizer,
    );
    if (prepared.outcome !== "prepared") return prepared;
    if (
      !sameValue(
        controlIdentity(intent),
        controlIdentity(prepared.value.intent),
      ) ||
      (intent.requestHash !== prepared.value.intent.requestHash &&
        ports.launch.bindsPreparedRequestHash !== true)
    )
      return { outcome: "blocked", reason: "fingerprint_conflict" };
    const recorded = record(
      await ports.launch.recordSerialization({
        intent,
        source: prepared.value.source,
        serialization: prepared.value.serialization,
        preparedRequestHash: prepared.value.intent.requestHash,
        correlationId: input.correlationId,
      }),
    );
    const recordRefusal = blocked(recorded);
    if (recordRefusal !== null) return recordRefusal;
    const recordedIntent = parseSendingControlIntent(recorded?.intent);
    if (
      recorded?.outcome !== "recorded" ||
      !exact(recorded, [
        "outcome",
        "intent",
        "payloadSha256",
        ...(ports.launch.bindsPreparedRequestHash === true
          ? ["preparedRequestHash"]
          : []),
      ]) ||
      recordedIntent === null ||
      !sameSendingControlIntent(intent, recordedIntent) ||
      recorded.payloadSha256 !== prepared.value.serialization.payloadSha256 ||
      (ports.launch.bindsPreparedRequestHash === true &&
        recorded.preparedRequestHash !== prepared.value.intent.requestHash)
    )
      return unavailable();
    return executeSendingControl(
      {
        store: ports.controls,
        effect: createEffect(
          Object.freeze({ ...prepared.value, intent }),
          loaded.externalId,
          ports.provider,
          clock,
          ports.readbackTelemetry,
        ),
      },
      input,
      clock,
    );
  } catch {
    return unavailable();
  }
}
