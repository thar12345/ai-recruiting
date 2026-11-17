import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

import type { MemberBootstrapConfig } from "../members/bootstrap.js";
import {
  findRowCountDrops,
  parseRowCountsFile,
  parseSourcingRowCountsArguments,
  readSourcingRowCounts,
  reportedTables,
  runSourcingRowCountsCli,
  serializeRowCounts,
  sourcingRowCountsClientConfig,
  strictTables,
} from "./sourcing-row-counts.js";

const localUrl =
  "postgresql://postgres:postgres@127.0.0.1:54322/postgres?sslmode=disable";
const hostedUrl =
  "postgresql://postgres.abcdefghijklmnopqrst:owner-secret@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require";
const config: MemberBootstrapConfig = {
  directUrl: localUrl,
  environment: "local",
};
const allTables = [...strictTables, ...reportedTables];

function counts(total = 5): Record<string, number> {
  return Object.fromEntries(allTables.map((table) => [table, total]));
}

test("names the old chat, runs, decisions, candidates, messages, lineage, chat and audit tables", () => {
  for (const table of [
    "strategies",
    "strategy_versions",
    "sourcing_chat_turns",
    "sourcing_runs",
    "sourcing_run_results",
    "imports",
    "review_actions",
    "review_bulk_operations",
    "candidacies",
    "messages",
    "replies",
    "sourcing_label_samples",
    "agent_conversations",
    "agent_sourcing_briefs",
    "agent_tool_calls",
    "agent_proposed_actions",
    "agent_job_watches",
    "audit_events",
  ])
    assert.ok(strictTables.includes(table), table);
  for (const table of ["conversations", "feedback_events", "ai_runs"])
    assert.ok(reportedTables.includes(table), table);
  assert.equal(new Set(allTables).size, allTables.length);
  assert.equal(
    strictTables.includes("chat_pilot_members" as never),
    false,
    "a withdrawal deletes a pilot row on purpose",
  );
});

test("lists the same strict tables as the pgTAP row-count proof", () => {
  const suite = readFileSync(
    fileURLToPath(
      new URL(
        "../../supabase/tests/298_chat_rollout.test.sql",
        import.meta.url,
      ),
    ),
    "utf8",
  );
  const block = suite.slice(
    suite.indexOf("create function pg_temp.strict_tables()"),
    suite.indexOf("create function pg_temp.count_rows"),
  );
  const names = [...block.matchAll(/'([a-z_]+)'/gu)].map((match) => match[1]);
  assert.deepEqual([...names].sort(), [...strictTables].sort());
});

test("accepts an explicit environment with an optional write or compare file", () => {
  assert.deepEqual(
    parseSourcingRowCountsArguments(["--environment", "production"]),
    { compare: undefined, environment: "production", write: undefined },
  );
  assert.deepEqual(
    parseSourcingRowCountsArguments([
      "--",
      "--environment",
      "staging",
      "--write",
      "before.json",
    ]),
    { compare: undefined, environment: "staging", write: "before.json" },
  );
  assert.deepEqual(
    parseSourcingRowCountsArguments([
      "--compare",
      "before.json",
      "--environment",
      "local",
    ]),
    { compare: "before.json", environment: "local", write: undefined },
  );
  for (const invalid of [
    [],
    ["--write", "a.json"],
    ["--environment", "preview"],
    ["--environment", "local", "--environment", "staging"],
    ["--environment", "local", "--write"],
    ["--environment", "local", "--write", "--compare"],
    ["--environment", "local", "--force", "x"],
    ["--environment", "local", "extra"],
  ])
    assert.equal(parseSourcingRowCountsArguments(invalid), undefined);
});

test("uses the reviewed TLS projection only for hosted connections", () => {
  const hosted = sourcingRowCountsClientConfig(hostedUrl);
  assert.equal(hosted.application_name, "provena_sourcing_row_counts");
  assert.equal(typeof hosted.ssl, "object");
  assert.equal(sourcingRowCountsClientConfig(localUrl).ssl, undefined);
});

test("counts every table in one read-only transaction without a parameter", async () => {
  const statements: string[] = [];
  const result = await readSourcingRowCounts(config, (connectionString) => {
    assert.equal(connectionString, localUrl);
    return {
      connect: async () => undefined,
      end: async () => undefined,
      query: async (statement) => {
        statements.push(statement);
        return statement.startsWith("select")
          ? {
              rows: allTables.map((table, index) => ({
                row_count: String(index),
                table_name: table,
              })),
            }
          : { rows: [] };
      },
    };
  });
  assert.equal(Object.keys(result).length, allTables.length);
  assert.equal(result[allTables[3] as string], 3);
  assert.deepEqual(statements.slice(0, 5), [
    "begin read only",
    "set local role provena_migrator",
    "set local search_path = ''",
    "set local lock_timeout = '2s'",
    "set local statement_timeout = '110s'",
  ]);
  assert.equal(statements.at(-1), "rollback");
  const counting = statements[5] ?? "";
  assert.equal(counting.split("union all").length, allTables.length);
  assert.ok(counting.includes("from app.strategies"));
  assert.ok(!/\b(insert|update|delete|drop|alter|truncate)\b/iu.test(counting));
});

test("refuses an unreadable count and rolls back", async () => {
  const good = allTables.map((table) => ({
    row_count: "1",
    table_name: table,
  }));
  for (const rows of [
    good.slice(1),
    [...good, { row_count: "1", table_name: "strategies" }],
    [{ row_count: "-1", table_name: "strategies" }, ...good.slice(1)],
    [{ row_count: 1, table_name: "strategies" }, ...good.slice(1)],
    [{ row_count: "01", table_name: "strategies" }, ...good.slice(1)],
    [{ row_count: "1", table_name: "members" }, ...good.slice(1)],
  ]) {
    const queries: string[] = [];
    await assert.rejects(
      readSourcingRowCounts(config, () => ({
        connect: async () => undefined,
        end: async () => undefined,
        query: async (statement) => {
          queries.push(statement);
          return statement.startsWith("select") ? { rows } : { rows: [] };
        },
      })),
    );
    assert.equal(queries.at(-1), "rollback");
  }
});

test("finds a strict table that lost rows and ignores a reported one", () => {
  const before = counts(5);
  const after = {
    ...counts(5),
    conversations: 0,
    chat_pilot_members: 0,
    strategies: 4,
    audit_events: 9,
  };
  assert.deepEqual(findRowCountDrops(before, after), [
    { after: 4, before: 5, table: "strategies" },
  ]);
  assert.deepEqual(findRowCountDrops(before, counts(5)), []);
  assert.deepEqual(findRowCountDrops(before, counts(6)), []);
  assert.throws(() => findRowCountDrops(before, {}));
});

test("round-trips a counts file and refuses a malformed or foreign one", () => {
  const text = serializeRowCounts("staging", counts(2));
  assert.equal(parseRowCountsFile(text, "staging").strategies, 2);
  assert.throws(() => parseRowCountsFile(text, "production"));
  const parsed = JSON.parse(text) as Record<string, unknown>;
  for (const broken of [
    "not json",
    "[]",
    JSON.stringify({ ...parsed, formatVersion: 2 }),
    JSON.stringify({ ...parsed, extra: 1 }),
    JSON.stringify({ ...parsed, counts: { ...counts(2), strategies: -1 } }),
    JSON.stringify({ ...parsed, counts: { ...counts(2), strategies: "2" } }),
    JSON.stringify({
      ...parsed,
      counts: Object.fromEntries(
        Object.entries(counts(2)).filter(([table]) => table !== "strategies"),
      ),
    }),
  ])
    assert.throws(() => parseRowCountsFile(broken, "staging"));
});

function harness(read: Record<string, number>, files: Record<string, string>) {
  const output = { stderr: [] as string[], stdout: [] as string[] };
  const written: Record<string, string> = {};
  const dependencies = {
    loadConfig: () => config,
    readCounts: async () => read,
    readFile: async (path: string) => {
      const content = files[path];
      if (content === undefined) throw new Error("missing");
      return content;
    },
    stderr: (message: string) => output.stderr.push(message),
    stdout: (message: string) => output.stdout.push(message),
    writeFile: async (path: string, content: string) => {
      written[path] = content;
    },
  };
  return { dependencies, output, written };
}

test("prints table=<name> rows=<n> lines and writes the file, nothing else", async () => {
  const { dependencies, output, written } = harness(counts(3), {});
  assert.equal(
    await runSourcingRowCountsCli(
      ["--environment", "local", "--write", "before.json"],
      dependencies,
    ),
    0,
  );
  assert.equal(output.stdout.length, allTables.length);
  assert.ok(
    output.stdout.every((line) => /^table=[a-z_]+ rows=\d+$/u.test(line)),
  );
  assert.equal(output.stderr.length, 0);
  assert.equal(
    parseRowCountsFile(written["before.json"] ?? "", "local").strategies,
    3,
  );
});

test("compare exits 1 and names only the table, not any content", async () => {
  const before = serializeRowCounts("local", counts(5));
  const worse = { ...counts(5), review_actions: 1 };
  const failed = harness(worse, { "before.json": before });
  assert.equal(
    await runSourcingRowCountsCli(
      ["--environment", "local", "--compare", "before.json"],
      failed.dependencies,
    ),
    1,
  );
  assert.deepEqual(failed.output.stderr, [
    "drop table=review_actions before=5 after=1",
  ]);

  const equal = harness(counts(5), { "before.json": before });
  assert.equal(
    await runSourcingRowCountsCli(
      ["--environment", "local", "--compare", "before.json"],
      equal.dependencies,
    ),
    0,
  );
  assert.match(
    equal.output.stdout.at(-1) ?? "",
    /^No strict table has fewer rows/u,
  );
});

test("maps every failure to fixed output without the cause", async () => {
  for (const [arguments_, files] of [
    [["--environment", "local", "--compare", "absent.json"], {}],
    [
      ["--environment", "local", "--compare", "bad.json"],
      { "bad.json": "owner-secret" },
    ],
  ] as const) {
    const { dependencies, output } = harness(counts(1), files);
    assert.equal(await runSourcingRowCountsCli(arguments_, dependencies), 1);
    assert.deepEqual(output.stderr, ["Sourcing row counts failed."]);
    assert.equal(output.stdout.length, 0);
  }
  const usage = harness(counts(1), {});
  assert.equal(await runSourcingRowCountsCli([], usage.dependencies), 2);
  assert.match(usage.output.stderr[0] ?? "", /^Usage:/u);
});
