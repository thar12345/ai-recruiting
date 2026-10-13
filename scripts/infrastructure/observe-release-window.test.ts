import assert from "node:assert/strict";
import test from "node:test";
import { observeWindow, type Observation } from "./observe-release-window.ts";

function fixture() {
  let now = 1;
  const samples: number[] = [];
  let completed = false;
  const observation: Observation = {
    now: () => now,
    async probe(sample) {
      samples.push(sample);
    },
    async sampled() {
      return now >= 1 + 120 * 60_000;
    },
    async observed() {
      completed = true;
    },
    async wait(milliseconds) {
      now += milliseconds;
    },
  };
  return { observation, samples, completed: () => completed };
}
test("the full staging observation needs no scheduled workflow invocations", async () => {
  const f = fixture();
  await observeWindow(f.observation);
  assert.deepEqual(
    f.samples,
    Array.from({ length: 13 }, (_, i) => i + 1),
  );
  assert.equal(f.completed(), true);
});
test("failed readiness stops observation without recording a passing sample", async () => {
  const f = fixture();
  let recorded = false;
  f.observation.probe = async () => {
    throw new Error("canary_failed");
  };
  f.observation.sampled = async () => {
    recorded = true;
    return true;
  };
  await assert.rejects(observeWindow(f.observation), /canary_failed/u);
  assert.equal(recorded, false);
  assert.equal(f.completed(), false);
});
test("a window that cannot accumulate healthy samples ends with an explicit failure", async () => {
  const f = fixture();
  f.observation.sampled = async () => false;
  await assert.rejects(
    observeWindow(f.observation),
    /observation_window_timeout/u,
  );
  assert.equal(f.completed(), false);
  assert.equal(f.samples.length, 15);
});
test("a final passing probe still runs when a previous window already qualifies", async () => {
  const f = fixture();
  f.observation.sampled = async () => true;
  await observeWindow(f.observation);
  assert.deepEqual(f.samples, [1]);
  assert.equal(f.completed(), true);
});
