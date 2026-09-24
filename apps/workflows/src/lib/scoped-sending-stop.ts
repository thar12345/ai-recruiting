import { randomUUID } from "node:crypto";
import {
  runScopedSendingStop,
  type ScopedSendingStopStore,
  type SendingCampaignPort,
  type SendingControlStore,
} from "@provena/application";

export interface ScopedStopDatabase {
  restoreExpiredScopedSendingCalendar(
    grantId: string,
  ): Promise<"restored" | "replayed" | "not_due" | "conflict">;
  listScopedSendingStops(
    input: Readonly<{ grantId: string; limit: number }>,
  ): Promise<readonly Readonly<{ obligationId: string }>[]>;
  loadScopedSendingStopControl: ScopedSendingStopStore["load"];
  claimScopedSendingStopControl: SendingControlStore["claim"];
  recheckScopedSendingStopControl: SendingControlStore["recheck"];
  settleScopedSendingStopControl: SendingControlStore["settle"];
  readScopedSendingStopSettlement: SendingControlStore["readSettlement"];
}
export function createScopedSendingStopRecovery(
  input: Readonly<{
    grantId: string;
    database: ScopedStopDatabase;
    provider: Pick<
      SendingCampaignPort,
      "pauseCampaign" | "readCampaign"
    > | null;
    now?: () => Date;
    newId?: () => string;
  }>,
) {
  const controls: SendingControlStore = {
    admit: async () => ({ outcome: "unavailable" }),
    claim: input.database.claimScopedSendingStopControl,
    recheck: input.database.recheckScopedSendingStopControl,
    settle: input.database.settleScopedSendingStopControl,
    readSettlement: input.database.readScopedSendingStopSettlement,
  };
  return Object.freeze({
    async recover() {
      const summary = { listed: 0, confirmed: 0, pending: 0, unavailable: 0 };
      // Calendar restoration is local cleanup and remains available even when
      // the provider is unavailable. Its failure must never suppress remote stops.
      try {
        const restored =
          await input.database.restoreExpiredScopedSendingCalendar(
            input.grantId,
          );
        if (restored === "conflict") summary.unavailable++;
      } catch {
        summary.unavailable++;
      }
      if (input.provider === null)
        return { ...summary, unavailable: summary.unavailable + 1 };
      const due = await input.database.listScopedSendingStops({
        grantId: input.grantId,
        limit: 10,
      });
      summary.listed = due.length;
      const newId = input.newId ?? randomUUID;
      for (const item of due) {
        try {
          const result = await runScopedSendingStop(
            {
              store: { load: input.database.loadScopedSendingStopControl },
              controls,
              provider: input.provider,
            },
            {
              obligationId: item.obligationId,
              candidateRequestId: newId(),
              correlationId: newId(),
            },
            { now: input.now ?? (() => new Date()) },
          );
          if (
            result.outcome === "complete" ||
            (result.outcome === "settled" &&
              result.resolution === "confirmed" &&
              result.projection === "current")
          )
            summary.confirmed++;
          else summary.pending++;
        } catch {
          summary.unavailable++;
        }
      }
      return summary;
    },
  });
}
