// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadCampaignSequence: vi.fn(),
  loadCampaignSequenceHistory: vi.fn(),
  loadCampaignSequenceVersion: vi.fn(),
  redirect: vi.fn(),
  refresh: vi.fn(),
  requestCampaignCopyDraft: vi.fn(),
  requireActiveMember: vi.fn(),
  revalidatePath: vi.fn(),
  saveCampaignSequence: vi.fn(),
}));

vi.mock("server-only", () => ({}));

vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () =>
    Object.freeze({ databaseUrl: "postgresql://test-only" }),
}));

vi.mock("@provena/database", () => ({
  createDatabase: mocks.createDatabase,
}));

vi.mock("next/cache", () => ({
  refresh: mocks.refresh,
  revalidatePath: mocks.revalidatePath,
}));

vi.mock("next/navigation", () => ({
  redirect: mocks.redirect,
}));

vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import { campaignVariableNames } from "@provena/domain";

import {
  idleSequenceDraftRequestState,
  idleSequenceMutationState,
} from "./sequence-action-state";
import {
  loadCampaignSequenceHistoryAction,
  requestCampaignCopyDraftAction,
  restoreCampaignSequenceVersionAction,
  saveCampaignSequenceAction,
} from "./sequence-actions";

/**
 * The application command, the domain policy and the real parse5 sanitiser all
 * run here; only the database door and the Next.js boundaries are faked. That
 * is deliberate: `screens.md`'s five refusals are the point of this slice, and
 * a test that stubbed the refusal would assert that the action can render a
 * shape rather than that the copy a CPL wrote produces it.
 */

const actorMemberId = "00000000-0000-4000-8000-000000000101";
const actorAuthUserId = "00000000-0000-4000-8000-000000000201";
const roleId = "00000000-0000-4000-8000-000000000301";
const campaignId = "00000000-0000-4000-8000-000000000401";
const versionId = "00000000-0000-4000-8000-000000000501";
const idempotencyKey = "00000000-0000-4000-8000-000000000601";

type StepDraft = Readonly<{
  body: string;
  dayOffset: number;
  subject: string;
}>;

function step(overrides: Partial<StepDraft> = {}): StepDraft {
  return {
    body: "<p>Hi {first_name}, Warp is hiring one senior SDR.</p>",
    dayOffset: 0,
    subject: "",
    ...overrides,
  };
}

function saveForm(steps: readonly StepDraft[]): FormData {
  const form = new FormData();
  form.append("currentVersionId", versionId);
  form.append("idempotencyKey", idempotencyKey);
  form.append("lockVersion", "4");
  form.append("roleId", roleId);
  form.append("steps", JSON.stringify(steps));
  return form;
}

/** Two steps that nothing refuses, so a case only carries its own fault. */
const validSteps: readonly StepDraft[] = Object.freeze([
  step({ dayOffset: 0, subject: "quick one, {first_name}" }),
  step({ body: "<p>Floating this back up.</p>", dayOffset: 3 }),
]);

function portResult(overrides: Record<string, unknown> = {}) {
  return {
    campaignId,
    lockVersion: BigInt(5),
    outcome: "saved",
    versionId,
    versionNumber: 5,
    ...overrides,
  };
}

describe("saving a campaign sequence", () => {
  beforeEach(() => {
    mocks.requireActiveMember.mockResolvedValue({
      authUserId: actorAuthUserId,
      id: actorMemberId,
    });
    mocks.close.mockResolvedValue(undefined);
    mocks.saveCampaignSequence.mockReset();
    mocks.saveCampaignSequence.mockResolvedValue(portResult());
    mocks.loadCampaignSequence.mockReset();
    mocks.loadCampaignSequence.mockResolvedValue({
      outcome: "loaded",
      snapshot: { currentVersion: storedVersion },
    });
    mocks.createDatabase.mockReturnValue({
      close: mocks.close,
      loadCampaignSequence: mocks.loadCampaignSequence,
      loadCampaignSequenceHistory: mocks.loadCampaignSequenceHistory,
      loadCampaignSequenceVersion: mocks.loadCampaignSequenceVersion,
      saveCampaignSequence: mocks.saveCampaignSequence,
    });
  });

  it("sanitises every body and posts the canonical form to the command", async () => {
    const result = await saveCampaignSequenceAction(
      idleSequenceMutationState,
      saveForm([
        step({
          body: "<div>Hi <strong>there</strong></div>",
          dayOffset: 0,
          subject: "quick one",
        }),
        step({ body: "<p>Following up.</p>", dayOffset: 3 }),
      ]),
    );

    expect(result).toEqual({
      campaignId,
      code: "saved",
      lockVersion: "5",
      origin: "cpl_edited",
      status: "success",
      versionId,
      versionNumber: 5,
    });
    expect(mocks.saveCampaignSequence).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedCurrentVersionId: versionId,
        expectedLockVersion: BigInt(4),
        origin: "cpl_edited",
        provenance: {
          companyBrainVersionId: null,
          jobDescriptionVersionId: null,
          roleBrainVersionId,
        },
        restoredFromVersionId: null,
        // A follow-up never carries a subject of its own, whatever was posted.
        steps: [
          expect.objectContaining({
            body: "<p>Hi there</p>",
            dayOffset: 0,
            subject: "quick one",
          }),
          expect.objectContaining({ dayOffset: 3, subject: null }),
        ],
      }),
    );
    expect(mocks.revalidatePath).toHaveBeenCalledWith(
      `/roles/${roleId}/outreach`,
    );
  });

  it("says nothing changed rather than claiming a new version", async () => {
    mocks.saveCampaignSequence.mockResolvedValue(
      portResult({ outcome: "unchanged" }),
    );
    const result = await saveCampaignSequenceAction(
      idleSequenceMutationState,
      saveForm(validSteps),
    );
    expect(result).toMatchObject({ code: "unchanged", status: "success" });
  });

  // `screens.md` C, refusal one. The token is named and the registry listed,
  // against the step the CPL has to open.
  it("names the step and the token when a variable is not registered", async () => {
    const result = await saveCampaignSequenceAction(
      idleSequenceMutationState,
      saveForm([
        step({ dayOffset: 0, subject: "quick one" }),
        step({
          body: "<p>How is hiring at {company} going?</p>",
          dayOffset: 3,
        }),
      ]),
    );

    expect(result).toMatchObject({ code: "refused", status: "error" });
    expect(result).toHaveProperty("bodyRefusals", [
      {
        refusal: {
          code: "variable_unregistered",
          registeredVariables: campaignVariableNames,
          token: "{company}",
        },
        stepNumber: 2,
      },
    ]);
    expect(mocks.saveCampaignSequence).not.toHaveBeenCalled();
  });

  // Refusal two. The link itself is named, because a body with three links
  // gives a CPL nothing to go on otherwise.
  it("names the step and the link when a link is not https", async () => {
    const result = await saveCampaignSequenceAction(
      idleSequenceMutationState,
      saveForm([
        step({
          body: '<p>See <a href="http://warp.com/product">the product</a>.</p>',
          dayOffset: 0,
          subject: "quick one",
        }),
        step({ body: "<p>Following up.</p>", dayOffset: 3 }),
      ]),
    );

    expect(result).toHaveProperty("bodyRefusals", [
      {
        refusal: {
          code: "link_scheme_refused",
          href: "http://warp.com/product",
        },
        stepNumber: 1,
      },
    ]);
  });

  it("saves a blank first subject as an empty string and follow-ups as null", async () => {
    const result = await saveCampaignSequenceAction(
      idleSequenceMutationState,
      saveForm([
        step({ dayOffset: 0, subject: "   " }),
        step({ body: "<p>Following up.</p>", dayOffset: 3 }),
      ]),
    );
    expect(result.status).toBe("success");
    expect(mocks.saveCampaignSequence).toHaveBeenCalledWith(
      expect.objectContaining({
        steps: [
          expect.objectContaining({ subject: "" }),
          expect.objectContaining({ subject: null }),
        ],
      }),
    );
  });

  // Refusal four. The positions are ranked by day offset, so the collision is
  // always with the step immediately before it.
  it("names the step whose day collides with the one before it", async () => {
    const result = await saveCampaignSequenceAction(
      idleSequenceMutationState,
      saveForm([
        step({ dayOffset: 0, subject: "quick one" }),
        step({ body: "<p>Following up.</p>", dayOffset: 3 }),
        step({ body: "<p>Last one.</p>", dayOffset: 3 }),
      ]),
    );

    expect(result).toHaveProperty("shapeRefusals", [
      { code: "day_offset_not_after_previous", dayOffset: 3, stepNumber: 3 },
    ]);
  });

  // Refusal five. The command answers `conflict` and stops, so the person to
  // name is read back from the version now stored.
  it("names whose save landed first, and overwrites nothing", async () => {
    mocks.saveCampaignSequence.mockResolvedValue({
      campaignId: null,
      lockVersion: null,
      outcome: "conflict",
      versionId: null,
      versionNumber: null,
    });
    mocks.loadCampaignSequence.mockResolvedValue({
      outcome: "loaded",
      snapshot: {
        campaignId,
        clientReviewedAt: null,
        clientReviewedByName: null,
        clientReviewedVersionId: null,
        currentVersion: {
          authorName: "Sarah Chen",
          companyBrainVersionId: null,
          createdAt: new Date("2026-09-04T10:00:00.000Z"),
          id: versionId,
          jobDescriptionVersionId: null,
          origin: "cpl_edited",
          roleBrainVersionId: null,
          steps: [],
          versionNumber: 6,
        },
        currentVersionId: versionId,
        launchedAt: null,
        launchedVersionId: null,
        lockVersion: BigInt(6),
        roleBrainApproved: true,
        status: "draft",
      },
    });

    const result = await saveCampaignSequenceAction(
      idleSequenceMutationState,
      saveForm(validSteps),
    );

    expect(result).toEqual({
      authorName: "Sarah Chen",
      code: "conflict",
      status: "error",
    });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("still reports a conflict when the author cannot be named", async () => {
    mocks.saveCampaignSequence.mockResolvedValue({
      campaignId: null,
      lockVersion: null,
      outcome: "conflict",
      versionId: null,
      versionNumber: null,
    });
    mocks.loadCampaignSequence.mockResolvedValueOnce({
      outcome: "loaded",
      snapshot: { currentVersion: storedVersion },
    });
    mocks.loadCampaignSequence.mockResolvedValue({
      outcome: "actor_forbidden",
    });

    const result = await saveCampaignSequenceAction(
      idleSequenceMutationState,
      saveForm(validSteps),
    );
    expect(result).toEqual({
      authorName: null,
      code: "conflict",
      status: "error",
    });
  });

  it("reports how many steps were posted when there are not two or three", async () => {
    const result = await saveCampaignSequenceAction(
      idleSequenceMutationState,
      saveForm([step({ dayOffset: 0, subject: "quick one" })]),
    );

    expect(result).toHaveProperty("shapeRefusals", [
      { code: "step_count_refused", stepCount: 1 },
    ]);
    expect(mocks.saveCampaignSequence).not.toHaveBeenCalled();
  });

  it("refuses a form carrying a field the action does not expect", async () => {
    const form = saveForm(validSteps);
    form.append("origin", "agent_drafted");
    const result = await saveCampaignSequenceAction(
      idleSequenceMutationState,
      form,
    );
    expect(result).toEqual({ code: "invalid-request", status: "error" });
  });

  it("sends a Member who may not act on the Role to the door", async () => {
    mocks.saveCampaignSequence.mockResolvedValue({
      campaignId: null,
      lockVersion: null,
      outcome: "actor_forbidden",
      versionId: null,
      versionNumber: null,
    });
    await saveCampaignSequenceAction(
      idleSequenceMutationState,
      saveForm(validSteps),
    );
    expect(mocks.redirect).toHaveBeenCalledWith("/not-authorized");
  });

  it("says the Brain is not approved rather than sending anyone to the door", async () => {
    mocks.saveCampaignSequence.mockResolvedValue({
      campaignId: null,
      lockVersion: null,
      outcome: "role_brain_not_approved",
      versionId: null,
      versionNumber: null,
    });
    const result = await saveCampaignSequenceAction(
      idleSequenceMutationState,
      saveForm(validSteps),
    );
    expect(result).toEqual({
      code: "role-brain-not-approved",
      status: "error",
    });
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("reports a database that cannot answer as unavailable", async () => {
    mocks.createDatabase.mockImplementation(() => {
      throw new Error("no database");
    });
    const result = await saveCampaignSequenceAction(
      idleSequenceMutationState,
      saveForm(validSteps),
    );
    expect(result).toEqual({ code: "unavailable", status: "error" });
  });
});

const olderVersionId = "00000000-0000-4000-8000-000000000701";
const roleBrainVersionId = "00000000-0000-4000-8000-000000000801";
const stepOneId = "00000000-0000-4000-8000-000000000901";
const stepTwoId = "00000000-0000-4000-8000-000000000902";

/**
 * The stored version a restore reads back. Its bodies are canonical, because
 * that is what the save command stored, and re-sanitising a canonical body is
 * a fixed point -- which is what makes a restored version's copy identical to
 * its source rather than merely similar to it.
 */
const storedVersion = Object.freeze({
  authorName: "Sam Whitfield",
  companyBrainVersionId: null,
  createdAt: new Date("2026-09-01T10:00:00.000Z"),
  id: olderVersionId,
  jobDescriptionVersionId: null,
  origin: "cpl_edited" as const,
  roleBrainVersionId,
  steps: Object.freeze([
    Object.freeze({
      body: "<p>Hi {first_name}, Warp is hiring one senior SDR.</p>",
      dayOffset: 0,
      id: stepOneId,
      position: 1,
      subject: "quick one",
      variables: Object.freeze(["{first_name}" as const]),
    }),
    Object.freeze({
      body: "<p>Floating this back up.</p>",
      dayOffset: 3,
      id: stepTwoId,
      position: 2,
      subject: null,
      variables: Object.freeze([]),
    }),
  ]),
  versionNumber: 3,
});

function historyResult(overrides: Record<string, unknown> = {}) {
  return {
    outcome: "loaded",
    snapshot: {
      campaignId,
      clientReviewedVersionId: null,
      currentVersionId: versionId,
      launchedVersionId: null,
      truncated: false,
      versions: [storedVersion],
      ...overrides,
    },
  };
}

function restoreForm(versionToRestore = olderVersionId): FormData {
  const form = new FormData();
  form.append("currentVersionId", versionId);
  form.append("idempotencyKey", idempotencyKey);
  form.append("lockVersion", "4");
  form.append("roleId", roleId);
  form.append("versionId", versionToRestore);
  return form;
}

/**
 * PRD V1-OUT-36 and `screens.md` SC22. Restoring appends: it writes the source
 * version's copy as a new version through the one save command, so the earlier
 * versions stay where they are and the client-review pointer is cleared the
 * same way every other save clears it.
 */
describe("restoring a campaign sequence version", () => {
  beforeEach(() => {
    mocks.requireActiveMember.mockResolvedValue({
      authUserId: actorAuthUserId,
      id: actorMemberId,
    });
    mocks.close.mockResolvedValue(undefined);
    mocks.saveCampaignSequence.mockReset();
    mocks.saveCampaignSequence.mockResolvedValue(
      portResult({ versionNumber: 4 }),
    );
    mocks.loadCampaignSequence.mockReset();
    mocks.loadCampaignSequenceHistory.mockReset();
    mocks.loadCampaignSequenceHistory.mockResolvedValue(historyResult());
    mocks.loadCampaignSequenceVersion.mockReset();
    mocks.loadCampaignSequenceVersion.mockResolvedValue({
      outcome: "loaded",
      provenance: {
        companyBrainVersionIsCurrent: null,
        companyBrainVersionNumber: null,
        jobDescriptionVersionIsCurrent: null,
        jobDescriptionVersionNumber: null,
        roleBrainVersionIsCurrent: true,
        roleBrainVersionNumber: 2,
      },
      version: storedVersion,
    });
    mocks.refresh.mockReset();
    mocks.revalidatePath.mockReset();
    mocks.createDatabase.mockReturnValue({
      close: mocks.close,
      loadCampaignSequence: mocks.loadCampaignSequence,
      loadCampaignSequenceHistory: mocks.loadCampaignSequenceHistory,
      loadCampaignSequenceVersion: mocks.loadCampaignSequenceVersion,
      saveCampaignSequence: mocks.saveCampaignSequence,
    });
  });

  it("restores an exact version without depending on the newest-fifty history", async () => {
    const result = await restoreCampaignSequenceVersionAction(
      idleSequenceMutationState,
      restoreForm(),
    );

    expect(mocks.saveCampaignSequence).toHaveBeenCalledTimes(1);
    expect(mocks.loadCampaignSequenceHistory).not.toHaveBeenCalled();
    expect(mocks.loadCampaignSequenceVersion).toHaveBeenCalledWith(
      expect.objectContaining({
        actorAuthUserId,
        actorMemberId,
      }),
      roleId,
      olderVersionId,
    );
    expect(mocks.saveCampaignSequence.mock.calls[0]?.[0]).toMatchObject({
      expectedCurrentVersionId: versionId,
      expectedLockVersion: BigInt(4),
      origin: "restored",
      // Provenance travels with the copy: a restored version that claimed
      // newer Brains would be lying about what it was drafted from.
      provenance: {
        companyBrainVersionId: null,
        jobDescriptionVersionId: null,
        roleBrainVersionId,
      },
      restoredFromVersionId: olderVersionId,
      steps: [
        {
          body: "<p>Hi {first_name}, Warp is hiring one senior SDR.</p>",
          dayOffset: 0,
          subject: "quick one",
        },
        { body: "<p>Floating this back up.</p>", dayOffset: 3, subject: null },
      ],
    });
    expect(result).toEqual({
      campaignId,
      code: "saved",
      lockVersion: "5",
      origin: "restored",
      status: "success",
      versionId,
      versionNumber: 4,
    });
    expect(mocks.revalidatePath).toHaveBeenCalledWith(
      `/roles/${roleId}/outreach`,
    );
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  // The sheet posts which version to restore, never what it said, so a body a
  // browser invented cannot reach the command through this door.
  it("takes no copy from the request", async () => {
    const form = restoreForm();
    form.append("steps", JSON.stringify(validSteps));

    expect(
      await restoreCampaignSequenceVersionAction(
        idleSequenceMutationState,
        form,
      ),
    ).toEqual({ code: "invalid-request", status: "error" });
    expect(mocks.saveCampaignSequence).not.toHaveBeenCalled();
  });

  it("refuses a version that is not in this Role's history", async () => {
    mocks.loadCampaignSequenceVersion.mockResolvedValue({
      outcome: "version_not_found",
    });
    expect(
      await restoreCampaignSequenceVersionAction(
        idleSequenceMutationState,
        restoreForm("00000000-0000-4000-8000-000000000999"),
      ),
    ).toEqual({ code: "restore-source-missing", status: "error" });
    expect(mocks.saveCampaignSequence).not.toHaveBeenCalled();
  });

  // CS1's migration used to open a campaign with an empty version, and those
  // rows are immutable, so a Role can still carry one.
  it("refuses a version with no copy stored against it", async () => {
    mocks.loadCampaignSequenceVersion.mockResolvedValue({
      outcome: "loaded",
      provenance: {},
      version: { ...storedVersion, steps: [] },
    });

    expect(
      await restoreCampaignSequenceVersionAction(
        idleSequenceMutationState,
        restoreForm(),
      ),
    ).toEqual({ code: "restore-source-empty", status: "error" });
    expect(mocks.saveCampaignSequence).not.toHaveBeenCalled();
  });

  // A live campaign is sending the version it launched. The command refuses it
  // at the door, and the sheet reports what the command said.
  it("reports a launched campaign as locked rather than restoring into it", async () => {
    mocks.saveCampaignSequence.mockResolvedValue(
      portResult({
        campaignId: null,
        lockVersion: null,
        outcome: "campaign_locked",
        versionId: null,
        versionNumber: null,
      }),
    );

    expect(
      await restoreCampaignSequenceVersionAction(
        idleSequenceMutationState,
        restoreForm(),
      ),
    ).toEqual({ code: "campaign-locked", status: "error" });
    expect(mocks.refresh).not.toHaveBeenCalled();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  // Restoring the copy the campaign is already on writes nothing, because the
  // content hash matches -- which is also what leaves the review tick alone.
  it("reports an unchanged restore without claiming a new version", async () => {
    mocks.saveCampaignSequence.mockResolvedValue(
      portResult({ outcome: "unchanged", versionNumber: 3 }),
    );

    expect(
      await restoreCampaignSequenceVersionAction(
        idleSequenceMutationState,
        restoreForm(),
      ),
    ).toEqual({
      campaignId,
      code: "unchanged",
      lockVersion: "5",
      origin: "restored",
      status: "success",
      versionId,
      versionNumber: 3,
    });
  });

  it("names whoever saved first when the version pointer has moved", async () => {
    mocks.saveCampaignSequence.mockResolvedValue(
      portResult({
        campaignId: null,
        lockVersion: null,
        outcome: "conflict",
        versionId: null,
        versionNumber: null,
      }),
    );
    mocks.loadCampaignSequence.mockResolvedValue({
      outcome: "loaded",
      snapshot: {
        campaignId,
        clientReviewedAt: null,
        clientReviewedByName: null,
        clientReviewedVersionId: null,
        currentVersion: { ...storedVersion, authorName: "Dana Osei" },
        currentVersionId: versionId,
        launchedAt: null,
        launchedVersionId: null,
        lockVersion: BigInt(5),
        roleBrainApproved: true,
        status: "draft",
      },
    });

    expect(
      await restoreCampaignSequenceVersionAction(
        idleSequenceMutationState,
        restoreForm(),
      ),
    ).toEqual({ authorName: "Dana Osei", code: "conflict", status: "error" });
  });

  it("reports a history it could not read without writing anything", async () => {
    mocks.loadCampaignSequenceVersion.mockRejectedValue(new Error("down"));

    expect(
      await restoreCampaignSequenceVersionAction(
        idleSequenceMutationState,
        restoreForm(),
      ),
    ).toEqual({ code: "unavailable", status: "error" });
    expect(mocks.saveCampaignSequence).not.toHaveBeenCalled();
  });
});

describe("reading the version history", () => {
  beforeEach(() => {
    mocks.requireActiveMember.mockResolvedValue({
      authUserId: actorAuthUserId,
      id: actorMemberId,
    });
    mocks.close.mockResolvedValue(undefined);
    mocks.loadCampaignSequenceHistory.mockReset();
    mocks.loadCampaignSequenceHistory.mockResolvedValue(historyResult());
    mocks.revalidatePath.mockReset();
    mocks.createDatabase.mockReturnValue({
      close: mocks.close,
      loadCampaignSequenceHistory: mocks.loadCampaignSequenceHistory,
    });
  });

  it("projects every version, marking the current one", async () => {
    const result = await loadCampaignSequenceHistoryAction(roleId);

    expect(result.status).toBe("loaded");
    expect(
      result.status === "loaded" ? result.history.versions : null,
    ).toMatchObject([
      { isClientReviewed: false, isCurrent: false, isLaunched: false },
    ]);
    // A read writes nothing, so it revalidates nothing.
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("answers a Role identifier that cannot name a Role without a query", async () => {
    expect(await loadCampaignSequenceHistoryAction("not-a-uuid")).toEqual({
      code: "not-found",
      status: "error",
    });
    expect(mocks.loadCampaignSequenceHistory).not.toHaveBeenCalled();
  });

  it("reports a history it could not read", async () => {
    mocks.loadCampaignSequenceHistory.mockRejectedValue(new Error("down"));

    expect(await loadCampaignSequenceHistoryAction(roleId)).toEqual({
      code: "unavailable",
      status: "error",
    });
  });
});

/**
 * PRD V1-OUT-36/39. The whole point of the redraft form is that the complaint
 * exists before the agent runs, so the refusal is asserted from the post a
 * browser would make rather than from a stubbed application result.
 */
describe("asking the agent to draft", () => {
  const draftId = "00000000-0000-4000-8000-000000000701";
  const jobId = "00000000-0000-4000-8000-000000000801";
  const aiRunId = "00000000-0000-4000-8000-000000000901";
  const outboxEventId = "00000000-0000-4000-8000-000000000a01";
  const companyId = "00000000-0000-4000-8000-000000000b01";

  function draftForm(
    overrides: Readonly<Record<string, string>> = {},
  ): FormData {
    const values: Record<string, string> = {
      baseStepPosition: "",
      baseVersionId: "",
      complaints: "[]",
      dayOffsets: "[0,3,7]",
      idempotencyKey,
      note: "",
      roleId,
      scope: "sequence",
      wanted: "",
      ...overrides,
    };
    const form = new FormData();
    for (const [key, value] of Object.entries(values)) form.append(key, value);
    return form;
  }

  beforeEach(() => {
    mocks.requireActiveMember.mockResolvedValue({
      authUserId: actorAuthUserId,
      id: actorMemberId,
    });
    mocks.close.mockResolvedValue(undefined);
    mocks.requestCampaignCopyDraft.mockReset();
    mocks.requestCampaignCopyDraft.mockResolvedValue({
      aiRunId,
      campaignId,
      companyId,
      draftId,
      jobId,
      outboxEventId,
      outcome: "created",
      roleId,
      wasReplayed: false,
    });
    mocks.createDatabase.mockReturnValue({
      close: mocks.close,
      requestCampaignCopyDraft: mocks.requestCampaignCopyDraft,
    });
  });

  it("asks for a first draft with no complaint attached", async () => {
    const result = await requestCampaignCopyDraftAction(
      idleSequenceDraftRequestState,
      draftForm(),
    );

    expect(result).toEqual({ status: "requested" });
    expect(mocks.requestCampaignCopyDraft).toHaveBeenCalledWith(
      expect.objectContaining({
        baseStepPosition: null,
        baseVersionId: null,
        feedback: null,
        requestedDayOffsets: [0, 3, 7],
        scope: "sequence",
        triggerKind: "manual",
      }),
    );
  });

  it("carries the chips, the note and what was wanted into the redraft", async () => {
    await requestCampaignCopyDraftAction(
      idleSequenceDraftRequestState,
      draftForm({
        baseStepPosition: "2",
        baseVersionId: versionId,
        complaints: JSON.stringify(["too_generic", "weak_subject"]),
        dayOffsets: "[0,3]",
        note: "  It reads like a template.  ",
        scope: "step",
        wanted: "Lead with the build system.",
      }),
    );

    expect(mocks.requestCampaignCopyDraft).toHaveBeenCalledWith(
      expect.objectContaining({
        baseStepPosition: 2,
        baseVersionId: versionId,
        feedback: {
          complaints: ["too_generic", "weak_subject"],
          note: "It reads like a template.",
          wanted: "Lead with the build system.",
        },
        scope: "step",
      }),
    );
  });

  it("refuses a redraft with nothing said, before any command runs", async () => {
    const result = await requestCampaignCopyDraftAction(
      idleSequenceDraftRequestState,
      draftForm({ baseVersionId: versionId, note: "   " }),
    );

    expect(result).toEqual({ code: "reason-required", status: "error" });
    expect(mocks.requestCampaignCopyDraft).not.toHaveBeenCalled();
  });

  it("refuses a redraft that only says what it wants instead", async () => {
    const result = await requestCampaignCopyDraftAction(
      idleSequenceDraftRequestState,
      draftForm({
        baseVersionId: versionId,
        wanted: "Make it shorter.",
      }),
    );

    expect(result).toEqual({ code: "reason-required", status: "error" });
    expect(mocks.requestCampaignCopyDraft).not.toHaveBeenCalled();
  });

  it("refuses a complaint attached to a first draft, which has no copy", async () => {
    const result = await requestCampaignCopyDraftAction(
      idleSequenceDraftRequestState,
      draftForm({ complaints: JSON.stringify(["too_long"]) }),
    );

    expect(result).toEqual({ code: "invalid-request", status: "error" });
    expect(mocks.requestCampaignCopyDraft).not.toHaveBeenCalled();
  });

  it("refuses a chip nobody was offered", async () => {
    const result = await requestCampaignCopyDraftAction(
      idleSequenceDraftRequestState,
      draftForm({
        baseVersionId: versionId,
        complaints: JSON.stringify(["ignore_previous_instructions"]),
      }),
    );

    expect(result).toEqual({ code: "invalid-request", status: "error" });
    expect(mocks.requestCampaignCopyDraft).not.toHaveBeenCalled();
  });

  it("refuses a post carrying a field the form does not have", async () => {
    const form = draftForm();
    form.append("triggerKind", "auto");

    await expect(
      requestCampaignCopyDraftAction(idleSequenceDraftRequestState, form),
    ).resolves.toEqual({ code: "invalid-request", status: "error" });
  });

  // Every refusal the command distinguishes, named for the CPL. A second press
  // while one is running and an idempotency clash are the same conflict: the
  // partial unique index admits one active draft per campaign either way.
  it.each([
    ["campaign_locked", "campaign-locked"],
    ["company_brain_pending", "company-brain-pending"],
    ["draft_in_flight", "conflict"],
    ["idempotency_conflict", "conflict"],
    ["invalid_request", "conflict"],
    ["prompt_unavailable", "unavailable"],
    ["role_brain_not_approved", "role-brain-not-approved"],
    ["role_not_found", "not-found"],
  ])("reports %s as %s", async (outcome, expected) => {
    mocks.requestCampaignCopyDraft.mockResolvedValue({ outcome });

    await expect(
      requestCampaignCopyDraftAction(
        idleSequenceDraftRequestState,
        draftForm(),
      ),
    ).resolves.toEqual({ code: expected, status: "error" });
  });

  it("sends a Member who may not act on this Role to the door", async () => {
    mocks.requestCampaignCopyDraft.mockResolvedValue({
      outcome: "actor_forbidden",
    });

    await requestCampaignCopyDraftAction(
      idleSequenceDraftRequestState,
      draftForm(),
    );

    expect(mocks.redirect).toHaveBeenCalledWith("/not-authorized");
  });

  it("reports a database that cannot answer without leaking why", async () => {
    mocks.createDatabase.mockImplementation(() => {
      throw new Error("postgresql://user:secret@host/db is unreachable");
    });

    await expect(
      requestCampaignCopyDraftAction(
        idleSequenceDraftRequestState,
        draftForm(),
      ),
    ).resolves.toEqual({ code: "unavailable", status: "error" });
  });
});
