import { describe, expect, it, vi } from "vitest";

import type {
  CampaignSequenceActor,
  SaveCampaignSequencePortCommand,
} from "@provena/application";

import {
  createCampaignSequenceRepository,
  type CampaignSequenceQueryExecutor,
} from "../src/campaign-sequence-repository.js";

const memberId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const authUserId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const roleId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const campaignId = "11111111-1111-4111-8111-111111111111";
const versionId = "22222222-2222-4222-8222-222222222222";
const stepOneId = "33333333-3333-4333-8333-333333333333";
const stepTwoId = "44444444-4444-4444-8444-444444444444";
const correlationId = "55555555-5555-4555-8555-555555555555";
const reviewedAt = new Date("2026-09-02T16:10:00.000Z");
const safeDatabaseError = "The runtime database is unavailable.";

const actor: CampaignSequenceActor = Object.freeze({
  actorAuthUserId: authUserId,
  actorMemberId: memberId,
});

const storedVersion = Object.freeze({
  authorName: "Sam Whitfield",
  companyBrainVersionId: null,
  createdAt: "2026-09-02T15:00:00.000Z",
  jobDescriptionVersionId: null,
  origin: "cpl_edited",
  roleBrainVersionId: null,
  steps: Object.freeze([
    Object.freeze({
      body: "<p>Opening.</p>",
      dayOffset: 0,
      position: 1,
      stepId: stepOneId,
      subject: "quick one",
      variables: Object.freeze(["{first_name}"]),
    }),
    Object.freeze({
      body: "<p>Following up.</p>",
      dayOffset: 3,
      position: 2,
      stepId: stepTwoId,
      subject: null,
      variables: Object.freeze([]),
    }),
  ]),
  versionId,
  versionNumber: 4,
});

const loadedRow = Object.freeze({
  campaignId,
  campaignStatus: "draft",
  clientReviewedAt: reviewedAt,
  clientReviewedByName: "Sam Whitfield",
  clientReviewedVersion: null,
  clientReviewedVersionId: versionId,
  companyBrainVersionIsCurrent: null,
  companyBrainVersionNumber: null,
  companyDomain: "warp.dev",
  currentVersion: storedVersion,
  currentVersionId: versionId,
  jobDescriptionUrl: "https://warp.dev/careers/senior-sdr",
  jobDescriptionVersionIsCurrent: null,
  jobDescriptionVersionNumber: null,
  launchedAt: null,
  launchedVersionId: null,
  lockVersion: 4n,
  outcome: "loaded",
  roleBrainApproved: true,
  roleBrainVersionIsCurrent: null,
  roleBrainVersionNumber: null,
});

const olderVersionId = "66666666-6666-4666-8666-666666666666";

const olderVersion = Object.freeze({
  ...storedVersion,
  versionId: olderVersionId,
  versionNumber: 3,
});

const historyRow = Object.freeze({
  campaignId,
  clientReviewedVersionId: olderVersionId,
  currentVersionId: versionId,
  launchedVersionId: null,
  outcome: "loaded",
  versions: Object.freeze([storedVersion, olderVersion]),
});

const savedRow = Object.freeze({
  campaignId,
  lockVersion: 5n,
  outcome: "saved",
  versionId,
  versionNumber: 5,
});

const command: SaveCampaignSequencePortCommand = Object.freeze({
  ...actor,
  correlationId,
  expectedCurrentVersionId: versionId,
  expectedLockVersion: 4n,
  idempotencyKey: "save-1",
  origin: "cpl_edited",
  provenance: null,
  restoredFromVersionId: null,
  roleId,
  steps: Object.freeze([
    Object.freeze({
      body: "<p>Opening.</p>",
      dayOffset: 0,
      subject: "quick one",
      variables: Object.freeze(["{first_name}" as const]),
    }),
    Object.freeze({
      body: "<p>Following up.</p>",
      dayOffset: 3,
      subject: null,
      variables: Object.freeze([]),
    }),
  ]),
});

function repository(rows: unknown) {
  const execute = vi
    .fn<CampaignSequenceQueryExecutor>()
    .mockResolvedValue(rows);
  return {
    execute,
    port: createCampaignSequenceRepository(
      execute,
      () => new Error(safeDatabaseError),
    ),
  };
}

describe("reading a stored sequence", () => {
  it("maps the version, its steps and the review pointer", async () => {
    const { port } = repository([loadedRow]);
    const result = await port.loadCampaignSequence(actor, roleId);
    expect(result).toEqual({
      outcome: "loaded",
      snapshot: {
        campaignId,
        clientReviewedAt: reviewedAt,
        clientReviewedByName: "Sam Whitfield",
        clientReviewedVersion: null,
        clientReviewedVersionId: versionId,
        companyDomain: "warp.dev",
        currentVersion: {
          authorName: "Sam Whitfield",
          companyBrainVersionId: null,
          createdAt: new Date("2026-09-02T15:00:00.000Z"),
          id: versionId,
          jobDescriptionVersionId: null,
          origin: "cpl_edited",
          roleBrainVersionId: null,
          steps: [
            {
              body: "<p>Opening.</p>",
              dayOffset: 0,
              id: stepOneId,
              position: 1,
              subject: "quick one",
              variables: ["{first_name}"],
            },
            {
              body: "<p>Following up.</p>",
              dayOffset: 3,
              id: stepTwoId,
              position: 2,
              subject: null,
              variables: [],
            },
          ],
          versionNumber: 4,
        },
        currentVersionId: versionId,
        jobDescriptionUrl: "https://warp.dev/careers/senior-sdr",
        launchedAt: null,
        launchedVersionId: null,
        lockVersion: 4n,
        roleBrainApproved: true,
        status: "draft",
      },
    });
  });

  it("reads an intentionally empty first subject without treating it as missing data", async () => {
    const { port } = repository([
      {
        ...loadedRow,
        currentVersion: {
          ...storedVersion,
          steps: storedVersion.steps.map((step) => ({
            ...step,
            subject: step.position === 1 ? "" : null,
          })),
        },
      },
    ]);
    const result = await port.loadCampaignSequence(actor, roleId);
    expect(
      result.outcome === "loaded"
        ? result.snapshot.currentVersion?.steps.map((step) => step.subject)
        : null,
    ).toEqual(["", null]);
  });

  // SC9. Both are facts about the Role rather than about its copy, so a Role
  // with a pasted job description and a Company with no domain read as absent
  // rather than as a read that could not answer.
  it("reads an absent job description address and an absent domain", async () => {
    const { port } = repository([
      { ...loadedRow, companyDomain: null, jobDescriptionUrl: null },
    ]);
    const result = await port.loadCampaignSequence(actor, roleId);
    expect(
      result.outcome === "loaded"
        ? [result.snapshot.companyDomain, result.snapshot.jobDescriptionUrl]
        : null,
    ).toEqual([null, null]);
  });

  it("refuses a stored domain longer than a hostname can be", async () => {
    const { port } = repository([
      { ...loadedRow, companyDomain: "a".repeat(254) },
    ]);
    await expect(port.loadCampaignSequence(actor, roleId)).rejects.toThrow(
      safeDatabaseError,
    );
  });

  // CS1 stopped `setup_role_sending` writing an empty version 1, and the rows
  // it already wrote are immutable. Both mean "no sequence written yet".
  it("reads a version with no steps as a version holding none", async () => {
    const { port } = repository([
      { ...loadedRow, currentVersion: { ...storedVersion, steps: [] } },
    ]);
    const result = await port.loadCampaignSequence(actor, roleId);
    expect(
      result.outcome === "loaded"
        ? result.snapshot.currentVersion?.steps
        : null,
    ).toEqual([]);
  });

  it("reads a Role whose campaign has not been opened", async () => {
    const { port } = repository([
      {
        ...loadedRow,
        campaignId: null,
        campaignStatus: null,
        clientReviewedAt: null,
        clientReviewedByName: null,
        clientReviewedVersion: null,
        clientReviewedVersionId: null,
        currentVersion: null,
        currentVersionId: null,
        launchedAt: null,
        launchedVersionId: null,
        lockVersion: null,
      },
    ]);
    const result = await port.loadCampaignSequence(actor, roleId);
    expect(result.outcome === "loaded" ? result.snapshot.campaignId : "").toBe(
      null,
    );
  });

  // CS4. The re-tick dialog diffs against the copy the client last saw, so
  // the loader carries that version's own document when the pointers differ.
  it("maps the reviewed version's document beside the current one", async () => {
    const olderVersionId = "66666666-6666-4666-8666-666666666666";
    const { port } = repository([
      {
        ...loadedRow,
        clientReviewedVersion: {
          ...storedVersion,
          versionId: olderVersionId,
          versionNumber: 3,
        },
        clientReviewedVersionId: olderVersionId,
      },
    ]);
    const result = await port.loadCampaignSequence(actor, roleId);
    const reviewed =
      result.outcome === "loaded"
        ? result.snapshot.clientReviewedVersion
        : null;
    expect(reviewed?.id).toBe(olderVersionId);
    expect(reviewed?.versionNumber).toBe(3);
    expect(reviewed?.steps).toHaveLength(2);
  });

  it("passes a refusal through without a snapshot", async () => {
    for (const outcome of ["actor_forbidden", "role_not_found"] as const) {
      const { port } = repository([
        {
          ...loadedRow,
          campaignId: null,
          campaignStatus: null,
          clientReviewedAt: null,
          clientReviewedByName: null,
          clientReviewedVersion: null,
          clientReviewedVersionId: null,
          currentVersion: null,
          currentVersionId: null,
          launchedAt: null,
          launchedVersionId: null,
          lockVersion: null,
          outcome,
        },
      ]);
      expect(await port.loadCampaignSequence(actor, roleId)).toEqual({
        outcome,
      });
    }
  });

  // A Role identifier that is not a UUID cannot name a Role, so the caller is
  // told the Role is absent without spending a query.
  it("answers a malformed Role identifier without querying", async () => {
    const { execute, port } = repository([loadedRow]);
    expect(await port.loadCampaignSequence(actor, "not-a-uuid")).toEqual({
      outcome: "role_not_found",
    });
    expect(execute).not.toHaveBeenCalled();
  });

  it("refuses a stored position that does not match the day order", async () => {
    const { port } = repository([
      {
        ...loadedRow,
        currentVersion: {
          ...storedVersion,
          steps: [
            { ...storedVersion.steps[1], position: 1 },
            { ...storedVersion.steps[0], position: 2 },
          ],
        },
      },
    ]);
    await expect(port.loadCampaignSequence(actor, roleId)).rejects.toThrow(
      safeDatabaseError,
    );
  });

  // A token outside the closed registry either ships literally to a candidate
  // or silently blanks, so a row carrying one is a row this adapter will not
  // describe.
  it("refuses a stored variable outside the registry", async () => {
    const { port } = repository([
      {
        ...loadedRow,
        currentVersion: {
          ...storedVersion,
          steps: [
            { ...storedVersion.steps[0], variables: ["{company}"] },
            storedVersion.steps[1],
          ],
        },
      },
    ]);
    await expect(port.loadCampaignSequence(actor, roleId)).rejects.toThrow(
      safeDatabaseError,
    );
  });

  // `app.members.display_name` is nullable, so a version whose author has no
  // name still loads.
  it("reads a version whose author has no display name", async () => {
    const { port } = repository([
      {
        ...loadedRow,
        currentVersion: { ...storedVersion, authorName: null },
      },
    ]);
    const result = await port.loadCampaignSequence(actor, roleId);
    expect(
      result.outcome === "loaded"
        ? result.snapshot.currentVersion?.authorName
        : "",
    ).toBe(null);
  });

  it("refuses a subject on a follow-up", async () => {
    const { port } = repository([
      {
        ...loadedRow,
        currentVersion: {
          ...storedVersion,
          steps: [
            storedVersion.steps[0],
            { ...storedVersion.steps[1], subject: "Re: quick one" },
          ],
        },
      },
    ]);
    await expect(port.loadCampaignSequence(actor, roleId)).rejects.toThrow(
      safeDatabaseError,
    );
  });

  it("refuses a row it cannot describe", async () => {
    const { port } = repository([{ outcome: "loaded" }]);
    await expect(port.loadCampaignSequence(actor, roleId)).rejects.toThrow(
      safeDatabaseError,
    );
  });
});

describe("saving a sequence", () => {
  it("sends the steps as one jsonb array and maps the result", async () => {
    const { execute, port } = repository([savedRow]);
    expect(await port.saveCampaignSequence(command)).toEqual({
      campaignId,
      lockVersion: 5n,
      outcome: "saved",
      versionId,
      versionNumber: 5,
    });
    expect(execute).toHaveBeenCalledTimes(1);
    const values = execute.mock.calls[0]?.slice(1) ?? [];
    expect(values).toContain(
      JSON.stringify([
        {
          body: "<p>Opening.</p>",
          dayOffset: 0,
          subject: "quick one",
          variables: ["{first_name}"],
        },
        {
          body: "<p>Following up.</p>",
          dayOffset: 3,
          subject: null,
          variables: [],
        },
      ]),
    );
  });

  it("sends provenance as an object when the caller carried one", async () => {
    const { execute, port } = repository([savedRow]);
    await port.saveCampaignSequence({
      ...command,
      provenance: {
        companyBrainVersionId: null,
        jobDescriptionVersionId: null,
        roleBrainVersionId: versionId,
      },
    });
    const values = execute.mock.calls[0]?.slice(1) ?? [];
    expect(values).toContain(
      JSON.stringify({
        companyBrainVersionId: null,
        jobDescriptionVersionId: null,
        roleBrainVersionId: versionId,
      }),
    );
  });

  it("passes every refusal the command returns", async () => {
    for (const outcome of [
      "actor_forbidden",
      "campaign_locked",
      "conflict",
      "invalid_request",
      "role_brain_not_approved",
      "role_not_found",
    ] as const) {
      const { port } = repository([
        {
          campaignId: null,
          lockVersion: null,
          outcome,
          versionId: null,
          versionNumber: null,
        },
      ]);
      expect(await port.saveCampaignSequence(command)).toEqual({
        campaignId: null,
        lockVersion: null,
        outcome,
        versionId: null,
        versionNumber: null,
      });
    }
  });

  // A request this adapter cannot describe is one it must not send: the command
  // would refuse it, but as `invalid_request` rather than as the bug it is.
  it("refuses a command it cannot describe before querying", async () => {
    const malformed: readonly Partial<SaveCampaignSequencePortCommand>[] = [
      { actorMemberId: "not-a-uuid" },
      { correlationId: "not-a-uuid" },
      { expectedCurrentVersionId: "not-a-uuid" },
      { idempotencyKey: "   " },
      { restoredFromVersionId: "not-a-uuid" },
      { steps: [command.steps[0]!] },
      {
        steps: [{ ...command.steps[0]!, dayOffset: 15 }, command.steps[1]!],
      },
      {
        steps: [{ ...command.steps[0]!, body: "   " }, command.steps[1]!],
      },
    ];
    for (const overrides of malformed) {
      const { execute, port } = repository([savedRow]);
      await expect(
        port.saveCampaignSequence({ ...command, ...overrides }),
      ).rejects.toThrow(safeDatabaseError);
      expect(execute).not.toHaveBeenCalled();
    }
  });

  it("refuses a result it cannot verify", async () => {
    const { port } = repository([{ ...savedRow, outcome: "written" }]);
    await expect(port.saveCampaignSequence(command)).rejects.toThrow(
      safeDatabaseError,
    );
  });
});

// PRD V1-OUT-36. A version list is what makes restoring possible, so a row this
// adapter cannot describe fails the read rather than being quietly dropped.
describe("reading the version history", () => {
  it("maps every version and the pointers that mark the rows", async () => {
    const { execute, port } = repository([historyRow]);
    const result = await port.loadCampaignSequenceHistory(actor, roleId);

    expect(result.outcome).toBe("loaded");
    expect(result.outcome === "loaded" ? result.snapshot : null).toMatchObject({
      campaignId,
      clientReviewedVersionId: olderVersionId,
      currentVersionId: versionId,
      launchedVersionId: null,
      truncated: false,
    });
    expect(
      result.outcome === "loaded"
        ? result.snapshot.versions.map((version) => version.versionNumber)
        : null,
    ).toEqual([4, 3]);
    // The loader is asked for one more than the caller will show, so
    // `truncated` is a fact about the stored rows rather than a guess.
    expect(execute.mock.calls[0]?.[4]).toBe(51);
  });

  it("says when older versions were left behind", async () => {
    const { port } = repository([
      {
        ...historyRow,
        versions: Array.from({ length: 51 }, (_unused, index) => ({
          ...storedVersion,
          versionId: `77777777-7777-4777-8777-${String(index).padStart(12, "0")}`,
          versionNumber: 51 - index,
        })),
      },
    ]);
    const result = await port.loadCampaignSequenceHistory(actor, roleId);

    expect(result.outcome === "loaded" ? result.snapshot.truncated : null).toBe(
      true,
    );
    expect(
      result.outcome === "loaded" ? result.snapshot.versions.length : null,
    ).toBe(50);
  });

  it("reads a Role whose campaign has not been opened as no versions", async () => {
    const { port } = repository([
      {
        ...historyRow,
        campaignId: null,
        clientReviewedVersionId: null,
        currentVersionId: null,
        versions: [],
      },
    ]);
    const result = await port.loadCampaignSequenceHistory(actor, roleId);

    expect(result).toEqual({
      outcome: "loaded",
      snapshot: {
        campaignId: null,
        clientReviewedVersionId: null,
        currentVersionId: null,
        launchedVersionId: null,
        truncated: false,
        versions: [],
      },
    });
  });

  // Version numbers only ever increase and nothing deletes a row, so a list
  // that is not strictly newest-first was not written by the loader.
  it("refuses a list that is not strictly newest first", async () => {
    const { port } = repository([
      { ...historyRow, versions: [olderVersion, storedVersion] },
    ]);

    await expect(
      port.loadCampaignSequenceHistory(actor, roleId),
    ).rejects.toThrow(safeDatabaseError);
  });

  it("refuses a version it cannot describe rather than dropping it", async () => {
    const { port } = repository([
      {
        ...historyRow,
        versions: [storedVersion, { ...olderVersion, origin: "imported" }],
      },
    ]);

    await expect(
      port.loadCampaignSequenceHistory(actor, roleId),
    ).rejects.toThrow(safeDatabaseError);
  });

  it("answers a Role identifier that cannot name a Role without a query", async () => {
    const { execute, port } = repository([historyRow]);
    const result = await port.loadCampaignSequenceHistory(actor, "not-a-uuid");

    expect(result).toEqual({ outcome: "role_not_found" });
    expect(execute).not.toHaveBeenCalled();
  });

  it("passes an outcome the command reported straight through", async () => {
    const { port } = repository([
      { ...historyRow, outcome: "actor_forbidden" },
    ]);

    expect(await port.loadCampaignSequenceHistory(actor, roleId)).toEqual({
      outcome: "actor_forbidden",
    });
  });
});

describe("reading one exact immutable version", () => {
  it("maps the version and source freshness without consulting the bounded list", async () => {
    const { execute, port } = repository([
      {
        companyBrainVersionIsCurrent: true,
        companyBrainVersionNumber: 4,
        jobDescriptionVersionIsCurrent: false,
        jobDescriptionVersionNumber: 3,
        outcome: "loaded",
        roleBrainVersionIsCurrent: true,
        roleBrainVersionNumber: 7,
        version: {
          ...olderVersion,
          companyBrainVersionId: "77777777-7777-4777-8777-777777777771",
          jobDescriptionVersionId: "77777777-7777-4777-8777-777777777772",
          roleBrainVersionId: "77777777-7777-4777-8777-777777777773",
        },
      },
    ]);

    const result = await port.loadCampaignSequenceVersion(
      actor,
      roleId,
      olderVersionId,
    );

    expect(result).toMatchObject({
      outcome: "loaded",
      provenance: {
        companyBrainVersionIsCurrent: true,
        companyBrainVersionNumber: 4,
        jobDescriptionVersionIsCurrent: false,
        jobDescriptionVersionNumber: 3,
        roleBrainVersionIsCurrent: true,
        roleBrainVersionNumber: 7,
      },
      version: { id: olderVersionId, versionNumber: 3 },
    });
    expect(execute).toHaveBeenCalledOnce();
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      memberId,
      authUserId,
      roleId,
      olderVersionId,
    ]);
  });

  it("returns version_not_found without querying for a malformed identifier", async () => {
    const { execute, port } = repository([]);
    await expect(
      port.loadCampaignSequenceVersion(actor, roleId, "not-a-version"),
    ).resolves.toEqual({ outcome: "version_not_found" });
    expect(execute).not.toHaveBeenCalled();
  });
});
