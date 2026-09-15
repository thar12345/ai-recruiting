import {
  executeSendingControl,
  prepareSendingDayControlInput,
  type CampaignBodySanitizerPort,
  type SendingCampaignPort,
  type SendingCampaignSnapshot,
  type SendingControlStore,
} from "@provena/application";
import {
  parseSendingControlIntent,
  sameSendingControlIntent,
} from "@provena/domain";
import {
  sendingDayAuthorizationPortsFor,
  type SendingDayAuthorizationDatabaseStore,
  type SendingDayControlRecoveryStore,
} from "@provena/database";

export type SendingDayControlRecoverySummary = Readonly<{
  visited: number;
  resolved: number;
  retired: number;
  operatorRequired: number;
  unavailable: number;
}>;
export interface SendingDayControlRecovery {
  recover(
    providerCampaignId?: string | null,
    limit?: number,
  ): Promise<SendingDayControlRecoverySummary>;
}

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
function equal(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b))
    return a.length === b.length && a.every((v, i) => equal(v, b[i]));
  return (
    record(a) &&
    record(b) &&
    Object.keys(a).length === Object.keys(b).length &&
    Object.keys(a).every(
      (key) => Object.hasOwn(b, key) && equal(a[key], b[key]),
    )
  );
}

/** Read-only provider recovery; this factory never receives mutation methods.
 * Bounded SQL discovery also includes paused campaigns, independent of renewal.
 * Current authority is not required to resolve a historical liability. */
export function createSendingDayControlRecovery(
  input: Readonly<{
    store: SendingDayControlRecoveryStore &
      Partial<SendingDayAuthorizationDatabaseStore>;
    provider: Pick<SendingCampaignPort, "readCampaign"> | null;
    sanitizer: CampaignBodySanitizerPort;
    now?: () => Date;
  }>,
): SendingDayControlRecovery {
  const clock = { now: input.now ?? (() => new Date()) };
  for (const method of [
    "claimSendingDayControl",
    "recheckSendingDayControl",
    "settleSendingDayControl",
    "readSendingDayControlSettlement",
  ] as const) {
    if (typeof input.store[method] !== "function")
      throw new Error("sending_day_recovery_store_unavailable");
  }
  const base = sendingDayAuthorizationPortsFor(
    input.store as SendingDayAuthorizationDatabaseStore,
  ).controls;
  const controls: SendingControlStore = {
    ...base,
    // A malformed adapter/claim must never promote this recovery to perform.
    claim: async (request) => {
      const result = await base.claim(request);
      return result.outcome === "claimed" && result.mode !== "reconcile"
        ? { outcome: "blocked", reason: "stale" }
        : result;
    },
  };
  return Object.freeze({
    async recover(providerCampaignId = null, limit = 5) {
      const summary = {
        visited: 0,
        resolved: 0,
        retired: 0,
        operatorRequired: 0,
        unavailable: 0,
      };
      if (!Number.isInteger(limit) || limit < 1 || limit > 100)
        throw new Error("sending_day_recovery_invalid_limit");
      const deadlineAt = clock.now().valueOf() + 30_000;
      const ids = await input.store.listSendingDayControlRecovery(
        providerCampaignId,
        limit,
      );
      for (const id of ids) {
        if (clock.now().valueOf() >= deadlineAt) break;
        summary.visited++;
        try {
          const loaded = await input.store.loadSendingDayControlRecovery(id);
          if (!record(loaded)) {
            summary.unavailable++;
            continue;
          }
          if (loaded.outcome === "retired") {
            summary.retired++;
            continue;
          }
          if (loaded.outcome === "operator_required") {
            summary.operatorRequired++;
            continue;
          }
          const intent = parseSendingControlIntent(loaded.intent);
          if (
            loaded.outcome !== "ready" ||
            intent === null ||
            intent.requestId !== id ||
            intent.subject.kind !== "provider_campaign_transition" ||
            !["pause", "update", "configure_day", "activate"].includes(
              intent.operation,
            ) ||
            input.provider === null
          ) {
            summary.unavailable++;
            continue;
          }
          const identity = Object.fromEntries(
            Object.entries(intent).filter(([key]) => key !== "requestHash"),
          );
          const prepared = await prepareSendingDayControlInput(
            { identity, source: loaded.source },
            input.sanitizer,
          );
          if (
            prepared === null ||
            !sameSendingControlIntent(prepared.intent, intent) ||
            (prepared.serialization?.payloadSha256 ?? null) !==
              loaded.payloadSha256
          ) {
            summary.unavailable++;
            continue;
          }
          const source = prepared.source;
          const matches = (snapshot: SendingCampaignSnapshot) => {
            if (
              snapshot.id !== source.externalId ||
              snapshot.name !==
                `provena:${intent.campaignId}:${intent.sendingInboxId}` ||
              snapshot.mailboxEmails?.length !== 1 ||
              snapshot.mailboxEmails[0]?.toLowerCase() !==
                source.mailboxEmail.toLowerCase()
            )
              return false;
            if (intent.operation === "pause")
              return snapshot.status === "paused" && snapshot.rawStatus === 2;
            if (
              !("copy" in source) ||
              prepared.serialization === null ||
              !equal(snapshot.sequences, prepared.serialization.sequences)
            )
              return false;
            if (
              intent.operation === "activate"
                ? snapshot.status !== "active" || snapshot.rawStatus !== 1
                : !(
                    (snapshot.status === "paused" &&
                      snapshot.rawStatus === 2) ||
                    (snapshot.status === "draft" && snapshot.rawStatus === 0)
                  )
            )
              return false;
            if (intent.operation === "update") return true;
            const hhmm = (value: number) =>
              `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`;
            return (
              snapshot.dailyLimit === source.totalAllowance &&
              snapshot.dailyMaxLeads === 30 &&
              snapshot.stopOnReply === true &&
              snapshot.openTracking === false &&
              snapshot.linkTracking === false &&
              snapshot.unsubscribeHeader === false &&
              equal(snapshot.day, {
                policyDay: source.policyDay,
                timezone: source.policy.timeZone,
                from: hhmm(source.policy.windowStartMinute),
                to: hhmm(source.policy.windowEndMinute),
                totalDailyLimit: source.totalAllowance,
              })
            );
          };
          const result = await executeSendingControl(
            {
              store: controls,
              effect: {
                intent,
                perform: async () => {
                  throw new Error("sending_day_recovery_never_performs");
                },
                reconcile: async (context) => {
                  const before = clock.now().valueOf();
                  const deadline = Math.min(
                    context.deadline.valueOf(),
                    deadlineAt,
                  );
                  if (before >= deadline)
                    return {
                      state: "indeterminate",
                      reasonCode: "recovery_deadline",
                    };
                  const response = await input.provider!.readCampaign(
                    source.externalId,
                    { ...context, deadline: new Date(deadline) },
                  );
                  const after = clock.now().valueOf();
                  return after >= before &&
                    after < deadline &&
                    response.outcome === "accepted" &&
                    matches(response.value)
                    ? {
                        state: "confirmed",
                        externalId: source.externalId,
                        observedAt: new Date(after),
                      }
                    : {
                        state: "indeterminate",
                        reasonCode: "recovery_readback_unverified",
                      };
                },
              },
            },
            { intent, correlationId: id, priorUnknownSettlement: null },
            clock,
          );
          if (
            result.outcome === "settled" &&
            result.resolution === "confirmed" &&
            result.projection === "evidence_only"
          )
            summary.resolved++;
          else summary.unavailable++;
        } catch {
          summary.unavailable++;
        }
      }
      return Object.freeze(summary);
    },
  });
}
