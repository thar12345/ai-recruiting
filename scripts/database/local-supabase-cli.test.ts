import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { freezeLocalSupabaseAsyncResult } from "./local-supabase-async-boundary.js";
import {
  formatLocalSupabaseReadyStatus,
  parseLocalSupabaseLifecycleArguments,
  runLocalSupabaseLifecycleCli,
  type LocalSupabaseLifecycleCliCommand,
} from "./local-supabase-cli.js";
import {
  localSupabaseApiPort,
  localSupabaseDatabasePort,
  localSupabaseSmtpPort,
  localSupabaseStudioPort,
} from "./supabase-runtime.js";

type CliDependencies = NonNullable<
  Parameters<typeof runLocalSupabaseLifecycleCli>[1]
>;

type LifecycleFailure =
  | "busy"
  | "cleanup"
  | "docker"
  | "environment"
  | "executable"
  | "home"
  | "identity"
  | "lock"
  | "network"
  | "probe"
  | "reset"
  | "session"
  | "start"
  | "test"
  | "topology";

type LifecycleState = "absent" | "passed" | "ready" | "unsafe";

interface Invocation {
  readonly arguments_: readonly unknown[];
  readonly receiver: unknown;
}

interface HarnessOptions {
  readonly reset?: () => unknown;
  readonly start?: () => unknown;
  readonly status?: () => unknown;
  readonly stderr?: (message: string) => void;
  readonly stdout?: (message: string) => void;
  readonly stop?: () => unknown;
  readonly test?: () => unknown;
}

const sharedFailures: readonly LifecycleFailure[] = [
  "busy",
  "cleanup",
  "docker",
  "environment",
  "executable",
  "home",
  "identity",
  "lock",
  "probe",
  "session",
  "topology",
];
const failures: Readonly<
  Record<LocalSupabaseLifecycleCliCommand, readonly LifecycleFailure[]>
> = {
  reset: [...sharedFailures, "reset"],
  start: [...sharedFailures, "network", "start"],
  status: sharedFailures,
  stop: sharedFailures,
  test: [...sharedFailures, "test"],
};

const genericFailureMessages: Readonly<
  Record<LocalSupabaseLifecycleCliCommand, string>
> = {
  reset: "Local Supabase database could not be reset safely.",
  start: "Local Supabase could not be made ready safely.",
  status: "Local Supabase status could not be verified safely.",
  stop: "Local Supabase could not be proven stopped safely.",
  test: "Local Supabase database tests could not be completed safely.",
};

function resultWithState(state: LifecycleState): object {
  return freezeLocalSupabaseAsyncResult({ state });
}

function resultWithFailure(failure: LifecycleFailure): object {
  return freezeLocalSupabaseAsyncResult({ failure });
}

function defaultOperationResult(
  command: LocalSupabaseLifecycleCliCommand,
): Promise<object> {
  return Promise.resolve(
    resultWithState(
      command === "stop" ? "absent" : command === "test" ? "passed" : "ready",
    ),
  );
}

function createHarness(options: HarnessOptions = {}) {
  const calls: Record<LocalSupabaseLifecycleCliCommand, Invocation[]> = {
    reset: [],
    start: [],
    status: [],
    stop: [],
    test: [],
  };
  const stderr: string[] = [];
  const stderrInvocations: Invocation[] = [];
  const stdout: string[] = [];
  const stdoutInvocations: Invocation[] = [];

  const dependencies = {
    reset: function (this: unknown, ...arguments_: unknown[]): unknown {
      calls.reset.push({ arguments_, receiver: this });
      return options.reset?.() ?? defaultOperationResult("reset");
    },
    start: function (this: unknown, ...arguments_: unknown[]): unknown {
      calls.start.push({ arguments_, receiver: this });
      return options.start?.() ?? defaultOperationResult("start");
    },
    status: function (this: unknown, ...arguments_: unknown[]): unknown {
      calls.status.push({ arguments_, receiver: this });
      return options.status?.() ?? defaultOperationResult("status");
    },
    stderr: function (this: unknown, message: string): void {
      stderrInvocations.push({ arguments_: [message], receiver: this });
      stderr.push(message);
      options.stderr?.(message);
    },
    stdout: function (this: unknown, message: string): void {
      stdoutInvocations.push({ arguments_: [message], receiver: this });
      stdout.push(message);
      options.stdout?.(message);
    },
    stop: function (this: unknown, ...arguments_: unknown[]): unknown {
      calls.stop.push({ arguments_, receiver: this });
      return options.stop?.() ?? defaultOperationResult("stop");
    },
    test: function (this: unknown, ...arguments_: unknown[]): unknown {
      calls.test.push({ arguments_, receiver: this });
      return options.test?.() ?? defaultOperationResult("test");
    },
  } satisfies CliDependencies;

  return {
    calls,
    dependencies,
    stderr,
    stderrInvocations,
    stdout,
    stdoutInvocations,
  };
}

async function runWithDependencies(
  command: LocalSupabaseLifecycleCliCommand | null,
  dependencies: unknown,
): Promise<number> {
  return runLocalSupabaseLifecycleCli(command, dependencies as CliDependencies);
}

function expectedFailureMessage(
  command: LocalSupabaseLifecycleCliCommand,
  failure?: LifecycleFailure,
): string {
  const generic = genericFailureMessages[command];
  return failure === undefined
    ? generic
    : `${generic.slice(0, -1)} (failure: ${failure}).`;
}

function shieldAndFreeze(value: object): object {
  Object.defineProperty(value, "then", {
    configurable: false,
    enumerable: false,
    value: undefined,
    writable: false,
  });
  return Object.freeze(value);
}

async function settleRejectionHandlers(): Promise<void> {
  await new Promise<void>((resolve) => setImmediate(resolve));
}

test("parses exactly one supported lifecycle command", () => {
  for (const command of ["reset", "start", "status", "stop", "test"] as const) {
    assert.equal(parseLocalSupabaseLifecycleArguments([command]), command);
    assert.equal(
      parseLocalSupabaseLifecycleArguments(Object.freeze([command])),
      command,
    );
  }

  for (const arguments_ of [
    [],
    ["start", "extra"],
    ["test", "extra"],
    ["START"],
    ["TEST"],
    [" start"],
    ["start "],
    ["db:test"],
    [""],
  ]) {
    assert.equal(parseLocalSupabaseLifecycleArguments(arguments_), null);
  }
});

test("rejects proxied lifecycle arguments without invoking their traps", () => {
  let indexReads = 0;
  let lengthReads = 0;
  const arguments_ = new Proxy(["start"], {
    get: (_target, property) => {
      if (property === "0") indexReads += 1;
      if (property === "length") lengthReads += 1;
      throw new Error("credential-bearing argument trap");
    },
  });

  assert.equal(parseLocalSupabaseLifecycleArguments(arguments_), null);
  assert.equal(indexReads, 0);
  assert.equal(lengthReads, 0);
});

test("rejects lifecycle argument accessors without reading or racing them", () => {
  let reads = 0;
  const arguments_: string[] = [];
  Object.defineProperty(arguments_, "0", {
    configurable: true,
    enumerable: true,
    get: () => {
      reads += 1;
      return reads === 1 ? "start" : "stop";
    },
  });

  assert.equal(parseLocalSupabaseLifecycleArguments(arguments_), null);
  assert.equal(reads, 0);
});

test("drains rejected lifecycle argument data before rejecting it", async () => {
  const arguments_ = [
    Promise.reject(
      new Error("credential-bearing lifecycle argument rejection"),
    ),
  ];

  assert.equal(
    parseLocalSupabaseLifecycleArguments(arguments_ as unknown as string[]),
    null,
  );
  await settleRejectionHandlers();
});

test("formats only fixed host-local endpoints from runtime-owned ports", () => {
  const formatted = formatLocalSupabaseReadyStatus();
  assert.equal(
    formatted,
    [
      "Local Supabase is ready.",
      `API: http://127.0.0.1:${localSupabaseApiPort}`,
      `PostgreSQL: 127.0.0.1:${localSupabaseDatabasePort} (credentials hidden)`,
      `Studio: http://127.0.0.1:${localSupabaseStudioPort}`,
      `Local mail: http://127.0.0.1:${localSupabaseSmtpPort}`,
      "Local credentials are intentionally hidden by this command.",
    ].join("\n"),
  );
  assert.equal(localSupabaseApiPort, 54_321);
  assert.equal(localSupabaseDatabasePort, 54_322);
  assert.equal(localSupabaseStudioPort, 54_323);
  assert.equal(localSupabaseSmtpPort, 54_324);
  assert.doesNotMatch(
    formatted,
    /(?:postgres(?:ql)?:\/\/|service[_ -]?role|anon[_ -]?key|eyJ|password\s*[=:]|secret\s*[=:]|token\s*[=:])/iu,
  );
});

test("maps every successful lifecycle state to an exact safe response", async () => {
  const cases: readonly {
    readonly command: LocalSupabaseLifecycleCliCommand;
    readonly exitCode: number;
    readonly state: LifecycleState;
    readonly stderr: readonly string[];
    readonly stdout: readonly string[];
  }[] = [
    {
      command: "reset",
      exitCode: 0,
      state: "ready",
      stderr: [],
      stdout: [
        "Local Supabase database reset completed; the verified stack is ready.",
      ],
    },
    {
      command: "start",
      exitCode: 0,
      state: "ready",
      stderr: [],
      stdout: [
        "Local Supabase is ready on host-only ports; credentials are hidden.",
      ],
    },
    {
      command: "test",
      exitCode: 0,
      state: "passed",
      stderr: [],
      stdout: ["Local Supabase database tests passed."],
    },
    {
      command: "stop",
      exitCode: 0,
      state: "absent",
      stderr: [],
      stdout: ["Local Supabase is stopped; Docker volumes were preserved."],
    },
    {
      command: "status",
      exitCode: 0,
      state: "absent",
      stderr: [],
      stdout: ["Local Supabase is stopped."],
    },
    {
      command: "status",
      exitCode: 0,
      state: "ready",
      stderr: [],
      stdout: [formatLocalSupabaseReadyStatus()],
    },
    {
      command: "status",
      exitCode: 1,
      state: "unsafe",
      stderr: [
        "Local Supabase has an unsafe or unexpected Docker topology; run pnpm supabase:stop before continuing.",
      ],
      stdout: [],
    },
  ];

  for (const fixture of cases) {
    const harness = createHarness({
      [fixture.command]: () => Promise.resolve(resultWithState(fixture.state)),
    });
    assert.equal(
      await runLocalSupabaseLifecycleCli(fixture.command, harness.dependencies),
      fixture.exitCode,
    );
    assert.deepEqual(harness.stdout, fixture.stdout);
    assert.deepEqual(harness.stderr, fixture.stderr);
  }
});

test("fails closed for command and state combinations no core can emit", async () => {
  const cases: readonly {
    readonly command: LocalSupabaseLifecycleCliCommand;
    readonly state: LifecycleState;
  }[] = [
    { command: "reset", state: "absent" },
    { command: "reset", state: "passed" },
    { command: "reset", state: "unsafe" },
    { command: "start", state: "absent" },
    { command: "start", state: "passed" },
    { command: "start", state: "unsafe" },
    { command: "status", state: "passed" },
    { command: "stop", state: "passed" },
    { command: "stop", state: "ready" },
    { command: "stop", state: "unsafe" },
    { command: "test", state: "absent" },
    { command: "test", state: "ready" },
    { command: "test", state: "unsafe" },
  ];

  for (const fixture of cases) {
    const harness = createHarness({
      [fixture.command]: () => Promise.resolve(resultWithState(fixture.state)),
    });
    assert.equal(
      await runLocalSupabaseLifecycleCli(fixture.command, harness.dependencies),
      1,
    );
    assert.deepEqual(harness.stdout, []);
    assert.deepEqual(harness.stderr, [expectedFailureMessage(fixture.command)]);
  }
});

test("reports every allowlisted core failure with fixed command-specific text", async () => {
  for (const command of ["reset", "start", "status", "stop", "test"] as const) {
    for (const failure of failures[command]) {
      const harness = createHarness({
        [command]: () => Promise.resolve(resultWithFailure(failure)),
      });
      assert.equal(
        await runLocalSupabaseLifecycleCli(command, harness.dependencies),
        1,
      );
      assert.deepEqual(harness.stdout, []);
      const [reported, ...remedy] = harness.stderr;
      assert.equal(reported, expectedFailureMessage(command, failure));
      // Only the network failure carries a second, remedial line.
      assert.equal(remedy.length, failure === "network" ? 1 : 0);
    }
  }
});

test("points a refused Docker network at the exhausted address pool", async () => {
  const harness = createHarness({
    start: () => Promise.resolve(resultWithFailure("network")),
  });

  assert.equal(
    await runLocalSupabaseLifecycleCli("start", harness.dependencies),
    1,
  );
  assert.deepEqual(harness.stdout, []);
  assert.equal(harness.stderr.length, 2);
  assert.equal(harness.stderr[0], expectedFailureMessage("start", "network"));
  const remedy = harness.stderr[1] ?? "";
  assert.match(remedy, /supabase_network_provena-os/u);
  assert.match(remedy, /predefined address pools/u);
  assert.match(remedy, /pnpm supabase:stop/u);
  assert.match(remedy, /docs\/LOCAL_DEVELOPMENT_AND_TESTING\.md/u);
});

test("rejects failures that the selected core cannot emit", async () => {
  const cases = [
    { command: "reset", failure: "network" },
    { command: "reset", failure: "start" },
    { command: "reset", failure: "test" },
    { command: "start", failure: "reset" },
    { command: "start", failure: "test" },
    { command: "status", failure: "network" },
    { command: "status", failure: "reset" },
    { command: "status", failure: "start" },
    { command: "status", failure: "test" },
    { command: "stop", failure: "network" },
    { command: "stop", failure: "reset" },
    { command: "stop", failure: "start" },
    { command: "stop", failure: "test" },
    { command: "test", failure: "network" },
    { command: "test", failure: "reset" },
    { command: "test", failure: "start" },
  ] as const;
  for (const { command, failure } of cases) {
    const harness = createHarness({
      [command]: () => Promise.resolve(resultWithFailure(failure)),
    });
    assert.equal(
      await runLocalSupabaseLifecycleCli(command, harness.dependencies),
      1,
    );
    assert.deepEqual(harness.stdout, []);
    assert.deepEqual(harness.stderr, [expectedFailureMessage(command)]);
  }
});

test("invokes exactly the requested operation once with no arguments", async () => {
  for (const command of ["reset", "start", "status", "stop", "test"] as const) {
    const harness = createHarness();
    assert.equal(
      await runLocalSupabaseLifecycleCli(command, harness.dependencies),
      0,
    );
    assert.equal(harness.calls[command].length, 1);
    assert.deepEqual(harness.calls[command][0]?.arguments_, []);
    for (const otherCommand of [
      "reset",
      "start",
      "status",
      "stop",
      "test",
    ] as const) {
      if (otherCommand !== command) {
        assert.deepEqual(harness.calls[otherCommand], []);
      }
    }
  }
});

test("uses one inert receiver for operations and output writers", async () => {
  const harness = createHarness();
  assert.equal(
    await runLocalSupabaseLifecycleCli("start", harness.dependencies),
    0,
  );

  const operationReceiver = harness.calls.start[0]?.receiver;
  const writerReceiver = harness.stdoutInvocations[0]?.receiver;
  assert.equal(operationReceiver, writerReceiver);
  assert.notEqual(operationReceiver, harness.dependencies);
  assert.equal(typeof operationReceiver, "object");
  assert.equal(operationReceiver === null, false);
  assert.equal(Object.getPrototypeOf(operationReceiver), null);
  assert.equal(Object.isFrozen(operationReceiver), true);
});

test("prints usage and invokes no operation for a missing command", async () => {
  const harness = createHarness();
  assert.equal(
    await runLocalSupabaseLifecycleCli(null, harness.dependencies),
    2,
  );
  assert.deepEqual(harness.calls, {
    reset: [],
    start: [],
    status: [],
    stop: [],
    test: [],
  });
  assert.deepEqual(harness.stdout, []);
  assert.deepEqual(harness.stderr, [
    "Usage: local-supabase <reset|start|status|stop|test>.",
  ]);
});

test("rejects a runtime-invalid command even if the type boundary is bypassed", async () => {
  const harness = createHarness();
  assert.equal(
    await runLocalSupabaseLifecycleCli(
      "unknown" as LocalSupabaseLifecycleCliCommand,
      harness.dependencies,
    ),
    2,
  );
  assert.deepEqual(harness.calls, {
    reset: [],
    start: [],
    status: [],
    stop: [],
    test: [],
  });
  assert.deepEqual(harness.stderr, [
    "Usage: local-supabase <reset|start|status|stop|test>.",
  ]);
});

test("contains thrown and rejected operation failures without exposing reasons", async () => {
  const sensitiveText = "credential-bearing operation failure";
  const thrownHarness = createHarness({
    start: () => {
      throw new Error(sensitiveText);
    },
  });
  assert.equal(
    await runLocalSupabaseLifecycleCli("start", thrownHarness.dependencies),
    1,
  );
  assert.deepEqual(thrownHarness.stdout, []);
  assert.deepEqual(thrownHarness.stderr, [expectedFailureMessage("start")]);

  const resetRejectedHarness = createHarness({
    reset: () => Promise.reject(new Error(sensitiveText)),
  });
  assert.equal(
    await runLocalSupabaseLifecycleCli(
      "reset",
      resetRejectedHarness.dependencies,
    ),
    1,
  );
  assert.deepEqual(resetRejectedHarness.stdout, []);
  assert.deepEqual(resetRejectedHarness.stderr, [
    expectedFailureMessage("reset"),
  ]);

  const testRejectedHarness = createHarness({
    test: () => Promise.reject(new Error(sensitiveText)),
  });
  assert.equal(
    await runLocalSupabaseLifecycleCli(
      "test",
      testRejectedHarness.dependencies,
    ),
    1,
  );
  assert.deepEqual(testRejectedHarness.stdout, []);
  assert.deepEqual(testRejectedHarness.stderr, [
    expectedFailureMessage("test"),
  ]);

  const rendered = [
    ...thrownHarness.stderr,
    ...resetRejectedHarness.stderr,
    ...testRejectedHarness.stderr,
  ].join("\n");
  assert.doesNotMatch(rendered, /credential-bearing/u);
  await settleRejectionHandlers();
});

test("does not invoke a non-native operation thenable", async () => {
  let thenReads = 0;
  let thenCalls = 0;
  const thenable = Object.create(null) as Record<string, unknown>;
  Object.defineProperty(thenable, "then", {
    get: () => {
      thenReads += 1;
      return () => {
        thenCalls += 1;
        throw new Error("credential-bearing thenable failure");
      };
    },
  });
  const harness = createHarness({ start: () => thenable });

  assert.equal(
    await runLocalSupabaseLifecycleCli("start", harness.dependencies),
    1,
  );
  assert.equal(thenReads, 0);
  assert.equal(thenCalls, 0);
  assert.deepEqual(harness.stderr, [expectedFailureMessage("start")]);
});

test("accepts only frozen results with an immutable own then shield", async () => {
  const mutableShielded = { state: "ready" };
  Object.defineProperty(mutableShielded, "then", {
    configurable: false,
    enumerable: false,
    value: undefined,
    writable: false,
  });
  const malformedResults: readonly unknown[] = [
    undefined,
    null,
    true,
    "ready",
    [],
    Object.freeze({ state: "ready" }),
    Object.freeze({ state: "ready", then: undefined }),
    mutableShielded,
    shieldAndFreeze({ state: "unknown" }),
    shieldAndFreeze({ failure: "unknown" }),
    shieldAndFreeze({ failure: "busy", state: "ready" }),
    shieldAndFreeze({}),
  ];

  for (const malformed of malformedResults) {
    const harness = createHarness({
      start: () => Promise.resolve(malformed),
    });
    assert.equal(
      await runLocalSupabaseLifecycleCli("start", harness.dependencies),
      1,
    );
    assert.deepEqual(harness.stdout, []);
    assert.deepEqual(harness.stderr, [expectedFailureMessage("start")]);
  }
});

test("rejects malformed reset and test results without exposing their data", async () => {
  for (const fixture of [
    { command: "reset", state: "ready" },
    { command: "test", state: "passed" },
  ] as const) {
    const result = shieldAndFreeze({
      detail: "SERVICE_ROLE_KEY=must-not-be-forwarded",
      state: fixture.state,
    });
    const harness = createHarness({
      [fixture.command]: () => Promise.resolve(result),
    });

    assert.equal(
      await runLocalSupabaseLifecycleCli(fixture.command, harness.dependencies),
      1,
    );
    assert.deepEqual(harness.stdout, []);
    assert.deepEqual(harness.stderr, [expectedFailureMessage(fixture.command)]);
    assert.doesNotMatch(harness.stderr.join("\n"), /SERVICE_ROLE_KEY/u);
  }
});

test("rejects result accessors without invoking them", async () => {
  let extraReads = 0;
  let failureReads = 0;
  let stateReads = 0;
  const fixtures: object[] = [];

  const stateAccessor = Object.create(null) as object;
  Object.defineProperties(stateAccessor, {
    state: {
      enumerable: true,
      get: () => {
        stateReads += 1;
        return "ready";
      },
    },
    then: { value: undefined },
  });
  fixtures.push(Object.freeze(stateAccessor));

  const failureAccessor = Object.create(null) as object;
  Object.defineProperties(failureAccessor, {
    failure: {
      enumerable: true,
      get: () => {
        failureReads += 1;
        return "busy";
      },
    },
    then: { value: undefined },
  });
  fixtures.push(Object.freeze(failureAccessor));

  const extraAccessor = { state: "ready" } as Record<string, unknown>;
  Object.defineProperties(extraAccessor, {
    extra: {
      enumerable: true,
      get: () => {
        extraReads += 1;
        return Promise.reject(
          new Error("credential-bearing result accessor rejection"),
        );
      },
    },
    then: { value: undefined },
  });
  fixtures.push(Object.freeze(extraAccessor));

  for (const fixture of fixtures) {
    const harness = createHarness({
      start: () => Promise.resolve(fixture),
    });
    assert.equal(
      await runLocalSupabaseLifecycleCli("start", harness.dependencies),
      1,
    );
  }
  assert.equal(stateReads, 0);
  assert.equal(failureReads, 0);
  assert.equal(extraReads, 0);
});

test("rejects proxied results without invoking their traps", async () => {
  let descriptorReads = 0;
  let enumerationReads = 0;
  const result = new Proxy(Object.freeze({ state: "ready" }), {
    getOwnPropertyDescriptor: () => {
      descriptorReads += 1;
      throw new Error("credential-bearing result descriptor trap");
    },
    ownKeys: () => {
      enumerationReads += 1;
      throw new Error("credential-bearing result enumeration trap");
    },
  });
  const harness = createHarness({
    start: () => Promise.resolve(result),
  });

  assert.equal(
    await runLocalSupabaseLifecycleCli("start", harness.dependencies),
    1,
  );
  assert.equal(descriptorReads, 0);
  assert.equal(enumerationReads, 0);
  assert.deepEqual(harness.stderr, [expectedFailureMessage("start")]);
});

test("drains rejected values from every extra result data property", async () => {
  const symbol = Symbol("credential-bearing result symbol");
  const result = {
    extra: Promise.reject(
      new Error("credential-bearing enumerable result rejection"),
    ),
    state: "ready",
  } as Record<PropertyKey, unknown>;
  Object.defineProperties(result, {
    hidden: {
      value: Promise.reject(
        new Error("credential-bearing hidden result rejection"),
      ),
    },
    then: { value: undefined },
    [symbol]: {
      value: Promise.reject(
        new Error("credential-bearing symbol result rejection"),
      ),
    },
  });
  Object.freeze(result);
  const harness = createHarness({
    start: () => Promise.resolve(result),
  });

  assert.equal(
    await runLocalSupabaseLifecycleCli("start", harness.dependencies),
    1,
  );
  assert.deepEqual(harness.stderr, [expectedFailureMessage("start")]);
  await settleRejectionHandlers();
});

test("drains a rejected value supplied in a recognized result field", async () => {
  const result = freezeLocalSupabaseAsyncResult({
    state: Promise.reject(
      new Error("credential-bearing state result rejection"),
    ),
  });
  const harness = createHarness({
    status: () => Promise.resolve(result),
  });

  assert.equal(
    await runLocalSupabaseLifecycleCli("status", harness.dependencies),
    1,
  );
  assert.deepEqual(harness.stderr, [expectedFailureMessage("status")]);
  await settleRejectionHandlers();
});

test("rejects malformed dependency records without invoking capabilities", async () => {
  const valid = createHarness();
  const malformed: readonly unknown[] = [
    null,
    [],
    {},
    { ...valid.dependencies, extra: true },
    { ...valid.dependencies, reset: undefined },
    { ...valid.dependencies, start: true },
    { ...valid.dependencies, status: null },
    { ...valid.dependencies, stderr: "stderr" },
    { ...valid.dependencies, stdout: "stdout" },
    { ...valid.dependencies, stop: {} },
    { ...valid.dependencies, test: undefined },
  ];

  for (const dependencies of malformed) {
    assert.equal(await runWithDependencies("start", dependencies), 1);
  }
  assert.deepEqual(valid.calls, {
    reset: [],
    start: [],
    status: [],
    stop: [],
    test: [],
  });
  assert.deepEqual(valid.stdout, []);
  assert.deepEqual(valid.stderr, []);
});

test("rejects dependency accessors without invoking them", async () => {
  let reads = 0;
  const dependencies = Object.create(null) as Record<string, unknown>;
  for (const key of [
    "reset",
    "start",
    "status",
    "stderr",
    "stdout",
    "stop",
    "test",
  ] as const) {
    Object.defineProperty(dependencies, key, {
      enumerable: true,
      get: () => {
        reads += 1;
        throw new Error("credential-bearing dependency accessor");
      },
    });
  }

  assert.equal(await runWithDependencies("start", dependencies), 1);
  assert.equal(reads, 0);
});

test("rejects proxied dependency records and functions without traps", async () => {
  let recordTraps = 0;
  const proxiedRecord = new Proxy(Object.create(null) as object, {
    getOwnPropertyDescriptor: () => {
      recordTraps += 1;
      throw new Error("credential-bearing dependency descriptor trap");
    },
    ownKeys: () => {
      recordTraps += 1;
      throw new Error("credential-bearing dependency enumeration trap");
    },
  });
  assert.equal(await runWithDependencies("start", proxiedRecord), 1);
  assert.equal(recordTraps, 0);

  let functionCalls = 0;
  let functionTraps = 0;
  const proxiedFunction = new Proxy(
    () => {
      functionCalls += 1;
    },
    {
      apply: () => {
        functionTraps += 1;
        throw new Error("credential-bearing dependency function trap");
      },
    },
  );
  const harness = createHarness();
  const dependencies = { ...harness.dependencies, test: proxiedFunction };
  assert.equal(await runWithDependencies("test", dependencies), 1);
  assert.equal(functionCalls, 0);
  assert.equal(functionTraps, 0);
});

test("drains rejected data from extra dependency properties", async () => {
  const symbol = Symbol("credential-bearing dependency symbol");
  const harness = createHarness();
  const dependencies = {
    ...harness.dependencies,
    extra: Promise.reject(
      new Error("credential-bearing enumerable dependency rejection"),
    ),
  } as Record<PropertyKey, unknown>;
  Object.defineProperties(dependencies, {
    hidden: {
      value: Promise.reject(
        new Error("credential-bearing hidden dependency rejection"),
      ),
    },
    [symbol]: {
      value: Promise.reject(
        new Error("credential-bearing symbol dependency rejection"),
      ),
    },
  });

  assert.equal(await runWithDependencies("start", dependencies), 1);
  assert.deepEqual(harness.calls, {
    reset: [],
    start: [],
    status: [],
    stop: [],
    test: [],
  });
  await settleRejectionHandlers();
});

test("contains stdout failures and falls back to fixed stderr", async () => {
  const harness = createHarness({
    stdout: () => {
      throw new Error("credential-bearing stdout failure");
    },
  });

  assert.equal(
    await runLocalSupabaseLifecycleCli("start", harness.dependencies),
    1,
  );
  assert.deepEqual(harness.stdout, [
    "Local Supabase is ready on host-only ports; credentials are hidden.",
  ]);
  assert.deepEqual(harness.stderr, [expectedFailureMessage("start")]);
});

test("contains stderr failures and preserves the nonzero exit code", async () => {
  const harness = createHarness({
    start: () => Promise.resolve(resultWithFailure("docker")),
    stderr: () => {
      throw new Error("credential-bearing stderr failure");
    },
  });

  assert.equal(
    await runLocalSupabaseLifecycleCli("start", harness.dependencies),
    1,
  );
  assert.deepEqual(harness.stdout, []);
  assert.deepEqual(harness.stderr, [expectedFailureMessage("start", "docker")]);
});

test("drains a rejected native Promise returned by stdout", async () => {
  const sensitiveText = "credential-bearing stdout return rejection";
  const harness = createHarness();
  const written: string[] = [];
  const dependencies = {
    ...harness.dependencies,
    stdout: (message: string) => {
      written.push(message);
      return Promise.reject(new Error(sensitiveText));
    },
  };

  assert.equal(await runWithDependencies("start", dependencies), 0);
  assert.deepEqual(written, [
    "Local Supabase is ready on host-only ports; credentials are hidden.",
  ]);
  assert.deepEqual(harness.stderr, []);
  assert.doesNotMatch(written.join("\n"), /credential-bearing/u);
  await settleRejectionHandlers();
});

test("drains a rejected native Promise returned by stderr", async () => {
  const sensitiveText = "credential-bearing stderr return rejection";
  const harness = createHarness({
    stop: () => Promise.resolve(resultWithFailure("docker")),
  });
  const written: string[] = [];
  const dependencies = {
    ...harness.dependencies,
    stderr: (message: string) => {
      written.push(message);
      return Promise.reject(new Error(sensitiveText));
    },
  };

  assert.equal(await runWithDependencies("stop", dependencies), 1);
  assert.deepEqual(written, [expectedFailureMessage("stop", "docker")]);
  assert.deepEqual(harness.stdout, []);
  assert.doesNotMatch(written.join("\n"), /credential-bearing/u);
  await settleRejectionHandlers();
});

test("ignores an inherited failure without reading or exposing it", async () => {
  const originalFailure = Object.getOwnPropertyDescriptor(
    Object.prototype,
    "failure",
  );
  let failureReads = 0;
  try {
    Object.defineProperty(Object.prototype, "failure", {
      configurable: true,
      get: () => {
        failureReads += 1;
        return "SERVICE_ROLE_KEY=prototype-secret";
      },
    });
    const harness = createHarness();

    assert.equal(
      await runLocalSupabaseLifecycleCli("start", harness.dependencies),
      0,
    );
    assert.equal(failureReads, 0);
    assert.deepEqual(harness.stderr, []);
    assert.deepEqual(harness.stdout, [
      "Local Supabase is ready on host-only ports; credentials are hidden.",
    ]);
  } finally {
    if (originalFailure === undefined) {
      Reflect.deleteProperty(Object.prototype, "failure");
    } else {
      Object.defineProperty(Object.prototype, "failure", originalFailure);
    }
  }
});

test("an own then shield defeats inherited then pollution", async () => {
  let inheritedThenCalls = 0;
  const prototype = Object.freeze({
    then: () => {
      inheritedThenCalls += 1;
      throw new Error("credential-bearing inherited then failure");
    },
  });
  const result = Object.create(prototype) as { state: "ready" };
  result.state = "ready";
  freezeLocalSupabaseAsyncResult(result);
  const harness = createHarness({
    start: () => Promise.resolve(result),
  });

  assert.equal(
    await runLocalSupabaseLifecycleCli("start", harness.dependencies),
    0,
  );
  assert.equal(inheritedThenCalls, 0);
  assert.deepEqual(harness.stderr, []);
});

test("wires lifecycle, reset, and database-test scripts only through protected adapters", () => {
  const manifest = JSON.parse(
    readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
  ) as {
    readonly scripts?: Readonly<Record<string, unknown>>;
  };
  assert.deepEqual(
    {
      "db:reset": manifest.scripts?.["db:reset"],
      "db:test": manifest.scripts?.["db:test"],
      "supabase:start": manifest.scripts?.["supabase:start"],
      "supabase:status": manifest.scripts?.["supabase:status"],
      "supabase:stop": manifest.scripts?.["supabase:stop"],
    },
    {
      "db:reset":
        "pnpm supabase:start && tsx scripts/database/local-supabase-cli.ts reset",
      "db:test":
        "pnpm supabase:start && pnpm local:members:require-empty && tsx scripts/database/local-supabase-cli.ts test",
      "supabase:start": "tsx scripts/database/local-supabase-cli.ts start",
      "supabase:status": "tsx scripts/database/local-supabase-cli.ts status",
      "supabase:stop": "tsx scripts/database/local-supabase-cli.ts stop",
    },
  );
  assert.doesNotMatch(
    String(manifest.scripts?.["supabase:stop"]),
    /(?:^|&&|;)\s*supabase(?:\s|$)/u,
  );
  assert.doesNotMatch(
    String(manifest.scripts?.["db:reset"]),
    /(?:^|&&|;)\s*supabase(?:\s|$)/u,
  );
  assert.doesNotMatch(
    String(manifest.scripts?.["db:test"]),
    /(?:^|&&|;)\s*supabase(?:\s|$)/u,
  );
});
