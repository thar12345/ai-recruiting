import assert from "node:assert/strict";
import { createServer } from "node:net";
import test from "node:test";

import { DatabaseError } from "pg";

import {
  formatEnrollmentControlIntegrationDiagnostic,
  invokeFunction,
  parseEnrichmentIntegrationFailureStage,
  requireAvailableLocalPorts,
  runWorkflowRuntimeCheck,
  runWorkflowRuntimeIntegrationChild,
  waitForAvailableLocalPorts,
  waitForCompletedRun,
  verifyDispatchRun,
  WorkflowRuntimeCheckFailure,
  workflowRuntimeFunctionCount,
  workflowRuntimeExpectedFunctions,
  workflowRuntimeRegistryMatches,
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

test("local workflow smoke expects the current function registry", () => {
  assert.equal(workflowRuntimeFunctionCount, 102);
  assert.equal(
    workflowRuntimeExpectedFunctions.length,
    workflowRuntimeFunctionCount,
  );
  assert.deepEqual(
    workflowRuntimeExpectedFunctions,
    [...workflowRuntimeExpectedFunctions].sort(([left], [right]) =>
      left.localeCompare(right),
    ),
  );
  assert.deepEqual(
    workflowRuntimeExpectedFunctions.find(
      ([functionId]) => functionId === "reconcile-sending-v1",
    ),
    ["reconcile-sending-v1", 2],
  );
});

const registryRows = workflowRuntimeExpectedFunctions.map(
  ([id, triggerCount]) => ({
    id,
    slug: id,
    app: { id: "provena-workflows" },
    triggers: Array.from({ length: triggerCount }, () => ({})),
  }),
);

async function checkRegistryPages(
  pages: readonly (Record<string, unknown> | undefined)[],
) {
  const requested: string[] = [];
  const matches = await workflowRuntimeRegistryMatches(async (pathname) => {
    requested.push(pathname);
    return pages[requested.length - 1];
  });
  return { matches, requested };
}

test("local registry verification reads all 102 functions through bounded cursor pages", async () => {
  const result = await checkRegistryPages([
    {
      data: registryRows.slice(0, 100),
      page: { limit: 100, hasMore: true, cursor: "page + / two" },
    },
    { data: registryRows.slice(100), page: { limit: 100, hasMore: false } },
  ]);
  assert.equal(result.matches, true);
  assert.deepEqual(result.requested, [
    "/apps/provena-workflows/functions?limit=100",
    "/apps/provena-workflows/functions?limit=100&cursor=page%20%2B%20%2F%20two",
  ]);
});

test("local registry verification rejects missing, duplicate and wrong-trigger functions", async () => {
  for (const tail of [
    registryRows.slice(100, 101),
    [registryRows[0], registryRows[101]],
    [{ ...registryRows[100], triggers: [] }, registryRows[101]],
    [
      {
        ...registryRows[100],
        id: "unexpected-function-v1",
        slug: "unexpected-function-v1",
      },
      registryRows[101],
    ],
  ]) {
    const result = await checkRegistryPages([
      {
        data: registryRows.slice(0, 100),
        page: { limit: 100, hasMore: true, cursor: "next" },
      },
      { data: tail, page: { limit: 100 } },
    ]);
    assert.equal(result.matches, false);
  }
});

test("local registry verification refuses failed or malformed pagination", async () => {
  for (const pages of [
    [{ data: registryRows }],
    [{ data: registryRows, page: { limit: 100 } }],
    [{ data: [], page: { limit: 100, hasMore: true } }],
    [{ data: [], page: { limit: 100, hasMore: "true" } }],
    [
      {
        data: registryRows.slice(0, 100),
        page: { limit: 100, hasMore: true, cursor: "next" },
      },
      undefined,
    ],
    [
      { data: [], page: { limit: 100, hasMore: true, cursor: "same" } },
      { data: [], page: { limit: 100, hasMore: true, cursor: "same" } },
    ],
  ]) {
    assert.equal((await checkRegistryPages(pages)).matches, false);
  }
  const bounded = await checkRegistryPages(
    Array.from({ length: 11 }, (_, index) => ({
      data: [],
      page: { limit: 100, hasMore: true, cursor: `page-${index}` },
    })),
  );
  assert.equal(bounded.matches, false);
  assert.equal(bounded.requested.length, 10);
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
