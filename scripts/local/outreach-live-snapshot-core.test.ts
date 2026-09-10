import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";

import {
  OutreachLiveSnapshotError,
  outreachLivePrivateInputIsSafe,
  parseOutreachLiveInput,
  runOutreachLiveSnapshot,
  type OutreachLiveQuiescence,
} from "./outreach-live-snapshot-core.js";

const runId = "10000000-0000-4000-8000-000000000099";
const databaseIdentity = `provena-os-${"a".repeat(29)}`;
const ready: OutreachLiveQuiescence = Object.freeze({
  activeEnrichmentWork: 0,
  activeEnrollmentControls: 0,
  activeOutboxEvents: 0,
  activeProviderControls: 0,
  activeProviderEffects: 0,
  activeProviderTransitions: 0,
  activeReleaseBatches: 0,
  consumersStopped: true,
  exactScopeReady: true,
  localTopologyReady: true,
});

function input(overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    schemaVersion: 1,
    companyId: "10000000-0000-4000-8000-000000000001",
    roleId: "10000000-0000-4000-8000-000000000002",
    campaignId: "10000000-0000-4000-8000-000000000003",
    sendingInboxId: "10000000-0000-4000-8000-000000000004",
    recipients: [
      {
        slot: "operator",
        candidacyId: "10000000-0000-4000-8000-000000000011",
        personId: "10000000-0000-4000-8000-000000000021",
        testRecipientEmail: "private-one@example.test",
      },
      {
        slot: "teammate-1",
        candidacyId: "10000000-0000-4000-8000-000000000012",
        personId: "10000000-0000-4000-8000-000000000022",
        testRecipientEmail: "private-two@example.test",
      },
      {
        slot: "teammate-2",
        candidacyId: "10000000-0000-4000-8000-000000000013",
        personId: "10000000-0000-4000-8000-000000000023",
        testRecipientEmail: "private-three@example.test",
      },
    ],
    ...overrides,
  });
}

describe("zero-authority local Outreach snapshot", () => {
  it("previews an exact three-recipient allowlist without inspecting local state", async () => {
    let inspections = 0;
    const report = await runOutreachLiveSnapshot("preview", input(), {
      databaseIdentity,
      inspectLocalState: async () => {
        inspections += 1;
        return ready;
      },
      randomId: () => runId,
    });
    assert.equal(inspections, 0);
    assert.equal(report.status, "preview");
    assert.equal(report.authorization, "refused");
    assert.equal(report.databaseIdentity, databaseIdentity);
    assert.equal(report.recipientCount, 3);
    assert.match(report.allowlistDigest, /^[a-f0-9]{64}$/u);
    assert.deepEqual(report.bounds, {
      candidates: 3,
      contactEnrichmentCalls: 0,
      crustCredits: 0,
      outboundEmails: 0,
      paidOrders: 0,
      providerCampaignMutations: 0,
      providerCredentialReads: 0,
      providerNetworkRequests: 0,
    });
    assert.doesNotMatch(JSON.stringify(report), /private-(?:one|two|three)/u);
  });

  it("reports a clean snapshot only for the exact local, quiescent scope", async () => {
    let captured: unknown;
    const report = await runOutreachLiveSnapshot("snapshot", input(), {
      databaseIdentity,
      inspectLocalState: async (allowlist) => {
        captured = allowlist;
        return ready;
      },
      randomId: () => runId,
    });
    assert.equal(report.status, "snapshot_clean");
    assert.deepEqual((captured as { candidacyIds: string[] }).candidacyIds, [
      "10000000-0000-4000-8000-000000000011",
      "10000000-0000-4000-8000-000000000012",
      "10000000-0000-4000-8000-000000000013",
    ]);
  });

  it("fails closed for non-local, running, dirty, or mismatched state", async () => {
    for (const state of [
      { ...ready, localTopologyReady: false },
      { ...ready, consumersStopped: false },
      { ...ready, exactScopeReady: false },
      { ...ready, activeOutboxEvents: 1 },
      { ...ready, activeProviderEffects: 1 },
      { ...ready, activeEnrichmentWork: 1 },
      { ...ready, activeProviderControls: 1 },
      { ...ready, activeProviderTransitions: 1 },
      { ...ready, activeReleaseBatches: 1 },
      { ...ready, activeEnrollmentControls: 1 },
    ]) {
      const report = await runOutreachLiveSnapshot("snapshot", input(), {
        databaseIdentity,
        inspectLocalState: async () => state,
        randomId: () => runId,
      });
      assert.equal(report.status, "blocked");
      assert.notEqual(report.blockers.length, 0);
    }
  });

  it("rejects malformed, extra, duplicate, and non-three-recipient input", () => {
    const valid = JSON.parse(input()) as Record<string, unknown>;
    for (const candidate of [
      "not-json",
      JSON.stringify({ ...valid, extra: true }),
      input({ recipients: (valid.recipients as unknown[]).slice(0, 2) }),
      input({
        recipients: (valid.recipients as Record<string, unknown>[]).map(
          (recipient) => ({ ...recipient, slot: "operator" }),
        ),
      }),
      input({ roleId: "not-a-uuid" }),
    ]) {
      assert.throws(
        () => parseOutreachLiveInput(candidate),
        OutreachLiveSnapshotError,
      );
    }
  });

  it("accepts only an exact gitignored, private, ordinary input file", () => {
    const safe = {
      canonicalPath: "/repo/.env.outreach-live.local",
      expectedPath: "/repo/.env.outreach-live.local",
      gitIgnored: true,
      isFile: true,
      isSymbolicLink: false,
      mode: 0o100600,
    };
    assert.equal(outreachLivePrivateInputIsSafe(safe), true);
    for (const unsafe of [
      { ...safe, canonicalPath: "/tmp/redirected" },
      { ...safe, gitIgnored: false },
      { ...safe, isFile: false },
      { ...safe, isSymbolicLink: true },
      { ...safe, mode: 0o100640 },
    ])
      assert.equal(outreachLivePrivateInputIsSafe(unsafe), false);
  });

  it("refuses authorization before parsing input or inspecting local state", async () => {
    let inspections = 0;
    await assert.rejects(
      runOutreachLiveSnapshot("authorize", "not-json", {
        databaseIdentity,
        inspectLocalState: async () => {
          inspections += 1;
          return ready;
        },
      }),
      OutreachLiveSnapshotError,
    );
    assert.equal(inspections, 0);
  });

  it("refuses an unrecognized database identity before inspecting local state", async () => {
    let inspections = 0;
    await assert.rejects(
      runOutreachLiveSnapshot("snapshot", input(), {
        databaseIdentity: "production-or-unknown",
        inspectLocalState: async () => {
          inspections += 1;
          return ready;
        },
      }),
      OutreachLiveSnapshotError,
    );
    assert.equal(inspections, 0);
  });

  it("contains no provider credential or external network loading path", async () => {
    const sources = await Promise.all(
      [
        "scripts/local/outreach-live-snapshot-core.ts",
        "scripts/local/outreach-live-snapshot.ts",
        "scripts/local/outreach-live-preview.ts",
        "scripts/local/outreach-live-snapshot-command.ts",
      ].map((file) => readFile(file, "utf8")),
    );
    const joined = sources.join("\n");
    assert.doesNotMatch(
      joined,
      /INTERNAL_SERVICE_TOKEN|INSTANTLY_API_KEY|CRUSTDATA_API_KEY|CRUST_API_KEY|process[.]env|\bfetch\s*\(|node:https|node:http|https:\/\//u,
    );
  });

  it("snapshots both enrollment event lanes and every open enrollment control state", async () => {
    const source = await readFile(
      "scripts/local/outreach-live-snapshot.ts",
      "utf8",
    );
    assert.match(source, /provena\/enrollment[.]stop[.]requested[.]v1/u);
    assert.match(source, /provena\/enrollment[.]resume[.]requested[.]v1/u);
    const enrollmentControlClause = source.match(
      /app[.]enrollment_control_transitions[\s\S]*?as active_enrollment_controls/u,
    )?.[0];
    assert.ok(enrollmentControlClause);
    for (const state of ["pending", "running", "ambiguous"])
      assert.match(enrollmentControlClause, new RegExp(`'${state}'`, "u"));
  });

  it("snapshots every exact Publish and enrichment readiness operand", async () => {
    const source = await readFile(
      "scripts/local/outreach-live-snapshot.ts",
      "utf8",
    );
    assert.match(source, /app[.]companies[\s\S]*company[.]status='active'/u);
    assert.match(
      source,
      /app[.]role_brains[\s\S]*latest_approved_version_id=brain[.]current_version_id/u,
    );
    assert.match(source, /private[.]find_person_suppression/u);
    assert.match(
      source,
      /identifier[.]kind='linkedin_url'[\s\S]*identifier[.]is_primary[\s\S]*private[.]normalize_linkedin_url/u,
    );
  });
});
