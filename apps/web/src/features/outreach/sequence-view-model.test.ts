// @vitest-environment node
import { describe, expect, it } from "vitest";

import type {
  CampaignCopyDraftStateSnapshot,
  CampaignSequenceSnapshot,
  CampaignVersionSnapshot,
} from "@provena/application";

import type { CampaignBodySanitizerPort } from "@provena/application";
import { sanitizeCampaignBodyTree } from "@provena/domain";

import { campaignCopyDraftErrorCodes } from "@provena/application";

import {
  toCampaignDraftFailure,
  toCampaignSequenceHistoryView,
  toCampaignSequenceView,
} from "@/features/outreach/sequence-view-model";

/**
 * A sanitiser that reads each stored body as one paragraph of literal text.
 * The real one is parse5 behind `@provena/integrations`, which pulls in
 * `server-only` and cannot be imported here; what the parse produces is covered
 * by the conformance table in that package. What this file covers is that the
 * projection asks for a document model at all and puts it on the right step.
 */
const sanitizer: CampaignBodySanitizerPort = Object.freeze({
  sanitizeBody: (html: string) =>
    sanitizeCampaignBodyTree([
      Object.freeze({
        attributes: Object.freeze([]),
        children: Object.freeze([
          Object.freeze({ kind: "text" as const, text: html }),
        ]),
        kind: "element" as const,
        tagName: "p",
      }),
    ]),
});

function project(
  snapshotValue: CampaignSequenceSnapshot,
  roleIdValue: string,
  nowValue: Date,
  draftValue: CampaignCopyDraftStateSnapshot | null = null,
  companyBrainPending = false,
) {
  return toCampaignSequenceView(
    snapshotValue,
    draftValue,
    companyBrainPending,
    roleIdValue,
    nowValue,
    sanitizer,
  );
}

const roleId = "11111111-1111-4111-8111-111111111111";
const campaignId = "22222222-2222-4222-8222-222222222222";
const versionId = "33333333-3333-4333-8333-333333333333";
const olderVersionId = "44444444-4444-4444-8444-444444444444";
const now = new Date("2026-09-04T12:00:00.000Z");

function step(position: number, dayOffset: number, subject: string | null) {
  return Object.freeze({
    body: `<p>Step ${position}.</p>`,
    dayOffset,
    id: `55555555-5555-4555-8555-55555555555${position}`,
    position,
    subject,
    variables: Object.freeze([]),
  });
}

function version(
  overrides: Partial<CampaignVersionSnapshot> = {},
): CampaignVersionSnapshot {
  return Object.freeze({
    authorName: "Sam Whitfield",
    companyBrainVersionId: null,
    createdAt: new Date("2026-09-02T15:00:00.000Z"),
    id: versionId,
    jobDescriptionVersionId: null,
    origin: "cpl_edited",
    roleBrainVersionId: null,
    steps: Object.freeze([
      step(1, 0, "quick one"),
      step(2, 3, null),
      step(3, 7, null),
    ]),
    versionNumber: 4,
    ...overrides,
  });
}

function snapshot(
  overrides: Partial<CampaignSequenceSnapshot> = {},
): CampaignSequenceSnapshot {
  return Object.freeze({
    campaignId,
    clientReviewedAt: null,
    clientReviewedByName: null,
    clientReviewedVersion: null,
    clientReviewedVersionId: null,
    companyDomain: null,
    currentVersion: version(),
    currentVersionId: versionId,
    jobDescriptionUrl: null,
    launchedAt: null,
    launchedVersionId: null,
    lockVersion: BigInt(4),
    roleBrainApproved: true,
    status: "draft",
    ...overrides,
  });
}

describe("the collapsed sequence line", () => {
  // CS1 stopped `setup_role_sending` writing an empty version 1, and the rows
  // it already wrote are immutable. Both mean "no sequence written yet".
  it("reads a null pointer and an empty version the same way", () => {
    for (const empty of [
      snapshot({ currentVersion: null, currentVersionId: null }),
      snapshot({ currentVersion: version({ steps: Object.freeze([]) }) }),
    ]) {
      expect(project(empty, roleId, now).summaryLine).toEqual({
        kind: "not_written",
      });
    }
  });

  // PRD E5, CS7. Approving the Brain asked for a draft and the Company's own
  // research answered with a wait, so the line says what is being waited on
  // rather than reporting a Role nobody has started.
  it("says drafting is waiting when the Company Brain is still being researched", () => {
    expect(
      project(
        snapshot({ currentVersion: null, currentVersionId: null }),
        roleId,
        now,
        null,
        true,
      ).summaryLine,
    ).toEqual({ kind: "awaiting_company_brain" });
  });

  // With no approved Brain the Company's research is not what drafting waits
  // on, and the card already says what is.
  it("does not blame the Company Brain when no Role Brain is approved", () => {
    expect(
      project(
        snapshot({
          currentVersion: null,
          currentVersionId: null,
          roleBrainApproved: false,
        }),
        roleId,
        now,
        null,
        true,
      ).summaryLine,
    ).toEqual({ kind: "not_written" });
  });

  // A draft that is running, or one that failed and was never answered, is
  // what the CPL came back for. The wait is only the state of a Role nothing
  // has been asked for.
  it("leads with a draft in flight rather than with the wait", () => {
    expect(
      project(
        snapshot({ currentVersion: null, currentVersionId: null }),
        roleId,
        now,
        draftState({ status: "pending" }),
        true,
      ).summaryLine,
    ).toEqual({
      companyBrainVersionNumber: 1,
      jobDescriptionVersionNumber: 3,
      kind: "drafting",
      roleBrainVersionNumber: 2,
    });
  });

  it("carries the wait onto the view for the card to explain", () => {
    expect(
      project(snapshot(), roleId, now, null, true).companyBrainPending,
    ).toBe(true);
  });

  it("reports a written sequence that no client has seen", () => {
    expect(project(snapshot(), roleId, now).summaryLine).toEqual({
      dayOffsets: [0, 3, 7],
      kind: "unreviewed",
      stepCount: 3,
    });
  });

  // PRD V1-OUT-28: the tick is a pointer at an exact version, so a sequence
  // that moved on since the client saw it is unreviewed again.
  it("reports a stale review as unreviewed", () => {
    expect(
      project(
        snapshot({
          clientReviewedAt: new Date("2026-09-02T16:10:00.000Z"),
          clientReviewedByName: "Sam Whitfield",
          clientReviewedVersionId: olderVersionId,
        }),
        roleId,
        now,
      ).summaryLine,
    ).toEqual({ dayOffsets: [0, 3, 7], kind: "unreviewed", stepCount: 3 });
  });

  it("names the reviewer and the day the client signed off", () => {
    expect(
      project(
        snapshot({
          clientReviewedAt: new Date("2026-09-02T16:10:00.000Z"),
          clientReviewedByName: "Sam Whitfield",
          clientReviewedVersionId: versionId,
        }),
        roleId,
        now,
      ).summaryLine,
    ).toEqual({
      kind: "reviewed",
      reviewedAt: "2026-09-02T16:10:00.000Z",
      reviewedBy: "Sam Whitfield",
      stepCount: 3,
    });
  });

  it("reports a launched campaign as live, with the version that is sending", () => {
    expect(
      project(
        snapshot({
          clientReviewedAt: new Date("2026-09-02T16:10:00.000Z"),
          clientReviewedByName: "Sam Whitfield",
          clientReviewedVersionId: versionId,
          launchedAt: new Date("2026-09-04T09:00:00.000Z"),
          launchedVersionId: versionId,
          status: "launched",
        }),
        roleId,
        now,
      ).summaryLine,
    ).toEqual({
      kind: "live",
      launchedAt: "2026-09-04T09:00:00.000Z",
      stepCount: 3,
      versionNumber: 4,
    });
  });

  // The operational trap: a paused campaign is dark, and the line has to say
  // so before it says anything about review or version.
  it("puts a pause ahead of every other fact", () => {
    expect(
      project(
        snapshot({
          clientReviewedAt: new Date("2026-09-02T16:10:00.000Z"),
          clientReviewedByName: "Sam Whitfield",
          clientReviewedVersionId: versionId,
          launchedAt: new Date("2026-09-04T09:00:00.000Z"),
          launchedVersionId: olderVersionId,
          status: "paused",
        }),
        roleId,
        now,
      ).summaryLine,
    ).toEqual({ kind: "paused_for_editing" });
  });
});

describe("the sequence view", () => {
  it("crosses the lock version as a decimal string and times as ISO", () => {
    const view = project(
      snapshot({ lockVersion: BigInt("9007199254740993") }),
      roleId,
      now,
    );
    expect(view.campaignLockVersion).toBe("9007199254740993");
    expect(view.generatedAt).toBe("2026-09-04T12:00:00.000Z");
    expect(view.currentVersion?.createdAt).toBe("2026-09-02T15:00:00.000Z");
  });

  it("carries no lock version for a Role whose campaign is not open", () => {
    const view = project(
      snapshot({
        campaignId: null,
        currentVersion: null,
        currentVersionId: null,
        lockVersion: null,
        status: null,
      }),
      roleId,
      now,
    );
    expect(view.campaignLockVersion).toBe(null);
    expect(view.summaryLine).toEqual({ kind: "not_written" });
  });

  // The editor renders the stored copy into a `contenteditable`, and this
  // deployable may not inject markup, so the body crosses as the document model
  // rather than as its canonical HTML.
  it("projects each step with its body as a document model", () => {
    const view = project(snapshot(), roleId, now);
    expect(view.currentVersion?.steps).toEqual([
      {
        body: [
          {
            children: [{ kind: "text", text: "<p>Step 1.</p>" }],
            kind: "paragraph",
          },
        ],
        dayOffset: 0,
        id: "55555555-5555-4555-8555-555555555551",
        position: 1,
        subject: "quick one",
        variables: [],
      },
      {
        body: [
          {
            children: [{ kind: "text", text: "<p>Step 2.</p>" }],
            kind: "paragraph",
          },
        ],
        dayOffset: 3,
        id: "55555555-5555-4555-8555-555555555552",
        position: 2,
        subject: null,
        variables: [],
      },
      {
        body: [
          {
            children: [{ kind: "text", text: "<p>Step 3.</p>" }],
            kind: "paragraph",
          },
        ],
        dayOffset: 7,
        id: "55555555-5555-4555-8555-555555555553",
        position: 3,
        subject: null,
        variables: [],
      },
    ]);
  });

  it("carries the Role Brain approval the editor is gated on", () => {
    expect(
      project(snapshot({ roleBrainApproved: false }), roleId, now)
        .roleBrainApproved,
    ).toBe(false);
  });
});

// SC9. The toolbar's two one-click inserts. Each is a finished `href` or
// nothing at all, so a control is either offered with an address the save
// command accepts or is not offered.
describe("the toolbar's link inserts", () => {
  it("carries the job description address and the composed domain", () => {
    expect(
      project(
        snapshot({
          companyDomain: "warp.dev",
          jobDescriptionUrl: "https://warp.dev/careers/senior-sdr",
        }),
        roleId,
        now,
      ).linkInserts,
    ).toEqual({
      companyDomainHref: "https://warp.dev",
      jobDescriptionHref: "https://warp.dev/careers/senior-sdr",
    });
  });

  it("offers neither when the Role and the Company carry neither", () => {
    expect(
      project(
        snapshot({ companyDomain: null, jobDescriptionUrl: null }),
        roleId,
        now,
      ).linkInserts,
    ).toEqual({ companyDomainHref: null, jobDescriptionHref: null });
  });

  it("offers each independently of the other", () => {
    expect(
      project(
        snapshot({ companyDomain: "warp.dev", jobDescriptionUrl: null }),
        roleId,
        now,
      ).linkInserts,
    ).toEqual({
      companyDomainHref: "https://warp.dev",
      jobDescriptionHref: null,
    });
  });

  // A stored address the copy policy would refuse is not offered rather than
  // inserted: a body refused by name for a link nobody typed is worse than a
  // control that is simply absent. Create Role refuses a non-https address
  // today, so this is the backstop and not the expected path.
  it.each([
    ["http://warp.dev/careers", "not https"],
    ["warp.dev/careers", "not an address at all"],
    ["https://{company_name}.dev", "carrying a variable"],
  ])("hides a job description address that is %s", (stored) => {
    expect(
      project(snapshot({ jobDescriptionUrl: stored }), roleId, now).linkInserts
        .jobDescriptionHref,
    ).toBeNull();
  });

  it("hides a stored domain that is not a hostname", () => {
    expect(
      project(snapshot({ companyDomain: "https://warp.dev" }), roleId, now)
        .linkInserts.companyDomainHref,
    ).toBeNull();
  });
});

/**
 * PRD V1-OUT-36 and `screens.md` SC20. Which version the client reviewed and
 * which one launched are marks on a row rather than separate lists, decided
 * here so the sheet cannot phrase the same pointer differently.
 */
describe("the version history", () => {
  function history(
    overrides: Partial<
      Parameters<typeof toCampaignSequenceHistoryView>[0]
    > = {},
  ) {
    return toCampaignSequenceHistoryView(
      Object.freeze({
        campaignId,
        clientReviewedVersionId: null,
        currentVersionId: versionId,
        launchedVersionId: null,
        truncated: false,
        versions: Object.freeze([
          version(),
          version({
            id: olderVersionId,
            origin: "agent_drafted",
            versionNumber: 3,
          }),
        ]),
        ...overrides,
      }),
      now,
      sanitizer,
    );
  }

  it("marks the current version and leaves the rest restorable", () => {
    expect(
      history().versions.map((entry) => ({
        isCurrent: entry.isCurrent,
        versionNumber: entry.versionNumber,
      })),
    ).toEqual([
      { isCurrent: true, versionNumber: 4 },
      { isCurrent: false, versionNumber: 3 },
    ]);
  });

  it("marks which version the client reviewed and which one launched", () => {
    const view = history({
      clientReviewedVersionId: olderVersionId,
      launchedVersionId: versionId,
    });

    expect(view.versions[0]).toMatchObject({
      isClientReviewed: false,
      isLaunched: true,
    });
    expect(view.versions[1]).toMatchObject({
      isClientReviewed: true,
      isLaunched: false,
    });
  });

  // SC21 reads a stored version, so its copy crosses as the document model the
  // sheet renders as elements rather than as markup nothing may inject.
  it("carries each version's copy as the document model", () => {
    expect(history().versions[1]?.steps[0]?.body).toEqual([
      {
        children: [{ kind: "text", text: "<p>Step 1.</p>" }],
        kind: "paragraph",
      },
    ]);
  });

  it("says when older versions were left behind, and stamps the read", () => {
    const view = history({ truncated: true });

    expect(view.truncated).toBe(true);
    expect(view.generatedAt).toBe(now.toISOString());
  });

  it("reads a Role whose campaign has not been opened as no versions", () => {
    expect(
      history({ campaignId: null, currentVersionId: null, versions: [] })
        .versions,
    ).toEqual([]);
  });
});

/**
 * `screens.md` E. The whole design is that this is arithmetic over two
 * pointers: nothing clears the tick, it stops naming the current version.
 */
describe("the client-review row", () => {
  const reviewedAt = new Date("2026-09-02T15:10:00.000Z");
  const olderVersionId = "44444444-4444-4444-8444-444444444444";

  it("reads unreviewed when nothing is attested", () => {
    expect(project(snapshot(), roleId, now).clientReview).toStrictEqual({
      kind: "not_reviewed",
    });
  });

  it("reads current when the attestation names the version on the screen", () => {
    expect(
      project(
        snapshot({
          clientReviewedAt: reviewedAt,
          clientReviewedByName: "Sam Whitfield",
          clientReviewedVersionId: versionId,
        }),
        roleId,
        now,
      ).clientReview,
    ).toStrictEqual({
      kind: "current",
      reviewedAt: reviewedAt.toISOString(),
      reviewedBy: "Sam Whitfield",
      versionNumber: 4,
    });
  });

  it("reads stale as soon as the pointers differ, with the copy to diff against", () => {
    const review = project(
      snapshot({
        clientReviewedAt: reviewedAt,
        clientReviewedByName: "Sam Whitfield",
        clientReviewedVersion: version({
          id: olderVersionId,
          versionNumber: 3,
        }),
        clientReviewedVersionId: olderVersionId,
      }),
      roleId,
      now,
    ).clientReview;

    expect(review.kind).toBe("stale");
    expect(review.kind === "stale" ? review.reviewedVersion?.id : null).toBe(
      olderVersionId,
    );
    expect(
      review.kind === "stale" ? review.reviewedVersion?.steps.length : null,
    ).toBe(3);
  });

  it("stays stale without a comparison when the older version cannot be read", () => {
    expect(
      project(
        snapshot({
          clientReviewedAt: reviewedAt,
          clientReviewedByName: null,
          clientReviewedVersionId: olderVersionId,
        }),
        roleId,
        now,
      ).clientReview,
    ).toStrictEqual({
      kind: "stale",
      reviewedAt: reviewedAt.toISOString(),
      reviewedBy: null,
      reviewedVersion: null,
    });
  });

  it("has nothing to offer when no copy has been written", () => {
    expect(
      project(
        snapshot({ currentVersion: null, currentVersionId: null }),
        roleId,
        now,
      ).clientReview,
    ).toStrictEqual({ kind: "unavailable" });
  });
});

function draftState(
  overrides: Partial<CampaignCopyDraftStateSnapshot> = {},
): CampaignCopyDraftStateSnapshot {
  return Object.freeze({
    baseStepPosition: null,
    companyBrainVersionNumber: 1,
    completedAt: null,
    createdAt: new Date("2026-09-04T11:00:00.000Z"),
    draftId: "66666666-6666-4666-8666-666666666666",
    errorCode: null,
    jobDescriptionVersionNumber: 3,
    producedVersionId: null,
    roleBrainVersionNumber: 2,
    scope: "sequence",
    status: "processing",
    triggerKind: "manual",
    ...overrides,
  });
}

/**
 * `architecture.md` §5.5. Six codes are visible states and the rest collapse
 * into one. Every code the application knows about is mapped here, so a code
 * added without deciding what the card says is caught by this table rather than
 * by a CPL reading a message about something else.
 */
describe("what a failed draft is called", () => {
  const expected = {
    campaign_copy_base_stale: "unknown",
    campaign_copy_campaign_locked: "unknown",
    campaign_copy_grounding_invalid: "unknown",
    campaign_copy_output_invalid: "invalidOutput",
    configuration_unavailable: "configuration",
    provider_authentication_failed: "unknown",
    provider_credits_exhausted: "credits",
    provider_permission_denied: "unknown",
    provider_rate_limited: "unknown",
    provider_refused: "refused",
    provider_timeout: "timeout",
    provider_unavailable: "unknown",
    provider_unknown_failure: "unknown",
    workflow_retries_exhausted: "exhausted",
  } as const;

  it("names every code the drafting commands may store", () => {
    expect(Object.keys(expected).sort()).toEqual(
      [...campaignCopyDraftErrorCodes].sort(),
    );
    for (const [code, failure] of Object.entries(expected)) {
      expect(toCampaignDraftFailure(code)).toBe(failure);
    }
  });

  it("reports a code a newer schema wrote as one it cannot name", () => {
    expect(toCampaignDraftFailure("provider_ate_the_homework")).toBe("unknown");
    expect(toCampaignDraftFailure(null)).toBe("unknown");
  });

  it("gives the six visible states six distinct names", () => {
    const visible = new Set(
      Object.values(expected).filter((failure) => failure !== "unknown"),
    );
    expect(visible.size).toBe(6);
  });
});

describe("saved draft source provenance", () => {
  it("projects source versions and warns when any pinned source moved on", () => {
    const projected = project(
      snapshot({
        currentVersion: version({
          companyBrainVersionId: "66666666-6666-4666-8666-666666666661",
          jobDescriptionVersionId: "66666666-6666-4666-8666-666666666662",
          roleBrainVersionId: "66666666-6666-4666-8666-666666666663",
        }),
        currentVersionProvenance: {
          companyBrainVersionIsCurrent: false,
          companyBrainVersionNumber: 5,
          jobDescriptionVersionIsCurrent: true,
          jobDescriptionVersionNumber: 3,
          roleBrainVersionIsCurrent: true,
          roleBrainVersionNumber: 8,
        },
      }),
      roleId,
      now,
    );

    expect(projected.currentVersion?.sourceProvenance).toEqual({
      companyBrainVersionNumber: 5,
      jobDescriptionVersionNumber: 3,
      roleBrainVersionNumber: 8,
      stale: true,
    });
  });
});

describe("the drafting rows of the collapsed line", () => {
  it("says which versions a running draft is reading", () => {
    const view = project(snapshot(), roleId, now, draftState());

    expect(view.summaryLine).toEqual({
      companyBrainVersionNumber: 1,
      jobDescriptionVersionNumber: 3,
      kind: "drafting",
      roleBrainVersionNumber: 2,
    });
    expect(view.draft?.inFlight).toBe(true);
    expect(view.draft?.failure).toBeNull();
  });

  it("leads with a draft in flight rather than with the copy underneath it", () => {
    const view = project(
      snapshot(),
      roleId,
      now,
      draftState({ status: "pending" }),
    );

    expect(view.summaryLine.kind).toBe("drafting");
  });

  it("keeps a launched campaign's line, because it is sending either way", () => {
    const view = project(
      snapshot({
        launchedAt: new Date("2026-09-03T09:00:00.000Z"),
        launchedVersionId: versionId,
        status: "launched",
      }),
      roleId,
      now,
      draftState(),
    );

    expect(view.summaryLine.kind).toBe("live");
  });

  it.each(["dead_lettered", "failed"] as const)(
    "reports a %s draft the CPL has not worked around",
    (status) => {
      const view = project(
        snapshot({ currentVersion: null, currentVersionId: null }),
        roleId,
        now,
        draftState({
          completedAt: new Date("2026-09-04T11:05:00.000Z"),
          errorCode: "provider_credits_exhausted",
          status,
        }),
      );

      expect(view.summaryLine).toEqual({
        failure: "credits",
        kind: "draft_failed",
      });
      expect(view.draft?.failure).toBe("credits");
    },
  );

  it("stops reporting a failure the CPL answered by writing the copy", () => {
    const view = project(
      // The stored version was saved after the draft was asked for, so the
      // agent's failure is no longer the state of the card.
      snapshot({
        currentVersion: version({
          createdAt: new Date("2026-09-04T12:30:00.000Z"),
        }),
      }),
      roleId,
      now,
      draftState({
        completedAt: new Date("2026-09-04T11:05:00.000Z"),
        errorCode: "provider_timeout",
        status: "failed",
      }),
    );

    expect(view.summaryLine.kind).toBe("unreviewed");
    expect(view.draft?.failure).toBeNull();
  });

  it("carries no draft at all when none has ever run", () => {
    expect(project(snapshot(), roleId, now).draft).toBeNull();
  });
});
