import { expect, test } from "@playwright/test";

import {
  restoreSyntheticEnrichmentGlobals,
  runSyntheticWorkerProcessFixture,
  snapshotSyntheticEnrichmentGlobals,
  type SyntheticWorkerProcessFixtureMode,
} from "./outreach-members-fixture";

async function failureFor(
  mode: SyntheticWorkerProcessFixtureMode,
): Promise<string> {
  let failure: unknown;
  await runSyntheticWorkerProcessFixture(mode).catch((error: unknown) => {
    failure = error;
  });
  expect(failure).toBeInstanceOf(Error);
  return (failure as Error).message;
}

test.describe("Publish enrichment worker process supervision", () => {
  test("retains the actual exit code and both process streams", async () => {
    const failure = await failureFor("exit-code");
    expect(failure).toContain("exitCode=7");
    expect(failure).toContain("signal=null");
    expect(failure).toContain("ipc=missing response");
    expect(failure).toContain("stdout=fixture-exit-stdout");
    expect(failure).toContain("stderr=fixture-exit-stderr");
  });

  test("retains the terminating signal", async () => {
    const failure = await failureFor("signal");
    expect(failure).toContain("exitCode=null");
    expect(failure).toContain("signal=SIGUSR2");
    expect(failure).toContain("stderr=fixture-signal-stderr");
  });

  test("retains malformed IPC with the child's actual exit", async () => {
    const failure = await failureFor("malformed-ipc");
    expect(failure).toContain("exitCode=6");
    expect(failure).toContain("signal=null");
    expect(failure).toContain("ipc=malformed response");
  });

  test("reports a clean exit that omitted IPC", async () => {
    const failure = await failureFor("missing-ipc");
    expect(failure).toContain("exitCode=0");
    expect(failure).toContain("signal=null");
    expect(failure).toContain("ipc=missing response");
  });

  test("retains independently bounded stdout and stderr diagnostics", async () => {
    const failure = await failureFor("large-streams");
    expect(failure).toContain("exitCode=9");
    expect(failure).toContain("signal=null");
    expect(failure).toContain("ipc=missing response");
    expect(failure).toContain("detail=none");
    expect(failure).toContain("stdout=stdout-marker token=[redacted]");
    expect(failure).toContain("stderr=stderr-marker [redacted-email]");
    expect(failure).not.toContain("stdout-secret");
    expect(failure).not.toContain("person@example.test");
    expect(failure.length).toBeLessThanOrEqual(3_200);
  });

  test("awaits terminated child cleanup before singleton restoration", async () => {
    test.setTimeout(10_000);
    const original = await snapshotSyntheticEnrichmentGlobals();
    try {
      const failure = await failureFor("timeout-late-write");
      expect(failure).toContain("exitCode=12");
      expect(failure).toContain("signal=null");
      expect(failure).toContain("ipc=timeout after 75ms");
      expect(failure).toContain("stdout=late-write-finished");
      expect(await snapshotSyntheticEnrichmentGlobals()).toMatchObject({
        connection: { display_name: "Synthetic mutated state" },
      });
    } finally {
      await restoreSyntheticEnrichmentGlobals(original, null);
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(await snapshotSyntheticEnrichmentGlobals()).toEqual(original);
  });
});
