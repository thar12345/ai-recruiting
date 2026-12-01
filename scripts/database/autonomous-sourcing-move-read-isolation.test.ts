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
const queueFile = "20261130123050_autonomous_sourcing_role_review_queue.sql";

test("only this migration's doors, helpers and the two replaced spend helpers, the one-click decide door and the role review queue door name the table of reads", async () => {
  const named = new Map<string, string[]>();
  for (const name of (await readdir(migrationsUrl))
    .filter((file) => file.endsWith(".sql"))
    .sort()) {
    const sql = await readFile(new URL(name, migrationsUrl), "utf8");
    for (const [fn, body] of functionsOf(sql)) {
      if (body.includes("autonomous_sourcing_move_reads")) {
        named.set(name, [...(named.get(name) ?? []), fn]);
      }
    }
  }
  assert.deepEqual([...named.keys()], [moveFile, reviewFile, queueFile]);
  // PRO-796. A Member's decision stores the read the card showed, and only the decide door checks
  // that the read settled for the judgement it names.
  assert.deepEqual(named.get(reviewFile), [
    "decide_autonomous_sourcing_result",
  ]);
  // PRO-795. The Client Placement Lead's queue orders each verdict group by the score and names the
  // read a decision must post back. Only its door does; its helpers do not read the table.
  assert.deepEqual(named.get(queueFile), [
    "load_autonomous_sourcing_role_review_queue",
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

test("the role review queue migration grants its one door to the web login and no helper to anyone", async () => {
  const sql = await readFile(new URL(queueFile, migrationsUrl), "utf8");
  const grants = Array.from(
    sql.matchAll(/grant execute on function([\s\S]*?)\nto (provena_[a-z]+);/gu),
  ).map((match) => ({ names: match[1]!, role: match[2]! }));
  assert.equal(grants.length, 1);
  assert.equal(grants[0]!.role, "provena_web");
  assert.match(
    grants[0]!.names,
    /^\s*private\.load_autonomous_sourcing_role_review_queue\([^)]*\)\s*$/u,
  );
  assert.doesNotMatch(sql, /grant [^;]*(entries|employer_excluded)/u);
  // The door reads the willingness read through the willingness read's own web door and never
  // writes: no statement of the migration outside its objects inserts, updates or deletes a row of
  // the table of reads.
  assert.doesNotMatch(
    sql,
    /(insert into|update|delete from)\s+app\.autonomous_sourcing_move_reads/u,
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

/**
 * PRO-797. The persona lessons add doors the learning agent, the fit judge and the persona writer read
 * through. None of them may read the market, a willingness read or the table of reads, and the only
 * fit door among them gives the judge examples that carry no such field.
 */
test("no persona lesson door or helper reads the market or the willingness reads", async () => {
  const names = (await readdir(migrationsUrl)).filter((file) =>
    file.endsWith("_autonomous_sourcing_persona_lessons.sql"),
  );
  assert.equal(names.length, 1);
  const sql = await readFile(new URL(names[0]!, migrationsUrl), "utf8");
  const functions = functionsOf(sql);
  for (const door of [
    "begin_autonomous_sourcing_learning_attempt_v4",
    "complete_autonomous_sourcing_learning_run_v2",
    "load_autonomous_sourcing_fit_judge_examples",
    "load_autonomous_sourcing_persona_run_lesson_personas",
    "autonomous_sourcing_learning_run_decision_facts",
    "autonomous_sourcing_learning_run_personas",
    "autonomous_sourcing_learning_example_picks",
    "autonomous_sourcing_usable_example_decisions",
    "autonomous_sourcing_fit_judge_example_rows",
  ]) {
    const body = functions.get(door);
    assert.ok(body, `${door} is created`);
    assert.doesNotMatch(
      body,
      /market_|move_read|openness|headcount|willingness/u,
      `${door} reads neither the market nor a willingness read`,
    );
  }
  assert.doesNotMatch(
    sql.replace(/^--.*$/gmu, ""),
    /autonomous_sourcing_move_reads/u,
    "no statement of the migration names the table of reads",
  );
  // The examples the judge reads carry the decision and its reasons, never the Member's note.
  assert.doesNotMatch(
    functions.get("autonomous_sourcing_fit_judge_example_rows")!,
    /\bnote\b/u,
  );
});

test("no outbox event names a willingness field", async () => {
  const events = await readFile(
    new URL("packages/contracts/src/outbox-events.ts", root),
    "utf8",
  );
  assert.doesNotMatch(events, /move[-_ ]?read|moveRead|willingness/iu);
});

/**
 * The code that must not name the willingness read or the queue that carries it: the web app, the
 * agent tools, the outreach and campaign copy domain code, and every application and database module
 * of an outreach, sending, submission, Slack, campaign, triage, LinkedIn, agent or client surface
 * outside the autonomous sourcing folders.
 */
async function guardedSourceFiles(): Promise<readonly string[]> {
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
  return files;
}

test("no client, outreach, submission, Slack or agent code names the willingness read", async () => {
  const symbol =
    /AutonomousSourcingMove|autonomousSourcingMove|MoveRead(?!Enabled)|moveRead(?!Enabled)|move-read|move_read(?!_enabled)|MoveSignal/u;
  const base = path.join(root.pathname);
  for (const file of await guardedSourceFiles()) {
    const text = await readFile(file, "utf8");
    assert.doesNotMatch(
      text,
      symbol,
      `${path.relative(base, file)} must not name the willingness read: it is for the Client Placement Lead only`,
    );
  }
});

/**
 * PRO-795. The review queue carries the willingness score on every card, so the same code must not
 * name the queue read either. A web file that draws the queue for the Client Placement Lead is
 * named here when it exists; none does yet.
 */
const webFilesThatReadTheQueue: readonly string[] = [];

test("no client, outreach, submission, Slack, agent or other web code reads the role review queue", async () => {
  const symbol =
    /AutonomousSourcingRoleReview|loadAutonomousSourcingRoleReviewQueue|createAutonomousSourcingRoleReviewQueueRepository|role-review-queue|role_review_queue/u;
  const base = path.join(root.pathname);
  for (const file of await guardedSourceFiles()) {
    const relative = path.relative(base, file);
    if (webFilesThatReadTheQueue.includes(relative)) continue;
    const text = await readFile(file, "utf8");
    assert.doesNotMatch(
      text,
      symbol,
      `${relative} must not read the role review queue: it carries the willingness score and is for the Client Placement Lead only`,
    );
  }
});
