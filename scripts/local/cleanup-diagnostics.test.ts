import assert from "node:assert/strict";
import test from "node:test";

import { DatabaseError } from "pg";

import {
  cleanUpWithoutOutranking,
  describeCaughtDiagnostic,
} from "./cleanup-diagnostics.ts";

function reporter(): {
  readonly reported: string[];
  readonly report: (described: string) => void;
} {
  const reported: string[] = [];
  return { reported, report: (described) => reported.push(described) };
}

test("a cleanup that succeeds reports nothing and throws nothing", async () => {
  const { reported, report } = reporter();
  let ran = false;
  await cleanUpWithoutOutranking(
    async () => {
      ran = true;
    },
    { failureInFlight: false, report },
  );
  assert.equal(ran, true);
  assert.deepEqual(reported, []);
});

test("a cleanup that fails first is the failure, so it still throws", async () => {
  const { reported, report } = reporter();
  const refusal = new Error("cleanup refused");
  await assert.rejects(
    cleanUpWithoutOutranking(() => Promise.reject(refusal), {
      failureInFlight: false,
      report,
    }),
    (thrown: unknown) => thrown === refusal,
  );
  assert.deepEqual(reported, ["Error"]);
});

test("a cleanup that fails while an error is in flight reports and returns", async () => {
  const { reported, report } = reporter();
  await cleanUpWithoutOutranking(
    () => Promise.reject(new Error("cleanup refused")),
    { failureInFlight: true, report },
  );
  assert.deepEqual(reported, ["Error"]);
});

test("cleanup runs whether or not a failure is in flight", async () => {
  const ran: boolean[] = [];
  for (const failureInFlight of [false, true]) {
    await cleanUpWithoutOutranking(
      async () => {
        ran.push(failureInFlight);
      },
      { failureInFlight, report: () => undefined },
    );
  }
  assert.deepEqual(ran, [false, true]);
});

test("what is reported names the driver refusal by identifier, never by content", async () => {
  const { reported, report } = reporter();
  const refusal = new DatabaseError("duplicate key value violates", 0, "error");
  Object.assign(refusal, {
    code: "23505",
    constraint: "members_pkey",
    table: "members",
  });
  await cleanUpWithoutOutranking(() => Promise.reject(refusal), {
    failureInFlight: true,
    report,
  });
  assert.equal(
    reported[0],
    "DatabaseError code:23505 constraint:members_pkey table:members",
  );
  assert.doesNotMatch(reported[0] ?? "", /duplicate key/u);
});

/**
 * The unit under test is the composition, not the helper. #331's defect passed
 * every test of the function it lived in and failed only once the value reached
 * the marker it was printed through, so the case that matters is a whole
 * try/catch/finally: what does the CALLER see?
 */
test("a failing cleanup never replaces the reason the lane failed", async () => {
  const { reported, report } = reporter();
  const laneFailure = new Error("REAL CAUSE: the lane refused");

  const lane = async (): Promise<void> => {
    let failureInFlight = false;
    try {
      throw laneFailure;
    } catch (caught) {
      failureInFlight = true;
      throw caught;
    } finally {
      await cleanUpWithoutOutranking(
        () => Promise.reject(new Error("cleanup refused")),
        { failureInFlight, report },
      );
    }
  };

  await assert.rejects(lane(), (thrown: unknown) => thrown === laneFailure);
  assert.deepEqual(reported, ["Error"]);
});

/**
 * The same composition with the guard removed, to show the case is real rather
 * than defended against in the abstract: a bare throw inside `finally` does not
 * chain or append, it discards.
 */
test("without the guard the same finally discards the lane's error outright", async () => {
  const laneFailure = new Error("REAL CAUSE: the lane refused");
  const naive = async (): Promise<void> => {
    try {
      throw laneFailure;
    } finally {
      throw new Error("cleanup refused");
    }
  };
  await assert.rejects(
    naive(),
    (thrown: unknown) =>
      thrown !== laneFailure &&
      thrown instanceof Error &&
      thrown.message === "cleanup refused",
  );
});

test("a cleanup failure carrying a cause names the driver error behind it", async () => {
  const { reported, report } = reporter();
  const driver = new DatabaseError("canceling statement", 0, "error");
  Object.assign(driver, { code: "57014" });
  await cleanUpWithoutOutranking(
    () =>
      Promise.reject(
        new Error("Cleanup transaction failed.", { cause: driver }),
      ),
    { failureInFlight: true, report },
  );
  assert.equal(reported[0], "Error via DatabaseError code:57014");
});

test("a value that is not an object is still described without being printed", () => {
  assert.equal(
    describeCaughtDiagnostic("postgres://user:pw@host/db"),
    "thrown string",
  );
  assert.equal(describeCaughtDiagnostic(undefined), "undefined");
});
