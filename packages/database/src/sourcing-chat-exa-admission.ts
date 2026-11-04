import { randomUUID } from "node:crypto";

import type { SourcingChatExaAdmission } from "@provena/application";

import type { SourcingExaRunStore } from "./sourcing-exa-run-repository.ts";

/** The rate the chat's company lookups are spaced at on the shared Exa gate. */
export const sourcingChatCompanyLookupQueriesPerSecond = 10;

/**
 * Adapts the Exa run store's admission doors to what the chat's company
 * lookup needs. A chat lookup and a scan page take their turns on the one
 * `app.exa_rate_gate` clock, so a lookup waits for a scan page's spacing and
 * a Retry-After either one hears holds both back. The gate wants an id for the
 * admission it records, which the cooldown door then names, so this adapter
 * makes the id and hands it back.
 */
export function createSourcingChatExaAdmission(
  store: Pick<SourcingExaRunStore, "admitExaRequest" | "recordExaRateCooldown">,
  options: Readonly<{
    newAdmissionId?: () => string;
    now?: () => number;
  }> = {},
): SourcingChatExaAdmission {
  const newAdmissionId = options.newAdmissionId ?? randomUUID;
  const now = options.now ?? Date.now;
  const admission: SourcingChatExaAdmission = {
    async admitExaCompanyLookup() {
      const admissionId = newAdmissionId();
      const gate = await store.admitExaRequest({
        admissionId,
        consume: true,
        endpoint: "company_search",
        queriesPerSecond: sourcingChatCompanyLookupQueriesPerSecond,
      });
      if (gate.outcome === "admitted") {
        return Object.freeze({ admissionId, outcome: "admitted" as const });
      }
      if (gate.outcome === "waiting") {
        return Object.freeze({
          outcome: "waiting" as const,
          retryAfterMs: Math.max(0, gate.nextEligibleAt.getTime() - now()),
        });
      }
      return Object.freeze({ outcome: "unavailable" as const });
    },
    recordExaCompanyLookupCooldown(command) {
      return store.recordExaRateCooldown(command);
    },
  };
  return Object.freeze(admission);
}
