// @vitest-environment node

import { expect, it } from "vitest";
import {
  readBenchmarkDiagnostics,
  summarizeBenchmarkRequests,
} from "../../e2e/sourcing-benchmark-runtime-evidence";

it("totals each HTTP trace once under a shared navigation marker", () => {
  const row = (
    traceId: string | undefined,
    stage: string,
    sql: number,
    handles: number,
  ): ReturnType<typeof readBenchmarkDiagnostics>[number] => ({
    request_id: "navigation-a",
    loader_correlation_id: "loader-a",
    ...(traceId === undefined ? {} : { trace_id: traceId }),
    outcome: "success",
    operation: "read",
    elapsed_ms: 1,
    stage,
    sql_count_so_far: sql,
    handle_count_so_far: handles,
  });
  const firstTrace = "a".repeat(32);
  const secondTrace = "b".repeat(32);
  const records = [
    row(firstTrace, "handle", 0, 1),
    row(firstTrace, "sql", 1, 1),
    row(firstTrace, "mapping", 1, 1),
    row(firstTrace, "sql", 2, 1),
    row(firstTrace, "validation", 2, 1),
    row(secondTrace, "handle", 0, 1),
    row(secondTrace, "sql", 1, 1),
    row(secondTrace, "projection", 1, 1),
    row("invalid", "projection", 1, 1),
    row(undefined, "projection", 1, 1),
    { ...row(firstTrace, "sql", 99, 99), request_id: "another-navigation" },
  ];

  expect(summarizeBenchmarkRequests(["navigation-a"], records)).toEqual([
    {
      navigationMarker: "navigation-a",
      marker: {
        sqlProgressiveMax: 2,
        handleProgressiveMax: 1,
        sqlDiagnosticEvents: 3,
        handleDiagnosticEvents: 2,
        failures: 0,
      },
      requestSqlTotal: 3,
      requestHandleTotal: 2,
      unjoinedDiagnosticEvents: 2,
      httpRequests: [
        {
          traceId: firstTrace,
          sqlProgressiveMax: 2,
          handleProgressiveMax: 1,
          sqlDiagnosticEvents: 2,
          handleDiagnosticEvents: 1,
          failures: 0,
        },
        {
          traceId: secondTrace,
          sqlProgressiveMax: 1,
          handleProgressiveMax: 1,
          sqlDiagnosticEvents: 1,
          handleDiagnosticEvents: 1,
          failures: 0,
        },
      ],
    },
  ]);
});
