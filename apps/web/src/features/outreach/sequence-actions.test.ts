// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadCampaignSequence: vi.fn(),
  redirect: vi.fn(),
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
  revalidatePath: mocks.revalidatePath,
}));

vi.mock("next/navigation", () => ({
  redirect: mocks.redirect,
}));

vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import { campaignVariableNames } from "@provena/domain";

import { idleSequenceMutationState } from "./sequence-action-state";
import { saveCampaignSequenceAction } from "./sequence-actions";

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
    mocks.createDatabase.mockReturnValue({
      close: mocks.close,
      loadCampaignSequence: mocks.loadCampaignSequence,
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
      code: "saved",
      origin: "cpl_edited",
      status: "success",
      versionNumber: 5,
    });
    expect(mocks.saveCampaignSequence).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedCurrentVersionId: versionId,
        expectedLockVersion: BigInt(4),
        origin: "cpl_edited",
        provenance: null,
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

  // Refusal three.
  it("names the step that needs a subject", async () => {
    const result = await saveCampaignSequenceAction(
      idleSequenceMutationState,
      saveForm([
        step({ dayOffset: 0, subject: "   " }),
        step({ body: "<p>Following up.</p>", dayOffset: 3 }),
      ]),
    );

    expect(result).toHaveProperty("shapeRefusals", [
      { code: "subject_missing", stepNumber: 1 },
    ]);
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
