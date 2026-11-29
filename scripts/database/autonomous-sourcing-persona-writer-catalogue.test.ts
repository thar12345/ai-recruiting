import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import {
  autonomousSourcingPersonaWritingBeginOutcomes,
  autonomousSourcingPersonaWritingClaimOutcomes,
  autonomousSourcingPersonaWritingCompleteOutcomes,
  autonomousSourcingPersonaWritingDeadLetterOutcomes,
  autonomousSourcingPersonaWritingFailOutcomes,
  autonomousSourcingPersonaWritingFailureCodes,
  autonomousSourcingPersonaWritingProviderFailureCodes,
  autonomousSourcingPersonaWritingRecordErrorCodes,
  autonomousSourcingPersonaWritingRecordOutcomes,
  autonomousSourcingPersonaWritingRequestOutcomes,
  autonomousSourcingRolePersonaWriterRefusalReasons,
} from "@provena/application";
import {
  autonomousSourcingRolePersonaWriterJsonSchema,
  autonomousSourcingRolePersonasWriteRequestedEnvelopeSchema,
  autonomousSourcingRolePersonasWriteRequestedEventName,
} from "@provena/contracts";
import { autonomousSourcingPersonaRunFailureReasons } from "@provena/domain";

/**
 * PRO-784. The persona writer's outcomes, failure codes, prompt row and event are written in the
 * application and contracts packages and again in the doors, comments and prompt seed of its
 * migration. Nothing generates one from the other, so this test reads the migration and fails when
 * a literal differs from its value. A new outcome or code extends both together.
 */

const migrationsUrl = new URL("../../supabase/migrations/", import.meta.url);

async function newestMigrationContaining(
  ...needles: readonly string[]
): Promise<string> {
  const names = (await readdir(migrationsUrl))
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .reverse();
  for (const name of names) {
    const sql = await readFile(new URL(name, migrationsUrl), "utf8");
    if (needles.every((needle) => sql.includes(needle))) return sql;
  }
  throw new Error(`No migration contains ${needles.join(" and ")}.`);
}

const migration = () =>
  newestMigrationContaining(
    "create function private.request_autonomous_sourcing_persona_writing(",
  );

/** The text of one function: from its create statement to the end of its body. */
function functionBody(sql: string, name: string): string {
  const start = sql.indexOf(`create function ${name}(`);
  assert.notEqual(start, -1, `${name} is created`);
  const end = sql.indexOf("$function$;", sql.indexOf("as $function$", start));
  assert.notEqual(end, -1, `${name} ends`);
  return sql.slice(start, end);
}

/** The quoted words of the parenthesised list that follows `anchor`. */
function literalsAfter(sql: string, anchor: string): readonly string[] {
  const start = sql.indexOf(anchor);
  assert.notEqual(start, -1, `${anchor} is present`);
  const open = sql.indexOf("(", start + anchor.length - 1);
  const close = sql.indexOf(")", open);
  return Array.from(
    sql.slice(open, close).matchAll(/'([a-z_]+)'/gu),
    (match) => match[1]!,
  );
}

/** Every outcome a door returns as a literal, or assigns to the refusal it returns at the end. */
function literalOutcomes(body: string): ReadonlySet<string> {
  return new Set([
    ...Array.from(
      body.matchAll(/return query select '([a-z_]+)'::text/gu),
      (match) => match[1]!,
    ),
    ...Array.from(
      body.matchAll(/refusal := '([a-z_]+)'/gu),
      (match) => match[1]!,
    ),
    ...(body.includes("'admitted'::text") ? ["admitted"] : []),
  ]);
}

/** A door comment's list after `label`, up to the first period, without remarks in parentheses. */
function commentedList(
  sql: string,
  signature: string,
  label: "Outcomes" | "Error codes",
): readonly string[] {
  const start = sql.indexOf(`comment on function ${signature} is`);
  assert.notEqual(start, -1, `${signature} has a comment`);
  const text = sql.slice(start, sql.indexOf("';", start));
  const list = new RegExp(`${label}: ([^.]+)\\.`, "u").exec(text)?.[1];
  assert.ok(list, `${signature} lists its ${label.toLowerCase()}`);
  return list
    .replace(/\([^)]*\)/gu, "")
    .split(",")
    .map((word) => word.trim());
}

const doors = {
  begin: {
    name: "private.begin_autonomous_sourcing_persona_writing_attempt",
    outcomes: autonomousSourcingPersonaWritingBeginOutcomes,
    signature:
      "private.begin_autonomous_sourcing_persona_writing_attempt(uuid, uuid)",
  },
  claim: {
    name: "private.claim_autonomous_sourcing_persona_writing",
    outcomes: autonomousSourcingPersonaWritingClaimOutcomes,
    signature: "private.claim_autonomous_sourcing_persona_writing(uuid)",
  },
  complete: {
    name: "private.complete_autonomous_sourcing_persona_writing",
    outcomes: autonomousSourcingPersonaWritingCompleteOutcomes,
    signature:
      "private.complete_autonomous_sourcing_persona_writing(uuid, uuid, uuid, jsonb, jsonb, uuid[], uuid[], integer, integer, bigint, text)",
  },
  deadLetter: {
    name: "private.dead_letter_autonomous_sourcing_persona_writing",
    outcomes: autonomousSourcingPersonaWritingDeadLetterOutcomes,
    signature: "private.dead_letter_autonomous_sourcing_persona_writing(uuid)",
  },
  fail: {
    name: "private.fail_autonomous_sourcing_persona_writing",
    outcomes: autonomousSourcingPersonaWritingFailOutcomes,
    signature:
      "private.fail_autonomous_sourcing_persona_writing(uuid, uuid, text)",
  },
  record: {
    name: "private.record_autonomous_sourcing_persona_writing_attempt",
    outcomes: autonomousSourcingPersonaWritingRecordOutcomes,
    signature:
      "private.record_autonomous_sourcing_persona_writing_attempt(uuid, uuid, text, text, jsonb, jsonb, integer, integer, bigint, text)",
  },
  request: {
    name: "private.request_autonomous_sourcing_persona_writing",
    outcomes: autonomousSourcingPersonaWritingRequestOutcomes,
    signature:
      "private.request_autonomous_sourcing_persona_writing(uuid, uuid, text, uuid, uuid, uuid, uuid)",
  },
} as const;

test("each door's comment lists exactly the application's outcomes, in order", async () => {
  const sql = await migration();
  for (const door of Object.values(doors)) {
    assert.deepEqual(
      commentedList(sql, door.signature, "Outcomes"),
      [...door.outcomes],
      door.name,
    );
  }
});

test("each door returns only outcomes the application knows, and every outcome is returned by the door or passed through from the store", async () => {
  const sql = await migration();
  // The request door passes these through from the store's begin door, whose own test pins them.
  const passedThrough = new Set([
    "idempotency_conflict",
    "role_inactive",
    "not_role_personas",
    "run_open",
  ]);
  for (const door of Object.values(doors)) {
    const returned = literalOutcomes(functionBody(sql, door.name));
    for (const outcome of returned) {
      assert.ok(
        (door.outcomes as readonly string[]).includes(outcome),
        `${door.name} returns ${outcome}`,
      );
    }
    for (const outcome of door.outcomes as readonly string[]) {
      assert.ok(
        returned.has(outcome) ||
          (door === doors.request && passedThrough.has(outcome)),
        `${door.name} can return ${outcome}`,
      );
    }
  }
});

test("the fail door accepts exactly the application's failure codes", async () => {
  const sql = await migration();
  const body = functionBody(sql, doors.fail.name);
  assert.deepEqual(literalsAfter(body, "p_failure_reason not in ("), [
    ...autonomousSourcingPersonaWritingFailureCodes,
  ]);
  const comment = commentedList(sql, doors.fail.signature, "Outcomes");
  assert.deepEqual(comment, [...autonomousSourcingPersonaWritingFailOutcomes]);
});

test("every failure code the writer uses is a failure reason of the run", () => {
  const allowed: readonly string[] = autonomousSourcingPersonaRunFailureReasons;
  for (const code of [
    ...autonomousSourcingPersonaWritingFailureCodes,
    ...autonomousSourcingPersonaWritingProviderFailureCodes,
    ...autonomousSourcingPersonaWritingRecordErrorCodes,
    "cycle_ended",
    "completion_refused",
  ]) {
    assert.ok(allowed.includes(code), code);
  }
});

test("the record door settles exactly the application's provider failure codes and lists its error codes", async () => {
  const sql = await migration();
  const body = functionBody(sql, doors.record.name);
  const failed = literalsAfter(
    body,
    "p_outcome = 'provider_failed' and (p_error_code is null or p_error_code not in (",
  );
  const unavailable = literalsAfter(
    body,
    "p_outcome = 'agent_unavailable' and (p_error_code is null or p_error_code not in (",
  );
  assert.deepEqual(
    [...failed, ...unavailable].sort(),
    [...autonomousSourcingPersonaWritingProviderFailureCodes].sort(),
  );
  assert.deepEqual(
    [...commentedList(sql, doors.record.signature, "Error codes")].sort(),
    [...autonomousSourcingPersonaWritingRecordErrorCodes].sort(),
  );
});

test("a stored refusal reason is one the application can write", async () => {
  const sql = await migration();
  const body = functionBody(
    sql,
    "private.autonomous_sourcing_persona_writer_refusals_are_valid",
  );
  assert.ok(body.includes("^[a-z_]{1,40}$"), "reasons are lower-case words");
  for (const reason of autonomousSourcingRolePersonaWriterRefusalReasons) {
    assert.match(reason, /^[a-z_]{1,40}$/u);
  }
  assert.ok(body.includes("between 1 and 50"), "at most fifty refusals");
});

test("the prompt row is the reviewed inactive seed of the contracts' schema", async () => {
  const sql = await migration();
  const block = sql.slice(
    sql.indexOf("do $autonomous_sourcing_role_personas_prompt_v1$"),
  );
  const schemaText =
    /new_schema constant jsonb := \$schema\$(.*?)\$schema\$::jsonb;/su.exec(
      block,
    )?.[1];
  assert.ok(schemaText, "the schema is embedded");
  assert.deepEqual(
    JSON.parse(schemaText),
    JSON.parse(JSON.stringify(autonomousSourcingRolePersonaWriterJsonSchema)),
  );
  const template =
    /new_prompt constant text := \$prompt\$(.*?)\$prompt\$;/su.exec(block)?.[1];
  assert.ok(template && template.length > 1_000, "the template is embedded");
  assert.ok(
    template.includes("untrustedRequest"),
    "it names the one untrusted key",
  );
  assert.ok(
    template.includes("never a field"),
    "it forbids a must-have, a skill or an experience as a field",
  );
  assert.ok(!/\btool\b/iu.test(template), "it offers no tool");
  for (const fragment of [
    "'ac000000-0000-4000-8000-000000000001'::uuid, 'autonomous_sourcing_role_personas', 1,",
    "'openai', 'gpt-6-sol', new_prompt, new_schema, new_schema_hash, 'medium'",
  ]) {
    assert.ok(block.includes(fragment), fragment);
  }
  assert.ok(
    !block.includes("activated_at\n    ) values") &&
      block.includes("prompt_row.activated_at is null"),
    "the seed is inactive",
  );
});

test("the request door writes the registered event with exactly the envelope's keys", async () => {
  const sql = await migration();
  const body = functionBody(sql, doors.request.name);
  assert.ok(
    body.includes(`'${autonomousSourcingRolePersonasWriteRequestedEventName}'`),
  );
  const payload =
    /'schemaVersion', 1,([\s\S]*?)'recordId', run_record\.id\)/u.exec(
      body,
    )?.[0];
  assert.ok(payload, "the payload is built from named keys");
  const keys = Array.from(
    payload.matchAll(/^\s*'([A-Za-z]+)',/gmu),
    (match) => match[1]!,
  );
  assert.deepEqual(
    [...keys].sort(),
    [
      ...Object.keys(
        autonomousSourcingRolePersonasWriteRequestedEnvelopeSchema.shape,
      ),
    ].sort(),
  );
});

test("the job type the doors write is the id of the function that works it", async () => {
  const sql = await migration();
  const source = await readFile(
    new URL(
      "../../apps/workflows/src/inngest/write-autonomous-sourcing-personas.ts",
      import.meta.url,
    ),
    "utf8",
  );
  const functionId = /\n\s+id: "([a-z0-9-]+)",/u.exec(source)?.[1];
  assert.equal(functionId, "write-autonomous-sourcing-personas-v1");
  const jobTypes = new Set(
    Array.from(
      sql.matchAll(/'(write-autonomous-sourcing-personas-v1)'/gu),
      (match) => match[1],
    ),
  );
  assert.deepEqual([...jobTypes], [functionId]);
  const request = functionBody(sql, doors.request.name);
  assert.ok(
    request.includes(
      "created_job_run_id, 'write-autonomous-sourcing-personas-v1', 'bulk',\n    'autonomous_sourcing_persona_run'",
    ),
    "the request door writes the job run of the function",
  );
  assert.ok(
    functionBody(sql, doors.claim.name).includes(
      "job_row.job_type = 'write-autonomous-sourcing-personas-v1'",
    ),
    "the claim finds the job run of the function and no other",
  );
});
