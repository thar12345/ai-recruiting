import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

// The editor the card now renders reaches the Server Action module, which is
// `server-only`. Mocking the module keeps this file about what the card shows.
const actions = vi.hoisted(() => ({
  saveCampaignSequenceAction: vi.fn(),
}));
vi.mock("@/features/outreach/sequence-actions", () => actions);
const reviewActions = vi.hoisted(() => ({
  pauseCampaignAction: vi.fn(),
  resumeCampaignAction: vi.fn(),
  setCampaignClientReviewAction: vi.fn(),
}));
vi.mock("@/features/outreach/campaign-review-actions", () => reviewActions);

import englishMessages from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import { SequenceCard } from "./sequence-card";
import {
  SequenceMissingRoleCard,
  SequenceUnavailableCard,
} from "./sequence-unavailable-card";
import type {
  CampaignSequenceSummaryLine,
  CampaignSequenceVersionView,
  CampaignSequenceView,
} from "@/features/outreach/sequence-view-model";

const sequence = englishMessages.Product.Outreach.sequence;
const roleId = "11111111-1111-4111-8111-111111111111";
const campaignId = "22222222-2222-4222-8222-222222222222";
const versionId = "33333333-3333-4333-8333-333333333333";
const now = new Date("2026-09-04T12:00:00.000Z");

/**
 * The preview's own states are covered in `sequence-preview.test.tsx`; here it
 * is a required prop the card forwards, so one Role's worth of senders is
 * enough to render it.
 */
const previewContext = Object.freeze({
  companyName: "Warp",
  roleTitle: "Senior SDR",
  senders: Object.freeze([
    Object.freeze({
      email: "priya@warpcareers.example",
      firstName: "Priya",
      id: "55555555-5555-4555-8555-555555555551",
      lastName: "Nair",
      title: "Talent Partner",
    }),
  ]),
});

function step(position: number, dayOffset: number, subject: string | null) {
  return Object.freeze({
    body: Object.freeze([
      Object.freeze({
        children: Object.freeze([
          Object.freeze({ kind: "text" as const, text: `Step ${position}.` }),
        ]),
        kind: "paragraph" as const,
      }),
    ]),
    dayOffset,
    id: `44444444-4444-4444-8444-44444444444${position}`,
    position,
    subject,
    variables: Object.freeze([]),
  });
}

function version(
  overrides: Partial<CampaignSequenceVersionView> = {},
): CampaignSequenceVersionView {
  return Object.freeze({
    authorName: "Sam Whitfield",
    createdAt: "2026-09-02T15:00:00.000Z",
    id: versionId,
    origin: "cpl_edited",
    steps: Object.freeze([
      step(1, 0, "quick one"),
      step(2, 3, null),
      step(3, 7, null),
    ]),
    versionNumber: 4,
    ...overrides,
  });
}

function view(
  summaryLine: CampaignSequenceSummaryLine,
  overrides: Partial<CampaignSequenceView> = {},
): CampaignSequenceView {
  return Object.freeze({
    campaignId,
    campaignLockVersion: "4",
    clientReview: { kind: "not_reviewed" } as const,
    clientReviewedVersionId: null,
    currentVersion: version(),
    currentVersionId: versionId,
    generatedAt: now.toISOString(),
    roleBrainApproved: true,
    roleId,
    summaryLine,
    ...overrides,
  });
}

// `screens.md` A. At thirty Roles this line is read far more often than the
// card is opened, so every state is asserted on the line and its pill.
describe("the collapsed sequence line", () => {
  it("says nothing has been written, and shows no status pill", () => {
    renderWithIntl(
      <SequenceCard
        preview={previewContext}
        view={view(
          { kind: "not_written" },
          { currentVersion: null, currentVersionId: null },
        )}
      />,
    );
    expect(screen.getByText(sequence.summary.notWritten)).toBeVisible();
    expect(
      screen.queryByText(sequence.statuses.needsReview),
    ).not.toBeInTheDocument();
  });

  it("names the steps, their days and that no client has seen them", () => {
    renderWithIntl(
      <SequenceCard
        preview={previewContext}
        view={view({
          dayOffsets: [0, 3, 7],
          kind: "unreviewed",
          stepCount: 3,
        })}
      />,
    );
    expect(
      screen.getByText("3 steps · day 0, 3, and 7 · not client-reviewed"),
    ).toBeVisible();
    expect(screen.getByText(sequence.statuses.needsReview)).toBeVisible();
  });

  it("names the reviewer and the day they signed off", () => {
    renderWithIntl(
      <SequenceCard
        preview={previewContext}
        view={view({
          kind: "reviewed",
          reviewedAt: "2026-09-02T16:10:00.000Z",
          reviewedBy: "Sam Whitfield",
          stepCount: 3,
        })}
      />,
    );
    expect(
      screen.getByText("3 steps · reviewed by Sam Whitfield, Sep 2, 2026"),
    ).toBeVisible();
    expect(screen.getByText(sequence.statuses.clientReviewed)).toBeVisible();
  });

  it("falls back to an unattributed review when the reviewer cannot be named", () => {
    renderWithIntl(
      <SequenceCard
        preview={previewContext}
        view={view({
          kind: "reviewed",
          reviewedAt: "2026-09-02T16:10:00.000Z",
          reviewedBy: null,
          stepCount: 3,
        })}
      />,
    );
    expect(
      screen.getByText("3 steps · client-reviewed Sep 2, 2026"),
    ).toBeVisible();
  });

  it("says since when a live campaign has been sending, and which version", () => {
    renderWithIntl(
      <SequenceCard
        preview={previewContext}
        view={view({
          kind: "live",
          launchedAt: "2026-09-04T09:00:00.000Z",
          stepCount: 3,
          versionNumber: 4,
        })}
      />,
    );
    expect(
      screen.getByText("3 steps · live since Sep 4, 2026 · v4"),
    ).toBeVisible();
    expect(screen.getByText(sequence.statuses.live)).toBeVisible();
  });

  // The operational trap in `screens.md`: a paused campaign is dark, and the
  // line has to say that rather than merely "paused".
  it("says nothing is sending while the campaign is paused", () => {
    renderWithIntl(
      <SequenceCard
        preview={previewContext}
        view={view({ kind: "paused_for_editing" })}
      />,
    );
    expect(screen.getByText(sequence.summary.pausedForEditing)).toBeVisible();
    expect(screen.getByText(sequence.statuses.paused)).toBeVisible();
    expect(screen.getByText(sequence.paused.alertTitle)).toBeVisible();
    expect(screen.getByText(sequence.paused.alertDescription)).toBeVisible();
  });

  // SC5. A live campaign is read-only and carries the one action that makes
  // it editable again.
  it("offers a live campaign the pause and no tick", () => {
    renderWithIntl(
      <SequenceCard
        preview={previewContext}
        view={view({
          kind: "live",
          launchedAt: "2026-09-04T09:00:00.000Z",
          stepCount: 3,
          versionNumber: 4,
        })}
      />,
    );
    // A live card opens collapsed, and SC5's one action lives in the card it
    // expands into.
    fireEvent.click(screen.getByRole("button", { name: sequence.toggle }));
    expect(
      screen.getByRole("button", { name: sequence.live.pause }),
    ).toBeVisible();
    expect(
      screen.queryByRole("checkbox", { name: sequence.review.checkboxLabel }),
    ).not.toBeInTheDocument();
  });

  // The paused card's resume carries the attestation, so the tick is not
  // offered beside it: it would be refused while the campaign is paused.
  it("offers a paused campaign the resume rather than the tick", () => {
    renderWithIntl(
      <SequenceCard
        preview={previewContext}
        view={view({ kind: "paused_for_editing" })}
      />,
    );
    expect(
      screen.getByRole("button", { name: sequence.resume.saveAndResume }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: sequence.resume.saveOnly }),
    ).toBeVisible();
    expect(
      screen.queryByRole("checkbox", { name: sequence.review.checkboxLabel }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: sequence.live.pause }),
    ).not.toBeInTheDocument();
  });
});

describe("the expanded sequence card", () => {
  // The read-only list is what a CPL sees when the card cannot be edited. A
  // Brain that is a draft again after an edit is that state with copy already
  // written, which is why this reads the stored steps rather than the editor.
  it("shows the version, who wrote it and each step's day and subject", () => {
    renderWithIntl(
      <SequenceCard
        preview={previewContext}
        view={view(
          { dayOffsets: [0, 3, 7], kind: "unreviewed", stepCount: 3 },
          { roleBrainApproved: false },
        )}
      />,
    );
    expect(
      screen.getByText(
        "Version 4 · Edited · Sam Whitfield · Sep 2, 2026, 03:00 PM",
      ),
    ).toBeVisible();

    const steps = screen.getAllByRole("listitem");
    expect(steps).toHaveLength(3);
    expect(within(steps[0]!).getByText("Step 1")).toBeVisible();
    expect(within(steps[0]!).getByText("Day 0")).toBeVisible();
    expect(within(steps[0]!).getByText("Subject: quick one")).toBeVisible();
    // PRD V1-OUT-32: only the first email carries a subject; the follow-ups
    // reply on its thread, so the card says that rather than showing a field.
    expect(
      within(steps[1]!).getByText(sequence.steps.inheritedSubject),
    ).toBeVisible();
    expect(within(steps[2]!).getByText("Day 7")).toBeVisible();
  });

  // `app.members.display_name` is nullable, so a version whose author cannot be
  // named is still a version and still says when it was written.
  it("drops the author from the provenance line when it has no name", () => {
    renderWithIntl(
      <SequenceCard
        preview={previewContext}
        view={view(
          { dayOffsets: [0, 3, 7], kind: "unreviewed", stepCount: 3 },
          { currentVersion: version({ authorName: null }) },
        )}
      />,
    );
    expect(
      screen.getByText("Version 4 · Edited · Sep 2, 2026, 03:00 PM"),
    ).toBeVisible();
  });

  it("offers an empty state when no copy has been written", () => {
    renderWithIntl(
      <SequenceCard
        preview={previewContext}
        view={view(
          { kind: "not_written" },
          {
            currentVersion: null,
            currentVersionId: null,
            roleBrainApproved: false,
          },
        )}
      />,
    );
    expect(screen.getByText(sequence.empty.title)).toBeVisible();
    expect(screen.getByText(sequence.empty.description)).toBeVisible();
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
  });

  // PRD V1-OUT-27. `private.save_campaign_sequence` refuses a Role whose Brain
  // is still a draft, so the card says why rather than implying it would work.
  it("says why nothing can be written while the Role Brain is a draft", () => {
    renderWithIntl(
      <SequenceCard
        preview={previewContext}
        view={view({ kind: "not_written" }, { roleBrainApproved: false })}
      />,
    );
    expect(screen.getByText(sequence.brainLocked.title)).toBeVisible();
    expect(screen.getByText(sequence.brainLocked.description)).toBeVisible();
  });

  it("does not mention the Brain once it is approved", () => {
    renderWithIntl(
      <SequenceCard
        preview={previewContext}
        view={view({ kind: "not_written" })}
      />,
    );
    expect(
      screen.queryByText(sequence.brainLocked.title),
    ).not.toBeInTheDocument();
  });

  // PRD V1-OUT-8. An approved Brain is what turns the card into the editor,
  // and a launched campaign keeps it read-only whatever the Brain says.
  it("becomes the editor once the Brain is approved, and not before", () => {
    const { unmount } = renderWithIntl(
      <SequenceCard
        preview={previewContext}
        view={view(
          { dayOffsets: [0, 3, 7], kind: "unreviewed", stepCount: 3 },
          { roleBrainApproved: false },
        )}
      />,
    );
    expect(
      screen.queryByRole("button", { name: sequence.editor.save }),
    ).not.toBeInTheDocument();
    unmount();

    renderWithIntl(
      <SequenceCard
        preview={previewContext}
        view={view({
          dayOffsets: [0, 3, 7],
          kind: "unreviewed",
          stepCount: 3,
        })}
      />,
    );
    expect(
      screen.getByRole("button", { name: sequence.editor.save }),
    ).toBeVisible();
  });

  // A reviewed or live sequence collapses so the tab leads with what is next.
  it("opens on the states a CPL came to act on and stays shut on the others", () => {
    const { unmount } = renderWithIntl(
      <SequenceCard
        preview={previewContext}
        view={view(
          { dayOffsets: [0, 3, 7], kind: "unreviewed", stepCount: 3 },
          { roleBrainApproved: false },
        )}
      />,
    );
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    unmount();

    renderWithIntl(
      <SequenceCard
        preview={previewContext}
        view={view(
          {
            kind: "reviewed",
            reviewedAt: "2026-09-02T16:10:00.000Z",
            reviewedBy: "Sam Whitfield",
            stepCount: 3,
          },
          { roleBrainApproved: false },
        )}
      />,
    );
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: sequence.toggle }));
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
  });
});

// The two halves of the tab fail independently: a sequence that cannot be read
// leaves the sending cards standing, and says nothing about the copy it could
// not see.
describe("the sequence card when its own read failed", () => {
  it("reports the read failure without describing the copy", () => {
    renderWithIntl(<SequenceUnavailableCard />);
    expect(screen.getByRole("alert")).toHaveTextContent(
      sequence.unavailableTitle,
    );
    expect(
      screen.queryByText(sequence.summary.notWritten),
    ).not.toBeInTheDocument();
  });

  it("reports a Role it has no record of", () => {
    renderWithIntl(<SequenceMissingRoleCard />);
    expect(screen.getByText(sequence.missingRoleTitle)).toBeVisible();
    expect(screen.getByText(sequence.missingRoleDescription)).toBeVisible();
  });
});
