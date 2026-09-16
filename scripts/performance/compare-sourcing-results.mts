import { sourcingResultsStateMatrix } from "./sourcing-results-state-matrix.js";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { Client } from "pg";
import {
  createDatabasePoolConfig,
  createSourcingSurfaceRepository,
  type SourcingSurfaceQueryExecutor,
} from "@provena/database";
import { localWebDatabaseUrl } from "../local/environment.js";
import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";

const [memberId, authUserId, roleId, runId, sizeText] = process.argv.slice(2);
assert.ok(
  [memberId, authUserId, roleId, runId].every(
    (value) => typeof value === "string" && /^[0-9a-f-]{36}$/u.test(value),
  ),
  "Expected synthetic fixture identities.",
);
assert.ok(memberId && authUserId && roleId && runId);
const size = Number(sizeText);
assert.ok([79, 100, 300, 500].includes(size));
const oracleSource = readFileSync(
  new URL(
    "../../docs/performance/sourcing-baseline-v1/results-query-oracle.sql",
    import.meta.url,
  ),
  "utf8",
);
const currentName = "private.load_sourcing_run_results_page";
const oracleName = "pg_temp.sourcing_results_oracle";
const signature = "(uuid,uuid,uuid,uuid,integer,text)";
const owner = new Client({
  connectionString: resolveLocalDatabaseConnectionUrl(),
});
const web = new Client(createDatabasePoolConfig(localWebDatabaseUrl, "web"));
await owner.connect();
await web.connect();
const diagnostics: { operation: string; stage: string; outcome: string }[] = [];
const comparisons: object[] = [];
const measurements: object[] = [];
let expectedMappingFailures = 0;
const parameters = [memberId, authUserId, roleId, runId, 1, "fit"];
const call = "($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::integer,$6::text)";
const stats = async () => {
  const result = await owner.query<{ name: string; calls: string }>(
    `select funcname as name,calls::text from pg_stat_xact_user_functions
     where funcid in ('private.sourcing_run_result_evaluation_json(uuid)'::regprocedure,
       'private.sourcing_run_result_enrichment_json(jsonb,uuid)'::regprocedure)`,
  );
  return new Map(result.rows.map((row) => [row.name, Number(row.calls)]));
};
const repository = (oracle: boolean) => {
  const execute: SourcingSurfaceQueryExecutor = async (parts, ...values) => {
    const sql = parts.reduce(
      (text, part, index) => text + (index ? `$${index}` : "") + part,
      "",
    );
    return (
      await owner.query(oracle ? sql.replace(currentName, oracleName) : sql, [
        ...values,
      ])
    ).rows;
  };
  return createSourcingSurfaceRepository(execute, undefined, (event) => {
    diagnostics.push({
      operation: event.operation,
      stage: event.stage,
      outcome: event.outcome,
    });
  });
};
const current = repository(false);
const oracle = repository(true);
async function settled<T>(operation: Promise<T>) {
  try {
    return { ok: true as const, value: await operation };
  } catch (error) {
    return { ok: false as const, error };
  }
}
async function compare(
  run: string | null,
  page: number,
  sort: "fit" | "receptivity" | "quadrant",
  fixture: "frozen" | "normalized-ranks" = "frozen",
) {
  const args = [memberId, authUserId, roleId, run, page, sort];
  const equality = await owner.query<{
    equal: boolean;
    rows: number;
    candidates: number;
    invalid_ranks: number;
    total_rows: number;
  }>(
    `with pair as materialized (select ${oracleName}${call} as prior,${currentName}${call} as current)
    select prior=current as equal,jsonb_array_length(current#>'{page,rows}') as rows,
      (current#>>'{page,page,totalRows}')::integer as total_rows,
      (select count(*)::integer from jsonb_array_elements(current#>'{page,rows}') row
        where row->>'kind'='candidate') as candidates,
      (select count(*)::integer from jsonb_array_elements(current#>'{page,rows}') row
        where row->>'kind'='candidate' and (row->>'providerRank')::integer>500) as invalid_ranks
      from pair`,
    args,
  );
  const raw = equality.rows[0]!;
  assert.equal(
    raw.equal,
    true,
    `Full JSON differs: size=${size},page=${page},sort=${sort}`,
  );
  const command = {
    actorMemberId: memberId!,
    actorAuthUserId: authUserId!,
    roleId: roleId!,
    runId: run,
    page,
    sort,
  };
  const before = await stats();
  const candidate = await settled(current.loadSourcingRunResultsPage(command));
  const after = await stats();
  const prior = await settled(oracle.loadSourcingRunResultsPage(command));
  if (raw.invalid_ranks > 0) {
    // The frozen 500-row fixture contains ranks 501–519. Keep its timing
    // workload untouched and prove the strict mapper rejects both readers.
    assert.equal(size, 500);
    assert.equal(fixture, "frozen");
    assert.ok(
      !candidate.ok && !prior.ok,
      "Malformed frozen ranks must remain rejected.",
    );
    if (candidate.ok || prior.ok) throw new Error("Malformed rank accepted.");
    for (const result of [candidate, prior]) {
      assert.ok(result.error instanceof Error);
      const diagnostic = Reflect.get(result.error, "diagnostic");
      assert.ok(typeof diagnostic === "object" && diagnostic !== null);
      assert.equal(Reflect.get(diagnostic, "stage"), "mapping");
      assert.equal(Reflect.get(diagnostic, "category"), "schema_validation");
    }
    expectedMappingFailures += 2;
  } else {
    if (!candidate.ok) throw candidate.error;
    if (!prior.ok) throw prior.error;
    assert.ok(
      isDeepStrictEqual(candidate.value, prior.value),
      "Real SQL repository projections differ.",
    );
    assert.equal(candidate.value.outcome, "ready");
    if (candidate.value.outcome !== "ready")
      throw new Error("Protected fixture unavailable.");
    assert.equal(candidate.value.page.rows.length, raw.rows);
  }
  for (const name of [
    "sourcing_run_result_evaluation_json",
    "sourcing_run_result_enrichment_json",
  ]) {
    assert.equal(
      (after.get(name) ?? 0) - (before.get(name) ?? 0),
      raw.candidates,
      `Detail work must equal selected candidates: ${name}`,
    );
  }
  assert.ok(raw.candidates <= 50);
  comparisons.push({
    fixture,
    selection: run === null ? "latest" : "explicit",
    page,
    sort,
    rows: raw.rows,
    selectedCandidates: raw.candidates,
    totalRows: raw.total_rows,
    fullJsonEqual: true,
    mapperEqual: true,
    mapperOutcome:
      raw.invalid_ranks > 0 ? "rejected_invalid_provider_rank" : "ready",
    malformedProviderRanks: raw.invalid_ranks,
  });
}
const percentile = (values: number[], fraction: number) =>
  values.toSorted((a, b) => a - b)[Math.ceil(values.length * fraction) - 1]!;
try {
  const settings = (
    await web.query<Record<string, string>>(
      `select current_user as database_role,current_setting('work_mem') as work_mem,
       current_setting('jit') as jit,current_setting('statement_timeout') as statement_timeout,
       current_setting('lock_timeout') as lock_timeout,
       current_setting('idle_in_transaction_session_timeout') as idle_in_transaction_session_timeout`,
    )
  ).rows[0]!;
  assert.equal(settings.work_mem, "4MB");
  assert.equal(settings.jit, "on");
  await owner.query("set track_functions='all'");
  await owner.query("set role provena_migrator");
  await owner.query(oracleSource.replace(currentName, oracleName));
  await owner.query(
    `grant execute on function ${oracleName}${signature} to provena_web_login`,
  );
  await owner.query("reset role");
  for (const name of [
    "work_mem",
    "jit",
    "statement_timeout",
    "lock_timeout",
    "idle_in_transaction_session_timeout",
  ]) {
    await owner.query("select set_config($1,$2,false)", [name, settings[name]]);
  }
  // The test-only role membership and state variations are always rolled back.
  await owner.query("begin isolation level repeatable read");
  await owner.query("grant provena_web_login to postgres");
  await owner.query("set local role provena_web_login");
  for (const sort of ["fit", "receptivity", "quadrant"] as const) {
    for (let page = 1; page <= Math.ceil(size / 50) + 1; page += 1) {
      await compare(runId, page, sort);
    }
    await compare(null, 1, sort);
    await compare(runId, 1000000, sort);
  }
  for (const [label, values] of [
    [
      "forbidden",
      [
        memberId,
        "00000000-0000-4000-8000-000000000000",
        roleId,
        runId,
        1,
        "fit",
      ],
    ],
    [
      "missing_role",
      [
        memberId,
        authUserId,
        "00000000-0000-4000-8000-000000000000",
        runId,
        1,
        "fit",
      ],
    ],
    [
      "missing_run",
      [
        memberId,
        authUserId,
        roleId,
        "00000000-0000-4000-8000-000000000000",
        1,
        "fit",
      ],
    ],
    ["invalid_page", [memberId, authUserId, roleId, runId, 0, "fit"]],
    ["invalid_sort", [memberId, authUserId, roleId, runId, 1, "unknown"]],
  ] as const) {
    const result = await owner.query<{ equal: boolean }>(
      `select ${oracleName}${call} = ${currentName}${call} as equal`,
      [...values],
    );
    assert.equal(result.rows[0]?.equal, true, label);
    comparisons.push({ scenario: label, fullJsonEqual: true });
  }
  await owner.query("set local role provena_web_login");
  assert.equal(
    (await owner.query<{ role: string }>("select current_user as role")).rows[0]
      ?.role,
    "provena_web_login",
  );
  for (const repeat of [1, 2]) {
    const samples = { oracle: [] as number[], candidate: [] as number[] };
    const bytes = { oracle: 0, candidate: 0 };
    for (let ordinal = -2; ordinal < 30; ordinal += 1) {
      const order =
        ordinal % 2 === 0
          ? (["oracle", "candidate"] as const)
          : (["candidate", "oracle"] as const);
      for (const reader of order) {
        const start = performance.now();
        const result = await owner.query<{ result: unknown }>(
          `select ${reader === "oracle" ? oracleName : currentName}${call} as result`,
          parameters,
        );
        const elapsed = performance.now() - start;
        bytes[reader] = Buffer.byteLength(JSON.stringify(result.rows));
        if (ordinal >= 0) samples[reader].push(elapsed);
      }
    }
    assert.equal(bytes.candidate, bytes.oracle);
    for (const reader of ["oracle", "candidate"] as const) {
      measurements.push({
        size,
        repeat,
        reader,
        count: samples[reader].length,
        p50Ms: percentile(samples[reader], 0.5),
        p95Ms: percentile(samples[reader], 0.95),
        maxMs: Math.max(...samples[reader]),
        jsonBytes: bytes[reader],
        elapsedMs: samples[reader],
      });
    }
  }
  const stateScenarios =
    size === 79
      ? await sourcingResultsStateMatrix(
          owner,
          { memberId, authUserId, roleId, runId },
          compare,
          async (role, run, outcome) => {
            const result = await owner.query<{
              equal: boolean;
              outcome: string;
            }>(
              `select ${oracleName}${call} = ${currentName}${call} as equal,
          ${currentName}${call}->>'outcome' as outcome`,
              [memberId, authUserId, role, run, 1, "fit"],
            );
            assert.equal(result.rows[0]?.equal, true);
            assert.equal(result.rows[0]?.outcome, outcome);
          },
        )
      : [];
  if (size === 500) {
    await owner.query("savepoint normalized_provider_ranks");
    try {
      await owner.query("reset role");
      await owner.query("set local session_replication_role=replica");
      await owner.query("set local role provena_migrator");
      await owner.query(
        `with ranks as (select id,row_number() over(order by provider_rank nulls last,id)::integer as rank
        from app.sourcing_run_results where sourcing_run_id=$1::uuid)
        update app.sourcing_run_results result set provider_rank=ranks.rank from ranks where result.id=ranks.id`,
        [runId],
      );
      await owner.query("set local role provena_web_login");
      for (const sort of ["fit", "receptivity", "quadrant"] as const) {
        for (let page = 1; page <= 11; page += 1)
          await compare(runId, page, sort, "normalized-ranks");
        await compare(runId, 1000000, sort, "normalized-ranks");
      }
    } finally {
      await owner.query("rollback to savepoint normalized_provider_ranks");
      await owner.query("release savepoint normalized_provider_ranks");
    }
  }
  assert.equal(
    diagnostics.filter((event) => event.outcome === "failure").length,
    expectedMappingFailures,
    "Only the documented malformed frozen ranks may fail strict mapping.",
  );
  process.stdout.write(
    JSON.stringify({
      stateScenarios,
      size,
      settings,
      oracleSha256: createHash("sha256").update(oracleSource).digest("hex"),
      comparisons,
      measurements,
    }),
  );
} finally {
  await owner.query("rollback");
  await owner.end();
  await web.end();
}
