import { createHash } from "node:crypto";
import type { WorkflowsConfig } from "@provena/config/workflows";
import type {
  ScopedSendingDatabaseStore,
  SendingLaunchDatabaseStore,
  SendingDayAuthorizationDatabaseStore,
} from "@provena/database";

type ScopedBindingStore = Pick<
  ScopedSendingDatabaseStore,
  | "listScopedSendingWork"
  | "listScopedSendingSyncMailboxes"
  | "listScopedSendingDayCommands"
  | "listScopedSendingReleaseCampaigns"
  | "listScopedSendingOpenBatches"
> &
  Pick<
    SendingLaunchDatabaseStore,
    "loadSendingLaunchEvent" | "failSendingLaunch" | "loadSendingLaunch"
  > &
  Partial<
    Pick<
      SendingDayAuthorizationDatabaseStore,
      "loadSendingDayCommand" | "failSendingDayCommand"
    >
  >;

/** The configuration chooses exactly one protected grant. Event payloads and
 * ordinary global scans cannot widen it. SQL still checks every effect under
 * locks; these selectors prevent unrelated work being claimed in the first place. */
export function bindScopedSendingDatabase<T extends ScopedBindingStore>(
  store: T,
  config: Pick<WorkflowsConfig, "sendingScopedAcceptance" | "instantlyApiKey">,
): T {
  const scoped = config.sendingScopedAcceptance;
  if (scoped === undefined) return store;
  const providerCredentialSha256 =
    config.instantlyApiKey === undefined
      ? ""
      : `sha256:${createHash("sha256").update(config.instantlyApiKey).digest("hex")}`;
  const base = { grantId: scoped.grantId, providerCredentialSha256 };
  const work = () => store.listScopedSendingWork({ ...base, limit: 50 });
  const transition = async (id: string) => {
    const value = await work();
    return (
      value.outcome === "ready" &&
      value.pendingTransitions.some((t) => t.transitionId === id)
    );
  };
  const selected = async (id: string) => {
    const value = await work();
    return value.outcome === "ready" && value.providerCampaignId === id;
  };
  const overrides = {
    listMailboxesForSync: () => store.listScopedSendingSyncMailboxes(base),
    listMailboxHealthEvaluationCandidates: async () =>
      (await store.listScopedSendingSyncMailboxes(base)).map(
        (mailbox) => mailbox.sendingInboxId,
      ),
    queueReadySendingMailboxJoins: async () => ({ queued: 0 }),
    listPendingSendingDayCommands: (limit: number) =>
      store.listScopedSendingDayCommands({ ...base, limit }),
    loadSendingLaunchEvent: async (
      input: Parameters<T["loadSendingLaunchEvent"]>[0],
    ) =>
      (await transition(input.transitionId))
        ? store.loadSendingLaunchEvent(input)
        : { outcome: "not_scoped" },
    failSendingLaunch: async (id: string, code: string) =>
      (await transition(id))
        ? store.failSendingLaunch(id, code)
        : { outcome: "not_found" },
    loadSendingLaunch: async (input: Parameters<T["loadSendingLaunch"]>[0]) =>
      (await selected(input.intent.providerCampaignId))
        ? store.loadSendingLaunch(input)
        : { outcome: "blocked" as const, reason: "held" as const },
    loadSendingDayCommand: async (
      input: Parameters<
        SendingDayAuthorizationDatabaseStore["loadSendingDayCommand"]
      >[0],
    ) => {
      // Loading canonical IDs is not positive dispatch. Keep the selected
      // campaign's human intent readable while its daily window is closed;
      // the day candidate and every effect still require current authority.
      const loaded = await store.loadSendingDayCommand?.(input);
      return loaded?.outcome === "ready" &&
        loaded.transitionId === input.transitionId &&
        (await selected(loaded.providerCampaignId))
        ? loaded
        : { outcome: "unavailable" as const };
    },
    failSendingDayCommand: async (id: string, code: string) =>
      (await transition(id))
        ? (store.failSendingDayCommand?.(id, code) ?? ("missing" as const))
        : ("missing" as const),
    listReleaseCampaigns: (limit: number) =>
      store.listScopedSendingReleaseCampaigns({ ...base, limit }),
    listOpenReleaseBatches: (limit: number) =>
      store.listScopedSendingOpenBatches({ ...base, limit }),
  };
  // The database handle is frozen. Copy its ports before replacing selectors;
  // a Proxy cannot return a replacement for a non-configurable own property.
  return Object.freeze({ ...store, ...overrides });
}
