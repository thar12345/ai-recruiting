import assert from "node:assert/strict";
import test from "node:test";

import {
  formatWorkerFoundationRefusal,
  parseWorkerFoundationRefusal,
  workerFoundationCheckMarker,
} from "./verify-worker-database-access.js";

test("a refusal names its check and reports expected against found", () => {
  assert.equal(
    formatWorkerFoundationRefusal("supabase_topology_ready", {
      expected: "ready",
      found: "unsafe",
    }),
    `${workerFoundationCheckMarker}:supabase_topology_ready expected=ready found=unsafe`,
  );
  assert.deepEqual(
    parseWorkerFoundationRefusal(
      `noise\n${formatWorkerFoundationRefusal("supabase_topology_ready", {
        expected: "ready",
        found: "failure:probe",
      })}\nmore noise`,
    ),
    {
      check: "supabase_topology_ready",
      expected: "ready",
      found: "failure:probe",
    },
  );
});

test("a refusal without a comparison carries only its check name", () => {
  assert.equal(
    formatWorkerFoundationRefusal("lane_completed_and_cleaned_up"),
    `${workerFoundationCheckMarker}:lane_completed_and_cleaned_up`,
  );
  assert.deepEqual(
    parseWorkerFoundationRefusal(
      `${workerFoundationCheckMarker}:lane_completed_and_cleaned_up\n`,
    ),
    { check: "lane_completed_and_cleaned_up", expected: null, found: null },
  );
});

test("only safe scalars reach the marker", () => {
  // Every shape a fixture value could take that a status or count never does.
  for (const unsafe of [
    "operator@example.invalid",
    "postgresql://provena_worker_login:secret@127.0.0.1:54322/postgres",
    "first mailbox <first@example.invalid>",
    'row {"email":"first@example.invalid"}',
    "expected=ready found=unsafe",
    "two\nlines",
    "",
    " leading space",
    "x".repeat(81),
  ]) {
    assert.equal(
      formatWorkerFoundationRefusal("check", {
        expected: "ready",
        found: unsafe,
      }),
      `${workerFoundationCheckMarker}:check expected=ready found=withheld`,
    );
    assert.equal(
      formatWorkerFoundationRefusal(unsafe),
      `${workerFoundationCheckMarker}:withheld`,
    );
  }
});

test("the statuses, counts and reason codes these checks compare stay readable", () => {
  for (const value of [
    "ready",
    "claim_lost",
    "dead_letter",
    "0 mappings",
    "2 rows, succeeded and dead_lettered, both unleased",
    "provider_exposes_no_queryable_resource",
    "SQLSTATE 42501",
    "failure:probe",
    "performed 1, winners 1, losers 1",
  ])
    assert.equal(
      formatWorkerFoundationRefusal("check", { expected: value, found: value }),
      `${workerFoundationCheckMarker}:check expected=${value} found=${value}`,
    );
});

test("nothing but this lane's own marker line is readable", () => {
  for (const output of [
    "",
    "Local worker database access verification failed.",
    "provena_enrichment_runtime_stage:topology\n",
    `prefix ${workerFoundationCheckMarker}:supabase_topology_ready\n`,
    `${workerFoundationCheckMarker}: supabase_topology_ready\n`,
  ])
    assert.equal(parseWorkerFoundationRefusal(output), null);
});
