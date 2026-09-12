import assert from "node:assert/strict";
import test from "node:test";

import type {
  ProfessionalSearchOutcome,
  SourcingSignalProbeOutcome,
} from "@provena/application";
import { sourcingProfessionalProfileFixtures } from "@provena/testkit";

import {
  a5SignalProbeCanaryPlan,
  executeA5SignalProbeCanary,
  inspectA5SignalProbeRawShape,
} from "./a5-signal-probe-canary-core.ts";

const metadata = (creditsUsedMilli: number | null) => ({
  creditsUsedMilli,
  privateRequestId: "PRIVATE_REQUEST_SENTINEL",
  rateRemaining: null,
  retryAfterMs: null,
});

function rawProfile(id: number) {
  return {
    crustdata_person_id: id,
    basic_profile: { name: "PRIVATE_NAME_SENTINEL", headline: "Engineer" },
    experience: { employment_details: { current: [], past: [] } },
  };
}

function harness(
  options: Readonly<{
    matched?: readonly number[];
    probeCredits?: number | null;
    seedProfiles?: readonly unknown[];
  }> = {},
) {
  let claimed = false;
  const probeRequests: unknown[] = [];
  return {
    probeRequests,
    dependencies: {
      claim: async () => {
        if (claimed) return false;
        claimed = true;
        return true;
      },
      now: () => Date.parse("2026-09-11T00:00:00Z"),
      openAccount: async () => ({
        creditsRemaining: 250,
        probe: {
          provider: "crust" as const,
          probe: async (
            request: unknown,
          ): Promise<SourcingSignalProbeOutcome> => {
            probeRequests.push(request);
            const matched = options.matched ?? [];
            return {
              dispatched: true,
              metadata: metadata(
                options.probeCredits === undefined
                  ? matched.length * 30
                  : options.probeCredits,
              ),
              outcome: "accepted",
              value: {
                matchedProviderPersonIds: matched,
                responseBytes: 32,
                responseChecksum: "a".repeat(64),
              },
            };
          },
        },
        readBalanceAfter: async () => 249.9,
        readLastRawShape: () => ({
          profileKeys: ["crustdata_person_id"],
          topLevelKeys: ["profiles", "total_count"],
        }),
        search: {
          provider: "crust" as const,
          search: async (): Promise<ProfessionalSearchOutcome> => {
            const profiles = options.seedProfiles ?? [
              rawProfile(7),
              rawProfile(3),
            ];
            return {
              dispatched: true,
              metadata: metadata(profiles.length * 30),
              outcome: "accepted",
              value: {
                cursorState: "unreported",
                nextCursor: null,
                profiles,
                responseBytes: 64,
                responseChecksum: "b".repeat(64),
                totalCount: 100,
              },
            };
          },
        },
      }),
    },
  };
}

const sourceSha = "0".repeat(40);

test("the plan pins one five-row seed and one identity-only probe per flag", () => {
  const plan = a5SignalProbeCanaryPlan();
  assert.equal(plan.seedRequest.limit, 5);
  assert.equal(plan.maximumMilliCredits, 450);
  assert.equal(plan.minimumCreditsRemaining, 200);
  assert.deepEqual(
    plan.probeTemplates.map((request) => request.fields),
    [["crustdata_person_id"], ["crustdata_person_id"]],
  );
  assert.match(plan.requestChecksum, /^[0-9a-f]{64}$/u);
  assert.equal(plan.requestChecksum, a5SignalProbeCanaryPlan().requestChecksum);
});

test("refuses a changed checksum and never repeats a claimed attempt", async () => {
  const fake = harness();
  const plan = a5SignalProbeCanaryPlan();
  const mismatch = await executeA5SignalProbeCanary(
    {
      authorizedRequestChecksum: "f".repeat(64),
      expectedSourceSha: sourceSha,
      sourceSha,
    },
    fake.dependencies,
  );
  assert.equal(mismatch.outcome, "authorization_mismatch");
  const command = {
    authorizedRequestChecksum: plan.requestChecksum,
    expectedSourceSha: sourceSha,
    sourceSha,
  };
  await executeA5SignalProbeCanary(command, fake.dependencies);
  const repeated = await executeA5SignalProbeCanary(command, fake.dependencies);
  assert.equal(repeated.outcome, "attempt_already_retained");
});

test("reports counts, billing and field names but never identities or request ids", async () => {
  if (sourcingProfessionalProfileFixtures.strong.schemaVersion !== 1)
    throw new Error("fixture changed");
  const fake = harness({ matched: [3] });
  const plan = a5SignalProbeCanaryPlan();
  const report = await executeA5SignalProbeCanary(
    {
      authorizedRequestChecksum: plan.requestChecksum,
      expectedSourceSha: sourceSha,
      sourceSha,
    },
    fake.dependencies,
  );
  const serialized = JSON.stringify(report);
  assert.equal(serialized.includes("PRIVATE_NAME_SENTINEL"), false);
  assert.equal(serialized.includes("PRIVATE_REQUEST_SENTINEL"), false);
  assert.equal(report.outcome, "operator_shape_review_required");
  assert.equal(report.calls, 3);
  assert.equal(fake.probeRequests.length, 2);
  assert.deepEqual(fake.probeRequests[0], {
    flag: "open_to_work",
    providerPersonIds: [3, 7],
  });
});

test("blocks acceptance when probe billing does not reconcile", async () => {
  const fake = harness({ matched: [3], probeCredits: 90 });
  const plan = a5SignalProbeCanaryPlan();
  const report = await executeA5SignalProbeCanary(
    {
      authorizedRequestChecksum: plan.requestChecksum,
      expectedSourceSha: sourceSha,
      sourceSha,
    },
    fake.dependencies,
  );
  assert.equal(report.outcome, "acceptance_blocked");
});

test("inspects response keys only", () => {
  assert.deepEqual(
    inspectA5SignalProbeRawShape({
      profiles: [{ crustdata_person_id: 1, "Bad Key": 2 }],
      total_count: 1,
    }),
    {
      profileKeys: ["crustdata_person_id"],
      topLevelKeys: ["profiles", "total_count"],
    },
  );
  assert.deepEqual(inspectA5SignalProbeRawShape([]), {
    profileKeys: [],
    topLevelKeys: [],
  });
});
