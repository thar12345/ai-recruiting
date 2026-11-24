import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  refreshNow: vi.fn(),
  resolve: vi.fn(),
}));

vi.mock("../triage-linkedin-review-actions", () => ({
  resolveLinkedInReviewAction: mocks.resolve,
}));
vi.mock("./triage-refresher", () => ({
  useTriageRefresher: () => ({ refreshNow: mocks.refreshNow }),
}));

import englishMessages from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import { emptyTriageSearchQuery } from "../triage-search-params";
import type { LinkedInReviewDetailView } from "../linkedin-review-view-model";
import { LinkedInReviewList } from "./linkedin-review-list";
import { LinkedInReviewPane } from "./linkedin-review-panel";

const copy = englishMessages.Product.Triage.linkedinReview;
const observationId = "33333333-3333-4333-8333-333333333333";
const first = "66666666-6666-4666-8666-666666666666";
const second = "77777777-7777-4777-8777-777777777777";
const conversationId = "88888888-8888-4888-8888-888888888888";

function review(
  overrides: Partial<LinkedInReviewDetailView> = {},
): LinkedInReviewDetailView {
  return {
    body: "Happy to chat next week.",
    choices: [
      {
        candidateName: "Priya Shah",
        companyName: "Warp",
        enrollmentId: first,
        roleTitle: "Staff Engineer",
      },
      {
        candidateName: "Priya Shah",
        companyName: "Warp",
        enrollmentId: second,
        roleTitle: "Platform Lead",
      },
    ],
    companyName: "Warp",
    observationId,
    occurredAt: "2026-11-23T09:00:00.000Z",
    reasonCode: "direction_unproven",
    roleTitle: "Staff Engineer",
    version: 1,
    ...overrides,
  };
}

function pane(
  data: Parameters<typeof LinkedInReviewPane>[0]["data"],
  reviewId = observationId,
) {
  return (
    <LinkedInReviewPane
      data={data}
      listHref="/triage?tab=unmatched"
      reviewId={reviewId}
    />
  );
}

function renderPanel(view: LinkedInReviewDetailView = review()) {
  return renderWithIntl(pane({ status: "ready", view }));
}

function region() {
  return screen.getByRole("region", { name: copy.panel.title });
}

beforeEach(() => {
  mocks.resolve.mockReset();
  mocks.refreshNow.mockReset();
});

describe("LinkedInReviewPane", () => {
  it("says the message needs review and outreach is stopped, never that it is a reply", () => {
    renderPanel();
    const pane = region();
    expect(
      within(pane).getByRole("heading", { level: 2, name: copy.panel.title }),
    ).toBeVisible();
    expect(pane).toHaveTextContent(
      "Needs review — LinkedIn outreach for these candidates is stopped and does not resume on its own.",
    );
    expect(pane).toHaveTextContent(copy.panel.notAReply);
    expect(pane).toHaveTextContent(copy.panel.reasons.direction_unproven);
    expect(within(pane).getByText("Happy to chat next week.")).toBeVisible();
    // Headings step 2 → 3 with no gap.
    expect(
      within(pane)
        .getAllByRole("heading")
        .map((heading) => heading.tagName),
    ).toEqual(["H2", "H3", "H3", "H3"]);
    expect(pane).not.toHaveTextContent(/assistant|interested/iu);
  });

  it("names a fail-closed reduction truthfully", () => {
    renderPanel(review({ reasonCode: "reduction_failed" }));
    expect(region()).toHaveTextContent(copy.panel.reasons.reduction_failed);
    expect(region()).toHaveTextContent(copy.panel.notAReply);
  });

  it("names a single candidate in the singular", () => {
    renderPanel(review({ choices: [review().choices[0]!] }));
    expect(region()).toHaveTextContent(
      "LinkedIn outreach for this candidate is stopped",
    );
  });

  it("draws missing content as unavailable, never as an empty message", () => {
    renderPanel(review({ body: null }));
    expect(region()).toHaveTextContent(copy.panel.bodyUnavailable);
  });

  it("explains Link and asks for a choice before sending anything", () => {
    renderPanel();
    expect(region()).toHaveTextContent(copy.panel.link.description);
    fireEvent.click(
      screen.getByRole("button", { name: copy.panel.link.confirm }),
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      copy.panel.link.chooseFirst,
    );
    expect(mocks.resolve).not.toHaveBeenCalled();
  });

  it("links to the chosen enrollment and offers its Role conversation", async () => {
    mocks.resolve.mockResolvedValue({
      conversationId,
      conversationReadable: true,
      status: "linked",
    });
    const { rerender } = renderPanel();
    fireEvent.click(
      screen.getByRole("radio", {
        name: "Priya Shah · Platform Lead at Warp",
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: copy.panel.link.confirm }),
    );
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(copy.panel.linked),
    );
    expect(mocks.resolve).toHaveBeenCalledWith({
      enrollmentId: second,
      expectedVersion: 1,
      idempotencyKey: expect.any(String),
      kind: "link",
      note: "",
      observationId,
    });
    await waitFor(() => expect(screen.getByRole("status")).toHaveFocus());
    expect(
      screen.getByRole("link", { name: copy.panel.openConversation }),
    ).toHaveAttribute("href", `/triage?thread=${conversationId}`);
    expect(
      screen.queryByRole("button", { name: copy.panel.dismiss.confirm }),
    ).toBeNull();
    expect(
      screen.getByRole("region", { name: copy.panel.resolvedTitle }),
    ).toBeVisible();
    // The refresh after the link reads the review as no longer pending; the
    // Member's own outcome stays, never a not-found state.
    rerender(pane({ status: "not_found" }));
    expect(screen.getByRole("status")).toHaveTextContent(copy.panel.linked);
    expect(screen.queryByText(copy.panel.notFound)).toBeNull();
    expect(
      screen.getByRole("link", { name: copy.panel.openConversation }),
    ).toBeVisible();
    // Another review in the address draws its own state again.
    rerender(pane({ status: "not_found" }, second));
    expect(screen.getByText(copy.panel.notFound)).toBeVisible();
  });

  it("says when the linked conversation does not open in Triage yet", async () => {
    mocks.resolve.mockResolvedValue({
      conversationId,
      conversationReadable: false,
      status: "linked",
    });
    renderPanel();
    fireEvent.click(
      screen.getByRole("radio", {
        name: "Priya Shah · Staff Engineer at Warp",
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: copy.panel.link.confirm }),
    );
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(copy.panel.linked),
    );
    expect(screen.getByText(copy.panel.conversationPending)).toBeVisible();
    expect(
      screen.queryByRole("link", { name: copy.panel.openConversation }),
    ).toBeNull();
    expect(
      screen.getByRole("link", { name: copy.panel.backToUnmatched }),
    ).toHaveAttribute("href", "/triage?tab=unmatched");
  });

  it("dismisses with its note, says outreach did not resume, and offers no undo", async () => {
    mocks.resolve.mockResolvedValue({ status: "dismissed" });
    const { rerender } = renderPanel();
    expect(region()).toHaveTextContent(copy.panel.dismiss.description);
    fireEvent.change(
      screen.getByRole("textbox", { name: copy.panel.dismiss.noteLabel }),
      { target: { value: "Agency recruiter" } },
    );
    fireEvent.click(
      screen.getByRole("button", { name: copy.panel.dismiss.confirm }),
    );
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        copy.panel.dismissed,
      ),
    );
    expect(mocks.resolve).toHaveBeenCalledWith(
      expect.objectContaining({
        enrollmentId: null,
        kind: "dismiss",
        note: "Agency recruiter",
      }),
    );
    expect(
      screen.queryByRole("link", { name: copy.panel.openConversation }),
    ).toBeNull();
    await waitFor(() => expect(screen.getByRole("status")).toHaveFocus());
    rerender(pane({ status: "not_found" }));
    expect(screen.getByRole("status")).toHaveTextContent(copy.panel.dismissed);
    expect(screen.queryByText(copy.panel.notFound)).toBeNull();
  });

  it("replays the same intent with the same key after a failed save", async () => {
    mocks.resolve.mockResolvedValue({ code: "unavailable", status: "error" });
    renderPanel();
    const dismiss = screen.getByRole("button", {
      name: copy.panel.dismiss.confirm,
    });
    fireEvent.click(dismiss);
    await waitFor(() => expect(mocks.resolve).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(dismiss).not.toBeDisabled());
    fireEvent.click(dismiss);
    await waitFor(() => expect(mocks.resolve).toHaveBeenCalledTimes(2));
    expect(mocks.resolve.mock.calls[0]![0].idempotencyKey).toBe(
      mocks.resolve.mock.calls[1]![0].idempotencyKey,
    );
  });

  it.each([
    ["conflict", true],
    ["already_resolved", true],
    ["choice_not_offered", true],
    ["incomplete", false],
    ["unavailable", false],
  ] as const)("draws %s truthfully", async (code, reload) => {
    mocks.resolve.mockResolvedValue({ code, status: "error" });
    renderPanel();
    fireEvent.click(
      screen.getByRole("button", { name: copy.panel.dismiss.confirm }),
    );
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        copy.panel.errors[code],
      ),
    );
    const button = screen.queryByRole("button", { name: copy.panel.reload });
    if (reload) {
      fireEvent.click(button!);
      expect(mocks.refreshNow).toHaveBeenCalledOnce();
    } else expect(button).toBeNull();
  });

  it("refuses an over-long note before sending it", () => {
    renderPanel();
    fireEvent.change(
      screen.getByRole("textbox", { name: copy.panel.dismiss.noteLabel }),
      { target: { value: "x".repeat(2001) } },
    );
    fireEvent.click(
      screen.getByRole("button", { name: copy.panel.dismiss.confirm }),
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Keep the note to 2,000 characters or fewer.",
    );
    expect(mocks.resolve).not.toHaveBeenCalled();
  });

  it("offers only Dismiss when no candidate can be chosen", () => {
    renderPanel(review({ choices: [] }));
    expect(region()).toHaveTextContent(copy.panel.link.noChoices);
    expect(
      screen.queryByRole("button", { name: copy.panel.link.confirm }),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: copy.panel.dismiss.confirm }),
    ).toBeVisible();
  });

  it("draws loading, unavailable and not found as their own states", () => {
    const { rerender } = renderWithIntl(
      <LinkedInReviewPane
        data={null}
        listHref="/triage"
        reviewId={observationId}
      />,
    );
    expect(screen.getByRole("status")).toHaveAttribute("aria-busy", "true");
    rerender(
      <LinkedInReviewPane
        data={{ correlationId: "x", status: "unavailable" }}
        listHref="/triage"
        reviewId={observationId}
      />,
    );
    expect(screen.getByText(copy.panel.unavailableState)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(mocks.refreshNow).toHaveBeenCalledOnce();
    rerender(
      <LinkedInReviewPane
        data={{ status: "not_found" }}
        listHref="/triage"
        reviewId={observationId}
      />,
    );
    expect(screen.getByText(copy.panel.notFound)).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Back to Triage" }),
    ).toHaveAttribute("href", "/triage");
  });
});

describe("LinkedInReviewList", () => {
  const listData = {
    status: "ready" as const,
    view: {
      rows: [
        {
          candidateName: null,
          choiceCount: 2,
          companyName: "Warp",
          observationId,
          occurredAt: "2026-11-23T09:00:00.000Z",
          reasonCode: "direction_unproven" as const,
          roleTitle: "Staff Engineer",
        },
      ],
      truncated: true,
    },
  };

  it("lists a review under its own heading with a LinkedIn badge and no message body", () => {
    renderWithIntl(
      <LinkedInReviewList
        data={listData}
        query={{ ...emptyTriageSearchQuery, tab: "unmatched" }}
      />,
    );
    expect(
      screen.getByRole("heading", { level: 2, name: copy.groupTitle }),
    ).toBeVisible();
    const link = screen.getByRole("link");
    expect(link).toHaveTextContent(copy.row.unnamed);
    expect(link).toHaveTextContent("LinkedIn");
    expect(link).toHaveTextContent(copy.row.needsReview);
    expect(link).toHaveTextContent("Warp · Staff Engineer");
    expect(link).toHaveAttribute(
      "href",
      `/triage?tab=unmatched&review=${observationId}`,
    );
    expect(link).not.toHaveAttribute("aria-current");
    expect(screen.getByText(copy.truncated)).toBeVisible();
  });

  it("marks the open review current and drops an open thread from its link", () => {
    renderWithIntl(
      <LinkedInReviewList
        data={listData}
        query={{
          ...emptyTriageSearchQuery,
          reviewId: observationId,
          tab: "unmatched",
        }}
      />,
    );
    expect(screen.getByRole("link")).toHaveAttribute("aria-current", "true");
  });

  it("draws nothing when none is pending, and says so when the read failed", () => {
    const { container, rerender } = renderWithIntl(
      <LinkedInReviewList
        data={{ status: "ready", view: { rows: [], truncated: false } }}
        query={emptyTriageSearchQuery}
      />,
    );
    expect(container).toBeEmptyDOMElement();
    rerender(
      <LinkedInReviewList
        data={{ correlationId: "x", status: "unavailable" }}
        query={emptyTriageSearchQuery}
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent(copy.unavailable);
  });
});
