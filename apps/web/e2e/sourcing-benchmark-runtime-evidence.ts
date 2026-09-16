import { readFileSync } from "node:fs";

export function readBenchmarkDiagnostics() {
  return readFileSync("test-results/sourcing-evidence/server.ndjson", "utf8")
    .split("\n")
    .flatMap((line) => {
      try {
        const row = JSON.parse(line);
        return row.event === "sourcing_read" ? [row] : [];
      } catch {
        return [];
      }
    }) as {
    request_id: string;
    loader_correlation_id: string;
    trace_id?: string;
    span_id?: string;
    outcome: string;
    stage: string;
    operation: string;
    category?: string;
    code?: string;
    elapsed_ms: number;
    sql_count_so_far: number;
    handle_count_so_far: number;
  }[];
}

/** A navigation marker may cover multiple HTTP traces, each with running counters. */
export function summarizeBenchmarkRequests(
  navigationMarkers: Iterable<string>,
  diagnostics: ReturnType<typeof readBenchmarkDiagnostics>,
) {
  return [...navigationMarkers].map((navigationMarker) => {
    const rows = diagnostics.filter(
      (row) => row.request_id === navigationMarker,
    );
    const totals = (records: typeof rows) => ({
      sqlProgressiveMax: Math.max(
        0,
        ...records.map((row) => row.sql_count_so_far),
      ),
      handleProgressiveMax: Math.max(
        0,
        ...records.map((row) => row.handle_count_so_far),
      ),
      sqlDiagnosticEvents: records.filter((row) => row.stage === "sql").length,
      handleDiagnosticEvents: records.filter((row) => row.stage === "handle")
        .length,
      failures: records.filter((row) => row.outcome === "failure").length,
    });
    const traceIds = [
      ...new Set(
        rows.flatMap((row) =>
          typeof row.trace_id === "string" &&
          /^[0-9a-f]{32}$/u.test(row.trace_id)
            ? [row.trace_id]
            : [],
        ),
      ),
    ];
    const httpRequests = traceIds.map((traceId) => ({
      traceId,
      ...totals(rows.filter((row) => row.trace_id === traceId)),
    }));
    return {
      navigationMarker,
      marker: totals(rows),
      requestSqlTotal: httpRequests.reduce(
        (sum, request) => sum + request.sqlProgressiveMax,
        0,
      ),
      requestHandleTotal: httpRequests.reduce(
        (sum, request) => sum + request.handleProgressiveMax,
        0,
      ),
      unjoinedDiagnosticEvents: rows.filter(
        (row) => !/^[0-9a-f]{32}$/u.test(row.trace_id ?? ""),
      ).length,
      httpRequests,
    };
  });
}

export function summarizeBenchmarkMemory(
  windows: readonly { name: string; start: number; end: number }[],
) {
  const rows = readFileSync(
    "test-results/sourcing-evidence/memory.ndjson",
    "utf8",
  )
    .split("\n")
    .flatMap((line) => {
      try {
        return [JSON.parse(line)];
      } catch {
        return [];
      }
    }) as {
    at: number;
    pid: number;
    rss: number;
    heapUsed: number;
    external: number;
    arrayBuffers: number;
    maxRssKiB: number;
    heapLimitBytes: number;
  }[];
  return windows.map((window) => {
    const selected = rows.filter(
      (row) => row.at >= window.start && row.at <= window.end,
    );
    const median = (values: number[]) =>
      values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)] ?? null;
    const intervalMedians = (start: number, end: number) => {
      const interval = selected.filter(
        (row) => row.at >= start && row.at <= end,
      );
      return {
        rss: median(interval.map((row) => row.rss)),
        heapUsed: median(interval.map((row) => row.heapUsed)),
        external: median(interval.map((row) => row.external)),
      };
    };
    return {
      ...window,
      samples: selected.length,
      processIds: [...new Set(selected.map((row) => row.pid))],
      peakRssBytes: Math.max(0, ...selected.map((row) => row.rss)),
      peakHeapBytes: Math.max(0, ...selected.map((row) => row.heapUsed)),
      peakExternalBytes: Math.max(0, ...selected.map((row) => row.external)),
      peakArrayBufferBytes: Math.max(
        0,
        ...selected.map((row) => row.arrayBuffers),
      ),
      maxRssKiB: Math.max(0, ...selected.map((row) => row.maxRssKiB)),
      heapLimitBytes: selected[0]?.heapLimitBytes ?? null,
      firstTenSeconds: intervalMedians(window.start, window.start + 10000),
      lastTenSeconds: intervalMedians(window.end - 10000, window.end),
      last: selected.at(-1) ?? null,
    };
  });
}

export function benchmarkMemoryBudgets(
  memory: ReturnType<typeof summarizeBenchmarkMemory>,
) {
  const measured = memory.filter((window) =>
    window.name.startsWith("measured-"),
  );
  const anchor = memory.find(
    (window) => window.name === "idle-anchor-after-79-one",
  );
  const recovered = memory.find((window) => window.name === "post-idle-30s");
  const mib = 1024 * 1024;
  const recovery = (
    key: "rss" | "heapUsed" | "external",
    allowance: number,
  ) => {
    const before = anchor?.lastTenSeconds[key];
    const after = recovered?.lastTenSeconds[key];
    return before == null || after == null
      ? null
      : after <= before * 1.25 + allowance;
  };
  const first = recovered?.firstTenSeconds.rss;
  const last = recovered?.lastTenSeconds.rss;
  return {
    peakRssLimitBytes: 2048 * mib,
    peakRssWithinBudget: measured.every(
      (window) => window.peakRssBytes <= 2048 * mib,
    ),
    heapHeadroomFraction: 0.25,
    heapWithinBudget: measured.every(
      (window) =>
        window.heapLimitBytes !== null &&
        window.peakHeapBytes <= window.heapLimitBytes * 0.75,
    ),
    recoveryRss: recovery("rss", 128 * mib),
    recoveryHeap: recovery("heapUsed", 128 * mib),
    recoveryExternal: recovery("external", 32 * mib),
    idleStable:
      first == null || last == null
        ? null
        : last <= first + Math.max(first * 0.05, 32 * mib),
  };
}
