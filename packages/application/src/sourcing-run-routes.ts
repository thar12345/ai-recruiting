import {
  sourcingRunRoutesReadSchema,
  type SourcingRunRouteProgress,
  type SourcingRunRoutesRead,
} from "@provena/contracts";

import type { SourcingRunActor } from "./sourcing-run.ts";

export type LoadSourcingRunRoutesCommand = SourcingRunActor &
  Readonly<{ roleId: string; sourcingRunId: string }>;

export interface SourcingRunRoutesReadStore {
  readonly loadSourcingRunRoutes: (
    command: LoadSourcingRunRoutesCommand,
  ) => Promise<SourcingRunRoutesRead>;
}

export type LoadSourcingRunRoutesResult =
  | Readonly<{
      outcome: "available";
      routes: readonly SourcingRunRouteProgress[];
      sourcingRunId: string;
    }>
  | Readonly<{
      outcome: "forbidden" | "invalid_request" | "not_found" | "unavailable";
    }>;

/** Validate protected database evidence at the application contract boundary. */
export function parseSourcingRunRoutesRead(
  value: unknown,
): SourcingRunRoutesRead {
  return sourcingRunRoutesReadSchema.parse(value);
}

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

/**
 * Load one exact Run's per-route retrieval progress for the Sourcing page. A
 * failed read is unavailable and never hides the rest of the Run panel.
 */
export async function loadSourcingRunRoutes(
  store: SourcingRunRoutesReadStore,
  command: LoadSourcingRunRoutesCommand,
): Promise<LoadSourcingRunRoutesResult> {
  if (
    !canonicalUuidPattern.test(command.actorAuthUserId) ||
    !canonicalUuidPattern.test(command.actorMemberId) ||
    !canonicalUuidPattern.test(command.roleId) ||
    !canonicalUuidPattern.test(command.sourcingRunId)
  ) {
    return Object.freeze({ outcome: "invalid_request" as const });
  }
  let result: SourcingRunRoutesRead;
  try {
    result = await store.loadSourcingRunRoutes(command);
  } catch {
    return Object.freeze({ outcome: "unavailable" as const });
  }
  if (result.outcome !== "available") {
    return Object.freeze({ outcome: result.outcome });
  }
  if (result.sourcingRunId !== command.sourcingRunId) {
    return Object.freeze({ outcome: "unavailable" as const });
  }
  return Object.freeze({
    outcome: "available" as const,
    routes: Object.freeze(result.routes.map((route) => Object.freeze(route))),
    sourcingRunId: result.sourcingRunId,
  });
}
