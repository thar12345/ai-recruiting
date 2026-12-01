import assert from "node:assert/strict";
import { createServer } from "node:net";
import test from "node:test";

import { DatabaseError } from "pg";

import {
  formatEnrollmentControlIntegrationDiagnostic,
  invokeFunction,
  parseEnrichmentIntegrationFailureStage,
  registeredFunctionEntries,
  requireAvailableLocalPorts,
  runWorkflowRuntimeCheck,
  runWorkflowRuntimeIntegrationChild,
  waitForAvailableLocalPorts,
  waitForCompletedRun,
  verifyDispatchRun,
  WorkflowRuntimeCheckFailure,
  workflowRuntimeFunctionCount,
  workflowRuntimeExpectedFunctions,
} from "./verify-workflow-runtime.js";

const smokeFailure = /^The local workflow runtime smoke test failed\.$/u;

test("a passing check returns its value and reports nothing", async () => {
  const reported: string[] = [];
  assert.equal(
    await runWorkflowRuntimeCheck(
      "function-registry",
      async () => 42,
      (line) => reported.push(line),
    ),
    42,
  );
  assert.deepEqual(reported, []);
});

test("a refused check is named once with a redacted cause and a fixed message", async () => {
  const reported: string[] = [];
  const refusal = new DatabaseError("synthetic-private-row", 0, "error");
  Object.assign(refusal, { code: "23503", table: "members" });
  await assert.rejects(
    runWorkflowRuntimeCheck(
      "outbox-dispatch",
      () => Promise.reject(refusal),
      (line) => reported.push(line),
    ),
    (thrown: unknown) =>
      thrown instanceof WorkflowRuntimeCheckFailure &&
      smokeFailure.test(thrown.message) &&
      thrown.diagnostic.check === "outbox-dispatch",
  );
  assert.deepEqual(reported, [
    "Workflow runtime check failed: check=outbox-dispatch reason=failed cause=DatabaseError code:23503 table:members.",
  ]);
});

test("an already named failure passes through an outer check unreported", async () => {
  const reported: string[] = [];
  const report = (line: string) => reported.push(line);
  await assert.rejects(
    runWorkflowRuntimeCheck(
      "provider-reconcile-cleanup",
      () =>
        runWorkflowRuntimeCheck(
          "owned-ports-released",
          () => Promise.reject(new Error("synthetic")),
          report,
        ),
      report,
    ),
    (thrown: unknown) =>
      thrown instanceof WorkflowRuntimeCheckFailure &&
      thrown.diagnostic.check === "owned-ports-released",
  );
  assert.deepEqual(reported, [
    "Workflow runtime check failed: check=owned-ports-released reason=failed cause=Error.",
  ]);
});

function evalChild(source: string): readonly string[] {
  return ["--input-type=module", "--eval", source];
}

test("an integration child that exits cleanly reports nothing", async () => {
  const reported: string[] = [];
  await runWorkflowRuntimeIntegrationChild(
    "role-brain-generation",
    evalChild("process.stderr.write('synthetic-private-output\\n');"),
    { report: (line) => reported.push(line) },
  );
  assert.deepEqual(reported, []);
});

test("a failing integration child is named by its closed marker, never its output", async () => {
  const reported: string[] = [];
  await assert.rejects(
    runWorkflowRuntimeIntegrationChild(
      "role-brain-diff",
      evalChild(
        "process.stderr.write('synthetic-private-output\\nprovena_workflow_runtime_failure:fixture DatabaseError code:23505\\nprovena_workflow_runtime_failure:cleanup Error\\n'); process.exitCode = 3;",
      ),
      { report: (line) => reported.push(line) },
    ),
    (thrown: unknown) =>
      thrown instanceof WorkflowRuntimeCheckFailure &&
      smokeFailure.test(thrown.message),
  );
  assert.deepEqual(reported, [
    "Workflow runtime check failed: check=role-brain-diff reason=exit_nonzero stage=fixture cause=DatabaseError code:23505.",
  ]);
});

test("a failing integration child names its scenario step when it reports one", async () => {
  const reported: string[] = [];
  await assert.rejects(
    runWorkflowRuntimeIntegrationChild(
      "sourcing-run",
      evalChild(
        "process.stderr.write('provena_workflow_runtime_failure:exercise/checklist-judgement Error\\n'); process.exitCode = 1;",
      ),
      { report: (line) => reported.push(line) },
    ),
    WorkflowRuntimeCheckFailure,
  );
  assert.deepEqual(reported, [
    "Workflow runtime check failed: check=sourcing-run reason=exit_nonzero stage=exercise step=checklist-judgement cause=Error.",
  ]);
});

test("a failing simulated-assistant child is named with its stage and step and nothing it printed", async () => {
  const reported: string[] = [];
  await assert.rejects(
    runWorkflowRuntimeIntegrationChild(
      "simulated-assistant",
      evalChild(
        "process.stderr.write('Wren Calloway: synthetic-private-output\\nprovena_workflow_runtime_failure:exercise/items Error\\nprovena_workflow_runtime_failure:cleanup Error\\n'); process.exitCode = 1;",
      ),
      { report: (line) => reported.push(line) },
    ),
    (thrown: unknown) =>
      thrown instanceof WorkflowRuntimeCheckFailure &&
      smokeFailure.test(thrown.message),
  );
  assert.deepEqual(reported, [
    "Workflow runtime check failed: check=simulated-assistant reason=exit_nonzero stage=exercise step=items cause=Error.",
  ]);
});

test("a refused simulated-assistant check is named once with a redacted cause", async () => {
  const reported: string[] = [];
  await assert.rejects(
    runWorkflowRuntimeCheck(
      "simulated-assistant",
      () => {
        throw new Error("synthetic-private-output");
      },
      (line) => reported.push(line),
    ),
    WorkflowRuntimeCheckFailure,
  );
  assert.equal(reported.length, 1);
  assert.match(reported[0] ?? "", /check=simulated-assistant reason=failed/u);
  assert.doesNotMatch(reported[0] ?? "", /synthetic-private-output/u);
});

test("an integration child past its deadline is stopped and named", async () => {
  const reported: string[] = [];
  await assert.rejects(
    runWorkflowRuntimeIntegrationChild(
      "enrichment",
      evalChild("setInterval(() => undefined, 1_000);"),
      {
        gracefulStopMilliseconds: 2_000,
        report: (line) => reported.push(line),
        timeoutMilliseconds: 250,
      },
    ),
    WorkflowRuntimeCheckFailure,
  );
  assert.deepEqual(reported, [
    "Workflow runtime check failed: check=enrichment reason=deadline_exceeded.",
  ]);
});

test("the expected functions are listed in the order the registry check compares them", () => {
  const sorted = [...workflowRuntimeExpectedFunctions].sort(([left], [right]) =>
    left.localeCompare(right),
  );
  assert.deepEqual(workflowRuntimeExpectedFunctions, sorted);
});

test("local workflow smoke expects the current function registry", () => {
  assert.equal(workflowRuntimeFunctionCount, 116);
  assert.equal(
    workflowRuntimeExpectedFunctions.length,
    workflowRuntimeFunctionCount,
  );
  assert.deepEqual(
    workflowRuntimeExpectedFunctions.find(
      ([functionId]) => functionId === "reconcile-sending-v1",
    ),
    ["reconcile-sending-v1", 2],
  );
});

test("enrollment-control child failures retain their actionable stderr tail", () => {
  assert.equal(
    formatEnrollmentControlIntegrationDiagnostic("failed with exit 1", ""),
    "Enrollment-control integration failed with exit 1.",
  );
  const oversized = `discarded-${"x".repeat(4_096)}owned fixture failed`;
  const diagnostic = formatEnrollmentControlIntegrationDiagnostic(
    "exceeded 60000ms",
    oversized,
  );
  assert.match(
    diagnostic,
    /^Enrollment-control integration exceeded 60000ms\./u,
  );
  assert.doesNotMatch(diagnostic, /discarded/u);
  assert.match(diagnostic, /owned fixture failed$/u);
});

test("enrichment diagnostics expose only exact fixed stage markers", () => {
  for (const stage of [
    "prepare",
    "topology",
    "empty-state",
    "exercise",
    "cleanup",
  ]) {
    assert.equal(
      parseEnrichmentIntegrationFailureStage(
        `provena_enrichment_runtime_stage:${stage}\n`,
      ),
      stage,
    );
  }
  for (const value of [
    "synthetic-private-response",
    "provena_enrichment_runtime_stage:exercise",
    "provena_enrichment_runtime_stage:unknown",
    "provena_enrichment_runtime_stage:exercise synthetic-private-response",
    "synthetic-private-response provena_enrichment_runtime_stage:exercise",
  ])
    assert.equal(parseEnrichmentIntegrationFailureStage(value), null);
  assert.equal(
    parseEnrichmentIntegrationFailureStage(
      "synthetic-private-response\nprovena_enrichment_runtime_stage:cleanup\nsynthetic-stack",
    ),
    "cleanup",
  );
});

test("the workflow smoke refuses an occupied port without stopping its owner", async () => {
  const owner = createServer();
  await new Promise<void>((resolve, reject) => {
    owner.once("error", reject);
    owner.listen({ host: "127.0.0.1", port: 0 }, resolve);
  });
  try {
    const address = owner.address();
    assert(address !== null && typeof address !== "string");
    await assert.rejects(requireAvailableLocalPorts([address.port]));
    assert.equal(owner.listening, true);
  } finally {
    await new Promise<void>((resolve, reject) => {
      owner.close((error) => (error === undefined ? resolve() : reject(error)));
    });
  }
});

test("workflow cleanup waits for owned ports to become available", async () => {
  let clock = 0;
  let probes = 0;
  await waitForAvailableLocalPorts([3_001, 8_288], 1_000, {
    now: () => clock,
    probe: async (ports, timeoutMilliseconds) => {
      assert.deepEqual(ports, [3_001, 8_288]);
      assert.equal(timeoutMilliseconds, 1_000 - clock);
      probes++;
      if (probes < 3) throw new Error("still stopping");
    },
    wait: async (milliseconds) => {
      clock += milliseconds;
    },
  });
  assert.equal(probes, 3);
  assert.equal(clock, 500);
});

test("workflow cleanup refuses ports that remain occupied past its deadline", async () => {
  let clock = 0;
  let probes = 0;
  await assert.rejects(
    waitForAvailableLocalPorts([3_001], 600, {
      now: () => clock,
      probe: async (_ports, timeoutMilliseconds) => {
        assert.equal(timeoutMilliseconds, 600 - clock);
        probes++;
        throw new Error("still occupied");
      },
      wait: async (milliseconds) => {
        clock += milliseconds;
      },
    }),
    /The local workflow runtime smoke test failed\./u,
  );
  assert.equal(probes, 3);
  assert.equal(clock, 600);
});

test("workflow cleanup rejects a probe that finishes after its deadline", async () => {
  let clock = 0;
  await assert.rejects(
    waitForAvailableLocalPorts([3_001], 100, {
      now: () => clock,
      probe: async () => {
        clock = 101;
      },
      wait: async () => {
        assert.fail("an overdue successful probe must not be retried");
      },
    }),
    /The local workflow runtime smoke test failed\./u,
  );
});

function completedRun(output?: Readonly<Record<string, unknown>> | null) {
  return {
    data: {
      status: "COMPLETED",
      app: { id: "provena-workflows" },
      function: { id: "reconcile-provider-v1" },
      ...(output === undefined ? {} : { output }),
    },
  };
}

test("completed status waits for the same run's final output without reinvoking", async () => {
  let clock = 0;
  const reads: string[] = [];
  const finalOutput = { probed: 0, observed: 0 };
  const states = [
    { data: { status: "RUNNING" } },
    completedRun(),
    completedRun(null),
    completedRun({}),
    completedRun({ probed: null, observed: null }),
    completedRun({ probed: undefined, observed: undefined }),
    completedRun(finalOutput),
  ];
  const output = await waitForCompletedRun(
    "synthetic-run",
    "reconcile-provider-v1",
    1_750,
    {
      now: () => clock,
      read: (id) => {
        reads.push(id);
        return states.shift();
      },
      wait: async (milliseconds) => {
        clock += milliseconds;
      },
    },
    (candidate) =>
      typeof candidate.probed === "number" &&
      typeof candidate.observed === "number",
  );
  assert.deepEqual(output, finalOutput);
  assert.deepEqual(
    reads,
    Array.from({ length: 7 }, () => "synthetic-run"),
  );
  assert.equal(clock, 1_500);
});

test("a fully projected wrong result is returned without another poll", async () => {
  let reads = 0;
  let waits = 0;
  const output = await waitForCompletedRun(
    "synthetic-run",
    "reconcile-provider-v1",
    500,
    {
      now: () => 0,
      read: () => {
        reads++;
        return completedRun({ probed: 1, observed: 0 });
      },
      wait: async () => {
        waits++;
      },
    },
    (candidate) =>
      typeof candidate.probed === "number" &&
      typeof candidate.observed === "number",
  );
  assert.deepEqual(output, { probed: 1, observed: 0 });
  assert.equal(reads, 1);
  assert.equal(waits, 0);
});

test("an explicit dispatch run may publish zero after the scheduled run wins", async () => {
  const reads: string[] = [];
  await verifyDispatchRun("synthetic-dispatch-run", {
    now: () => 0,
    read: (runId) => {
      reads.push(runId);
      return {
        data: {
          status: "COMPLETED",
          app: { id: "provena-workflows" },
          function: { id: "dispatch-outbox-v1" },
          output: { publishedCount: 0 },
        },
      };
    },
    wait: async () => {
      throw new Error("a completed dispatch must not be polled again");
    },
  });
  assert.deepEqual(reads, ["synthetic-dispatch-run"]);
});

test("an invalid dispatch count remains a smoke failure", async () => {
  await assert.rejects(
    verifyDispatchRun("synthetic-dispatch-run", {
      now: () => 0,
      read: () => ({
        data: {
          status: "COMPLETED",
          app: { id: "provena-workflows" },
          function: { id: "dispatch-outbox-v1" },
          output: { publishedCount: -1 },
        },
      }),
      wait: async () => undefined,
    }),
    (error: unknown) =>
      error instanceof Error && smokeFailure.test(error.message),
  );
});

test("missing final output exhausts the original deadline", async () => {
  let clock = 0;
  let reads = 0;
  await assert.rejects(
    waitForCompletedRun("synthetic-run", "reconcile-provider-v1", 500, {
      now: () => clock,
      read: () => {
        reads++;
        return completedRun();
      },
      wait: async (milliseconds) => {
        clock += milliseconds;
      },
    }),
  );
  assert.equal(reads, 2);
  assert.equal(clock, 500);
});

test("terminal failures and wrong run identity refuse before another poll", async () => {
  for (const response of [
    { data: { status: "FAILED" } },
    { data: { status: "CANCELLED" } },
    { data: { ...completedRun().data, app: { id: "other-app" } } },
    { data: { ...completedRun().data, function: { id: "other-function" } } },
  ]) {
    let reads = 0;
    let waits = 0;
    await assert.rejects(
      waitForCompletedRun("synthetic-run", "reconcile-provider-v1", 500, {
        now: () => 0,
        read: () => {
          reads++;
          return response;
        },
        wait: async () => {
          waits++;
        },
      }),
    );
    assert.equal(reads, 1);
    assert.equal(waits, 0);
  }
});

const invocationRunId = "01M25W2Q3GD00E5WPXX89RVX0N";

test("an accepted invoke conflict recovers its exact run without invoking again", async () => {
  let calls = 0;
  assert.equal(
    await invokeFunction("dispatch-outbox-v1", {
      now: () => 0,
      fetchApi: async (url, init) => {
        calls++;
        assert.equal(
          url,
          "http://127.0.0.1:8288/v2/apps/provena-workflows/functions/dispatch-outbox-v1/invoke",
        );
        assert.equal(init?.method, "POST");
        return Response.json(
          { data: { runId: invocationRunId } },
          { status: 409 },
        );
      },
      wait: async () => assert.fail("a proven invocation must not be retried"),
    }),
    invocationRunId,
  );
  assert.equal(calls, 1);
});

test("an ambiguous invoke response retries the same key and recovers the accepted run", async () => {
  let clock = 0;
  const requests: string[] = [];
  const accepted = new Map<string, string>();
  let scheduled = 0;
  const runId = await invokeFunction("dispatch-outbox-v1", {
    now: () => clock,
    fetchApi: async (_url, init) => {
      assert.equal(typeof init?.body, "string");
      const body = String(init?.body);
      requests.push(body);
      const request = JSON.parse(body) as { idempotencyKey: string };
      const previous = accepted.get(request.idempotencyKey);
      if (previous !== undefined)
        return Response.json({ data: { runId: previous } }, { status: 409 });
      scheduled++;
      accepted.set(request.idempotencyKey, invocationRunId);
      throw new Error("synthetic accepted response lost");
    },
    wait: async (milliseconds) => {
      clock += milliseconds;
    },
  });
  assert.equal(runId, invocationRunId);
  assert.equal(scheduled, 1);
  assert.equal(requests.length, 2);
  assert.equal(requests[0], requests[1]);
  assert.equal(clock, 250);
});

test("an invoke conflict without valid run identity and other errors cannot pass", async () => {
  for (const [status, data] of [
    [409, {}],
    [409, { runId: "" }],
    [409, { runId: "not-a-run" }],
    [409, { runId: "00000000000000000000000000" }],
    [409, { runId: 42 }],
    [500, { runId: invocationRunId }],
    [404, { runId: invocationRunId }],
  ] as const) {
    let clock = 0;
    let calls = 0;
    await assert.rejects(
      invokeFunction("dispatch-outbox-v1", {
        now: () => clock,
        fetchApi: async () => {
          calls++;
          return Response.json({ data }, { status });
        },
        wait: async () => {
          clock = 30_000;
        },
      }),
      /The local workflow runtime smoke test failed\./u,
    );
    assert.equal(calls, 1);
  }
});

test("independent logical invocations use different keys", async () => {
  const keys: string[] = [];
  const dependencies = {
    now: () => 0,
    fetchApi: (async (_url, init) => {
      const request = JSON.parse(String(init?.body)) as {
        idempotencyKey: string;
        data: unknown;
      };
      assert.deepEqual(request.data, {});
      assert.match(request.idempotencyKey, /^[0-9a-f-]{36}$/u);
      keys.push(request.idempotencyKey);
      return Response.json({ data: { runId: invocationRunId } });
    }) satisfies typeof fetch,
    wait: async () => assert.fail("a proven invocation must not be retried"),
  };
  await invokeFunction("dispatch-outbox-v1", dependencies);
  await invokeFunction("dispatch-outbox-v1", dependencies);
  assert.equal(keys.length, 2);
  assert.notEqual(keys[0], keys[1]);
});

function functionsPage(
  ids: readonly string[],
  page: Record<string, unknown>,
): Record<string, unknown> {
  return { data: ids.map((id) => ({ id })), page };
}

test("reads the function registry across pages by following the cursor", async () => {
  const requested: string[] = [];
  const pages = new Map<string, Record<string, unknown>>([
    [
      "limit=100",
      functionsPage(["a", "b"], { hasMore: true, cursor: "next page" }),
    ],
    ["limit=100&cursor=next+page", functionsPage(["c"], { hasMore: false })],
  ]);
  const entries = await registeredFunctionEntries(async (pathname) => {
    const query = pathname.split("?")[1] ?? "";
    requested.push(query);
    return pages.get(query);
  });
  assert.deepEqual(entries, [{ id: "a" }, { id: "b" }, { id: "c" }]);
  assert.deepEqual(requested, ["limit=100", "limit=100&cursor=next+page"]);
});

test("reads a one-page function registry with a single request", async () => {
  let requests = 0;
  const entries = await registeredFunctionEntries(async () => {
    requests += 1;
    return functionsPage(["a"], { hasMore: false });
  });
  assert.deepEqual(entries, [{ id: "a" }]);
  assert.equal(requests, 1);
});

test("refuses a function registry that is unreadable, malformed or unbounded", async () => {
  assert.equal(
    await registeredFunctionEntries(async () => undefined),
    undefined,
  );
  assert.equal(
    await registeredFunctionEntries(async () => ({ data: "not a list" })),
    undefined,
  );
  assert.equal(
    await registeredFunctionEntries(async () =>
      functionsPage(["a"], { hasMore: true }),
    ),
    undefined,
  );
  assert.equal(
    await registeredFunctionEntries(async () =>
      functionsPage(["a"], { hasMore: true, cursor: "" }),
    ),
    undefined,
  );
  let requests = 0;
  assert.equal(
    await registeredFunctionEntries(async () => {
      requests += 1;
      return functionsPage(["a"], { hasMore: true, cursor: "again" });
    }),
    undefined,
  );
  assert.equal(requests, 5);
});

test("refuses a function registry whose second page cannot be read", async () => {
  let requests = 0;
  const entries = await registeredFunctionEntries(async () => {
    requests += 1;
    return requests === 1
      ? functionsPage(["a"], { hasMore: true, cursor: "next" })
      : undefined;
  });
  assert.equal(entries, undefined);
  assert.equal(requests, 2);
});
