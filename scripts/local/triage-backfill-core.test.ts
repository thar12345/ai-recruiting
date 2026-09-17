import assert from "node:assert/strict";
import test from "node:test";

import type {
  AcceptReplyHandoffCommand,
  AcceptReplyHandoffOutcome,
  ListReplyHandoffsDueForTriageQuery,
  ReplyHandoffDueForTriage,
} from "../../packages/application/src/triage/intake.js";
import {
  formatTriageBackfillSummary,
  localWorkerDatabaseUrlForPort,
  parseTriageBackfillArguments,
  runTriageBackfill,
} from "./triage-backfill-core.ts";

type FakeHandoff = {
  attemptedAt: number | null;
  createdAt: number;
  due: boolean;
  messageId: string;
  publishedGeneration: number | null;
};

/**
 * `list_reply_handoffs_due_for_triage` and `accept_reply_handoff` reduced to
 * their ordering and state: never-attempted first, then least recently
 * attempted; a published generation settles the handoff, none leaves it due.
 */
function fakeDatabase(handoffs: FakeHandoff[]) {
  let clock = 1_000;
  let inFlight = 0;
  const lists: ListReplyHandoffsDueForTriageQuery[] = [];
  const accepts: AcceptReplyHandoffCommand[] = [];
  let peak = 0;
  return {
    accepts,
    lists,
    peak: () => peak,
    ports: {
      due: {
        async listReplyHandoffsDueForTriage(
          query: ListReplyHandoffsDueForTriageQuery,
        ): Promise<readonly ReplyHandoffDueForTriage[]> {
          lists.push(query);
          return handoffs
            .filter((handoff) => handoff.due)
            .sort(
              (left, right) =>
                (left.attemptedAt ?? -1) - (right.attemptedAt ?? -1) ||
                left.createdAt - right.createdAt,
            )
            .slice(0, query.limit)
            .map(({ messageId, publishedGeneration }) => ({
              dispatchGeneration: publishedGeneration,
              messageId,
            }));
        },
      },
      newCorrelationId: () => "00000000-0000-4000-8000-00000000c000",
      now: () => new Date(clock++),
      store: {
        async acceptReplyHandoff(
          command: AcceptReplyHandoffCommand,
        ): Promise<AcceptReplyHandoffOutcome> {
          inFlight += 1;
          peak = Math.max(peak, inFlight);
          accepts.push(command);
          await Promise.resolve();
          const handoff = handoffs.find(
            ({ messageId }) => messageId === command.messageId,
          )!;
          handoff.attemptedAt = command.now.getTime();
          if (command.dispatchGeneration !== null) handoff.due = false;
          inFlight -= 1;
          return {
            acknowledgement:
              command.dispatchGeneration === null
                ? "stale_generation"
                : "accepted",
            classificationState: "not_enabled",
            dispatchGeneration: command.dispatchGeneration,
            outcome: "accepted",
          };
        },
      },
    },
  };
}

function handoffs(count: number, unpublished: ReadonlySet<number> = new Set()) {
  return Array.from({ length: count }, (_, index) => ({
    attemptedAt: null,
    createdAt: index,
    due: true,
    messageId: `00000000-0000-4000-8000-${index.toString().padStart(12, "0")}`,
    publishedGeneration: unpublished.has(index) ? null : 1,
  }));
}

test("refuses anything but an explicitly disposable local port", () => {
  for (const argv of [
    [],
    ["--database-port=54322"],
    ["--database-port=55570", "--confirm-disposable-local"],
    ["--database-port=80", "--confirm-disposable-local"],
    ["--database-port=abc", "--confirm-disposable-local"],
  ]) {
    assert.throws(() => parseTriageBackfillArguments(argv), /disposable/u);
  }
  assert.deepEqual(
    parseTriageBackfillArguments([
      "--database-port=54322",
      "--confirm-disposable-local",
    ]),
    { classifierEnabled: false, databasePort: 54_322 },
  );
  assert.deepEqual(
    parseTriageBackfillArguments([
      "--database-port=55570",
      "--allow-alternate-local-port",
      "--confirm-disposable-local",
      "--classifier-enabled",
    ]),
    { classifierEnabled: true, databasePort: 55_570 },
  );
  assert.equal(
    new URL(localWorkerDatabaseUrlForPort(55_570)).host,
    "127.0.0.1:55570",
  );
});

test("sweeps 50 at a time, one acceptance at a time, until nothing new is due", async () => {
  const database = fakeDatabase(handoffs(120));

  const summary = await runTriageBackfill(database.ports, {
    classifierEnabled: false,
  });

  assert.equal(summary.attempted, 120);
  assert.equal(summary.passes, 3);
  assert.deepEqual(summary.outcome, {
    accepted: 120,
    already_accepted: 0,
    not_found: 0,
  });
  assert.ok(database.lists.every(({ limit }) => limit === 50));
  assert.equal(database.accepts.length, 120);
  assert.equal(database.peak(), 1);
  assert.ok(
    database.accepts.every(({ classifierEnabled }) => !classifierEnabled),
  );
});

test("attempts a never-published handoff once and still terminates", async () => {
  const database = fakeDatabase(handoffs(60, new Set([0, 1, 2, 59])));

  const summary = await runTriageBackfill(database.ports, {
    classifierEnabled: true,
  });

  assert.equal(summary.attempted, 60);
  assert.equal(database.accepts.length, 60);
  assert.equal(summary.acknowledgement.stale_generation, 4);
  assert.equal(summary.acknowledgement.accepted, 56);
  assert.equal(
    new Set(database.accepts.map(({ messageId }) => messageId)).size,
    60,
  );
});

test("counts a failing acceptance and sweeps the rows behind it", async () => {
  const database = fakeDatabase(handoffs(60));
  const accept = database.ports.store.acceptReplyHandoff;
  const failing = "00000000-0000-4000-8000-000000000001";
  database.ports.store.acceptReplyHandoff = async (command) => {
    if (command.messageId === failing) {
      throw new Error("Triage intake database unavailable.");
    }
    return accept(command);
  };

  const summary = await runTriageBackfill(database.ports, {
    classifierEnabled: false,
  });

  assert.equal(summary.attempted, 60);
  assert.equal(summary.failed, 1);
  assert.equal(summary.outcome.accepted, 59);
  assert.match(formatTriageBackfillSummary(summary), /failed=1/u);
});

test("stops after one pass when nothing is due", async () => {
  const database = fakeDatabase([]);

  const summary = await runTriageBackfill(database.ports, {
    classifierEnabled: false,
  });

  assert.equal(summary.passes, 1);
  assert.equal(summary.attempted, 0);
});

test("prints counts and no identifiers", () => {
  const printed = formatTriageBackfillSummary({
    acknowledgement: {
      accepted: 2,
      already_accepted: 0,
      not_found: 0,
      stale_generation: 1,
    },
    attempted: 3,
    failed: 0,
    outcome: { accepted: 3, already_accepted: 0, not_found: 0 },
    passes: 1,
  });

  assert.doesNotMatch(printed, /[0-9a-f]{8}-[0-9a-f]{4}/u);
  assert.match(printed, /attempted=3/u);
});
