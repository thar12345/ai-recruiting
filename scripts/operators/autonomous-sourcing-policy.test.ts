import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import {
  autonomousSourcingPolicyDefaults,
  autonomousSourcingPolicySettings,
} from "@provena/domain";

import type { MemberBootstrapConfig } from "../members/bootstrap.js";
import {
  autonomousSourcingPolicyClientConfig,
  autonomousSourcingPolicyUsageMessage,
  describeAutonomousSourcingPolicy,
  parseAutonomousSourcingPolicyArguments,
  runAutonomousSourcingPolicyCli,
  setAutonomousSourcingPolicy,
  type AutonomousSourcingPolicyDescription,
  type AutonomousSourcingPolicySetResult,
} from "./autonomous-sourcing-policy.js";

const localUrl =
  "postgresql://postgres:postgres@127.0.0.1:54322/postgres?sslmode=disable";
const hostedUrl =
  "postgresql://postgres.abcdefghijklmnopqrst:owner-secret@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require";
const config: MemberBootstrapConfig = {
  directUrl: localUrl,
  environment: "local",
};
const actor = "00000000-0000-4000-8000-000000659002";
const policyId = "a5000000-0000-4000-8000-000000000001";
const reasonSentinel = "REASON-SENTINEL-a1b2c3 lower the profiles";
const setArguments = [
  "set",
  "--environment",
  "local",
  "--expected-version",
  "1",
  "--actor-member-id",
  actor,
  "--reason-file",
  "reason.txt",
  "--changes",
  '{"profiles_per_company": 20}',
];

function capture() {
  const stdout: string[] = [];
  const stderr: string[] = [];
  return {
    stderr,
    stdout,
    all: () => [...stdout, ...stderr].join("\n"),
    dependencies: {
      stderr: (message: string) => stderr.push(message),
      stdout: (message: string) => stdout.push(message),
    },
  };
}

/** A file reader that serves the named files and fails like a missing file for any other. */
function reading(files: Readonly<Record<string, string>>) {
  return async (path: string): Promise<string> => {
    const text = files[path];
    if (text === undefined) throw new Error(`ENOENT: ${path}`);
    return text;
  };
}

const unusedDatabase = {
  describe: async (): Promise<AutonomousSourcingPolicyDescription> => {
    throw new Error("unexpected describe");
  },
  readTextFile: reading({ "reason.txt": reasonSentinel }),
  set: async (): Promise<AutonomousSourcingPolicySetResult> => {
    throw new Error("unexpected set");
  },
};

test("accepts show with an environment, a history and a json flag", () => {
  assert.deepEqual(
    parseAutonomousSourcingPolicyArguments(["show", "--environment", "local"]),
    { action: "show", environment: "local", history: 20, json: false },
  );
  assert.deepEqual(
    parseAutonomousSourcingPolicyArguments([
      "--",
      "show",
      "--json",
      "--history",
      "200",
      "--environment",
      "staging",
    ]),
    { action: "show", environment: "staging", history: 200, json: true },
  );
  for (const invalid of [
    [],
    ["show"],
    ["show", "--environment", "preview"],
    ["show", "--environment", "local", "--history", "0"],
    ["show", "--environment", "local", "--history", "201"],
    ["show", "--environment", "local", "--history", "05"],
    ["show", "--environment", "local", "--history", "1.5"],
    ["show", "--environment", "local", "--history"],
    ["show", "--environment", "local", "--json", "--json"],
    ["show", "--environment", "local", "--environment", "staging"],
    ["show", "--environment", "local", "--force"],
    ["--environment", "local"],
    ["list", "--environment", "local"],
  ]) {
    assert.equal(parseAutonomousSourcingPolicyArguments(invalid), undefined);
  }
});

test("accepts set with every flag once and one source of changes", () => {
  assert.deepEqual(parseAutonomousSourcingPolicyArguments(setArguments), {
    action: "set",
    actorMemberId: actor,
    changes: { inline: '{"profiles_per_company": 20}' },
    environment: "local",
    expectedVersion: 1,
    reasonFile: "reason.txt",
  });
  const withFile = [...setArguments.slice(0, -2), "--changes-file", "c.json"];
  assert.deepEqual(parseAutonomousSourcingPolicyArguments(withFile), {
    action: "set",
    actorMemberId: actor,
    changes: { file: "c.json" },
    environment: "local",
    expectedVersion: 1,
    reasonFile: "reason.txt",
  });
  const without = (flag: string) => {
    const index = setArguments.indexOf(flag);
    return [...setArguments.slice(0, index), ...setArguments.slice(index + 2)];
  };
  for (const invalid of [
    setArguments.slice(0, 1),
    without("--environment"),
    without("--expected-version"),
    without("--actor-member-id"),
    without("--reason-file"),
    without("--changes"),
    [...setArguments, "--changes-file", "c.json"],
    [...setArguments, "--reason-file", "again.txt"],
    [
      ...setArguments.slice(0, 7),
      "--reason",
      reasonSentinel,
      ...setArguments.slice(9),
    ],
    [...setArguments, "--force"],
    setArguments.map((word) => (word === "1" ? "0" : word)),
    setArguments.map((word) => (word === "1" ? "2147483648" : word)),
    setArguments.map((word) => (word === "1" ? "one" : word)),
    setArguments.map((word) => (word === actor ? "not-a-uuid" : word)),
    setArguments.map((word) => (word === "local" ? "preview" : word)),
  ]) {
    assert.equal(parseAutonomousSourcingPolicyArguments(invalid), undefined);
  }
});

test("uses the reviewed TLS projection only for hosted connections", () => {
  const hosted = autonomousSourcingPolicyClientConfig(hostedUrl);
  assert.equal(hosted.application_name, "provena_autonomous_sourcing_policy");
  assert.equal(typeof hosted.ssl, "object");
  const local = autonomousSourcingPolicyClientConfig(localUrl);
  assert.equal(local.connectionString, localUrl);
  assert.equal(local.ssl, undefined);
});

function setDoorRow(overrides: Record<string, unknown> = {}) {
  return {
    changed_keys: ["profiles_per_company"],
    outcome: "changed",
    policy_version_id: policyId,
    problems: null,
    roles_over_monthly_cap: 0,
    version_number: 2,
    ...overrides,
  };
}

function setClient(row: Record<string, unknown>, calls: unknown[][] = []) {
  return (connectionString: string) => {
    assert.equal(connectionString, localUrl);
    return {
      connect: async () => undefined,
      end: async () => undefined,
      query: async (statement: string, parameters?: readonly unknown[]) => {
        calls.push([statement, parameters]);
        return statement.includes("private.set_autonomous_sourcing_policy")
          ? { rows: [row] }
          : { rows: [] };
      },
    };
  };
}

test("calls only the protected door as the table owner, with every value a parameter", async () => {
  const calls: unknown[][] = [];
  const result = await setAutonomousSourcingPolicy(
    config,
    {
      actorMemberId: actor,
      changes: { profiles_per_company: 20 },
      expectedVersion: 1,
      reason: reasonSentinel,
    },
    setClient(setDoorRow(), calls),
  );
  assert.deepEqual(result, {
    changedKeys: ["profiles_per_company"],
    outcome: "changed",
    problems: [],
    rolesOverMonthlyCap: 0,
    version: 2,
  });
  assert.deepEqual(
    calls.map(([statement]) => String(statement).split("\n")[0]),
    [
      "begin",
      "set local role provena_migrator",
      "set local search_path = ''",
      "set local lock_timeout = '2s'",
      "set local statement_timeout = '10s'",
      "select set_door.outcome, set_door.version_number, set_door.policy_version_id,",
      "commit",
    ],
  );
  assert.deepEqual(calls.at(-2)?.[1], [
    actor,
    1,
    '{"profiles_per_company":20}',
    reasonSentinel,
  ]);
  assert.equal(
    String(calls.at(-2)?.[0]).includes(reasonSentinel),
    false,
    "the reason is a parameter, never part of the statement",
  );
});

test("reads each outcome of the door", async () => {
  const read = (row: Record<string, unknown>) =>
    setAutonomousSourcingPolicy(
      config,
      {
        actorMemberId: actor,
        changes: { profiles_per_company: 20 },
        expectedVersion: 1,
        reason: "r",
      },
      setClient(row),
    );
  assert.deepEqual(
    await read(
      setDoorRow({
        changed_keys: [],
        outcome: "unchanged",
        roles_over_monthly_cap: 2,
      }),
    ),
    {
      changedKeys: [],
      outcome: "unchanged",
      problems: [],
      rolesOverMonthlyCap: 2,
      version: 2,
    },
  );
  assert.deepEqual(
    await read(
      setDoorRow({
        changed_keys: null,
        outcome: "version_conflict",
        roles_over_monthly_cap: null,
        version_number: 7,
      }),
    ),
    {
      changedKeys: [],
      outcome: "version_conflict",
      problems: [],
      rolesOverMonthlyCap: null,
      version: 7,
    },
  );
  assert.deepEqual(
    await read(
      setDoorRow({
        changed_keys: null,
        outcome: "invalid_request",
        policy_version_id: null,
        problems: [
          {
            code: "above_maximum",
            maximum: 100,
            minimum: 1,
            setting: "profiles_per_company",
          },
          {
            code: "unknown_setting",
            maximum: null,
            minimum: null,
            setting: "zzz",
          },
        ],
        roles_over_monthly_cap: null,
        version_number: null,
      }),
    ),
    {
      changedKeys: [],
      outcome: "invalid_request",
      problems: [
        {
          code: "above_maximum",
          maximum: 100,
          minimum: 1,
          setting: "profiles_per_company",
        },
        {
          code: "unknown_setting",
          maximum: null,
          minimum: null,
          setting: "zzz",
        },
      ],
      rolesOverMonthlyCap: null,
      version: null,
    },
  );
});

test("rolls back an answer it cannot read", async () => {
  const good = setDoorRow();
  const unreadable: Record<string, unknown>[] = [
    { ...good, outcome: "surprise" },
    { ...good, outcome: 1 },
    { ...good, extra: 1 },
    { ...good, version_number: "2" },
    { ...good, version_number: null },
    { ...good, roles_over_monthly_cap: null },
    { ...good, changed_keys: ["not_a_setting"] },
    { ...good, changed_keys: "profiles_per_company" },
    { ...good, problems: [] },
    { ...good, policy_version_id: "not-a-uuid" },
    setDoorRow({ outcome: "invalid_request", problems: "none" }),
    setDoorRow({ outcome: "invalid_request", problems: [{ setting: "x" }] }),
    setDoorRow({
      outcome: "invalid_request",
      problems: [
        { code: "made_up", maximum: null, minimum: null, setting: "x" },
      ],
    }),
    setDoorRow({
      outcome: "invalid_request",
      problems: [
        { code: "above_maximum", maximum: "1", minimum: null, setting: "x" },
      ],
      version_number: null,
    }),
  ];
  for (const row of unreadable) {
    const statements: string[] = [];
    await assert.rejects(
      setAutonomousSourcingPolicy(
        config,
        {
          actorMemberId: actor,
          changes: { profiles_per_company: 20 },
          expectedVersion: 1,
          reason: "r",
        },
        () => ({
          connect: async () => undefined,
          end: async () => undefined,
          query: async (statement: string) => {
            statements.push(statement);
            return statement.includes("set_autonomous_sourcing_policy")
              ? { rows: [row] }
              : { rows: [] };
          },
        }),
      ),
    );
    assert.equal(statements.at(-1), "rollback");
  }
  const noRow: string[] = [];
  await assert.rejects(
    setAutonomousSourcingPolicy(
      config,
      {
        actorMemberId: actor,
        changes: { profiles_per_company: 20 },
        expectedVersion: 1,
        reason: "r",
      },
      () => ({
        connect: async () => undefined,
        end: async () => undefined,
        query: async (statement: string) => {
          noRow.push(statement);
          return { rows: [] };
        },
      }),
    ),
  );
  assert.equal(noRow.at(-1), "rollback");
});

function describeRow(overrides: Record<string, unknown> = {}) {
  return {
    current_json: {
      createdAt: "2026-11-24T03:16:15.083139+00:00",
      origin: "operator",
      policyVersionId: policyId,
      reason: reasonSentinel,
      settings: autonomousSourcingPolicyDefaults,
      versionNumber: 2,
    },
    history_json: [
      {
        actorMemberId: actor,
        after: { profiles_per_company: 20 },
        before: { profiles_per_company: 50 },
        changedKeys: ["profiles_per_company"],
        createdAt: "2026-11-24T03:16:15.083139+00:00",
        policyVersionId: policyId,
        reason: reasonSentinel,
        versionNumber: 2,
      },
    ],
    history_truncated: true,
    ...overrides,
  };
}

test("reads the settings in a read only transaction as the table owner", async () => {
  const calls: unknown[][] = [];
  const description = await describeAutonomousSourcingPolicy(
    config,
    20,
    () => ({
      connect: async () => undefined,
      end: async () => undefined,
      query: async (statement: string, parameters?: readonly unknown[]) => {
        calls.push([statement, parameters]);
        return statement.includes("describe_autonomous_sourcing_policy")
          ? { rows: [describeRow()] }
          : { rows: [] };
      },
    }),
  );
  assert.deepEqual(
    calls.map(([statement]) => String(statement).split("\n")[0]),
    [
      "begin read only",
      "set local role provena_migrator",
      "set local search_path = ''",
      "set local lock_timeout = '2s'",
      "set local statement_timeout = '10s'",
      "select describe_door.current_json, describe_door.history_json,",
      "commit",
    ],
  );
  assert.deepEqual(calls.at(-2)?.[1], [20]);
  assert.equal(description.version, 2);
  assert.equal(description.origin, "operator");
  assert.equal(description.historyTruncated, true);
  assert.deepEqual(description.history, [
    {
      actorMemberId: actor,
      changedAt: "2026-11-24T03:16:15.083139+00:00",
      changedKeys: ["profiles_per_company"],
      policyVersionId: policyId,
      version: 2,
    },
  ]);
  assert.equal(
    JSON.stringify(description).includes("REASON-SENTINEL"),
    false,
    "the reason is dropped on the way in",
  );
});

test("rolls back a description it cannot read", async () => {
  const settingsWithout = { ...autonomousSourcingPolicyDefaults } as Record<
    string,
    unknown
  >;
  delete settingsWithout.reject_sample_max;
  const base = describeRow();
  const unreadable: Record<string, unknown>[] = [
    describeRow({ history_truncated: "yes" }),
    describeRow({ history_json: {} }),
    { ...base, extra: 1 },
    describeRow({ current_json: { ...base.current_json, origin: "other" } }),
    describeRow({
      current_json: { ...base.current_json, settings: settingsWithout },
    }),
    describeRow({
      current_json: {
        ...base.current_json,
        settings: {
          ...autonomousSourcingPolicyDefaults,
          profiles_per_company: "50",
        },
      },
    }),
    describeRow({
      current_json: {
        ...base.current_json,
        settings: {
          ...autonomousSourcingPolicyDefaults,
          market_signal_rules_json: 5,
        },
      },
    }),
    describeRow({
      current_json: {
        ...base.current_json,
        settings: { ...autonomousSourcingPolicyDefaults, move_read_enabled: 1 },
      },
    }),
    describeRow({
      current_json: {
        ...base.current_json,
        settings: {
          ...autonomousSourcingPolicyDefaults,
          autostart_roles_created_from: "2026-02-30",
        },
      },
    }),
    describeRow({
      current_json: {
        ...base.current_json,
        settings: { ...autonomousSourcingPolicyDefaults, extra: 1 },
      },
    }),
    describeRow({ current_json: { ...base.current_json, versionNumber: 0 } }),
    describeRow({
      history_json: [{ ...base.history_json[0], changedKeys: ["zzz"] }],
    }),
    describeRow({
      history_json: [{ ...base.history_json[0], actorMemberId: "x" }],
    }),
  ];
  for (const row of unreadable) {
    const statements: string[] = [];
    await assert.rejects(
      describeAutonomousSourcingPolicy(config, 20, () => ({
        connect: async () => undefined,
        end: async () => undefined,
        query: async (statement: string) => {
          statements.push(statement);
          return statement.includes("describe_autonomous_sourcing_policy")
            ? { rows: [row] }
            : { rows: [] };
        },
      })),
    );
    assert.equal(statements.at(-1), "rollback");
  }
});

test("prints each outcome of a change and exits as the outcome says", async () => {
  for (const [result, stream, code, lines] of [
    [
      {
        changedKeys: ["profiles_per_company", "reject_sample_max"],
        outcome: "changed",
        problems: [],
        rolesOverMonthlyCap: 1,
        version: 3,
      },
      "stdout",
      0,
      [
        "Autonomous sourcing policy: changed version=3 changed=profiles_per_company,reject_sample_max roles_over_monthly_cap=1",
      ],
    ],
    [
      {
        changedKeys: [],
        outcome: "unchanged",
        problems: [],
        rolesOverMonthlyCap: 0,
        version: 2,
      },
      "stdout",
      0,
      [
        "Autonomous sourcing policy: unchanged version=2 changed=- roles_over_monthly_cap=0",
      ],
    ],
    [
      {
        changedKeys: [],
        outcome: "version_conflict",
        problems: [],
        rolesOverMonthlyCap: null,
        version: 5,
      },
      "stderr",
      1,
      ["Autonomous sourcing policy: version_conflict version=5"],
    ],
    [
      {
        changedKeys: [],
        outcome: "invalid_request",
        problems: [
          {
            code: "above_maximum",
            maximum: 100,
            minimum: 1,
            setting: "profiles_per_company",
          },
          {
            code: "unknown_setting",
            maximum: null,
            minimum: null,
            setting: "zzz",
          },
        ],
        rolesOverMonthlyCap: null,
        version: null,
      },
      "stderr",
      1,
      [
        "Autonomous sourcing policy: invalid_request",
        "problem setting=profiles_per_company code=above_maximum minimum=1 maximum=100",
        "problem setting=zzz code=unknown_setting minimum=- maximum=-",
      ],
    ],
  ] as const) {
    const output = capture();
    let received: unknown;
    assert.equal(
      await runAutonomousSourcingPolicyCli(setArguments, {
        ...unusedDatabase,
        ...output.dependencies,
        loadConfig: () => config,
        set: async (_config, request) => {
          received = request;
          return result;
        },
      }),
      code,
    );
    assert.deepEqual(output[stream], lines);
    assert.deepEqual(output[stream === "stdout" ? "stderr" : "stdout"], []);
    assert.deepEqual(received, {
      actorMemberId: actor,
      changes: { profiles_per_company: 20 },
      expectedVersion: 1,
      reason: reasonSentinel,
    });
    assert.equal(output.all().includes("REASON-SENTINEL"), false);
  }
});

test("names what is wrong with a request without calling the database or printing a value", async () => {
  const output = capture();
  let loads = 0;
  assert.equal(
    await runAutonomousSourcingPolicyCli(
      [
        ...setArguments.slice(0, -1),
        '{"profiles_per_company": "secret-value", "zzz": 1}',
      ],
      {
        ...unusedDatabase,
        ...output.dependencies,
        loadConfig: () => {
          loads += 1;
          return config;
        },
      },
    ),
    1,
  );
  assert.deepEqual(output.stderr, [
    "Autonomous sourcing policy: invalid_request",
    "problem setting=profiles_per_company code=not_an_integer minimum=- maximum=-",
    "problem setting=zzz code=unknown_setting minimum=- maximum=-",
  ]);
  assert.equal(loads, 0);
  assert.equal(output.all().includes("secret-value"), false);
  assert.equal(output.all().includes("REASON-SENTINEL"), false);
});

test("accepts a switch and a date in the changes and names a wrong kind without printing the value", async () => {
  const output = capture();
  let received: unknown;
  assert.equal(
    await runAutonomousSourcingPolicyCli(
      [
        ...setArguments.slice(0, -1),
        '{"autostart_roles_created_from": "2026-12-01", "move_read_enabled": false}',
      ],
      {
        ...unusedDatabase,
        ...output.dependencies,
        loadConfig: () => config,
        readTextFile: reading({ "reason.txt": reasonSentinel }),
        set: async (_config, request) => {
          received = request;
          return {
            changedKeys: ["autostart_roles_created_from", "move_read_enabled"],
            outcome: "changed",
            problems: [],
            rolesOverMonthlyCap: 0,
            version: 2,
          };
        },
      },
    ),
    0,
  );
  assert.deepEqual((received as { changes: unknown }).changes, {
    autostart_roles_created_from: "2026-12-01",
    move_read_enabled: false,
  });
  assert.deepEqual(output.stdout, [
    "Autonomous sourcing policy: changed version=2 changed=autostart_roles_created_from,move_read_enabled roles_over_monthly_cap=0",
  ]);
  const wrong = capture();
  assert.equal(
    await runAutonomousSourcingPolicyCli(
      [
        ...setArguments.slice(0, -1),
        '{"autostart_roles_created_from": "secret-day", "move_read_enabled": "secret-switch"}',
      ],
      {
        ...unusedDatabase,
        ...wrong.dependencies,
        loadConfig: () => {
          throw new Error("unreachable");
        },
        readTextFile: reading({ "reason.txt": reasonSentinel }),
      },
    ),
    1,
  );
  assert.deepEqual(wrong.stderr, [
    "Autonomous sourcing policy: invalid_request",
    "problem setting=autostart_roles_created_from code=not_a_date minimum=- maximum=-",
    "problem setting=move_read_enabled code=not_a_boolean minimum=- maximum=-",
  ]);
  assert.equal(wrong.all().includes("secret-"), false);
});

test("reads the changes from a file, and a file that is not JSON is a usage error", async () => {
  const output = capture();
  let received: unknown;
  assert.equal(
    await runAutonomousSourcingPolicyCli(
      [...setArguments.slice(0, -2), "--changes-file", "changes.json"],
      {
        ...unusedDatabase,
        ...output.dependencies,
        loadConfig: () => config,
        readTextFile: reading({
          "changes.json": '{"reject_sample_max": 5}',
          "reason.txt": reasonSentinel,
        }),
        set: async (_config, request) => {
          received = request;
          return {
            changedKeys: ["reject_sample_max"],
            outcome: "changed",
            problems: [],
            rolesOverMonthlyCap: 0,
            version: 2,
          };
        },
      },
    ),
    0,
  );
  assert.deepEqual((received as { changes: unknown }).changes, {
    reject_sample_max: 5,
  });
  for (const content of ["{not json", ""]) {
    const bad = capture();
    assert.equal(
      await runAutonomousSourcingPolicyCli(
        [...setArguments.slice(0, -2), "--changes-file", "changes.json"],
        {
          ...unusedDatabase,
          ...bad.dependencies,
          loadConfig: () => config,
          readTextFile: reading({
            "changes.json": content,
            "reason.txt": reasonSentinel,
          }),
        },
      ),
      2,
    );
    assert.deepEqual(bad.stderr, [autonomousSourcingPolicyUsageMessage]);
  }
  const unreadable = capture();
  assert.equal(
    await runAutonomousSourcingPolicyCli(
      [...setArguments.slice(0, -2), "--changes-file", "missing.json"],
      {
        ...unusedDatabase,
        ...unreadable.dependencies,
        loadConfig: () => config,
        readTextFile: async (path) => {
          if (path === "reason.txt") return reasonSentinel;
          throw new Error("ENOENT: /secret/path/missing.json");
        },
      },
    ),
    2,
  );
  assert.equal(unreadable.all().includes("/secret/path"), false);
});

test("shows every setting in the catalogue's order with when it applies", async () => {
  const output = capture();
  let limit = 0;
  assert.equal(
    await runAutonomousSourcingPolicyCli(
      ["show", "--environment", "local", "--history", "7"],
      {
        ...unusedDatabase,
        ...output.dependencies,
        describe: async (_config, historyLimit) => {
          limit = historyLimit;
          return {
            changedAt: "2026-11-24T03:16:15.083139+00:00",
            history: [
              {
                actorMemberId: actor,
                changedAt: "2026-11-24T03:16:15.083139+00:00",
                changedKeys: ["profiles_per_company", "reject_sample_max"],
                policyVersionId: policyId,
                version: 2,
              },
            ],
            historyTruncated: true,
            origin: "operator",
            policyVersionId: policyId,
            settings: autonomousSourcingPolicyDefaults,
            version: 2,
          };
        },
        loadConfig: () => config,
      },
    ),
    0,
  );
  assert.equal(limit, 7);
  assert.equal(
    output.stdout[0],
    `Autonomous sourcing policy: version=2 origin=operator policy_version_id=${policyId} changed_at=2026-11-24T03:16:15.083139+00:00`,
  );
  assert.deepEqual(
    output.stdout.slice(1, 1 + autonomousSourcingPolicySettings.length),
    autonomousSourcingPolicySettings.map(
      (setting) =>
        `setting=${setting.key} value=${
          setting.kind === "integer"
            ? setting.default
            : setting.kind === "switch"
              ? setting.default
                ? "on"
                : "off"
              : setting.kind === "date"
                ? "unset"
                : JSON.stringify(setting.default)
        } applies=${setting.appliesAt}`,
    ),
  );
  assert.ok(
    output.stdout.includes(
      "setting=autostart_roles_created_from value=unset applies=next_sweep",
    ),
  );
  assert.ok(
    output.stdout.includes(
      "setting=move_read_enabled value=on applies=next_cycle",
    ),
  );
  assert.equal(
    output.stdout[1],
    "setting=cycle_cap_micro_usd value=75000000 applies=next_cycle",
  );
  assert.deepEqual(
    output.stdout.slice(1 + autonomousSourcingPolicySettings.length),
    [
      `history version=2 policy_version_id=${policyId} changed_at=2026-11-24T03:16:15.083139+00:00 actor_member_id=${actor} changed=profiles_per_company,reject_sample_max`,
      "history_truncated=true",
    ],
  );
  assert.deepEqual(output.stderr, []);
});

test("shows the same as one JSON line with no reason in it", async () => {
  const output = capture();
  assert.equal(
    await runAutonomousSourcingPolicyCli(
      ["show", "--environment", "local", "--json"],
      {
        ...unusedDatabase,
        ...output.dependencies,
        describe: async () => ({
          changedAt: "2026-11-24T03:16:15.083139+00:00",
          history: [],
          historyTruncated: false,
          origin: "migration",
          policyVersionId: policyId,
          settings: autonomousSourcingPolicyDefaults,
          version: 1,
        }),
        loadConfig: () => config,
      },
    ),
    0,
  );
  assert.equal(output.stdout.length, 1);
  assert.deepEqual(JSON.parse(output.stdout[0]!), {
    changedAt: "2026-11-24T03:16:15.083139+00:00",
    history: [],
    historyTruncated: false,
    origin: "migration",
    policyVersionId: policyId,
    settings: JSON.parse(JSON.stringify(autonomousSourcingPolicyDefaults)),
    version: 1,
  });
});

test("a usage error loads nothing, and a refused target or a failure prints one fixed line", async () => {
  const usage = capture();
  let loads = 0;
  assert.equal(
    await runAutonomousSourcingPolicyCli(
      ["set", "--environment", "production"],
      {
        ...unusedDatabase,
        ...usage.dependencies,
        loadConfig: () => {
          loads += 1;
          return config;
        },
      },
    ),
    2,
  );
  assert.equal(loads, 0);
  assert.deepEqual(usage.stderr, [autonomousSourcingPolicyUsageMessage]);
  assert.deepEqual(usage.stdout, []);
  for (const arguments_ of [
    setArguments,
    ["show", "--environment", "production"],
  ]) {
    for (const failure of ["config", "database"] as const) {
      const output = capture();
      assert.equal(
        await runAutonomousSourcingPolicyCli(arguments_, {
          ...unusedDatabase,
          ...output.dependencies,
          describe: async () => {
            throw new Error(`password=owner-secret ${hostedUrl}`);
          },
          loadConfig: () => {
            if (failure === "config") throw new Error(hostedUrl);
            return config;
          },
          set: async () => {
            throw new Error(`${reasonSentinel} ${hostedUrl}`);
          },
        }),
        1,
      );
      assert.deepEqual(output.stderr, [
        "Autonomous sourcing policy command failed.",
      ]);
      assert.deepEqual(output.stdout, []);
      assert.equal(output.all().includes("owner-secret"), false);
      assert.equal(output.all().includes("REASON-SENTINEL"), false);
    }
  }
});

async function sourceFiles(directory: URL): Promise<readonly URL[]> {
  const files: URL[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".next") continue;
    const child = new URL(
      `${entry.name}${entry.isDirectory() ? "/" : ""}`,
      directory,
    );
    if (entry.isDirectory()) files.push(...(await sourceFiles(child)));
    else if (/\.(?:ts|tsx|mts|js|mjs|json|sql)$/u.test(entry.name))
      files.push(child);
  }
  return files;
}

test("no web or workflow source names the operator door or the describe door", async () => {
  const sources = [
    ...(await sourceFiles(new URL("../../apps/web/src/", import.meta.url))),
    ...(await sourceFiles(
      new URL("../../apps/workflows/src/", import.meta.url),
    )),
    ...(await sourceFiles(
      new URL("../../packages/database/src/", import.meta.url),
    )),
    ...(await sourceFiles(
      new URL("../../packages/application/src/", import.meta.url),
    )),
  ].filter((file) => !file.pathname.includes("/generated/"));
  assert.ok(sources.length > 100);
  for (const file of sources) {
    const text = await readFile(file, "utf8");
    assert.equal(
      text.includes("set_autonomous_sourcing_policy") ||
        text.includes("describe_autonomous_sourcing_policy"),
      false,
      file.pathname,
    );
  }
});

test("the reason is read from a file and never appears in a command line or in any output", async () => {
  assert.equal(setArguments.join(" ").includes("REASON-SENTINEL"), false);
  assert.equal(
    autonomousSourcingPolicyUsageMessage.includes("--reason "),
    false,
    "the usage offers no flag that puts a reason in a command line",
  );
  assert.equal(
    parseAutonomousSourcingPolicyArguments(
      setArguments.map((word) =>
        word === "--reason-file" ? "--reason" : word,
      ),
    ),
    undefined,
  );
  for (const [reasonText, outcome] of [
    [reasonSentinel, "changed"],
    [reasonSentinel, "unchanged"],
    [reasonSentinel, "version_conflict"],
    [reasonSentinel, "invalid_request"],
    [` ${reasonSentinel}`, "request refused before the database"],
    ["", "request refused before the database"],
  ] as const) {
    const output = capture();
    let called = 0;
    const code = await runAutonomousSourcingPolicyCli(setArguments, {
      ...unusedDatabase,
      ...output.dependencies,
      loadConfig: () => config,
      readTextFile: reading({ "reason.txt": reasonText }),
      set: async () => {
        called += 1;
        return {
          changedKeys: outcome === "changed" ? ["profiles_per_company"] : [],
          outcome: outcome as AutonomousSourcingPolicySetResult["outcome"],
          problems:
            outcome === "invalid_request"
              ? [
                  {
                    code: "reason_invalid",
                    maximum: null,
                    minimum: null,
                    setting: "reason",
                  },
                ]
              : [],
          rolesOverMonthlyCap:
            outcome === "changed" || outcome === "unchanged" ? 0 : null,
          version: 2,
        };
      },
    });
    const expectedCode =
      outcome === "changed" || outcome === "unchanged" ? 0 : 1;
    assert.equal(code, expectedCode, outcome);
    assert.equal(called, outcome.startsWith("request refused") ? 0 : 1);
    assert.equal(output.all().includes("REASON-SENTINEL"), false, outcome);
  }
  const unreadable = capture();
  assert.equal(
    await runAutonomousSourcingPolicyCli(setArguments, {
      ...unusedDatabase,
      ...unreadable.dependencies,
      loadConfig: () => config,
      readTextFile: async () => {
        throw new Error(`ENOENT: ${reasonSentinel}`);
      },
    }),
    2,
  );
  assert.deepEqual(unreadable.stderr, [autonomousSourcingPolicyUsageMessage]);
  assert.equal(unreadable.all().includes("REASON-SENTINEL"), false);
});
