import assert from "node:assert/strict";
import test from "node:test";

import { findProducerMismatches } from "./verify-outbox-event-producers.ts";

function migration(body: string): readonly {
  readonly filename: string;
  readonly sql: string;
}[] {
  return [{ filename: "m.sql", sql: body }];
}

/** The envelope every registered generic event declares. */
const envelope = `pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'correlationId', p_correlation_id,
      'causationId', null,
      'outboxEventId', new_id,
      'companyId', null,
      'roleId', null,
      'candidacyId', null,
      'recordId', new_record_id)`;

test("accepts a producer whose payload matches its registration", () => {
  assert.deepEqual(
    findProducerMismatches(
      migration(`insert into app.outbox_events (event_type, payload_json)
values ('provena/outbox.scan.requested.v1', ${envelope});`),
    ),
    [],
  );
});

test("names an event no registry entry can place", () => {
  const found = findProducerMismatches(
    migration(`insert into app.outbox_events (event_type, payload_json)
values ('provena/not.a.real.event.v1', ${envelope});`),
  );
  assert.equal(found.length, 1);
  assert.equal(found[0]?.reason, "unregistered");
});

/**
 * The defect that shipped: a strict schema and a producer writing one key it
 * does not declare. The runtime error names nothing — an unrecognized-key issue
 * carries an empty path — so naming the field is the whole value here.
 */
test("names the extra key a strict registration would refuse", () => {
  const found = findProducerMismatches(
    migration(`insert into app.outbox_events (event_type, payload_json)
values ('provena/outbox.scan.requested.v1', pg_catalog.jsonb_build_object(
  'schemaVersion', 1,
  'correlationId', p_correlation_id,
  'causationId', null,
  'outboxEventId', new_id,
  'companyId', null,
  'roleId', null,
  'candidacyId', null,
  'recordId', new_record_id,
  'providerConnectionId', connection_id));`),
  );
  assert.equal(found.length, 1);
  assert.equal(found[0]?.reason, "payload_keys");
  assert.match(found[0]?.detail ?? "", /providerConnectionId/u);
});

/**
 * An earlier version matched the event name anywhere, so a read in a `where`
 * clause counted as a producer and it attached whichever `jsonb_build_object`
 * followed — a request-hash object, in the case that exposed it. It reported
 * two mismatches in a file that had none.
 */
test("ignores an event name read in a where clause", () => {
  assert.deepEqual(
    findProducerMismatches(
      migration(`select 1 from app.outbox_events as outbox_row
where outbox_row.event_type = 'provena/not.a.real.event.v1';
select pg_catalog.jsonb_build_object('roleId', r.id, 'transcriptId', t.id);`),
    ),
    [],
  );
});

test("reports each event once however many times a migration writes it", () => {
  const twice = `insert into app.outbox_events (event_type, payload_json)
values ('provena/not.a.real.event.v1', ${envelope});
insert into app.outbox_events (event_type, payload_json)
values ('provena/not.a.real.event.v1', ${envelope});`;
  assert.equal(findProducerMismatches(migration(twice)).length, 1);
});

const unregisteredProducer = `create or replace function private.enqueue_retired()
returns void language sql as $function$
  insert into app.outbox_events (event_type, payload_json)
  values ('provena/not.a.real.event.v1', ${envelope});
$function$;`;

/**
 * Removing a capability drops its producers and its registry entries together.
 * The migrations that first defined those producers still hold their text, but
 * nothing can enqueue from them after a full replay.
 */
test("ignores a producer a later migration drops", () => {
  assert.deepEqual(
    findProducerMismatches([
      { filename: "20260101000000_add.sql", sql: unregisteredProducer },
      {
        filename: "20260102000000_remove.sql",
        sql: "drop function if exists private.enqueue_retired cascade;",
      },
    ]),
    [],
  );
});

test("reports a dropped producer that a later migration re-creates", () => {
  const found = findProducerMismatches([
    { filename: "20260101000000_add.sql", sql: unregisteredProducer },
    {
      filename: "20260102000000_remove.sql",
      sql: "drop function if exists private.enqueue_retired;",
    },
    { filename: "20260103000000_restore.sql", sql: unregisteredProducer },
  ]);
  assert.equal(found.length, 2);
});

test("orders migrations by filename, not by the order supplied", () => {
  const found = findProducerMismatches([
    {
      filename: "20260101000000_remove.sql",
      sql: "drop function if exists private.enqueue_retired;",
    },
    { filename: "20260102000000_add.sql", sql: unregisteredProducer },
  ]);
  assert.equal(found.length, 1);
});

/**
 * A drop naming an argument list removes one overload, which a static reader
 * cannot match to a definition, and a drop of a longer name shares a prefix.
 * Neither may silence the producer.
 */
test("keeps checking a producer an overload or a longer name drop leaves", () => {
  for (const drop of [
    "drop function if exists private.enqueue_retired(uuid);",
    "drop function if exists private.enqueue_retired_later;",
  ]) {
    const found = findProducerMismatches([
      { filename: "20260101000000_add.sql", sql: unregisteredProducer },
      { filename: "20260102000000_remove.sql", sql: drop },
    ]);
    assert.equal(found.length, 1, drop);
  }
});

test("keeps checking a top-level insert after a dropped function", () => {
  const found = findProducerMismatches([
    {
      filename: "20260101000000_add.sql",
      sql: `${unregisteredProducer}
insert into app.outbox_events (event_type, payload_json)
values ('provena/another.unreal.event.v1', ${envelope});`,
    },
    {
      filename: "20260102000000_remove.sql",
      sql: "drop function if exists private.enqueue_retired;",
    },
  ]);
  assert.deepEqual(
    found.map(({ eventName }) => eventName),
    ["provena/another.unreal.event.v1"],
  );
});
