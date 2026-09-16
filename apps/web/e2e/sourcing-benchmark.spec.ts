import { beginSourcingNetwork } from "./sourcing-benchmark-network";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { cpus, totalmem } from "node:os";
import { Client } from "pg";
import { providerFreeTestEnvironment } from "@provena/config/provider-free-test";
import {
  readBenchmarkDiagnostics,
  summarizeBenchmarkRequests,
  summarizeBenchmarkMemory,
  benchmarkMemoryBudgets,
} from "./sourcing-benchmark-runtime-evidence";
import { benchmarkCold } from "./sourcing-benchmark-cold";
import type { Page } from "@playwright/test";
import englishMessages from "../messages/en.json";
import { expect, test } from "./authenticated-test";
import { retireStrategyFixturePrompt } from "./strategy-fixture";
import { seedSourcingBenchmark } from "./sourcing-benchmark-seed";
import {
  createSyntheticPendingSourcingRun,
  settleSyntheticStrategyFeedbackReview,
} from "./sourcing-run-harness-client";
import {
  readStrategyFeedbackReviewFixtureEvidence,
  completeSyntheticSourcingRun,
  withSourcingRunCapabilityFixture,
} from "./sourcing-run-fixture";
import {
  sourcingBenchmarkSeed,
  benchmarkProfile,
  makeBenchmarkActive,
  makeBenchmarkPartialWithConflict,
} from "./sourcing-benchmark-fixture";
import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";

import {
  benchmarkFootprint,
  benchmarkDatabaseCounters,
  benchmarkSqlComponents,
  retainResultsSqlOracle,
  benchmarkProjection,
  benchmarkNestedPlans,
} from "./sourcing-benchmark-evidence";

const resultPanel = (page: Page) =>
  page.locator('[data-slot="sourcing-results-panel"]');
const benchmarkBuildIdentity = () => ({
  sourceSha: execFileSync("git", ["rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim(),
  sourceDiffHash: createHash("sha256")
    .update(execFileSync("git", ["diff", "HEAD"]))
    .digest("hex"),
  buildId: readFileSync(".next/BUILD_ID", "utf8").trim(),
});
async function assertRendered(page: Page, size: number) {
  await expect(resultPanel(page).locator("article")).toHaveCount(
    Math.min(50, size),
    { timeout: 15000 },
  );
  await expect(resultPanel(page)).toContainText(`${size} returned`);
  await expect(resultPanel(page)).toContainText("Run 1");
  await expect(
    resultPanel(page).getByText("Could not load", { exact: false }),
  ).toHaveCount(0);
}

test.afterAll(retireStrategyFixturePrompt);

test("synthetic sourcing benchmark smoke", async ({
  page,
  syntheticSession,
}) => {
  test.setTimeout(180000);
  await withSourcingRunCapabilityFixture(
    async () => {
      const fixture = await seedSourcingBenchmark(
        page,
        syntheticSession.ids,
        79,
      );
      await page.goto(
        `/roles/${fixture.roleId}/sourcing?runId=${fixture.runId}`,
      );
      await assertRendered(page, 79);
      const owner = new Client({
        connectionString: resolveLocalDatabaseConnectionUrl(),
      });
      await owner.connect();
      await owner.query("set role provena_migrator");
      try {
        await benchmarkProjection(owner, syntheticSession.ids, fixture);
        await benchmarkSqlComponents(owner, syntheticSession.ids, fixture);
        await benchmarkNestedPlans(owner, syntheticSession.ids, fixture);
      } finally {
        await owner.end();
      }
      writeFileSync(
        "test-results/sourcing-evidence/smoke.json",
        JSON.stringify(
          {
            ...benchmarkBuildIdentity(),
            seed: sourcingBenchmarkSeed,
            ...fixture,
          },
          null,
          2,
        ),
      );
    },
    { scoring: true },
  );
});

type Sample = {
  size: number;
  repeat: number;
  concurrency: "one" | "same_role_three" | "distinct_roles_three";
  path: "reload" | "navigation";
  ordinal: number;
  elapsedMs: number;
  firstMeaningfulMs: number;
  completeResponseMs: number;
  bytes: number;
  requests: number;
  failed: boolean;
  requestIds: string[];
  network: ReturnType<ReturnType<typeof beginSourcingNetwork>["responses"]>;
  browserCpu: {
    taskMs: number;
    scriptMs: number;
    layoutMs: number;
    styleMs: number;
  }[];
};
const percentile = (values: number[], p: number) =>
  values.toSorted((a, b) => a - b)[Math.ceil(values.length * p) - 1] ?? null;

test("frozen sourcing benchmark warm paired matrix", async ({
  page,
  context,
  syntheticSession,
}) => {
  // The full matrix has 1,440 observations; this bounds the suite, not a read.
  test.setTimeout(10800000);
  const sourceSha = execFileSync("git", ["rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim();
  const sourceDiffHash = createHash("sha256")
    .update(execFileSync("git", ["diff", "HEAD"]))
    .digest("hex");
  const sourceFiles = execFileSync(
    "git",
    ["ls-files", "--others", "--exclude-standard"],
    { encoding: "utf8" },
  ).trim();
  if (sourceFiles !== "" || execFileSync("git", ["diff", "HEAD"]).length !== 0)
    throw new Error(
      "Freeze committed benchmark source before measuring the primary matrix.",
    );

  const owner = new Client({
    connectionString: resolveLocalDatabaseConnectionUrl(),
  });
  await owner.connect();
  await owner.query("set role provena_migrator");
  await retainResultsSqlOracle(owner);
  const components: Awaited<ReturnType<typeof benchmarkSqlComponents>> = [];
  const cells: object[] = [];
  const samples: Sample[] = [];
  const fixtures: {
    size: number;
    fixtureChecksum: string;
    profileBytes: number;
    enriched: number;
    roleId: string;
    runId: string;
  }[] = [];
  const startedAt = Date.now();
  const windows: { name: string; start: number; end: number }[] = [];
  let cold: unknown[] = [];
  const runtime = JSON.parse(
    execFileSync(
      process.execPath,
      [
        "--conditions=react-server",
        "--import",
        "tsx",
        "e2e/sourcing-benchmark-web-settings.mts",
      ],
      { env: providerFreeTestEnvironment(), encoding: "utf8" },
    ),
  );
  const settings = runtime.settings;
  const schema = runtime.schema;
  try {
    for (const size of [79, 100, 300, 500]) {
      await withSourcingRunCapabilityFixture(
        async () => {
          const capability = await owner.query<{
            observedAt: string;
            expiresAt: string;
          }>(
            `select config_json->'sourcingSearchAdmissionV1'->>'observedAt' as "observedAt",config_json->'sourcingSearchAdmissionV1'->>'expiresAt' as "expiresAt" from app.provider_connections where provider='crust' and scope_type='global' and scope_key='global'`,
          );
          expect(capability.rows).toHaveLength(1);
          const capabilityWindow = capability.rows[0]!;
          cells.push({ size, scope: "capability_window", ...capabilityWindow });
          const setupStart = Date.now();
          const roles: Awaited<ReturnType<typeof seedSourcingBenchmark>>[] = [];
          for (let i = 0; i < 3; i += 1)
            roles.push(
              await seedSourcingBenchmark(page, syntheticSession.ids, size),
            );
          fixtures.push(
            ...roles.map(
              ({ fixtureChecksum, profileBytes, enriched, roleId, runId }) => ({
                size,
                fixtureChecksum,
                profileBytes,
                enriched,
                roleId,
                runId,
              }),
            ),
          );
          const componentFootprintBefore = await benchmarkFootprint(owner);
          for (const fixture of roles)
            await benchmarkProjection(owner, syntheticSession.ids, fixture);
          cells.push({
            size,
            nestedPlans: await benchmarkNestedPlans(
              owner,
              syntheticSession.ids,
              roles[0]!,
            ),
          });
          components.push(
            ...(await benchmarkSqlComponents(
              owner,
              syntheticSession.ids,
              roles[0]!,
            )),
          );
          const componentFootprintAfter = await benchmarkFootprint(owner);
          expect(componentFootprintAfter).toEqual(componentFootprintBefore);
          cells.push({
            size,
            scope: "component_reads",
            readEffects: {
              before: componentFootprintBefore,
              after: componentFootprintAfter,
            },
          });
          windows.push({
            name: `setup-${size}`,
            start: setupStart,
            end: Date.now(),
          });
          const footprint = await benchmarkFootprint(owner);
          if (size === 79)
            cold = await benchmarkCold(context, roles[0]!, (tab) =>
              assertRendered(tab, size),
            );
          for (const concurrency of [
            "one",
            "same_role_three",
            "distinct_roles_three",
          ] as const) {
            const windowStart = Date.now();
            const pages = [page];
            if (concurrency !== "one")
              pages.push(await context.newPage(), await context.newPage());
            const browserSessions = await Promise.all(
              pages.map((tab) => context.newCDPSession(tab)),
            );
            await Promise.all(
              browserSessions.map((session) =>
                Promise.all([
                  session.send("Performance.enable"),
                  session.send("Network.enable", {
                    maxTotalBufferSize: 100 * 1024 * 1024,
                    maxResourceBufferSize: 20 * 1024 * 1024,
                  }),
                ]),
              ),
            );
            const readCpu = async () =>
              Promise.all(
                browserSessions.map(async (session) =>
                  Object.fromEntries(
                    (await session.send("Performance.getMetrics")).metrics.map(
                      (metric: { name: string; value: number }) => [
                        metric.name,
                        metric.value,
                      ],
                    ),
                  ),
                ),
              );
            const countersBefore = await benchmarkDatabaseCounters(owner);
            for (const repeat of [1, 2])
              for (const path of ["reload", "navigation"] as const) {
                for (let ordinal = -2; ordinal < 30; ordinal += 1) {
                  if (path === "navigation") {
                    await Promise.all(
                      pages.map((tab) => tab.setExtraHTTPHeaders({})),
                    );
                    await Promise.all(
                      pages.map((tab, index) =>
                        tab.goto(
                          `/roles/${roles[concurrency === "distinct_roles_three" ? index : 0]!.roleId}`,
                        ),
                      ),
                    );
                  }
                  const cpuBefore = await readCpu();
                  const requestIds: string[] = [];
                  const firstMeaningful: number[] = [];
                  const captures = browserSessions.map(beginSourcingNetwork);
                  const startedWallAt = Date.now();
                  const start = performance.now();
                  let failed = false;
                  await Promise.all(
                    pages.map(async (tab, index) => {
                      const fixture =
                        roles[
                          concurrency === "distinct_roles_three" ? index : 0
                        ]!;
                      const requestId = randomUUID();
                      requestIds.push(requestId);
                      await tab.setExtraHTTPHeaders({
                        "x-request-id": requestId,
                        "x-correlation-id": requestId,
                      });
                      try {
                        if (path === "reload")
                          await tab.goto(
                            `/roles/${fixture.roleId}/sourcing?runId=${fixture.runId}`,
                            { waitUntil: "commit" },
                          );
                        else
                          await tab
                            .getByRole("link", {
                              name: "Sourcing",
                              exact: true,
                            })
                            .click();
                        await expect(
                          tab.getByRole("heading", {
                            name: "Strategy v2",
                            exact: true,
                          }),
                        ).toBeVisible({ timeout: 15000 });
                        firstMeaningful.push(performance.now() - start);
                        await assertRendered(tab, size);
                      } catch {
                        failed = true;
                      }
                    }),
                  );
                  const elapsedMs = performance.now() - start;
                  const network = (
                    await Promise.all(captures.map((capture) => capture.stop()))
                  ).flat();
                  const requests = network.length;
                  const bytes = network.reduce(
                    (sum, response) =>
                      sum + (response.encodedResourceBytes ?? 0),
                    0,
                  );
                  failed ||= network.some(
                    (response) =>
                      response.failed ||
                      (response.completedAt === null && !response.cancelled) ||
                      response.status >= 400,
                  );
                  const completeResponseMs = Math.max(
                    elapsedMs,
                    ...network.flatMap((response) =>
                      response.completedAt === null
                        ? []
                        : [response.completedAt - startedWallAt],
                    ),
                  );
                  const cpuAfter = await readCpu();
                  const browserCpu = cpuAfter.map((metrics, index) => {
                    const before = cpuBefore[index]!;
                    const delta = (name: string) =>
                      Math.max(
                        0,
                        ((metrics[name] ?? 0) - (before[name] ?? 0)) * 1000,
                      );
                    return {
                      taskMs: delta("TaskDuration"),
                      scriptMs: delta("ScriptDuration"),
                      layoutMs: delta("LayoutDuration"),
                      styleMs: delta("RecalcStyleDuration"),
                    };
                  });
                  if (ordinal >= 0)
                    samples.push({
                      size,
                      repeat,
                      concurrency,
                      path,
                      ordinal,
                      elapsedMs,
                      firstMeaningfulMs: Math.max(...firstMeaningful),
                      completeResponseMs,
                      bytes,
                      requests,
                      failed,
                      requestIds,
                      network,
                      browserCpu,
                    });
                  if (ordinal === 29)
                    console.log(
                      JSON.stringify({
                        benchmarkProgress: { size, concurrency, repeat, path },
                        completedSamples: samples.length,
                        failures: samples.filter((sample) => sample.failed)
                          .length,
                      }),
                    );
                }
              }
            const countersAfter = await benchmarkDatabaseCounters(owner);
            cells.push({
              size,
              concurrency,
              scope: "whole_cell_including_warmups_and_overview",
              calls: Number(countersAfter.calls) - Number(countersBefore.calls),
              sqlMs: countersAfter.sqlMs - countersBefore.sqlMs,
              tempBytes:
                Number(countersAfter.tempBytes) -
                Number(countersBefore.tempBytes),
            });
            const footprintAfter = await benchmarkFootprint(owner);
            cells.push({
              size,
              concurrency,
              readEffects: { before: footprint, after: footprintAfter },
            });
            expect(footprintAfter).toEqual(footprint);
            windows.push({
              name: `measured-${size}-${concurrency}`,
              start: windowStart,
              end: Date.now(),
            });
            await Promise.all(pages.map((tab) => tab.setExtraHTTPHeaders({})));
            await Promise.all(
              browserSessions.map((session) => session.detach()),
            );
            if (size === 79 && concurrency === "one") {
              await page.goto("about:blank");
              const idleStart = Date.now();
              await new Promise((resolve) => setTimeout(resolve, 30000));
              windows.push({
                name: "idle-anchor-after-79-one",
                start: idleStart,
                end: Date.now(),
              });
            }
            await Promise.all(pages.slice(1).map((tab) => tab.close()));
          }
          expect(Date.parse(capabilityWindow.expiresAt)).toBeGreaterThan(
            Date.now(),
          );
        },
        { scoring: true },
      );
    }
    await page.goto("about:blank");
    const idleStart = Date.now();
    await new Promise((resolve) => setTimeout(resolve, 30000));
    windows.push({
      name: "post-idle-30s",
      start: idleStart,
      end: Date.now(),
    });
  } finally {
    await owner.end();
    const groups = [
      ...new Set(
        samples.map((s) => `${s.size}/${s.concurrency}/${s.path}/${s.repeat}`),
      ),
    ].map((cell) => {
      const rows = samples.filter(
        (s) => `${s.size}/${s.concurrency}/${s.path}/${s.repeat}` === cell,
      );
      return {
        cell,
        count: rows.length,
        failures: rows.filter((s) => s.failed).length,
        p50Ms: percentile(
          rows.map((s) => s.elapsedMs),
          0.5,
        ),
        p95Ms: percentile(
          rows.map((s) => s.elapsedMs),
          0.95,
        ),
        firstMeaningfulP95Ms: percentile(
          rows.map((s) => s.firstMeaningfulMs),
          0.95,
        ),
        completeResponseP95Ms: percentile(
          rows.map((s) => s.completeResponseMs),
          0.95,
        ),
        maxMs: Math.max(...rows.map((s) => s.elapsedMs)),
        medianBytes: percentile(
          rows.map((s) => s.bytes),
          0.5,
        ),
      };
    });
    const requestIds = new Set(samples.flatMap((sample) => sample.requestIds));
    const diagnostics = readBenchmarkDiagnostics().filter((row) =>
      requestIds.has(row.request_id),
    );
    const navigationRequestTotals = summarizeBenchmarkRequests(
      requestIds,
      diagnostics,
    );
    const stageGroups = [
      ...new Set(diagnostics.map((row) => `${row.operation}/${row.stage}`)),
    ].map((key) => {
      const rows = diagnostics.filter(
        (row) => `${row.operation}/${row.stage}` === key,
      );
      const elapsed = rows.map((row) => row.elapsed_ms);
      return {
        key,
        count: rows.length,
        p50Ms: percentile(elapsed, 0.5),
        p95Ms: percentile(elapsed, 0.95),
        maxMs: Math.max(...elapsed),
        failures: rows.filter((row) => row.outcome === "failure").length,
      };
    });
    const memory = summarizeBenchmarkMemory(windows);
    writeFileSync(
      "test-results/sourcing-evidence/baseline.json",
      JSON.stringify(
        {
          schemaVersion: 1,
          startedAt,
          endedAt: Date.now(),
          sourceSha,
          sourceDiffHash,
          buildId: readFileSync(".next/BUILD_ID", "utf8").trim(),
          actor: syntheticSession.ids,
          clockPolicy:
            "Fresh admission timestamps; immutable synthetic profile dates; measured wall clock retained per sample window.",
          node: process.version,
          pnpm: execFileSync("pnpm", ["--version"], {
            encoding: "utf8",
          }).trim(),
          browser: context.browser()?.version(),
          appMode: "production",
          appEnvironment: "test",
          successSampleRate: 1,
          memorySampleIntervalMs: 100,
          docker: runtime.docker,
          platform: process.platform,
          architecture: process.arch,
          cpu: cpus()[0]?.model,
          cpuCount: cpus().length,
          hostMemoryBytes: totalmem(),
          settings,
          schema,
          seed: sourcingBenchmarkSeed,
          fixtures,
          components,
          cells,
          cold,
          memory,
          memoryBudgets: benchmarkMemoryBudgets(memory),
          navigationRequestTotals,
          stageGroups,
          groups,
          samples,
        },
        null,
        2,
      ),
    );
    // Readability is part of the workload; failed loads remain in the artifact.
    expect(samples.filter((sample) => sample.failed)).toHaveLength(0);
    expect(samples).toHaveLength(1440);
    expect(
      readFileSync("test-results/sourcing-evidence/baseline.json", "utf8"),
    ).not.toContain("profileSummary");
  }
});

test("sourcing benchmark reliability and faults", async ({
  page,
  syntheticSession,
}) => {
  test.setTimeout(300000);
  const owner = new Client({
    connectionString: resolveLocalDatabaseConnectionUrl(),
  });
  await owner.connect();
  await owner.query("set role provena_migrator");
  const evidence: Record<string, unknown> = {
    ...benchmarkBuildIdentity(),
    seed: sourcingBenchmarkSeed,
  };
  try {
    await withSourcingRunCapabilityFixture(
      async () => {
        const fixture = await seedSourcingBenchmark(
          page,
          syntheticSession.ids,
          79,
        );
        const url = `/roles/${fixture.roleId}/sourcing?runId=${fixture.runId}`;
        await page.goto(url);
        await assertRendered(page, 79);
        const original = (
          await owner.query(
            "select pg_get_functiondef('private.load_sourcing_run_results_page(uuid,uuid,uuid,uuid,integer,text)'::regprocedure) as definition",
          )
        ).rows[0].definition as string;
        const sentinel =
          "PRIVATE_PROFILE_CONTACT_STRATEGY_CREDENTIAL_SQL_SENTINEL";
        const faults = [];
        const faultBodies = [
          {
            name: "connection_sqlstate",
            body: `raise exception using errcode='08006',message='${sentinel}';`,
            category: "connection_acquisition",
          },
          {
            name: "malformed_projection",
            body: `return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','ready','page',pg_catalog.jsonb_build_object('privateValue','${sentinel}'));`,
            category: "schema_validation",
          },
          {
            name: "timed_out_read",
            body: "perform pg_catalog.pg_sleep(11);",
            category: "timeout",
          },
        ];
        const effectsBefore = await benchmarkFootprint(owner);
        for (const fault of faultBodies) {
          const requestId = randomUUID();
          await page.setExtraHTTPHeaders({
            "x-request-id": requestId,
            "x-correlation-id": requestId,
          });
          try {
            await owner.query(
              original.replace(/\nbegin\n/u, `\nbegin\n  ${fault.body}\n`),
            );
            const start = performance.now();
            await page.goto(url, { waitUntil: "commit" });
            await expect(
              page.getByText(
                englishMessages.Product.Role.sourcing.surface.boundary.title,
                { exact: false },
              ),
            ).toBeVisible({ timeout: 20000 });
            const elapsedMs = performance.now() - start;
            const records = readBenchmarkDiagnostics().filter(
              (row) =>
                row.request_id === requestId &&
                row.outcome === "failure" &&
                row.operation === "load_sourcing_run_results_page",
            );
            expect(records).toHaveLength(1);
            expect(records[0]?.category).toMatch(
              fault.category === "timeout"
                ? /^(statement_timeout|read_timeout)$/u
                : new RegExp(`^${fault.category}$`),
            );
            expect(records[0]?.trace_id).toMatch(/^[0-9a-f]{32}$/u);
            expect(records[0]?.span_id).toMatch(/^[0-9a-f]{16}$/u);
            expect(records[0]?.loader_correlation_id).toMatch(
              /^[0-9a-f-]{36}$/u,
            );
            const browser = await page.content();
            expect(browser.includes(sentinel)).toBe(false);
            expect(browser.includes(records[0]!.loader_correlation_id)).toBe(
              false,
            );
            expect(
              readFileSync(
                "test-results/sourcing-evidence/server.ndjson",
                "utf8",
              ),
            ).not.toContain(sentinel);
            faults.push({
              name: fault.name,
              elapsedMs,
              diagnostic: records[0],
            });
          } finally {
            await owner.query(original);
          }
        }
        await page.setExtraHTTPHeaders({});
        await page.goto(url);
        await assertRendered(page, 79);
        expect(await benchmarkFootprint(owner)).toEqual(effectsBefore);
        evidence.faults = faults;
        evidence.connectionRefused = JSON.parse(
          execFileSync(
            process.execPath,
            [
              "--conditions=react-server",
              "--import",
              "tsx",
              "e2e/sourcing-benchmark-fault-harness.mts",
            ],
            { env: providerFreeTestEnvironment(), encoding: "utf8" },
          ),
        );
        evidence.readEffects = {
          before: effectsBefore,
          after: await benchmarkFootprint(owner),
        };
        // Existing whole-route refresh behavior is measured unchanged, then stopped
        // by the durable terminal transition. Fixture writes are outside read windows.
        const complete = await makeBenchmarkActive(owner, fixture.runId);
        await page.goto(url);
        await assertRendered(page, 79);
        const pollSession = await page.context().newCDPSession(page);
        await pollSession.send("Network.enable", {
          maxTotalBufferSize: 100 * 1024 * 1024,
          maxResourceBufferSize: 20 * 1024 * 1024,
        });
        const pollCapture = beginSourcingNetwork(pollSession);
        await page.bringToFront();
        await expect(
          page.locator('[data-slot="sourcing-run-panel"]'),
        ).toContainText("Evaluating");
        expect(await page.evaluate(() => document.visibilityState)).toBe(
          "visible",
        );
        expect(
          await page.locator('[role="dialog"],[role="alertdialog"]').count(),
        ).toBe(0);
        // A visible server-rendered panel is not proof that the timer hydrated.
        await page
          .getByRole("button", { name: /^Edit Filters/ })
          .first()
          .click({ timeout: 10000 });
        await expect(page.getByRole("dialog")).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(page.getByRole("dialog")).toHaveCount(0);
        const pollingStart = Date.now();
        const pollingBefore = await benchmarkFootprint(owner);
        try {
          await expect
            .poll(
              () =>
                pollCapture
                  .responses()
                  .filter(
                    (response) =>
                      response.completedAt !== null &&
                      !response.failed &&
                      !response.cancelled &&
                      response.status >= 200 &&
                      response.status < 400,
                  ).length,
              { timeout: 30000 },
            )
            .toBeGreaterThanOrEqual(2);
        } catch (error) {
          evidence.pollingIncomplete = {
            pollingStart,
            responses: await pollCapture.stop(),
          };
          await pollSession.detach();
          throw error;
        }
        const unchanged = pollCapture.responses();
        expect(unchanged.length).toBeGreaterThanOrEqual(2);
        const pollingAfter = await benchmarkFootprint(owner);
        expect(pollingAfter).toEqual(pollingBefore);
        const transitionAt = Date.now();
        await complete();
        await expect(resultPanel(page)).toContainText("Completed", {
          timeout: 10000,
        });
        const terminalResponseCount = pollCapture.responses().length;
        await new Promise((resolve) => setTimeout(resolve, 7000));
        expect(pollCapture.responses()).toHaveLength(terminalResponseCount);
        const responses = await pollCapture.stop();
        await pollSession.detach();
        evidence.polling = {
          pollingStart,
          transitionAt,
          endedAt: Date.now(),
          unchanged: responses.filter(
            (response) => response.requestedAt < transitionAt,
          ),
          responses,
          readEffects: { before: pollingBefore, after: pollingAfter },
          fixtureTransitionEffects: {
            before: pollingAfter,
            after: await benchmarkFootprint(owner),
          },
        };
        // Maximum contract cardinalities are a separate stress fixture: one selected
        // Stage-2 snapshot has 50 current/100 past jobs and 50 education entries.
        const selected = (
          await owner.query(
            "select p.id,p.profile_json from app.person_profile_snapshots p join app.sourcing_enrichment_work_items w on w.enriched_profile_snapshot_id=p.id where w.sourcing_run_id=$1::uuid order by w.selection_rank limit 1",
            [fixture.runId],
          )
        ).rows[0];
        const nearBound = benchmarkProfile(2, true, true);
        await owner.query("reset role");
        await owner.query("begin");
        await owner.query("set local session_replication_role=replica");
        await owner.query("set local role provena_migrator");
        await owner.query(
          "update app.person_profile_snapshots set profile_json=$2::jsonb,content_checksum=private.strategy_sha256($2::text) where id=$1::uuid",
          [selected.id, JSON.stringify(nearBound)],
        );
        await owner.query("commit");
        await owner.query("set role provena_migrator");
        const nearWindowStart = Date.now();
        const nearEffectsBefore = await benchmarkFootprint(owner);
        const nearStart = performance.now();
        await page.goto(url);
        await assertRendered(page, 79);
        const nearWindowEnd = Date.now();
        expect(await benchmarkFootprint(owner)).toEqual(nearEffectsBefore);
        evidence.nearBound = {
          readEffects: {
            before: nearEffectsBefore,
            after: await benchmarkFootprint(owner),
          },
          elapsedMs: performance.now() - nearStart,
          profiles: 1,
          profileBytes: Buffer.byteLength(JSON.stringify(nearBound)),
          currentEmployment: 50,
          pastEmployment: 100,
          education: 50,
        };
        // Historical selection remains bound when a new real Run is admitted.
        const feedback = englishMessages.Product.Role.sourcing.feedbackReview;
        await expect(
          page.getByRole("button", { name: feedback.request, exact: true }),
        ).toBeVisible();
        await page
          .getByRole("button", { name: feedback.request, exact: true })
          .click();
        await expect
          .poll(
            async () =>
              (await readStrategyFeedbackReviewFixtureEvidence(fixture.roleId))
                ?.status,
          )
          .toMatch(/^(generating|pending)$/);
        const pendingReview = await readStrategyFeedbackReviewFixtureEvidence(
          fixture.roleId,
        );
        if (pendingReview === null)
          throw new Error("Benchmark feedback fixture unavailable.");
        if (pendingReview.status === "generating") {
          if (pendingReview.outboxEventId === null)
            throw new Error("Benchmark feedback job unavailable.");
          await settleSyntheticStrategyFeedbackReview({
            correlationId: pendingReview.correlationId,
            outboxEventId: pendingReview.outboxEventId,
            reviewId: pendingReview.reviewId,
            scenario: "no_change",
          });
        }
        await page.reload();
        await page
          .getByRole("button", { name: feedback.acceptOpen, exact: true })
          .click();
        const confirmation = page.getByRole("dialog", {
          name: feedback.acceptTitle,
        });
        await confirmation
          .getByLabel(feedback.reasonLabel)
          .fill("Synthetic benchmark historical-selection feedback review.");
        await confirmation
          .getByRole("button", { name: feedback.accept, exact: true })
          .click();
        await expect
          .poll(() => readStrategyFeedbackReviewFixtureEvidence(fixture.roleId))
          .toMatchObject({ status: "accepted" });
        const newer = await createSyntheticPendingSourcingRun(
          syntheticSession.ids,
          fixture.roleId,
          pendingReview.reviewId,
          500,
        );
        await page.goto(url);
        await assertRendered(page, 79);
        evidence.historical = {
          selectedRunId: fixture.runId,
          latestRunId: newer.runId,
          selectedRunNumber: 1,
          latestRunNumber: newer.runNumber,
        };
        const sorts = [];
        for (const sort of ["fit", "receptivity", "quadrant"])
          for (const pageNumber of [1, 2]) {
            const projection = await benchmarkProjection(
              owner,
              syntheticSession.ids,
              fixture,
              pageNumber,
              sort,
            );
            sorts.push({ sort, page: pageNumber, rows: projection.rows });
          }
        evidence.sorts = sorts;
        await completeSyntheticSourcingRun(fixture.roleId, newer.runId);
        await makeBenchmarkPartialWithConflict(owner, fixture.runId);
        const partial = await benchmarkProjection(
          owner,
          syntheticSession.ids,
          { ...fixture, size: 80 },
          2,
          "fit",
        );
        await page.goto(`${url}&resultsPage=2`);
        await expect(resultPanel(page)).toContainText("Partially completed");
        await expect(resultPanel(page)).toContainText("Identity conflict");
        await expect(resultPanel(page)).toContainText(
          englishMessages.Product.Role.sourcing.surface.exclusions
            .existing_candidacy,
        );
        evidence.partial = {
          candidateRows: 79,
          identityConflicts: 1,
          duplicateExclusions: 1,
          page: partial.page,
        };
        await page.goto("about:blank");
        const stressIdleStart = Date.now();
        await new Promise((resolve) => setTimeout(resolve, 30000));
        evidence.stressMemory = summarizeBenchmarkMemory([
          {
            name: "near-bound-read",
            start: nearWindowStart,
            end: nearWindowEnd,
          },
          {
            name: "stress-post-idle-30s",
            start: stressIdleStart,
            end: Date.now(),
          },
        ]);
      },
      { scoring: true },
    );
  } finally {
    await owner.end();
    writeFileSync(
      "test-results/sourcing-evidence/reliability.json",
      JSON.stringify(evidence, null, 2),
    );
  }
});

test("sourcing results SQL comparison", async ({ page, syntheticSession }) => {
  test.setTimeout(1800000);
  const sourceFiles = execFileSync(
    "git",
    ["ls-files", "--others", "--exclude-standard"],
    { encoding: "utf8" },
  ).trim();
  if (sourceFiles !== "" || execFileSync("git", ["diff", "HEAD"]).length !== 0)
    throw new Error(
      "Commit the comparison source before recording measurements.",
    );
  const owner = new Client({
    connectionString: resolveLocalDatabaseConnectionUrl(),
  });
  await owner.connect();
  const cells: object[] = [];
  const identity = { ...benchmarkBuildIdentity(), seed: sourcingBenchmarkSeed };
  let completed = false;
  const retain = () =>
    writeFileSync(
      "test-results/sourcing-evidence/results-comparison.json",
      JSON.stringify({ ...identity, completed, cells }, null, 2),
    );
  try {
    for (const size of [79, 100, 300, 500]) {
      await withSourcingRunCapabilityFixture(
        async () => {
          const fixture = await seedSourcingBenchmark(
            page,
            syntheticSession.ids,
            size,
          );
          const before = await benchmarkFootprint(owner);
          const comparison: unknown = JSON.parse(
            execFileSync(
              process.execPath,
              [
                "--conditions=react-server",
                "--import",
                "tsx",
                "../../scripts/performance/compare-sourcing-results.mts",
                syntheticSession.ids.memberId,
                syntheticSession.ids.authUserId,
                fixture.roleId,
                fixture.runId,
                String(size),
              ],
              {
                env: providerFreeTestEnvironment(),
                encoding: "utf8",
                maxBuffer: 8 * 1024 * 1024,
              },
            ),
          );
          const plans = await benchmarkNestedPlans(
            owner,
            syntheticSession.ids,
            fixture,
          );
          const oraclePlans = await benchmarkNestedPlans(
            owner,
            syntheticSession.ids,
            fixture,
            "oracle",
          );
          const after = await benchmarkFootprint(owner);
          expect(after).toEqual(before);
          await page.goto(
            `/roles/${fixture.roleId}/sourcing?runId=${fixture.runId}`,
          );
          await assertRendered(page, size);
          cells.push({
            size,
            fixtureChecksum: fixture.fixtureChecksum,
            profileBytes: fixture.profileBytes,
            enriched: fixture.enriched,
            comparison,
            plans,
            oraclePlans,
            readEffects: { before, after },
          });
          retain();
          console.log(`Completed Results comparison: ${size} rows.`);
        },
        { scoring: true },
      );
    }
    completed = true;
  } finally {
    retain();
    await owner.end();
  }
});
