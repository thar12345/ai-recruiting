import { describe, expect, it, vi } from "vitest";

import {
  loadCampaignSequence,
  loadCampaignSequenceHistory,
  loadCampaignSequenceVersion,
  prepareCampaignSequence,
  saveCampaignSequence,
  type CampaignBodySanitizerPort,
  type CampaignSequenceHistorySnapshot,
  type CampaignSequencePort,
  type CampaignSequenceSnapshot,
  type CampaignSequenceStepDraft,
  type LoadCampaignSequenceHistoryPortResult,
  type LoadCampaignSequencePortResult,
  type SaveCampaignSequencePortResult,
} from "../src/index.ts";

const actor = Object.freeze({
  actorAuthUserId: "11111111-1111-4111-8111-111111111111",
  actorMemberId: "22222222-2222-4222-8222-222222222222",
});

const roleId = "33333333-3333-4333-8333-333333333333";
const campaignId = "44444444-4444-4444-8444-444444444444";
const versionId = "55555555-5555-4555-8555-555555555555";

const snapshot: CampaignSequenceSnapshot = Object.freeze({
  campaignId,
  clientReviewedAt: null,
  clientReviewedByName: null,
  clientReviewedVersion: null,
  clientReviewedVersionId: null,
  companyDomain: null,
  currentVersion: null,
  currentVersionProvenance: null,
  currentVersionId: null,
  jobDescriptionUrl: null,
  launchedAt: null,
  launchedVersionId: null,
  lockVersion: BigInt(0),
  roleBrainApproved: true,
  status: "draft",
});

const historySnapshot: CampaignSequenceHistorySnapshot = Object.freeze({
  campaignId,
  clientReviewedVersionId: null,
  currentVersionId: versionId,
  launchedVersionId: null,
  truncated: false,
  versions: Object.freeze([]),
});

/**
 * The real sanitiser is an adapter over parse5 and belongs to the integrations
 * package's own tests. What this layer owes is the step a refusal is about, so
 * the fake refuses by body content and keeps everything else canonical.
 */
function sanitizer(
  refuseBodies: ReadonlySet<string> = new Set(),
): CampaignBodySanitizerPort {
  return Object.freeze({
    sanitizeBody: (html: string) =>
      refuseBodies.has(html)
        ? Object.freeze({
            ok: false as const,
            refusals: Object.freeze([
              Object.freeze({
                code: "link_scheme_refused" as const,
                href: "http://warp.example/product",
              }),
            ]),
          })
        : Object.freeze({
            html: `<p>${html}</p>`,
            links: Object.freeze([]),
            model: Object.freeze([]),
            ok: true as const,
            variables: Object.freeze(["{first_name}"] as const),
          }),
  });
}

function port(
  overrides: Partial<CampaignSequencePort> = {},
): CampaignSequencePort {
  return Object.freeze({
    loadCampaignSequence: vi
      .fn<CampaignSequencePort["loadCampaignSequence"]>()
      .mockResolvedValue(
        Object.freeze({
          outcome: "loaded",
          snapshot,
        }) satisfies LoadCampaignSequencePortResult,
      ),
    loadCampaignSequenceHistory: vi
      .fn<CampaignSequencePort["loadCampaignSequenceHistory"]>()
      .mockResolvedValue(
        Object.freeze({
          outcome: "loaded",
          snapshot: historySnapshot,
        }) satisfies LoadCampaignSequenceHistoryPortResult,
      ),
    loadCampaignSequenceVersion: vi
      .fn<CampaignSequencePort["loadCampaignSequenceVersion"]>()
      .mockResolvedValue(Object.freeze({ outcome: "version_not_found" })),
    saveCampaignSequence: vi
      .fn<CampaignSequencePort["saveCampaignSequence"]>()
      .mockResolvedValue(
        Object.freeze({
          campaignId,
          lockVersion: BigInt(1),
          outcome: "saved",
          versionId,
          versionNumber: 1,
        }) satisfies SaveCampaignSequencePortResult,
      ),
    ...overrides,
  });
}

function draft(
  overrides: Partial<CampaignSequenceStepDraft> = {},
): CampaignSequenceStepDraft {
  return Object.freeze({
    body: "Opening.",
    dayOffset: 0,
    subject: "quick one",
    ...overrides,
  });
}

const twoSteps = Object.freeze([
  draft(),
  draft({ body: "Following up.", dayOffset: 3, subject: null }),
]);

function command(steps: readonly CampaignSequenceStepDraft[] = twoSteps) {
  return {
    ...actor,
    correlationId: "66666666-6666-4666-8666-666666666666",
    expectedCurrentVersionId: null,
    expectedLockVersion: null,
    idempotencyKey: "save-1",
    origin: "cpl_edited" as const,
    provenance: null,
    restoredFromVersionId: null,
    roleId,
    steps,
  };
}

describe("reading a Role's sequence", () => {
  it("returns the snapshot the loader answered with", async () => {
    const result = await loadCampaignSequence(port(), actor, roleId);
    expect(result).toEqual({ ok: true, snapshot });
  });

  it("refuses a caller who is not an active Member", async () => {
    const result = await loadCampaignSequence(
      port({
        loadCampaignSequence: vi
          .fn<CampaignSequencePort["loadCampaignSequence"]>()
          .mockResolvedValue({ outcome: "actor_forbidden" }),
      }),
      actor,
      roleId,
    );
    expect(result).toEqual({
      error: { code: "campaign_sequence_forbidden", kind: "forbidden" },
      ok: false,
    });
  });

  it("reports an archived or missing Role as not found", async () => {
    const result = await loadCampaignSequence(
      port({
        loadCampaignSequence: vi
          .fn<CampaignSequencePort["loadCampaignSequence"]>()
          .mockResolvedValue({ outcome: "role_not_found" }),
      }),
      actor,
      roleId,
    );
    expect(result).toEqual({
      error: { code: "campaign_sequence_role_not_found", kind: "not_found" },
      ok: false,
    });
  });
});

describe("preparing a sequence for storage", () => {
  it("leaves manually supplied identity and closing review to the composed preview", () => {
    const prepared = prepareCampaignSequence(sanitizer(), [
      { ...twoSteps[0]!, body: "I'm Alex Morgan. Best, Alex Morgan" },
      twoSteps[1]!,
    ]);
    expect(prepared.ok).toBe(true);
  });
  it("stores the sanitised body and only the first step's subject", () => {
    const prepared = prepareCampaignSequence(sanitizer(), twoSteps);
    expect(prepared).toEqual({
      // What the sanitiser saw, for a caller that has to judge the copy rather
      // than only store it. The drafting agent's grounding check reads these.
      bodies: [
        { links: [], model: [] },
        { links: [], model: [] },
      ],
      ok: true,
      steps: [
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
          variables: ["{first_name}"],
        },
      ],
    });
  });

  // PRD V1-OUT-8: position is the rank by day offset, so which step carries the
  // subject follows the days rather than the order the editor posted.
  it("reads the subject off the step that goes out first, whatever the array order", () => {
    const prepared = prepareCampaignSequence(sanitizer(), [
      draft({ body: "Following up.", dayOffset: 3, subject: null }),
      draft(),
    ]);
    expect(prepared.ok).toBe(true);
    expect(
      prepared.ok ? prepared.steps.map((step) => step.subject) : [],
    ).toEqual([null, "quick one"]);
  });

  // The editor posts an empty string for a follow-up's untouched field, and a
  // sequence must not be refused for carrying a subject nobody wrote.
  it("treats a blank subject as no subject", () => {
    const prepared = prepareCampaignSequence(sanitizer(), [
      draft(),
      draft({ body: "Following up.", dayOffset: 3, subject: "   " }),
    ]);
    expect(prepared.ok).toBe(true);
  });

  it.each([null, "", "   "])(
    "saves a blank first subject %j as an explicit empty string",
    (subject) => {
      const prepared = prepareCampaignSequence(sanitizer(), [
        draft({ subject }),
        draft({ body: "Following up.", dayOffset: 3, subject: null }),
      ]);
      expect(prepared.ok).toBe(true);
      expect(
        prepared.ok ? prepared.steps.map((step) => step.subject) : [],
      ).toEqual(["", null]);
    },
  );

  it("refuses two steps on the same day, naming the later one", () => {
    const prepared = prepareCampaignSequence(sanitizer(), [
      draft(),
      draft({ body: "Following up.", dayOffset: 0, subject: null }),
    ]);
    expect(prepared.ok).toBe(false);
    expect(prepared.ok ? [] : prepared.refusal.shapeRefusals).toEqual([
      { code: "day_offset_not_after_previous", dayOffset: 0, stepNumber: 2 },
    ]);
  });

  // SC10: the sanitiser refuses a link without knowing which step it was
  // handed. The caller holding all three is the one that can say.
  it("attaches the step number to a refusal the sanitiser could not name", () => {
    const prepared = prepareCampaignSequence(
      sanitizer(new Set(["Following up."])),
      twoSteps,
    );
    expect(prepared.ok).toBe(false);
    expect(prepared.ok ? [] : prepared.refusal.bodyRefusals).toEqual([
      {
        refusal: {
          code: "link_scheme_refused",
          href: "http://warp.example/product",
        },
        stepNumber: 2,
      },
    ]);
  });

  it("reports a body refusal and a shape refusal together", () => {
    const prepared = prepareCampaignSequence(sanitizer(new Set(["Opening."])), [
      draft({ subject: "a".repeat(201) }),
      draft({ body: "Following up.", dayOffset: 3, subject: null }),
    ]);
    expect(prepared.ok).toBe(false);
    expect(prepared.ok ? 0 : prepared.refusal.bodyRefusals.length).toBe(1);
    expect(prepared.ok ? 0 : prepared.refusal.shapeRefusals.length).toBe(1);
  });
});

describe("saving a Role's sequence", () => {
  it("appends a version and reports the new lock", async () => {
    const result = await saveCampaignSequence(port(), sanitizer(), command());
    expect(result).toEqual({
      campaignId,
      lockVersion: BigInt(1),
      ok: true,
      outcome: "saved",
      versionId,
      versionNumber: 1,
    });
  });

  // A save that reached the database twice answers with the version it wrote
  // rather than being read as a second edit.
  it("passes a replay and a no-op through as successes", async () => {
    for (const outcome of ["replayed", "unchanged"] as const) {
      const result = await saveCampaignSequence(
        port({
          saveCampaignSequence: vi
            .fn<CampaignSequencePort["saveCampaignSequence"]>()
            .mockResolvedValue({
              campaignId,
              lockVersion: BigInt(1),
              outcome,
              versionId,
              versionNumber: 1,
            }),
        }),
        sanitizer(),
        command(),
      );
      expect(result).toEqual({
        campaignId,
        lockVersion: BigInt(1),
        ok: true,
        outcome,
        versionId,
        versionNumber: 1,
      });
    }
  });

  it("refuses a sequence of one step without sanitising anything", async () => {
    const sequencePort = port();
    const result = await saveCampaignSequence(sequencePort, sanitizer(), {
      ...command([draft()]),
    });
    expect(result).toEqual({
      error: {
        bodyRefusals: [],
        code: "invalid_sequence",
        kind: "validation",
        shapeRefusals: [{ code: "step_count_refused", stepCount: 1 }],
      },
      ok: false,
    });
    expect(sequencePort.saveCampaignSequence).not.toHaveBeenCalled();
  });

  it("refuses a fourth step without reaching the database", async () => {
    const sequencePort = port();
    const result = await saveCampaignSequence(
      sequencePort,
      sanitizer(),
      command([
        draft(),
        draft({ body: "b", dayOffset: 3, subject: null }),
        draft({ body: "c", dayOffset: 7, subject: null }),
        draft({ body: "d", dayOffset: 11, subject: null }),
      ]),
    );
    expect(result.ok).toBe(false);
    expect(sequencePort.saveCampaignSequence).not.toHaveBeenCalled();
  });

  it("maps every refusal the command can return", async () => {
    const expected = Object.freeze({
      actor_forbidden: {
        code: "campaign_sequence_forbidden",
        kind: "forbidden",
      },
      campaign_locked: { code: "campaign_locked", kind: "conflict" },
      conflict: { code: "campaign_sequence_conflict", kind: "conflict" },
      invalid_request: { code: "invalid_sequence", kind: "validation" },
      role_brain_not_approved: {
        code: "role_brain_not_approved",
        kind: "forbidden",
      },
      role_not_found: {
        code: "campaign_sequence_role_not_found",
        kind: "not_found",
      },
    });

    for (const [outcome, error] of Object.entries(expected)) {
      const result = await saveCampaignSequence(
        port({
          saveCampaignSequence: vi
            .fn<CampaignSequencePort["saveCampaignSequence"]>()
            .mockResolvedValue({
              campaignId: null,
              lockVersion: null,
              outcome: outcome as SaveCampaignSequencePortResult["outcome"],
              versionId: null,
              versionNumber: null,
            }),
        }),
        sanitizer(),
        command(),
      );
      expect(result).toEqual({ error, ok: false });
    }
  });

  // The command returns the four success fields together or none of them, so a
  // partial row is a contract violation rather than a state the screen shows.
  it("refuses a success the command did not fully describe", async () => {
    const result = await saveCampaignSequence(
      port({
        saveCampaignSequence: vi
          .fn<CampaignSequencePort["saveCampaignSequence"]>()
          .mockResolvedValue({
            campaignId,
            lockVersion: null,
            outcome: "saved",
            versionId,
            versionNumber: 1,
          }),
      }),
      sanitizer(),
      command(),
    );
    expect(result).toEqual({
      error: { code: "invalid_sequence", kind: "validation" },
      ok: false,
    });
  });
});

// PRD V1-OUT-36. The history is a second read rather than a wider load, and it
// maps the same three outcomes onto the same two refusals as the first one.
describe("reading the version history", () => {
  it("hands back every version the campaign has had", async () => {
    const result = await loadCampaignSequenceHistory(port(), actor, roleId);

    expect(result).toEqual({ ok: true, snapshot: historySnapshot });
  });

  it("refuses a Member who may not act on the Role", async () => {
    const result = await loadCampaignSequenceHistory(
      port({
        loadCampaignSequenceHistory: vi
          .fn<CampaignSequencePort["loadCampaignSequenceHistory"]>()
          .mockResolvedValue(Object.freeze({ outcome: "actor_forbidden" })),
      }),
      actor,
      roleId,
    );

    expect(result).toEqual({
      error: { code: "campaign_sequence_forbidden", kind: "forbidden" },
      ok: false,
    });
  });

  it("reports a Role it has no record of", async () => {
    const result = await loadCampaignSequenceHistory(
      port({
        loadCampaignSequenceHistory: vi
          .fn<CampaignSequencePort["loadCampaignSequenceHistory"]>()
          .mockResolvedValue(Object.freeze({ outcome: "role_not_found" })),
      }),
      actor,
      roleId,
    );

    expect(result).toEqual({
      error: { code: "campaign_sequence_role_not_found", kind: "not_found" },
      ok: false,
    });
  });
});

describe("reading one exact immutable version", () => {
  it("returns the addressed version and its source freshness", async () => {
    const stored = Object.freeze({
      authorName: "Sam Whitfield",
      companyBrainVersionId: null,
      createdAt: new Date("2026-09-02T15:00:00.000Z"),
      id: versionId,
      jobDescriptionVersionId: null,
      origin: "cpl_edited" as const,
      roleBrainVersionId: "77777777-7777-4777-8777-777777777777",
      steps: Object.freeze([]),
      versionNumber: 2,
    });
    const provenance = Object.freeze({
      companyBrainVersionIsCurrent: null,
      companyBrainVersionNumber: null,
      jobDescriptionVersionIsCurrent: null,
      jobDescriptionVersionNumber: null,
      roleBrainVersionIsCurrent: false,
      roleBrainVersionNumber: 1,
    });
    const result = await loadCampaignSequenceVersion(
      port({
        loadCampaignSequenceVersion: vi.fn().mockResolvedValue({
          outcome: "loaded",
          provenance,
          version: stored,
        }),
      }),
      actor,
      roleId,
      versionId,
    );

    expect(result).toEqual({ ok: true, provenance, version: stored });
  });

  it("maps a missing exact version to the restore-safe not-found error", async () => {
    const sequencePort = port();
    expect(
      await loadCampaignSequenceVersion(
        sequencePort,
        actor,
        roleId,
        "not-a-version",
      ),
    ).toEqual({
      error: { code: "campaign_sequence_version_not_found", kind: "not_found" },
      ok: false,
    });
    expect(sequencePort.loadCampaignSequenceVersion).toHaveBeenCalledWith(
      actor,
      roleId,
      "not-a-version",
    );
  });
});
