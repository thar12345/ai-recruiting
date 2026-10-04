/** Explicit source contracts for the two reviewed staging maintenance paths. */
export const stagingMaintenanceSources = {
  sending: {
    head: "20260924060000",
    floor: "20260923073824",
    webMinimum: "20260924060000",
    workerMinimum: "20260923140000",
  },
  slack: {
    head: "20261004050000",
    floor: "20261004050000",
    webMinimum: "20261004050000",
    workerMinimum: "20261004050000",
  },
} as const;

export type StagingMaintenanceSourceProfile =
  keyof typeof stagingMaintenanceSources;

export function stagingMaintenanceSourceProfile(
  value: unknown,
): StagingMaintenanceSourceProfile {
  if (value === "sending" || value === "slack") return value;
  throw new Error("staging_maintenance_source_profile_invalid");
}

export function stagingMaintenanceSourceFromLedger(
  head: string,
  floor: string,
): StagingMaintenanceSourceProfile {
  for (const profile of ["sending", "slack"] as const) {
    const source = stagingMaintenanceSources[profile];
    if (head === source.head && floor === source.floor) return profile;
  }
  throw new Error("staging_maintenance_source_ledger_invalid");
}
