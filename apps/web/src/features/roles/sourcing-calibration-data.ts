import "server-only";

import { loadSourcingLabelQueue } from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";

import {
  toSourcingCalibrationView,
  type SourcingCalibrationView,
} from "@/features/roles/sourcing-calibration-view-model";
import { requireActiveMember } from "@/lib/auth/require-member";

/** The most samples the Calibration card lists at once. */
export const sourcingCalibrationSampleLimit = 5;

/**
 * PRO-351. The Calibration card's read, beside and independent of the results.
 * `hidden` is a Role or run the tab itself does not show, so the card says
 * nothing; `unavailable` is a failed or refused read and is drawn as such,
 * never as an empty queue. It never throws, so this region cannot take the
 * Sourcing tab down.
 */
export type SourcingCalibrationData =
  | Readonly<{
      status: "ready";
      view: SourcingCalibrationView;
      /** Today's UTC calendar day, read once on the server so open-ended stint
       * durations are measured against one date rather than a browser clock. */
      asOfUtc: string;
    }>
  | Readonly<{ status: "hidden" }>
  | Readonly<{ status: "unavailable" }>;

export async function loadSourcingCalibrationData(
  roleId: string,
  runId: string | null,
): Promise<SourcingCalibrationData> {
  const actor = await requireActiveMember();
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await loadSourcingLabelQueue(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      limit: sourcingCalibrationSampleLimit,
      roleId,
      runId,
    });
    await database.close();
    if (result.outcome === "loaded") {
      return Object.freeze({
        asOfUtc: new Date().toISOString().slice(0, 10),
        status: "ready" as const,
        view: toSourcingCalibrationView(result),
      });
    }
    if (
      result.outcome === "role_not_found" ||
      result.outcome === "run_not_found"
    ) {
      return Object.freeze({ status: "hidden" as const });
    }
    return Object.freeze({ status: "unavailable" as const });
  } catch {
    await database?.close().catch(() => undefined);
    return Object.freeze({ status: "unavailable" as const });
  }
}
