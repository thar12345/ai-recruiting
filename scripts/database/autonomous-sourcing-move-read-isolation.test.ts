import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

/**
 * PRO-793. The willingness read is for the Client Placement Lead alone and is separate from the fit
 * judge: no client, outreach, submission or Slack path reads it, no fit door reads the market or the
 * reads, and no outbox event carries one of its fields. Nothing here can be proven by a type, so this
 * test reads every checked migration and the source files that must not name it.
 */

const root = new URL("../../", import.meta.url);
const migrationsUrl = new URL("supabase/migrations/", root);

async function walk(directory: string): Promise<readonly string[]> {
  const found: string[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "generated") continue;
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) found.push(...(await walk(full)));
    // A test names every method of the database it mocks; only code that ships can read a score.
    else if (/\.(ts|tsx)$/u.test(entry.name) && !/\.test\./u.test(entry.name))
      found.push(full);
  }
  return found;
}

function functionsOf(sql: string): ReadonlyMap<string, string> {
  const found = new Map<string, string>();
  for (const match of sql.matchAll(
    /create (?:or replace )?function (?:private|app)\.([a-z0-9_]+)\(/gu,
  )) {
    const end = sql.indexOf(
      "$function$;",
      sql.indexOf("as $function$", match.index),
    );
    found.set(match[1]!, sql.slice(match.index, end));
  }
  return found;
}

const moveFile = "20261130055611_autonomous_sourcing_move_read.sql";
const reviewFile = "20261130074140_autonomous_sourcing_one_click_review.sql";

test("only this migration's doors, helpers and the two replaced spend helpers, and the one-click decide door, name the table of reads", async () => {
  const named = new Map<string, string[]>();
  for (const name of (await readdir(migrationsUrl)).filter((file) =>
    file.endsWith(".sql"),
  )) {
    const sql = await readFile(new URL(name, migrationsUrl), "utf8");
    for (const [fn, body] of functionsOf(sql)) {
      if (body.includes("autonomous_sourcing_move_reads")) {
        named.set(name, [...(named.get(name) ?? []), fn]);
      }
    }
  }
  assert.deepEqual([...named.keys()], [moveFile, reviewFile]);
  // PRO-796. A Member's decision stores the read the card showed, and only the decide door checks
  // that the read settled for the judgement it names.
  assert.deepEqual(named.get(reviewFile), [
    "decide_autonomous_sourcing_result",
  ]);
  assert.deepEqual(named.get(moveFile)!.sort(), [
    "autonomous_sourcing_cycle_spend",
    "autonomous_sourcing_role_inflight_micro_usd",
    "begin_autonomous_sourcing_move_read",
    "close_autonomous_sourcing_move_read_stage",
    "finish_autonomous_sourcing_move_reads",
    "guard_autonomous_sourcing_judgement_after_move_read",
    "load_autonomous_sourcing_move_read_stage",
    "load_autonomous_sourcing_move_reads",
    "redact_expired_autonomous_reject_profiles_v3",
    "settle_autonomous_sourcing_move_read",
  ]);
});

test("the only door a web login can call is the Member read", async () => {
  const sql = await readFile(new URL(moveFile, migrationsUrl), "utf8");
  const grants = Array.from(
    sql.matchAll(/grant execute on function([\s\S]*?)\nto (provena_[a-z]+);/gu),
  ).map((match) => ({ names: match[1]!, role: match[2]! }));
  const web = grants.filter((grant) => grant.role === "provena_web");
  assert.equal(web.length, 1);
  assert.match(web[0]!.names, /load_autonomous_sourcing_move_reads\(/u);
  assert.doesNotMatch(web[0]!.names, /begin_|settle_|close_|redact_|signals/u);
  assert.ok(
    grants.some(
      (grant) =>
        grant.role === "provena_worker" &&
        grant.names.includes("begin_autonomous_sourcing_move_read("),
    ),
  );
});

test("no fit door reads the market or the willingness reads", async () => {
  const names = (await readdir(migrationsUrl)).filter((file) =>
    file.endsWith("_autonomous_sourcing_fit_judge.sql"),
  );
  assert.equal(names.length, 1);
  const sql = await readFile(new URL(names[0]!, migrationsUrl), "utf8");
  const fitDoors = [
    "pin_autonomous_sourcing_fit_judge_prompt",
    "load_autonomous_sourcing_fit_judge_stage",
    "plan_autonomous_sourcing_fit_judgements",
    "begin_autonomous_sourcing_fit_judgement",
    "settle_autonomous_sourcing_fit_judgement",
    "close_autonomous_sourcing_fit_judge_stage",
  ];
  const functions = functionsOf(sql);
  for (const door of fitDoors) {
    const body = functions.get(door);
    assert.ok(body, `${door} is created`);
    assert.doesNotMatch(
      body,
      /market_|move_read|openness|headcount|willingness/u,
      `${door} reads neither the market nor a willingness read`,
    );
  }
});

test("no outbox event names a willingness field", async () => {
  const events = await readFile(
    new URL("packages/contracts/src/outbox-events.ts", root),
    "utf8",
  );
  assert.doesNotMatch(events, /move[-_ ]?read|moveRead|willingness/iu);
});

test("no client, outreach, submission, Slack or agent code names the willingness read", async () => {
  const symbol =
    /AutonomousSourcingMove|autonomousSourcingMove|MoveRead(?!Enabled)|moveRead(?!Enabled)|move-read|move_read(?!_enabled)|MoveSignal/u;
  const base = path.join(root.pathname);
  const directories = [
    "apps/web/src",
    "packages/agent-tools/src",
    "packages/domain/src/outreach",
    "packages/domain/src/campaign-copy",
  ];
  const files = (
    await Promise.all(
      directories.map(async (directory) => {
        try {
          return await walk(path.join(base, directory));
        } catch {
          return [];
        }
      }),
    )
  ).flat();
  for (const area of ["packages/application/src", "packages/database/src"]) {
    for (const file of await walk(path.join(base, area))) {
      if (
        /(outreach|sending|submission|slack|campaign|triage|linkedin|agent|client-|-client)/iu.test(
          path.relative(path.join(base, area), file),
        ) &&
        !file.includes(`${path.sep}autonomous-sourcing${path.sep}`)
      ) {
        files.push(file);
      }
    }
  }
  assert.ok(files.length > 50, "the scan covers the web and the outreach code");
  for (const file of files) {
    const text = await readFile(file, "utf8");
    assert.doesNotMatch(
      text,
      symbol,
      `${path.relative(base, file)} must not name the willingness read: it is for the Client Placement Lead only`,
    );
  }
});
