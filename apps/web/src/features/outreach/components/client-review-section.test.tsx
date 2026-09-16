import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The section reaches the Server Action module, which is `server-only`.
// Mocking it keeps this file about what the tick shows and what it posts.
const reviewActions = vi.hoisted(() => ({
  pauseCampaignAction: vi.fn(),
  resumeCampaignAction: vi.fn(),
  setCampaignClientReviewAction: vi.fn(),
}));
vi.mock("@/features/outreach/campaign-review-actions", () => reviewActions);

import englishMessages from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import {
  ClientReviewFeedback,
  ClientReviewSection,
} from "./client-review-section";
import type { CampaignReviewMutationState } from "@/features/outreach/campaign-review-action-state";
import type {
  CampaignClientReviewView,
  CampaignSequenceStepView,
  CampaignSequenceVersionView,
  CampaignSequenceView,
} from "@/features/outreach/sequence-view-model";

/**
 * `screens.md` E. The tick is a pointer at a version, so the two states this
 * file is really about are "reviewed, and it is still this copy" and
 * "reviewed, and it no longer is" -- the second reached with nothing having
 * cleared anything.
 */

const sequence = englishMessages.Product.Outreach.sequence;
const roleId = "11111111-1111-4111-8111-111111111111";
const versionId = "33333333-3333-4333-8333-333333333333";
const reviewedVersionId = "44444444-4444-4444-8444-444444444444";

describe("campaign-control feedback reports intent, not provider confirmation", () => {
  it.each([
    [
      "paused",
      "Pause requested. Sending may continue until Instantly confirms the pause.",
    ],
    [
      "resumed",
      "Resume requested. Check Sending progress for Instantly confirmation.",
    ],
  ] as const)(
    "keeps %s feedback honest before provider readback",
    (code, copy) => {
      renderWithIntl(
        <ClientReviewFeedback
          id="synthetic-control-feedback"
          state={{ status: "success", code }}
        />,
      );
      expect(screen.getByRole("status")).toHaveTextContent(copy);
      expect(screen.getByRole("status")).not.toHaveTextContent(
        /Nothing is sending|one going out/u,
      );
    },
  );
});

function step(
  id: string,
  position: number,
  dayOffset: number,
  subject: string | null,
  text: string,
): CampaignSequenceStepView {
  return Object.freeze({
    body: Object.freeze([
      Object.freeze({
        children: Object.freeze([
          Object.freeze({ kind: "text" as const, text }),
        ]),
        kind: "paragraph" as const,
      }),
    ]),
    dayOffset,
    id,
    position,
    subject,
    variables: Object.freeze([]),
  });
}

function version(
  id: string,
  versionNumber: number,
  firstBody: string,
): CampaignSequenceVersionView {
  return Object.freeze({
    authorName: "Sam Whitfield",
    createdAt: "2026-09-02T15:00:00.000Z",
    id,
    origin: "cpl_edited" as const,
    steps: Object.freeze([
      step(`${id}-1`, 1, 0, "quick one", firstBody),
      step(`${id}-2`, 2, 3, null, "Floating this back up."),
    ]),
    versionNumber,
  });
}

function view(clientReview: CampaignClientReviewView): CampaignSequenceView {
  return Object.freeze({
    campaignId: "22222222-2222-4222-8222-222222222222",
    campaignLockVersion: "4",
    clientReview,
    clientReviewedVersionId:
      clientReview.kind === "unavailable" ||
      clientReview.kind === "not_reviewed"
        ? null
        : reviewedVersionId,
    currentVersion: version(versionId, 5, "We are hiring two engineers."),
    companyBrainPending: false,
    currentVersionId: versionId,
    draft: null,
    generatedAt: "2026-09-04T12:00:00.000Z",
    linkInserts: { companyDomainHref: null, jobDescriptionHref: null },
    roleBrainApproved: true,
    roleId,
    summaryLine: Object.freeze({
      dayOffsets: Object.freeze([0, 3]),
      kind: "unreviewed" as const,
      stepCount: 2,
    }),
  });
}

const staleReview: CampaignClientReviewView = Object.freeze({
  kind: "stale",
  reviewedAt: "2026-09-02T15:10:00.000Z",
  reviewedBy: "Sam Whitfield",
  reviewedVersion: version(reviewedVersionId, 4, "We are hiring one engineer."),
});

function checkbox(): HTMLElement {
  return screen.getByRole("checkbox", { name: sequence.review.checkboxLabel });
}

async function resolveWith(state: CampaignReviewMutationState): Promise<void> {
  reviewActions.setCampaignClientReviewAction.mockResolvedValue(state);
  await waitFor(() =>
    expect(reviewActions.setCampaignClientReviewAction).toHaveBeenCalled(),
  );
}

describe("the client-review tick", () => {
  beforeEach(() => {
    reviewActions.setCampaignClientReviewAction.mockReset();
    reviewActions.setCampaignClientReviewAction.mockResolvedValue({
      code: "reviewed",
      status: "success",
    });
  });

  it("has an accessible name in server HTML before hydration", () => {
    const container = document.createElement("div");
    container.innerHTML = renderToStaticMarkup(
      <NextIntlClientProvider
        locale="en"
        messages={englishMessages}
        now={new Date("2026-01-01T00:00:00.000Z")}
        timeZone="UTC"
      >
        <ClientReviewSection view={view({ kind: "not_reviewed" })} />
      </NextIntlClientProvider>,
    );

    expect(within(container).getByRole("checkbox")).toHaveAccessibleName(
      sequence.review.checkboxLabel,
    );
  });

  // SC17.
  it("offers an unticked box and says what ticking attests", () => {
    renderWithIntl(
      <ClientReviewSection view={view({ kind: "not_reviewed" })} />,
    );
    expect(checkbox()).not.toBeChecked();
    expect(screen.getByText(sequence.review.notReviewed)).toBeVisible();
  });

  // SC18.
  it("shows who signed the current version off, and when", () => {
    renderWithIntl(
      <ClientReviewSection
        view={view({
          kind: "current",
          reviewedAt: "2026-09-02T15:10:00.000Z",
          reviewedBy: "Sam Whitfield",
          versionNumber: 5,
        })}
      />,
    );
    expect(checkbox()).toBeChecked();
    expect(screen.getByText(/Sam Whitfield/u)).toBeVisible();
    expect(screen.getByText(/version 5/u)).toBeVisible();
  });

  it("submits a first tick without a dialog, because there is nothing to compare", async () => {
    renderWithIntl(
      <ClientReviewSection view={view({ kind: "not_reviewed" })} />,
    );
    fireEvent.click(checkbox());
    await resolveWith({ code: "reviewed", status: "success" });

    const [, formData] =
      reviewActions.setCampaignClientReviewAction.mock.calls[0]!;
    expect(formData.get("reviewed")).toBe("true");
    expect(formData.get("versionId")).toBe(versionId);
    expect(formData.get("lockVersion")).toBe("4");
  });

  it("posts a withdrawal when the tick is cleared", async () => {
    renderWithIntl(
      <ClientReviewSection
        view={view({
          kind: "current",
          reviewedAt: "2026-09-02T15:10:00.000Z",
          reviewedBy: null,
          versionNumber: 5,
        })}
      />,
    );
    fireEvent.click(checkbox());
    await resolveWith({ code: "withdrawn", status: "success" });

    const [, formData] =
      reviewActions.setCampaignClientReviewAction.mock.calls[0]!;
    expect(formData.get("reviewed")).toBe("false");
  });

  it("says the tick went stale without anything having cleared it", () => {
    renderWithIntl(<ClientReviewSection view={view(staleReview)} />);
    expect(checkbox()).not.toBeChecked();
    expect(
      screen.getByText(sequence.review.stale.replace("{version, number}", "4")),
    ).toBeVisible();
  });

  // SC19. The re-tick is the one that has to show what changed first.
  it("opens the diff instead of ticking, and names the changed lines", () => {
    renderWithIntl(<ClientReviewSection view={view(staleReview)} />);
    fireEvent.click(checkbox());

    expect(reviewActions.setCampaignClientReviewAction).not.toHaveBeenCalled();
    const dialog = screen.getByRole("dialog", {
      name: sequence.retick.title,
    });
    const stepDiff = within(dialog).getByRole("region", { name: "Step 1" });
    expect(
      within(stepDiff).getByText("We are hiring one engineer."),
    ).toBeVisible();
    expect(
      within(stepDiff).getByText("We are hiring two engineers."),
    ).toBeVisible();
    expect(within(dialog).getByText(sequence.retick.guidance)).toBeVisible();
    // The unchanged follow-up is not a step the client has to be told about.
    expect(
      within(dialog).queryByRole("region", { name: "Step 2" }),
    ).not.toBeInTheDocument();
  });

  it("records the tick from the dialog against the version on the screen", async () => {
    renderWithIntl(<ClientReviewSection view={view(staleReview)} />);
    fireEvent.click(checkbox());
    fireEvent.click(
      within(
        screen.getByRole("dialog", { name: sequence.retick.title }),
      ).getByRole("button", { name: sequence.retick.confirm }),
    );
    await resolveWith({ code: "reviewed", status: "success" });

    const [, formData] =
      reviewActions.setCampaignClientReviewAction.mock.calls[0]!;
    expect(formData.get("reviewed")).toBe("true");
    expect(formData.get("versionId")).toBe(versionId);
  });

  it("says why a tick was refused while the campaign is live", async () => {
    renderWithIntl(
      <ClientReviewSection view={view({ kind: "not_reviewed" })} />,
    );
    reviewActions.setCampaignClientReviewAction.mockResolvedValue({
      code: "campaign-live",
      status: "error",
    });
    fireEvent.click(checkbox());

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        sequence.review.feedback["campaign-live"],
      ),
    );
  });

  it("renders nothing when there is no copy to review", () => {
    const { container } = renderWithIntl(
      <ClientReviewSection view={view({ kind: "unavailable" })} />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
