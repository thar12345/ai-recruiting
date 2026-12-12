import assert from "node:assert/strict";
import test from "node:test";
import {
  maintenanceEnvironmentMatches,
  maintenanceRuntimeWindowMatches,
  stagingMaintenanceSourceFromLedger,
  stagingMaintenanceSourceProfile,
  stagingMaintenanceSources,
} from "./staging-maintenance-source-profile.js";

test("Outreach production maintenance accepts only an exact immutable candidate", () => {
  const sha = "a".repeat(40);
  const ref = `refs/heads/release-candidate/${sha}`;
  assert.equal(
    maintenanceEnvironmentMatches(
      "production",
      ref,
      "outreach",
      "rnhlaavrhzcjalzhsomi",
      sha,
    ),
    true,
  );
  for (const [candidateRef, version] of [
    [ref, undefined],
    [ref, "b".repeat(40)],
    ["refs/heads/release-candidate/main", sha],
    ["refs/heads/main", sha],
  ]) {
    assert.equal(
      maintenanceEnvironmentMatches(
        "production",
        candidateRef,
        "outreach",
        "rnhlaavrhzcjalzhsomi",
        version,
      ),
      false,
    );
  }
  assert.equal(
    maintenanceEnvironmentMatches(
      "production",
      ref,
      "review",
      "rnhlaavrhzcjalzhsomi",
      sha,
    ),
    false,
  );
  assert.equal(
    maintenanceEnvironmentMatches(
      "production",
      ref,
      "outreach",
      "awlmdhtbmdygijyshhyp",
      sha,
    ),
    false,
  );
  assert.equal(
    maintenanceEnvironmentMatches(
      "staging",
      ref,
      "outreach",
      "awlmdhtbmdygijyshhyp",
      sha,
    ),
    false,
  );
});

test("review source pins the hosted October 8 contract without changing older profiles", () => {
  assert.deepEqual(stagingMaintenanceSources.review, {
    head: "20261008010000",
    floor: "20261008010000",
    webMinimum: "20261008010000",
    workerMinimum: "20261008010000",
  });
  for (const profile of [
    "sending",
    "slack",
    "sourcing",
    "review",
    "lineage",
    "judgement",
    "focus",
    "submissions",
    "outreach",
    "weekly_sending",
    "blank_subjects",
    "company_brain",
    "chat_sourcing_exa",
    "client_mailbox_staging",
    "client_mailbox_production",
    "linkedin",
  ] as const) {
    assert.equal(stagingMaintenanceSourceProfile(profile), profile);
    const source = stagingMaintenanceSources[profile];
    assert.equal(
      stagingMaintenanceSourceFromLedger(source.head, source.floor),
      profile,
    );
  }
  assert.equal(stagingMaintenanceSources.sourcing.head, "20261007000000");
  for (const [head, floor] of [
    ["20261008010000", "20261008000000"],
    ["20261009000000", "20261009000000"],
  ])
    assert.throws(() => stagingMaintenanceSourceFromLedger(head!, floor!));
});

test("LinkedIn recovery pins each environment's project and branch and both serving runtime windows", () => {
  const profile = "linkedin";
  const staging = "awlmdhtbmdygijyshhyp";
  const production = "rnhlaavrhzcjalzhsomi";
  assert.equal(
    maintenanceEnvironmentMatches(
      "staging",
      "refs/heads/main",
      profile,
      staging,
    ),
    true,
  );
  assert.equal(
    maintenanceEnvironmentMatches(
      "staging",
      "refs/heads/main",
      profile,
      production,
    ),
    false,
  );
  const sha = "a".repeat(40);
  assert.equal(
    maintenanceEnvironmentMatches(
      "production",
      "refs/heads/production-release",
      profile,
      production,
    ),
    true,
  );
  assert.equal(
    maintenanceEnvironmentMatches(
      "production",
      `refs/heads/release-candidate/${sha}`,
      profile,
      production,
      sha,
    ),
    true,
  );
  for (const [ref, project, source] of [
    ["refs/heads/main", production, undefined],
    ["refs/heads/production-release", staging, undefined],
    [`refs/heads/release-candidate/${sha}`, production, "b".repeat(40)],
    [`refs/heads/release-candidate/${sha}`, production, undefined],
  ] as const)
    assert.equal(
      maintenanceEnvironmentMatches(
        "production",
        ref,
        profile,
        project,
        source,
      ),
      false,
    );
  assert.equal(
    maintenanceEnvironmentMatches(
      "staging",
      "refs/heads/release-candidate/other",
      profile,
      staging,
    ),
    false,
  );
  assert.equal(
    maintenanceRuntimeWindowMatches(
      profile,
      "staging",
      false,
      "20261127080700",
      "20261127080900",
    ),
    true,
  );
  assert.equal(
    maintenanceRuntimeWindowMatches(
      profile,
      "staging",
      true,
      "20261127080900",
      "20261127080900",
    ),
    true,
  );
  assert.equal(
    maintenanceRuntimeWindowMatches(
      profile,
      "staging",
      false,
      "20261127080900",
      "20261127080900",
    ),
    false,
  );
});

test("client-mailbox profiles only admit their exact environment, project and runtime windows", () => {
  const sha = "a".repeat(40);
  const stage = "awlmdhtbmdygijyshhyp";
  const prod = "rnhlaavrhzcjalzhsomi";
  const stagingProfile = "client_mailbox_staging";
  const productionProfile = "client_mailbox_production";
  const candidate = `refs/heads/release-candidate/${sha}`;
  assert.equal(
    maintenanceEnvironmentMatches(
      "staging",
      "refs/heads/main",
      stagingProfile,
      stage,
    ),
    true,
  );
  assert.equal(
    maintenanceEnvironmentMatches(
      "staging",
      "refs/heads/main",
      stagingProfile,
      prod,
    ),
    false,
  );
  assert.equal(
    maintenanceEnvironmentMatches(
      "staging",
      "refs/heads/main",
      productionProfile,
      stage,
    ),
    false,
  );
  assert.equal(
    maintenanceEnvironmentMatches(
      "production",
      candidate,
      productionProfile,
      prod,
      sha,
    ),
    true,
  );
  assert.equal(
    maintenanceEnvironmentMatches(
      "production",
      candidate,
      stagingProfile,
      prod,
      sha,
    ),
    false,
  );
  assert.equal(
    maintenanceEnvironmentMatches(
      "production",
      candidate,
      productionProfile,
      prod,
      "b".repeat(40),
    ),
    false,
  );
  assert.equal(
    maintenanceRuntimeWindowMatches(
      stagingProfile,
      "staging",
      false,
      "20261116101400",
      "20261116181739",
    ),
    true,
  );
  assert.equal(
    maintenanceRuntimeWindowMatches(
      productionProfile,
      "production",
      true,
      "20261116100100",
      "20261116101100",
    ),
    true,
  );
  assert.equal(
    maintenanceRuntimeWindowMatches(
      productionProfile,
      "production",
      false,
      "20261116101400",
      "20261116181739",
    ),
    false,
  );
});

test("review maintenance requires each hosted environment's pinned branch and project", () => {
  assert.equal(
    maintenanceEnvironmentMatches(
      "production",
      "refs/heads/production-release",
      "review",
      "rnhlaavrhzcjalzhsomi",
    ),
    true,
  );
  assert.equal(
    maintenanceEnvironmentMatches(
      "staging",
      "refs/heads/main",
      "review",
      "awlmdhtbmdygijyshhyp",
    ),
    true,
  );
  for (const [environment, ref, project] of [
    ["production", "refs/heads/main", "rnhlaavrhzcjalzhsomi"],
    ["production", "refs/heads/production-release", "awlmdhtbmdygijyshhyp"],
    ["staging", "refs/heads/production-release", "awlmdhtbmdygijyshhyp"],
    ["staging", "refs/heads/main", "rnhlaavrhzcjalzhsomi"],
    ["local", "refs/heads/main", "awlmdhtbmdygijyshhyp"],
  ])
    assert.equal(
      maintenanceEnvironmentMatches(environment, ref, "review", project),
      false,
    );
});

test("completed judgement recovery pins the current schema and refuses a different floor or target", () => {
  assert.equal(
    stagingMaintenanceSourceFromLedger("20261012204221", "20261012204221"),
    "judgement",
  );
  assert.deepEqual(stagingMaintenanceSources.judgement, {
    head: "20261012204221",
    floor: "20261012204221",
    webMinimum: "20261012204221",
    workerMinimum: "20261012204221",
  });
  for (const [head, floor] of [
    ["20261012204221", "20261012150000"],
    ["20261013000000", "20261013000000"],
  ])
    assert.throws(() => stagingMaintenanceSourceFromLedger(head!, floor!));
  assert.equal(
    maintenanceEnvironmentMatches(
      "production",
      "refs/heads/production-release",
      "judgement",
      "rnhlaavrhzcjalzhsomi",
    ),
    true,
  );
  assert.equal(
    maintenanceEnvironmentMatches(
      "production",
      "refs/heads/main",
      "judgement",
      "rnhlaavrhzcjalzhsomi",
    ),
    false,
  );
  assert.equal(
    maintenanceEnvironmentMatches(
      "production",
      "refs/heads/production-release",
      "judgement",
      "awlmdhtbmdygijyshhyp",
    ),
    false,
  );
});

test("Focus source pins both canonical runtimes after the failed production cutover", () => {
  assert.equal(
    stagingMaintenanceSourceFromLedger("20261012231252", "20261012204221"),
    "focus",
  );
  for (const [environment, worker, minimum, maximum] of [
    ["staging", false, "20261012231252", "20261012231252"],
    ["staging", true, "20261012204221", "20261012231252"],
    ["production", false, "20261012204221", "20261012220000"],
    ["production", true, "20261012204221", "20261012220000"],
  ] as const)
    assert.equal(
      maintenanceRuntimeWindowMatches(
        "focus",
        environment,
        worker,
        minimum,
        maximum,
      ),
      true,
    );
  for (const [environment, worker, minimum, maximum] of [
    ["production", false, "20261012231252", "20261012231252"],
    ["staging", false, "20261012204221", "20261012231252"],
    ["production", true, "20261012204221", "20261012220001"],
    ["local", false, "20261012231252", "20261012231252"],
  ] as const)
    assert.equal(
      maintenanceRuntimeWindowMatches(
        "focus",
        environment,
        worker,
        minimum,
        maximum,
      ),
      false,
    );
  assert.throws(() =>
    stagingMaintenanceSourceFromLedger("20261012231252", "20261012231252"),
  );
  assert.equal(
    stagingMaintenanceSourceFromLedger("20261014222656", "20261014222656"),
    "submissions",
  );
});

test("Outreach source admits only its exact ledger, runtime windows and hosted targets", () => {
  assert.deepEqual(stagingMaintenanceSources.outreach, {
    head: "20261017021311",
    floor: "20261014222656",
    webMinimum: "20261017021311",
    workerMinimum: "20261017021311",
  });
  for (const [environment, ref, project] of [
    ["production", "refs/heads/production-release", "rnhlaavrhzcjalzhsomi"],
    ["staging", "refs/heads/main", "awlmdhtbmdygijyshhyp"],
  ]) {
    assert.equal(
      maintenanceEnvironmentMatches(environment, ref, "outreach", project),
      true,
    );
    for (const worker of [false, true]) {
      assert.equal(
        maintenanceRuntimeWindowMatches(
          "outreach",
          environment,
          worker,
          "20261017021311",
          "20261017021311",
        ),
        true,
      );
      assert.equal(
        maintenanceRuntimeWindowMatches(
          "outreach",
          environment,
          worker,
          "20261014222656",
          "20261017021311",
        ),
        false,
      );
      assert.equal(
        maintenanceRuntimeWindowMatches(
          "outreach",
          environment,
          worker,
          "20261017021311",
          "20261019032012",
        ),
        false,
      );
    }
    assert.equal(
      maintenanceEnvironmentMatches(environment, ref, "outreach", "unexpected"),
      false,
    );
    assert.equal(
      maintenanceEnvironmentMatches(
        environment,
        "refs/heads/feature",
        "outreach",
        project,
      ),
      false,
    );
  }
  assert.throws(() =>
    stagingMaintenanceSourceFromLedger("20261017021311", "20261017021311"),
  );
  assert.throws(() =>
    stagingMaintenanceSourceFromLedger("20261017021312", "20261014222656"),
  );
});

test("weekly sending source pins the serving ledger and distinct runtime windows", () => {
  const profile = "weekly_sending";
  const sha = "a".repeat(40);
  assert.deepEqual(stagingMaintenanceSources[profile], {
    head: "20261021003621",
    floor: "20261019064524",
    webMinimum: "20261021003621",
    workerMinimum: "20261020221139",
  });
  for (const [environment, ref, project] of [
    ["staging", "refs/heads/main", "awlmdhtbmdygijyshhyp"],
    [
      "production",
      `refs/heads/release-candidate/${sha}`,
      "rnhlaavrhzcjalzhsomi",
    ],
  ]) {
    assert.equal(
      maintenanceEnvironmentMatches(environment, ref, profile, project, sha),
      true,
    );
    assert.equal(
      maintenanceEnvironmentMatches(
        environment,
        ref,
        profile,
        "unexpected",
        sha,
      ),
      false,
    );
    for (const worker of [false, true]) {
      const minimum = worker ? "20261020221139" : "20261021003621";
      assert.equal(
        maintenanceRuntimeWindowMatches(
          profile,
          environment,
          worker,
          minimum,
          "20261021003621",
        ),
        true,
      );
      assert.equal(
        maintenanceRuntimeWindowMatches(
          profile,
          environment,
          worker,
          "20261019064524",
          "20261021003621",
        ),
        false,
      );
      assert.equal(
        maintenanceRuntimeWindowMatches(
          profile,
          environment,
          worker,
          minimum,
          "20261021003753",
        ),
        false,
      );
    }
  }
  assert.equal(
    maintenanceEnvironmentMatches(
      "production",
      `refs/heads/release-candidate/${sha}`,
      profile,
      "rnhlaavrhzcjalzhsomi",
      "b".repeat(40),
    ),
    false,
  );
  assert.throws(() =>
    stagingMaintenanceSourceFromLedger("20261021003621", "20261021003621"),
  );
});

test("blank-subject source pins the serving ledger and distinct runtime windows", () => {
  const profile = "blank_subjects";
  const sha = "a".repeat(40);
  assert.deepEqual(stagingMaintenanceSources[profile], {
    head: "20261026070456",
    floor: "20261021042258",
    webMinimum: "20261022191504",
    workerMinimum: "20261023154803",
  });
  for (const [environment, ref, project] of [
    ["staging", "refs/heads/main", "awlmdhtbmdygijyshhyp"],
    [
      "production",
      `refs/heads/release-candidate/${sha}`,
      "rnhlaavrhzcjalzhsomi",
    ],
  ]) {
    assert.equal(
      maintenanceEnvironmentMatches(environment, ref, profile, project, sha),
      true,
    );
    assert.equal(
      maintenanceEnvironmentMatches(
        environment,
        ref,
        profile,
        "unexpected",
        sha,
      ),
      false,
    );
    for (const worker of [false, true]) {
      const minimum = worker ? "20261023154803" : "20261022191504";
      assert.equal(
        maintenanceRuntimeWindowMatches(
          profile,
          environment,
          worker,
          minimum,
          "20261026070456",
        ),
        true,
      );
      assert.equal(
        maintenanceRuntimeWindowMatches(
          profile,
          environment,
          worker,
          "20261021042258",
          "20261026070456",
        ),
        false,
      );
      assert.equal(
        maintenanceRuntimeWindowMatches(
          profile,
          environment,
          worker,
          minimum,
          "20261021003753",
        ),
        false,
      );
    }
  }
  assert.equal(
    maintenanceEnvironmentMatches(
      "production",
      `refs/heads/release-candidate/${sha}`,
      profile,
      "rnhlaavrhzcjalzhsomi",
      "b".repeat(40),
    ),
    false,
  );
  assert.throws(() =>
    stagingMaintenanceSourceFromLedger("20261026070456", "20261026070456"),
  );
});

test("chat sourcing on Exa source pins the main ledger and the shared serving window", () => {
  const profile = "chat_sourcing_exa";
  const sha = "a".repeat(40);
  assert.deepEqual(stagingMaintenanceSources[profile], {
    head: "20261030235629",
    floor: "20261030202059",
    webMinimum: "20261030202059",
    workerMinimum: "20261030202059",
  });
  assert.equal(
    stagingMaintenanceSourceFromLedger("20261030235629", "20261030202059"),
    profile,
  );
  for (const [head, floor] of [
    ["20261030235629", "20261030235629"],
    ["20261030230359", "20261030202059"],
    ["20261031090000", "20261031000300"],
  ])
    assert.throws(() => stagingMaintenanceSourceFromLedger(head!, floor!));
  for (const [environment, ref, project] of [
    ["staging", "refs/heads/main", "awlmdhtbmdygijyshhyp"],
    [
      "production",
      `refs/heads/release-candidate/${sha}`,
      "rnhlaavrhzcjalzhsomi",
    ],
  ]) {
    assert.equal(
      maintenanceEnvironmentMatches(environment, ref, profile, project, sha),
      true,
    );
    assert.equal(
      maintenanceEnvironmentMatches(
        environment,
        ref,
        profile,
        "unexpected",
        sha,
      ),
      false,
    );
    for (const worker of [false, true]) {
      assert.equal(
        maintenanceRuntimeWindowMatches(
          profile,
          environment,
          worker,
          "20261030202059",
          "20261030235629",
        ),
        true,
      );
      assert.equal(
        maintenanceRuntimeWindowMatches(
          profile,
          environment,
          worker,
          "20261030202059",
          "20261031090000",
        ),
        false,
      );
      assert.equal(
        maintenanceRuntimeWindowMatches(
          profile,
          environment,
          worker,
          "20261031000300",
          "20261030235629",
        ),
        false,
      );
    }
  }
  assert.equal(
    maintenanceEnvironmentMatches(
      "production",
      `refs/heads/release-candidate/${sha}`,
      profile,
      "rnhlaavrhzcjalzhsomi",
      "b".repeat(40),
    ),
    false,
  );
  assert.equal(
    maintenanceEnvironmentMatches(
      "production",
      "refs/heads/main",
      profile,
      "rnhlaavrhzcjalzhsomi",
      sha,
    ),
    false,
  );
});

test("the runtime maintenance source pins both runtime windows and rejects a substituted environment", () => {
  const profile = "runtime_20261129";
  assert.equal(
    stagingMaintenanceSourceFromLedger("20261129093717", "20261127081500"),
    profile,
  );
  assert.deepEqual(stagingMaintenanceSources[profile], {
    head: "20261129093717",
    floor: "20261127081500",
    webMinimum: "20261129093717",
    workerMinimum: "20261129093717",
  });
  const sha = "a".repeat(40);
  for (const worker of [false, true]) {
    assert.equal(
      maintenanceRuntimeWindowMatches(
        profile,
        "staging",
        worker,
        "20261129093717",
        "20261129093717",
      ),
      true,
    );
    assert.equal(
      maintenanceRuntimeWindowMatches(
        profile,
        "production",
        worker,
        "20261127080900",
        "20261129093717",
      ),
      false,
    );
  }
  assert.equal(
    maintenanceEnvironmentMatches(
      "staging",
      "refs/heads/main",
      profile,
      "awlmdhtbmdygijyshhyp",
    ),
    true,
  );
  assert.equal(
    maintenanceEnvironmentMatches(
      "production",
      `refs/heads/release-candidate/${sha}`,
      profile,
      "rnhlaavrhzcjalzhsomi",
      sha,
    ),
    true,
  );
  assert.equal(
    maintenanceEnvironmentMatches(
      "production",
      `refs/heads/release-candidate/${sha}`,
      profile,
      "awlmdhtbmdygijyshhyp",
      sha,
    ),
    false,
  );
  assert.equal(
    maintenanceEnvironmentMatches(
      "production",
      "refs/heads/main",
      profile,
      "rnhlaavrhzcjalzhsomi",
      sha,
    ),
    false,
  );
});
