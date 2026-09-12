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
    probeProfileKeys?: readonly string[];
    seedIdentities?: readonly number[];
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
          profileKeys: options.probeProfileKeys ?? ["crustdata_person_id"],
          topLevelKeys: ["profiles", "total_count"],
        }),
        ...(options.seedIdentities === undefined
          ? {}
          : {
              seedIdentities: async () => ({
                creditsUsedMilli: (options.seedIdentities?.length ?? 0) * 30,
                dispatched: true as const,
                identities: options.seedIdentities ?? [],
                outcome: "accepted" as const,
                returned: options.seedIdentities?.length ?? 0,
              }),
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

test("the matching case pins its own raw seed and keeps the executed checksum", () => {
  const original = a5SignalProbeCanaryPlan();
  const matching = a5SignalProbeCanaryPlan("signal_probe_matching");
  assert.equal(
    original.requestChecksum,
    "e084aa6ab6748c0368848b88ac0ea29dfce12e71e8c48545061876718f4a044b",
  );
  assert.equal(original.matchingSeedRequest, null);
  assert.notEqual(matching.requestChecksum, original.requestChecksum);
  assert.deepEqual(matching.matchingSeedRequest?.fields, [
    "crustdata_person_id",
  ]);
  assert.equal(matching.matchingSeedRequest?.limit, 5);
});

test("the matching case proves a non-empty identity-only recently-changed answer", async () => {
  const plan = a5SignalProbeCanaryPlan("signal_probe_matching");
  const command = {
    authorizedRequestChecksum: plan.requestChecksum,
    caseId: "signal_probe_matching" as const,
    expectedSourceSha: sourceSha,
    sourceSha,
  };
  const proven = await executeA5SignalProbeCanary(
    command,
    harness({ matched: [3, 7], seedIdentities: [7, 3] }).dependencies,
  );
  assert.equal(proven.outcome, "operator_shape_review_required");
  assert.equal(
    "matchingShapeProven" in proven && proven.matchingShapeProven,
    true,
  );
  const extraKeys = await executeA5SignalProbeCanary(
    command,
    harness({
      matched: [3],
      probeProfileKeys: ["basic_profile", "crustdata_person_id"],
      seedIdentities: [3],
    }).dependencies,
  );
  assert.equal(extraKeys.outcome, "acceptance_blocked");
  const withoutSeed = await executeA5SignalProbeCanary(
    command,
    harness({ matched: [3] }).dependencies,
  );
  assert.equal(withoutSeed.outcome, "dispatch_or_configuration_unknown");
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
