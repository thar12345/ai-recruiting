// @vitest-environment node
import { describe, expect, it } from "vitest";

import type {
  CampaignSequenceSnapshot,
  CampaignVersionSnapshot,
} from "@provena/application";

import type { CampaignBodySanitizerPort } from "@provena/application";
import { sanitizeCampaignBodyTree } from "@provena/domain";

import {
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
) {
  return toCampaignSequenceView(
    snapshotValue,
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
    currentVersion: version(),
    currentVersionId: versionId,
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
