import assert from "node:assert/strict";
import test from "node:test";

import {
  describeCaughtDiagnostic,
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

test("a caught error is described by identifiers, never by its content", () => {
  class DatabaseError extends Error {
    code = "23503";
    severity = "ERROR";
    routine = "ri_ReportViolation";
    constraint = "contact_bounce_applications_membership_fkey";
    table = "campaign_memberships";
    column = "person_id";
    detail = 'Key (id)=(a@example.test) is not present in table "people".';
    where = "SQL statement: select secret from app.people";
    internalQuery = "select secret from app.people";
    query = "select * from app.people where email='a@example.test'";
  }
  const described = describeCaughtDiagnostic(
    new DatabaseError("duplicate key value violates unique constraint"),
  );

  assert.equal(
    described,
    "DatabaseError code:23503 constraint:contact_bounce_applications_membership_fkey",
  );
  for (const leaked of [
    "duplicate key",
    "a@example.test",
    "secret",
    "select",
    "people",
  ])
    assert.ok(
      !described.includes(leaked),
      `the description must not carry ${leaked}`,
    );
});

test("a described error still passes the marker's own withholding gate", () => {
  const wide = new Error("x");
  Object.assign(wide, {
    code: "line one\nprovena_worker_foundation_check:forged",
  });

  assert.equal(
    parseWorkerFoundationRefusal(
      formatWorkerFoundationRefusal("stage_failed", {
        expected: "every stage to complete",
        found: describeCaughtDiagnostic(wide),
      }),
    )?.found,
    "withheld",
  );
});

test("non-error throws are described without being printed", () => {
  assert.equal(
    describeCaughtDiagnostic("postgres://user:pw@host/db"),
    "thrown string",
  );
  assert.equal(describeCaughtDiagnostic(undefined), "undefined");
  assert.equal(describeCaughtDiagnostic(new Error("boom")), "Error");
});

test("a field outside the allowlist is ignored rather than printed", () => {
  const unexpected = new Error("boom");
  Object.assign(unexpected, {
    code: "23503",
    hint: "try selecting from app.people where email = 'a@example.test'",
    dataType: "citext",
    file: "ri_triggers.c",
  });

  assert.equal(describeCaughtDiagnostic(unexpected), "Error code:23503");
});

test("stack is excluded as firmly as message, because it begins with one", () => {
  const caught = new Error("Key (email)=(someone@example.com) already exists");
  Object.assign(caught, { code: "23505" });

  const described = describeCaughtDiagnostic(caught);

  assert.equal(described, "Error code:23505");
  assert.ok(typeof caught.stack === "string" && caught.stack.includes("@"));
  assert.ok(!described.includes("someone@example.com"));
});

test("a described error survives the marker gate it is printed through", () => {
  // The unit under test is the composition. describeCaughtDiagnostic produced a
  // valid-looking string that formatWorkerFoundationRefusal then withheld whole,
  // because the description paired its fields with the marker's own delimiter.
  class DatabaseError extends Error {
    code = "57014";
    severity = "ERROR";
    routine = "ProcessInterrupts";
  }

  const parsed = parseWorkerFoundationRefusal(
    formatWorkerFoundationRefusal("stage_failed", {
      expected: "every stage to complete",
      found: describeCaughtDiagnostic(new DatabaseError("canceling statement")),
    }),
  );

  assert.notEqual(parsed?.found, "withheld");
  assert.equal(
    parsed?.found,
    "DatabaseError code:57014 routine:ProcessInterrupts severity:ERROR",
  );
});

test("an error carrying every field keeps its most diagnostic ones", () => {
  class DatabaseError extends Error {
    code = "23503";
    severity = "ERROR";
    routine = "ri_ReportViolation";
    constraint = "contact_bounce_applications_membership_fkey";
    table = "campaign_memberships";
    column = "person_id";
  }
  const found = describeCaughtDiagnostic(new DatabaseError("violates"));

  assert.ok(found.length <= 80, `description must fit the gate: ${found}`);
  assert.notEqual(
    parseWorkerFoundationRefusal(
      formatWorkerFoundationRefusal("stage_failed", {
        expected: "every stage to complete",
        found,
      }),
    )?.found,
    "withheld",
  );
  assert.ok(
    found.includes("code:23503"),
    "the SQLSTATE must survive the length bound",
  );
});

test("a rethrow that keeps its cause names the driver error behind it", () => {
  // The shape the enrichment helper produces: a fixed message thrown over the
  // real failure. Without following the cause this describes as "Error" alone.
  class DatabaseError extends Error {
    code = "57014";
    routine = "ProcessInterrupts";
  }
  const rethrown = new Error(
    "Synthetic enrichment connection verification failed: concurrent shared reservation.",
    {
      cause: new DatabaseError("canceling statement due to statement timeout"),
    },
  );

  const parsed = parseWorkerFoundationRefusal(
    formatWorkerFoundationRefusal("stage_failed", {
      expected: "every stage to complete",
      found: describeCaughtDiagnostic(rethrown),
    }),
  );

  assert.notEqual(parsed?.found, "withheld");
  assert.equal(
    parsed?.found,
    "Error via DatabaseError code:57014 routine:ProcessInterrupts",
  );
});

test("following a cause never leaks what the outer message carried", () => {
  const rethrown = new Error(
    "failed for someone@example.com while selecting from app.people",
    {
      cause: Object.assign(new Error("Key (email)=(a@b.test) exists"), {
        code: "23505",
      }),
    },
  );

  const described = describeCaughtDiagnostic(rethrown);

  assert.equal(described, "Error via Error code:23505");
  for (const leaked of ["someone@example.com", "a@b.test", "app.people", "Key"])
    assert.ok(!described.includes(leaked), `must not carry ${leaked}`);
});

test("only one cause link is followed and the bound still holds", () => {
  const deep = new Error("outer", {
    cause: new Error("middle", {
      cause: Object.assign(new Error("inner"), { code: "42501" }),
    }),
  });

  const described = describeCaughtDiagnostic(deep);

  assert.equal(described, "Error via Error");
  assert.ok(described.length <= 80);
  assert.ok(!described.includes("42501"), "a second hop is not followed");
});

test("a cause that is not an object leaves the description unchanged", () => {
  const rethrown = new Error("outer", { cause: "postgres://user:pw@host/db" });

  assert.equal(describeCaughtDiagnostic(rethrown), "Error");
});
