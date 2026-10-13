import { spawnSync } from "node:child_process";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import type { Releases } from "./release-batches.ts";

export interface Observation {
  now(): number;
  probe(sample: number): Promise<void>;
  sampled(): Promise<boolean>;
  observed(): Promise<void>;
  wait(milliseconds: number): Promise<void>;
}

export async function observeWindow(observation: Observation): Promise<void> {
  const deadline = observation.now() + 150 * 60_000;
  for (let sample = 1; observation.now() < deadline; sample++) {
    await observation.probe(sample);
    if (await observation.sampled()) {
      await observation.observed();
      return;
    }
    await observation.wait(10 * 60_000);
  }
  throw new Error("observation_window_timeout");
}

export async function runObservation(
  releases: Releases,
  id: number,
  run: number,
  attempt: number,
): Promise<void> {
  await observeWindow({
    now: Date.now,
    async probe(sample) {
      const result = spawnSync(
        "bash",
        [
          fileURLToPath(
            new URL("./observe-release-health.sh", import.meta.url),
          ),
          String(sample),
        ],
        {
          stdio: "inherit",
          timeout: 8 * 60_000,
        },
      );
      if (result.error || result.status !== 0)
        throw new Error("observation_probe_failed");
    },
    sampled: () => releases.sampled(id, run, attempt),
    observed: () => releases.observed(id, run, attempt),
    wait: (milliseconds) => setTimeout(milliseconds),
  });
}
