import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { pathToFileURL } from "node:url";

import { outboxEventRegistry } from "../../packages/contracts/src/outbox-events.ts";

import { readCheckedMigrationInventory } from "./checked-migration-inventory.ts";

/**
 * Prove that every event a migration enqueues can actually be dispatched.
 *
 * A migration writes an event name and a payload into `app.outbox_events`; the
 * generic dispatcher validates that row against `outboxEventRegistry` and
 * dead-letters anything it cannot place — permanently, because a validation
 * failure is classed non-retryable. So a producer and its registration must
 * agree, and nothing checked that they did.
 *
 * Two defects of exactly this shape shipped in one migration. One wrote an
 * unregistered name, so every row dead-lettered as `unknown_event_type`. The
 * other wrote a payload key the registered strict schema did not declare, so
 * every row dead-lettered as `invalid_event_payload`. Both were invisible to
 * either side's tests: the migration suite proved the row is written, the
 * contracts suite proved the registry validates what is in it, and **neither
 * test could fail**. The pair was a cross-file invariant with no owner.
 *
 * This checks names and payload key sets statically. It cannot check values —
 * whether a uuid column really holds a uuid — so a per-event test that runs the
 * registered validator against the producer's literal payload is still worth
 * writing for anything subtle.
 */

const eventNamePattern = /'(provena\/[a-z0-9-]+(?:[.][a-z0-9-]+)*[.]v\d+)'/gu;

export interface ProducerMismatch {
  readonly detail: string;
  readonly eventName: string;
  readonly migration: string;
  readonly reason: "unregistered" | "payload_keys";
}

function withoutComments(sql: string): string {
  return sql
    .split("\n")
    .map((line) => line.split("--", 1)[0] ?? "")
    .join("\n");
}

/**
 * The keys a `jsonb_build_object(...)` immediately following the event name
 * supplies. Producers in this repository build the envelope inline, so the call
 * that follows the name in the same `values (...)` is the payload.
 */
function payloadKeysAfter(
  sql: string,
  from: number,
): ReadonlySet<string> | null {
  const build = sql.indexOf("jsonb_build_object", from);
  if (build < 0 || build - from > 400) return null;
  let depth = 0;
  let end = build;
  for (let index = build; index < sql.length; index += 1) {
    const character = sql[index];
    if (character === "(") depth += 1;
    if (character === ")") {
      depth -= 1;
      if (depth === 0) {
        end = index;
        break;
      }
    }
  }
  const body = sql.slice(build, end);
  // Keys are the odd arguments: 'name', value, 'name', value. Matching quoted
  // literals followed by a comma is close enough, and over-reporting a key is
  // safer here than missing one.
  const keys = new Set<string>();
  for (const match of body.matchAll(/'([a-zA-Z][a-zA-Z0-9_]*)'\s*,/gu)) {
    keys.add(match[1] ?? "");
  }
  return keys;
}

function registeredKeys(eventName: string): ReadonlySet<string> | null {
  const entry =
    outboxEventRegistry[eventName as keyof typeof outboxEventRegistry];
  if (entry === undefined) return null;
  const shape: unknown = (entry.schema as { shape?: unknown }).shape;
  if (typeof shape !== "object" || shape === null) return null;
  return new Set(Object.keys(shape));
}

/**
 * The `insert into app.outbox_events ...;` statements only, with where each
 * starts.
 *
 * An earlier version matched the event name anywhere, which caught it in
 * `where outbox_row.event_type = '...'` reads and then attached whichever
 * `jsonb_build_object` happened to follow — a request-hash object, in one case.
 * It reported two mismatches that were not mismatches, in a file it had no
 * business flagging. A checker with false positives teaches people to skim it.
 */
function producerStatements(
  code: string,
): readonly { readonly start: number; readonly text: string }[] {
  const statements: { start: number; text: string }[] = [];
  let from = 0;
  for (;;) {
    const start = code.indexOf("insert into app.outbox_events", from);
    if (start < 0) break;
    const end = code.indexOf(";", start);
    statements.push({
      start,
      text: code.slice(start, end < 0 ? code.length : end),
    });
    from = end < 0 ? code.length : end;
  }
  return statements;
}

const functionDefinitionPattern =
  /\bcreate\s+(?:or\s+replace\s+)?function\s+([a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*)/giu;

/**
 * A `drop function` naming no argument list removes the only overload of that
 * name. One that names an argument list removes a single overload, which this
 * cannot match to a definition, so it is ignored: the producer keeps being
 * checked, which errs toward reporting rather than silence.
 */
const functionDropPattern =
  /\bdrop\s+function\s+(?:if\s+exists\s+)?([a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*)(?![a-z0-9_]|\s*\()/giu;

/** The dollar-quoted body of each function a migration defines. */
function functionBodies(code: string): readonly {
  readonly name: string;
  readonly start: number;
  readonly end: number;
}[] {
  const bodies: { name: string; start: number; end: number }[] = [];
  for (const match of code.matchAll(functionDefinitionPattern)) {
    const header = (match.index ?? 0) + match[0].length;
    const opener = /\$([a-z_][a-z0-9_]*)?\$/giu;
    opener.lastIndex = header;
    const open = opener.exec(code);
    if (open === null) continue;
    const start = open.index + open[0].length;
    const end = code.indexOf(open[0], start);
    if (end < 0) continue;
    bodies.push({ name: (match[1] ?? "").toLowerCase(), start, end });
  }
  return bodies;
}

/**
 * Functions a later migration drops and nothing re-creates. A producer inside
 * one cannot enqueue anything after a full replay, so a registry entry removed
 * together with it is not a mismatch; the removal migration is the owner of
 * that pair, and it deletes the queued rows itself.
 */
function droppedFunctions(
  migrations: readonly { readonly sql: string }[],
): ReadonlySet<string> {
  const events: { name: string; dropped: boolean; at: number }[] = [];
  migrations.forEach(({ sql }, order) => {
    const code = withoutComments(sql);
    for (const match of code.matchAll(functionDefinitionPattern)) {
      events.push({
        name: (match[1] ?? "").toLowerCase(),
        dropped: false,
        at: order * 1e9 + (match.index ?? 0),
      });
    }
    for (const match of code.matchAll(functionDropPattern)) {
      events.push({
        name: (match[1] ?? "").toLowerCase(),
        dropped: true,
        at: order * 1e9 + (match.index ?? 0),
      });
    }
  });
  const finalState = new Map<string, boolean>();
  for (const event of events.sort((left, right) => left.at - right.at)) {
    finalState.set(event.name, event.dropped);
  }
  return new Set(
    [...finalState].filter(([, dropped]) => dropped).map(([name]) => name),
  );
}

export function findProducerMismatches(
  migrations: readonly { readonly filename: string; readonly sql: string }[],
): readonly ProducerMismatch[] {
  const mismatches: ProducerMismatch[] = [];
  const replayOrder = [...migrations].sort((left, right) =>
    basename(left.filename).localeCompare(basename(right.filename)),
  );
  const dropped = droppedFunctions(replayOrder);
  for (const { filename, sql } of replayOrder) {
    const stripped = withoutComments(sql);
    const bodies = functionBodies(stripped);
    const code = producerStatements(stripped)
      .filter(({ start }) => {
        const enclosing = bodies
          .filter((body) => body.start <= start && start < body.end)
          .at(-1);
        return enclosing === undefined || !dropped.has(enclosing.name);
      })
      .map(({ text }) => text)
      .join("\n");
    const seen = new Set<string>();
    for (const match of code.matchAll(eventNamePattern)) {
      const eventName = match[1] ?? "";
      const declared = registeredKeys(eventName);
      if (declared === null) {
        if (!seen.has(`${eventName}:unregistered`)) {
          seen.add(`${eventName}:unregistered`);
          mismatches.push({
            detail:
              "no entry in outboxEventRegistry; the dispatcher dead-letters it",
            eventName,
            migration: filename,
            reason: "unregistered",
          });
        }
        continue;
      }
      const supplied = payloadKeysAfter(code, match.index ?? 0);
      if (supplied === null) continue;
      const extra = [...supplied].filter((key) => !declared.has(key)).sort();
      const missing = [...declared].filter((key) => !supplied.has(key)).sort();
      if (extra.length === 0 && missing.length === 0) continue;
      const key = `${eventName}:keys`;
      if (seen.has(key)) continue;
      seen.add(key);
      mismatches.push({
        detail: [
          extra.length > 0
            ? `writes unregistered key(s): ${extra.join(", ")}`
            : "",
          missing.length > 0
            ? `omits declared key(s): ${missing.join(", ")}`
            : "",
        ]
          .filter(Boolean)
          .join("; "),
        eventName,
        migration: filename,
        reason: "payload_keys",
      });
    }
  }
  return mismatches;
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  const explicit = process.argv.slice(2);
  const report = (
    migrations: readonly { readonly filename: string; readonly sql: string }[],
  ): void => {
    const mismatches = findProducerMismatches(migrations);
    for (const { detail, eventName, migration } of mismatches) {
      console.log(`${migration}: ${eventName} ${detail}`);
    }
    console.log(
      mismatches.length === 0
        ? "Every event a migration enqueues is registered and its payload keys match."
        : `${mismatches.length} producer/registration mismatch(es).`,
    );
    process.exitCode = mismatches.length === 0 ? 0 : 1;
  };

  if (explicit.length > 0) {
    report(
      explicit.map((path) => ({
        filename: path,
        sql: readFileSync(path, "utf8"),
      })),
    );
  } else {
    void readCheckedMigrationInventory().then((inventory) => {
      report(
        inventory.map(({ filename }) => ({
          filename,
          sql: readFileSync(`supabase/migrations/${filename}`, "utf8"),
        })),
      );
    });
  }
}
