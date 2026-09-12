import {
  sourcingRunHardExclusionCheckSchema,
  type SourcingRunHardExclusionCheck,
} from "@provena/contracts";

export type { SourcingRunHardExclusionCheck };

export type LoadSourcingRunHardExclusionsCommand = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
  roleId: string;
  sourcingRunId: string;
}>;

/** Active-Member-pair-checked read of one Run's Strategy hard exclusions. */
export interface SourcingRunHardExclusionStore {
  readonly loadSourcingRunHardExclusions: (
    command: LoadSourcingRunHardExclusionsCommand,
  ) => Promise<SourcingRunHardExclusionCheck>;
}

export type SourcingRunHardExclusions = Readonly<{
  enforcement: "not_checked" | "retrieval_filters";
  hardExclusions: readonly Readonly<{
    description: string;
    id: string;
    label: string;
  }>[];
  /**
   * Hard exclusions are eligibility gates, never scored. When retrieval did
   * not enforce them (every import source), a Member must confirm each
   * candidate against them; the model's evaluation cannot stand in.
   */
  manualConfirmationRequired: boolean;
}>;

export type LoadSourcingRunHardExclusionsResult =
  | Readonly<{ check: SourcingRunHardExclusions; outcome: "ready" }>
  | Readonly<{
      outcome: "forbidden" | "invalid_request" | "not_found" | "unavailable";
    }>;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

export function parseSourcingRunHardExclusionCheck(
  value: unknown,
): SourcingRunHardExclusionCheck {
  return Object.freeze(sourcingRunHardExclusionCheckSchema.parse(value));
}

export async function loadSourcingRunHardExclusions(
  store: SourcingRunHardExclusionStore,
  command: LoadSourcingRunHardExclusionsCommand,
): Promise<LoadSourcingRunHardExclusionsResult> {
  if (
    ![
      command.actorAuthUserId,
      command.actorMemberId,
      command.roleId,
      command.sourcingRunId,
    ].every((id) => uuidPattern.test(id))
  )
    return Object.freeze({ outcome: "invalid_request" as const });
  try {
    const loaded = await store.loadSourcingRunHardExclusions(command);
    if (loaded.outcome !== "ready")
      return Object.freeze({ outcome: loaded.outcome });
    if (loaded.runId !== command.sourcingRunId)
      return Object.freeze({ outcome: "unavailable" as const });
    return Object.freeze({
      check: Object.freeze({
        enforcement: loaded.enforcement,
        hardExclusions: Object.freeze(
          loaded.hardExclusions.map((exclusion) => Object.freeze(exclusion)),
        ),
        manualConfirmationRequired:
          loaded.enforcement === "not_checked" &&
          loaded.hardExclusions.length > 0,
      }),
      outcome: "ready" as const,
    });
  } catch {
    return Object.freeze({ outcome: "unavailable" as const });
  }
}
