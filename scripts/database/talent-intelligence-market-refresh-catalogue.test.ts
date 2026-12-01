import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import {
  marketRefreshRequestedEnvelopeSchema,
  marketRefreshRequestedEventName,
  outboxEventRegistry,
} from "@provena/contracts";
import {
  marketRefreshActiveOutcomes,
  marketRefreshChangeListLimit,
  marketRefreshChangesLoadOutcomes,
  marketRefreshClaimOutcomes,
  marketRefreshDeadLetterOutcomes,
  marketRefreshDecisions,
  marketRefreshEstimateOutcomes,
  marketRefreshFailureCodes,
  marketRefreshLinkKinds,
  marketRefreshManualDeadlineMinutes,
  marketRefreshNewsOutcomes,
  marketRefreshNewsQueueOutcomes,
  marketRefreshOpenOutcomes,
  marketRefreshProgressOutcomes,
  marketRefreshRequestOutcomes,
  marketRefreshRunSettleOutcomes,
  marketRefreshRunsLoadOutcomes,
  marketRefreshRunsPageMaximum,
  marketRefreshScheduledGraceMinutes,
  marketRefreshScheduledOpenUtcMinute,
  marketRefreshSnapshotQueueOutcomes,
  marketRefreshStatuses,
  marketRefreshTriggers,
} from "@provena/domain";

/**
 * PRO-753. The market refresh vocabulary is written in the domain package and as literals in the
 * talent intelligence market refresh runs migration: the triggers, statuses, failure codes, news
 * outcomes and link kinds of its tables, the order its decision is made in, what every door answers,
 * and the limits it holds. The queue door's job is the daily door's job. Nothing generates one from
 * the other, so this test reads the migrations and fails when a literal differs from the domain
 * value, and it pins the lock order the doors are written in.
 */

const migrationsUrl = new URL("../../supabase/migrations/", import.meta.url);

async function migrationEndingWith(suffix: string): Promise<string> {
  const name = (await readdir(migrationsUrl))
    .filter((entry) => entry.endsWith(suffix))
    .sort()
    .at(-1);
  assert.ok(name, `${suffix} exists`);
  return readFile(new URL(name, migrationsUrl), "utf8");
}

const refreshMigration = () =>
  migrationEndingWith("_talent_intelligence_market_refresh_runs.sql");
const snapshotsMigration = () =>
  migrationEndingWith("_market_company_snapshots.sql");

/** The body of one function the migration creates, up to its closing `$function$`. */
function functionBody(sql: string, name: string): string {
  const start = sql.search(
    new RegExp(`create (?:or replace )?function private\\.${name}\\(`, "u"),
  );
  assert.notEqual(start, -1, `${name} is created`);
  const end = sql.indexOf("$function$;", sql.indexOf("$function$", start) + 1);
  assert.notEqual(end, -1, `${name} ends`);
  return sql.slice(start, end);
}

/** The text of one `create table`, up to the `);` that closes it. */
function tableBody(sql: string, name: string): string {
  const start = sql.indexOf(`create table app.${name} (`);
  assert.notEqual(start, -1, `${name} is created`);
  return sql.slice(start, sql.indexOf("\n);", start));
}

/** The words of the first `in ('a', 'b')` list after an anchor. */
function wordsAfter(text: string, anchor: string): string[] {
  const at = text.indexOf(anchor);
  assert.notEqual(at, -1, `${anchor} is present`);
  const open = text.indexOf("(", text.indexOf(" in ", at));
  const list = text.slice(open + 1, text.indexOf(")", open));
  return Array.from(list.matchAll(/'([a-z_]+)'/gu), (match) => match[1]!);
}

/** The words of the `Closed outcomes: ...` sentence of a function's comment. */
function closedOutcomes(sql: string, signature: string): string[] {
  const comment = sql.slice(sql.indexOf(`comment on function ${signature}`));
  const start = comment.indexOf("Closed outcomes: ") + 17;
  return comment.slice(start, comment.indexOf(".", start)).split(", ");
}

/** The outcomes a door answers as literals: every `return query select 'x'::text`. */
function returnedWords(body: string): string[] {
  return Array.from(
    body.matchAll(/return query select '([a-z_]+)'::text/gu),
    (match) => match[1]!,
  );
}

const sorted = (values: Iterable<string>) => [...values].sort();
const unique = (values: Iterable<string>) => sorted(new Set(values));

test("a run is scheduled or manual, in one of the domain's statuses, and fails for one of its codes", async () => {
  const requests = tableBody(
    await refreshMigration(),
    "market_refresh_requests",
  );
  assert.deepEqual(
    wordsAfter(requests, "market_refresh_requests_trigger_check"),
    [...marketRefreshTriggers],
  );
  assert.deepEqual(
    wordsAfter(requests, "market_refresh_requests_status_check"),
    [...marketRefreshStatuses],
  );
  assert.deepEqual(
    wordsAfter(requests, "(result_code is null or result_code in"),
    [...marketRefreshFailureCodes],
  );
  assert.deepEqual(wordsAfter(requests, "market_refresh_requests_news_check"), [
    ...marketRefreshNewsOutcomes,
  ]);
  assert.deepEqual(
    wordsAfter(
      tableBody(await refreshMigration(), "market_refresh_request_jobs"),
      "market_refresh_request_jobs_kind_check",
    ),
    [...marketRefreshLinkKinds],
  );
});

test("the decision is made in the domain's order of refusals", async () => {
  const body = functionBody(
    await refreshMigration(),
    "market_refresh_request_decision",
  );
  const words = Array.from(
    body.matchAll(/then '([a-z_]+)'/gu),
    (match) => match[1]!,
  );
  assert.deepEqual(words, [
    "already_running",
    "scheduled_run_pending",
    "rate_limited",
    "nothing_to_refresh",
    "cap_too_low",
  ]);
  assert.deepEqual(
    unique([
      ...words,
      ...Array.from(body.matchAll(/else '([a-z_]+)'/gu), (m) => m[1]!),
    ]),
    sorted(marketRefreshDecisions),
  );
  assert.match(body, /when p_scheduled_run_pending then/u);
  assert.match(body, /p_manual_runs_today >= p_manual_daily_limit/u);
  assert.match(body, /p_remaining_micro_usd < p_estimated_micro_usd/u);
});

test("every door closes with exactly the domain's outcomes", async () => {
  const sql = await refreshMigration();
  const doors: readonly (readonly [
    name: string,
    signature: string,
    outcomes: readonly string[],
  ])[] = [
    [
      "estimate_market_refresh",
      "private.estimate_market_refresh(uuid, uuid)",
      marketRefreshEstimateOutcomes,
    ],
    [
      "request_market_refresh",
      "private.request_market_refresh(uuid, uuid, uuid, uuid)",
      marketRefreshRequestOutcomes,
    ],
    [
      "load_market_refresh_runs",
      "private.load_market_refresh_runs(uuid, uuid, uuid, integer)",
      marketRefreshRunsLoadOutcomes,
    ],
    [
      "load_market_refresh_changes",
      "private.load_market_refresh_changes(uuid, uuid, uuid)",
      marketRefreshChangesLoadOutcomes,
    ],
    [
      "open_scheduled_market_refresh",
      "private.open_scheduled_market_refresh(uuid)",
      marketRefreshOpenOutcomes,
    ],
    [
      "load_active_market_refresh",
      "private.load_active_market_refresh()",
      marketRefreshActiveOutcomes,
    ],
    [
      "claim_market_refresh_request",
      "private.claim_market_refresh_request(uuid)",
      marketRefreshClaimOutcomes,
    ],
    [
      "queue_market_refresh_snapshots",
      "private.queue_market_refresh_snapshots(uuid, integer)",
      marketRefreshSnapshotQueueOutcomes,
    ],
    [
      "queue_market_refresh_news",
      "private.queue_market_refresh_news(uuid, uuid, boolean)",
      marketRefreshNewsQueueOutcomes,
    ],
    [
      "read_market_refresh_request_progress",
      "private.read_market_refresh_request_progress(uuid)",
      marketRefreshProgressOutcomes,
    ],
    [
      "settle_market_refresh_request",
      "private.settle_market_refresh_request(uuid, text)",
      marketRefreshRunSettleOutcomes,
    ],
    [
      "dead_letter_market_refresh_request",
      "private.dead_letter_market_refresh_request(uuid)",
      marketRefreshDeadLetterOutcomes,
    ],
  ];
  for (const [name, signature, outcomes] of doors) {
    assert.deepEqual(closedOutcomes(sql, signature), [...outcomes], name);
    const returned = returnedWords(functionBody(sql, name));
    for (const word of returned) {
      assert.ok(
        (outcomes as readonly string[]).includes(word),
        `${name} answers ${word}, which is not one of its outcomes`,
      );
    }
  }
  // A door that answers a decision or an outcome it was handed names the rest by their own rule.
  const request = functionBody(sql, "request_market_refresh");
  assert.deepEqual(
    unique(returnedWords(request)),
    sorted(["actor_forbidden", "invalid_request", "queued"]),
  );
  assert.ok(request.includes("return query select estimate.decision,"));
  assert.deepEqual(
    sorted(
      marketRefreshRequestOutcomes.filter(
        (outcome) =>
          !["actor_forbidden", "invalid_request", "queued"].includes(outcome),
      ),
    ),
    sorted(
      marketRefreshDecisions.filter((decision) => decision !== "admissible"),
    ),
  );
  const news = functionBody(sql, "queue_market_refresh_news");
  assert.deepEqual(
    unique(returnedWords(news)),
    sorted(["configuration_unavailable", "stale"]),
  );
});

test("the run's event is the one the contract registers, with exactly its keys, in the interactive lane", async () => {
  const sql = await refreshMigration();
  const named = Array.from(
    sql.matchAll(/'(provena\/market-[a-z0-9.-]+)'/gu),
    (match) => match[1]!,
  );
  assert.deepEqual(unique(named), [
    "provena/market-company.refresh.requested.v1",
    marketRefreshRequestedEventName,
  ]);
  const body = functionBody(sql, "queue_market_refresh_request_job");
  const payload = body.slice(
    body.indexOf("pg_catalog.jsonb_build_object(\n      'schemaVersion'"),
    body.indexOf("'recordId'"),
  );
  assert.deepEqual(
    unique([
      ...Array.from(payload.matchAll(/'([A-Za-z]+)',/gu), (match) => match[1]!),
      "recordId",
    ]),
    sorted(Object.keys(marketRefreshRequestedEnvelopeSchema.shape)),
  );
  assert.equal(
    outboxEventRegistry[marketRefreshRequestedEventName].lane,
    "interactive",
  );
  assert.ok(body.includes("'interactive'"), "and the job is in the same lane");
  assert.ok(
    body.includes("'run-market-refresh-request-v1'") &&
      body.includes("'market_refresh_request'"),
    "of the run's own job type and subject",
  );
  assert.ok(
    body.includes("'market-refresh.requested.v1:' || created_job_id::text"),
    "with the key of the event the registry names",
  );
  assert.ok(
    /job_type <> 'run-market-refresh-request-v1' or \(\s*workload_lane = 'interactive'\s*and subject_type = 'market_refresh_request'/u.test(
      sql,
    ),
    "which the job run's shape check holds to the same lane and subject",
  );
});

test("the snapshot queue writes the daily door's job and event, and nothing else", async () => {
  const daily = functionBody(
    await snapshotsMigration(),
    "enqueue_market_data_refresh",
  );
  const manual = functionBody(
    await refreshMigration(),
    "queue_market_refresh_snapshots",
  );
  const pieces = (body: string) => ({
    event: Array.from(
      body.matchAll(/'(provena\/market-company\.refresh\.requested\.v1)'/gu),
      (match) => match[1]!,
    ),
    eventKey: body.includes(
      "'market-company.refresh.requested.v1:' || created_job_id::text",
    ),
    job: Array.from(
      body.matchAll(
        /'(refresh-market-company-v1)', '(bulk)', '(market_company)'/gu,
      ),
      (match) => match.slice(1),
    ),
    jobKey:
      body.includes("'market-company.refresh:'") &&
      body.includes("pg_catalog.to_char(") &&
      body.includes("'YYYY-MM-DD'"),
    payload: Array.from(
      body
        .slice(
          body.indexOf(
            "pg_catalog.jsonb_build_object(\n        'schemaVersion'",
          ),
          body.indexOf("'recordId'"),
        )
        .matchAll(/'([A-Za-z]+)',/gu),
      (match) => match[1]!,
    ),
    status: body.includes("'pending'::app.work_status, 1,"),
    subject: body.includes("'market_company', candidate."),
  });
  assert.deepEqual(pieces(manual), pieces(daily));
  assert.deepEqual(pieces(manual).event, [
    "provena/market-company.refresh.requested.v1",
  ]);
  assert.deepEqual(pieces(manual).job, [
    ["refresh-market-company-v1", "bulk", "market_company"],
  ]);
  assert.ok(manual.includes("refresh_bucket"), "the job is for the day");
  assert.ok(
    manual.includes(
      "insert into app.market_refresh_request_jobs (request_id, job_run_id, kind)",
    ),
    "and the run links it",
  );
  assert.ok(
    !/update app\.market_refresh_runs/u.test(manual),
    "the queue never stamps the day's run row",
  );
  assert.ok(
    !/settle_market_company_tracking/u.test(manual),
    "and never runs the dormancy pass",
  );
});

test("the limits the doors hold are the domain's", async () => {
  const sql = await refreshMigration();
  const request = functionBody(sql, "request_market_refresh");
  assert.ok(
    request.includes(
      `pg_catalog.make_interval(mins => ${marketRefreshManualDeadlineMinutes})`,
    ),
    "a manual run is given the domain's minutes",
  );
  assert.ok(
    functionBody(sql, "open_scheduled_market_refresh").includes(
      `pg_catalog.make_interval(mins => ${marketRefreshScheduledGraceMinutes})`,
    ),
    "and the scheduled run the domain's grace after the end of its day",
  );
  assert.ok(
    functionBody(sql, "market_refresh_scheduled_run_pending").includes(
      `pg_catalog.make_interval(mins => ${marketRefreshScheduledOpenUtcMinute})`,
    ),
    "a manual request waits from the minute the cron opens the day",
  );
  assert.ok(
    functionBody(sql, "load_market_refresh_changes").includes(
      `list_limit constant integer := ${marketRefreshChangeListLimit};`,
    ),
    "a list of changes is cut at the domain's limit",
  );
  assert.ok(
    functionBody(sql, "load_market_refresh_runs").includes(
      `p_limit not between 1 and ${marketRefreshRunsPageMaximum}`,
    ),
    "and a page of runs is at most the domain's",
  );
  assert.ok(
    functionBody(sql, "queue_market_refresh_snapshots").includes(
      "p_batch_size not between 1 and 250",
    ),
    "and a batch of snapshots is the daily door's 1 to 250",
  );
});

test("the doors take their locks in the order the migration states", async () => {
  const sql = await refreshMigration();
  const advisory = "pg_advisory_xact_lock";
  const at = (body: string, text: string) => {
    const index = body.indexOf(text);
    assert.notEqual(index, -1, `${text} is present`);
    return index;
  };
  for (const name of [
    "request_market_refresh",
    "open_scheduled_market_refresh",
  ]) {
    const body = functionBody(sql, name);
    assert.ok(
      at(body, advisory) < at(body, "expire_market_refresh_requests"),
      `${name} takes the advisory lock, then closes overdue runs`,
    );
  }
  const request = functionBody(sql, "request_market_refresh");
  assert.ok(
    at(request, "for share") < at(request, advisory) &&
      at(request, advisory) < at(request, "market_refresh_estimate()"),
    "the Member row for share, then the advisory lock, then the estimate",
  );
  const expire = functionBody(sql, "expire_market_refresh_requests");
  assert.ok(
    at(
      expire,
      "from app.job_runs as job_row where job_row.id = overdue.job_run_id for update",
    ) <
      at(
        expire,
        "from app.market_refresh_requests as request_row\n    where request_row.id = overdue.id\n    for update",
      ),
    "expiry locks the job run and then the request",
  );
  for (const name of [
    "claim_market_refresh_request",
    "settle_market_refresh_request",
    "dead_letter_market_refresh_request",
    "queue_market_refresh_snapshots",
    "queue_market_refresh_news",
  ]) {
    const body = functionBody(sql, name);
    assert.ok(
      !body.includes(advisory),
      `${name} never takes the advisory lock`,
    );
    assert.ok(
      at(body, "from app.job_runs as job_run_row") <
        at(body, "from app.market_refresh_requests as request_row"),
      `${name} locks the job run before the request`,
    );
  }
  const snapshots = functionBody(sql, "queue_market_refresh_snapshots");
  assert.ok(
    at(snapshots, "from app.market_refresh_requests as request_row") <
      at(snapshots, "private.ensure_market_refresh_run(queue_day)"),
    "the snapshot queue locks the request before the day's run row",
  );
  const news = functionBody(sql, "queue_market_refresh_news");
  assert.ok(
    at(news, "from app.market_refresh_requests as request_row") <
      at(news, "private.enqueue_market_news_research("),
    "and so does the news queue, whose door then takes the day's run row",
  );
  for (const name of [
    "queue_market_refresh_snapshots",
    "queue_market_refresh_news",
    "estimate_market_refresh",
    "load_market_refresh_changes",
  ]) {
    assert.ok(
      !/from app\.market_companies as \w+[^;]*for (update|share|no key update)/u.test(
        functionBody(sql, name),
      ),
      `${name} takes no market company row`,
    );
  }
});

test("the apply door's patch is one additive insert before its return, checked by its markers", async () => {
  const sql = await refreshMigration();
  assert.equal(
    sql.split("insert into app.market_company_openness_changes (").length - 1,
    1,
    "the log is written by the patch alone",
  );
  assert.match(
    sql,
    /if company_record\.openness_score is distinct from derived_score then\s+insert into app\.market_company_openness_changes \(\s+market_company_id, previous_score, new_score, changed_on, created_at\s+\) values \(\s+p_market_company_id, company_record\.openness_score, derived_score, today, applied_time/u,
  );
  assert.match(
    sql,
    /<> pg_catalog\.length\(marker\) then\s+raise exception 'Unexpected % definition'/u,
  );
  assert.match(sql, /apply_definition not like '%queue_first_signal_at%'/u);
  assert.match(
    sql,
    /apply_definition not like '%openness_evaluated_at = pg_catalog\.clock_timestamp\(\)%'/u,
  );
});
