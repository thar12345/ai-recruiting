/** Explicit source contracts for the reviewed maintenance paths. */
export const stagingMaintenanceSources = {
  sending: {
    head: "20260924060000",
    floor: "20260923073824",
    webMinimum: "20260924060000",
    workerMinimum: "20260923140000",
  },
  sourcing: {
    head: "20261007000000",
    floor: "20261007000000",
    webMinimum: "20261007000000",
    workerMinimum: "20261007000000",
  },
  review: {
    head: "20261008010000",
    floor: "20261008010000",
    webMinimum: "20261008010000",
    workerMinimum: "20261008010000",
  },
  lineage: {
    head: "20261010000000",
    floor: "20261010000000",
    webMinimum: "20261010000000",
    workerMinimum: "20261010000000",
  },
  judgement: {
    head: "20261012204221",
    floor: "20261012204221",
    webMinimum: "20261012204221",
    workerMinimum: "20261012204221",
  },
  focus: {
    head: "20261012231252",
    floor: "20261012204221",
    webMinimum: "20261012231252",
    workerMinimum: "20261012204221",
  },
  submissions: {
    head: "20261014222656",
    floor: "20261014222656",
    webMinimum: "20261014222656",
    workerMinimum: "20261014222656",
  },
  outreach: {
    head: "20261017021311",
    floor: "20261014222656",
    webMinimum: "20261017021311",
    workerMinimum: "20261017021311",
  },
  blank_subjects: {
    head: "20261026070456",
    floor: "20261021042258",
    webMinimum: "20261022191504",
    workerMinimum: "20261023154803",
  },
  company_brain: {
    head: "20261028000544",
    floor: "20261028000544",
    webMinimum: "20261028000544",
    workerMinimum: "20261028000544",
  },
  chat_sourcing_exa: {
    head: "20261030235629",
    floor: "20261030202059",
    webMinimum: "20261030202059",
    workerMinimum: "20261030202059",
  },
  client_mailbox_staging: {
    head: "20261116181739",
    floor: "20261101021046",
    webMinimum: "20261116101400",
    workerMinimum: "20261116100100",
  },
  client_mailbox_production: {
    head: "20261116101100",
    floor: "20261101021046",
    webMinimum: "20261116101100",
    workerMinimum: "20261116100100",
  },
  runtime_20261129: {
    head: "20261129093717",
    floor: "20261127081500",
    webMinimum: "20261129093717",
    workerMinimum: "20261129093717",
  },
  linkedin: {
    head: "20261127080900",
    floor: "20261117030958",
    webMinimum: "20261127080700",
    workerMinimum: "20261127080900",
  },
  weekly_sending: {
    head: "20261021003621",
    floor: "20261019064524",
    webMinimum: "20261021003621",
    workerMinimum: "20261020221139",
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
  for (const profile of Object.keys(
    stagingMaintenanceSources,
  ) as StagingMaintenanceSourceProfile[]) {
    if (value === profile) return profile;
  }
  throw new Error("staging_maintenance_source_profile_invalid");
}

export function stagingMaintenanceSourceFromLedger(
  head: string,
  floor: string,
): StagingMaintenanceSourceProfile {
  for (const profile of Object.keys(
    stagingMaintenanceSources,
  ) as StagingMaintenanceSourceProfile[]) {
    const source = stagingMaintenanceSources[profile];
    if (head === source.head && floor === source.floor) return profile;
  }
  throw new Error("staging_maintenance_source_ledger_invalid");
}

/** Production is admitted only for the reviewed, project-pinned maintenance sources. */
export function maintenanceEnvironmentMatches(
  environment: string | undefined,
  ref: string | undefined,
  profile: StagingMaintenanceSourceProfile,
  projectRef: string | undefined,
  sourceSha?: string,
): boolean {
  if (profile === "linkedin" || profile === "runtime_20261129") {
    // One LinkedIn source window serves both environments: staging from main,
    // production from the exact release branch.
    return (
      (environment === "staging" &&
        ref === "refs/heads/main" &&
        projectRef === "awlmdhtbmdygijyshhyp") ||
      (environment === "production" &&
        projectRef === "rnhlaavrhzcjalzhsomi" &&
        (ref === "refs/heads/production-release" ||
          (/^[a-f0-9]{40}$/.test(sourceSha ?? "") &&
            ref === `refs/heads/release-candidate/${sourceSha}`)))
    );
  }
  if (profile === "client_mailbox_staging") {
    return (
      environment === "staging" &&
      ref === "refs/heads/main" &&
      projectRef === "awlmdhtbmdygijyshhyp"
    );
  }
  if (profile === "client_mailbox_production") {
    return (
      environment === "production" &&
      projectRef === "rnhlaavrhzcjalzhsomi" &&
      (ref === "refs/heads/production-release" ||
        (/^[a-f0-9]{40}$/.test(sourceSha ?? "") &&
          ref === `refs/heads/release-candidate/${sourceSha}`))
    );
  }
  return (
    (environment === "staging" &&
      ref === "refs/heads/main" &&
      ((profile !== "sourcing" &&
        profile !== "review" &&
        profile !== "lineage" &&
        profile !== "judgement" &&
        profile !== "focus" &&
        profile !== "submissions" &&
        profile !== "outreach" &&
        profile !== "weekly_sending" &&
        profile !== "blank_subjects" &&
        profile !== "company_brain" &&
        profile !== "chat_sourcing_exa") ||
        projectRef === "awlmdhtbmdygijyshhyp")) ||
    (environment === "production" &&
      (ref === "refs/heads/production-release" ||
        ((profile === "outreach" ||
          profile === "weekly_sending" ||
          profile === "blank_subjects" ||
          profile === "company_brain" ||
          profile === "chat_sourcing_exa") &&
          /^[a-f0-9]{40}$/.test(sourceSha ?? "") &&
          ref === `refs/heads/release-candidate/${sourceSha}`)) &&
      (profile === "sourcing" ||
        profile === "review" ||
        profile === "lineage" ||
        profile === "judgement" ||
        profile === "focus" ||
        profile === "submissions" ||
        profile === "outreach" ||
        profile === "weekly_sending" ||
        profile === "blank_subjects" ||
        profile === "company_brain" ||
        profile === "chat_sourcing_exa") &&
      projectRef === "rnhlaavrhzcjalzhsomi")
  );
}

/** Pin the distinct serving windows at the same database ledger. */
export function maintenanceRuntimeWindowMatches(
  profile: StagingMaintenanceSourceProfile,
  environment: string | undefined,
  worker: boolean,
  minimum: unknown,
  maximum: unknown,
): boolean {
  if (profile === "focus") {
    const expectedMaximum =
      environment === "production" ? "20261012220000" : "20261012231252";
    const expectedMinimum =
      worker || environment === "production"
        ? "20261012204221"
        : "20261012231252";
    return (
      (environment === "staging" || environment === "production") &&
      minimum === expectedMinimum &&
      maximum === expectedMaximum
    );
  }
  const source = stagingMaintenanceSources[profile];
  return (
    minimum === (worker ? source.workerMinimum : source.webMinimum) &&
    maximum === source.head
  );
}
