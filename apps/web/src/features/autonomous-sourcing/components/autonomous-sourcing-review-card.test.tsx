import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  profile: vi.fn(),
  retry: vi.fn(),
  shown: vi.fn(),
}));
vi.mock(
  "@/features/autonomous-sourcing/autonomous-sourcing-review-actions",
  () => ({
    recordAutonomousSourcingResultShownAction: (formData: FormData) =>
      mocks.shown(formData),
  }),
);
vi.mock("./use-autonomous-sourcing-result-profile", () => ({
  useAutonomousSourcingResultProfile: (input: unknown) => mocks.profile(input),
}));

import englishMessages from "../../../../messages/en.json";
import { riverProfile } from "@/features/roles/components/candidate-review/results-test-fixtures";
import { renderWithIntl } from "@/test/render-with-intl";

import {
  cardView,
  resultId,
  roleId,
} from "../autonomous-sourcing-review-test-fixtures";
import { AutonomousSourcingReviewCard } from "./autonomous-sourcing-review-card";

const copy = englishMessages.Product.AutonomousSourcing.role.review;

function setup(onSubmit = vi.fn()) {
  renderWithIntl(
    <AutonomousSourcingReviewCard
      asOfUtc="2026-11-20"
      card={cardView()}
      onSubmit={onSubmit}
      pending={false}
      roleId={roleId}
    />,
  );
  return onSubmit;
}

describe("AutonomousSourcingReviewCard", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.profile.mockReturnValue({
      retry: mocks.retry,
      state: { profile: riverProfile, status: "loaded" },
    });
  });

  it("draws the saved profile beside what the judge said, with the decision in the footer", () => {
    setup();

    expect(
      screen.getByRole("heading", { name: "Zed Quillfeather" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Builds payment platforms")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: copy.judgeVerdict }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Recent experience" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: copy.decision.approve }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Open Zed Quillfeather on LinkedIn" }),
    ).toHaveAttribute("href", "https://www.linkedin.com/in/zed");
    expect(mocks.profile).toHaveBeenCalledWith({ resultId, roleId });
  });

  it("records the first sight of the card once, naming only the Role and the result", async () => {
    setup();

    await waitFor(() => expect(mocks.shown).toHaveBeenCalledOnce());
    const formData = mocks.shown.mock.calls[0]![0] as FormData;
    expect(Object.fromEntries(formData.entries())).toEqual({
      resultId,
      roleId,
    });
  });

  it("says the profile is loading, not that it is unavailable, while it is read", () => {
    mocks.profile.mockReturnValue({
      retry: mocks.retry,
      state: { status: "loading" },
    });
    setup();

    expect(screen.getByText(copy.profile.loading)).toBeInTheDocument();
    expect(screen.queryByText("Profile unavailable")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Recent experience" }),
    ).not.toBeInTheDocument();
    // The judge's reading is there even before the profile is.
    expect(
      screen.getByRole("heading", { name: copy.mustHavesTitle }),
    ).toBeInTheDocument();
  });

  it.each([
    ["not_found", copy.profile.notFound],
    ["unsupported", copy.profile.unsupported],
  ] as const)("says why the profile is not shown for %s", (status, words) => {
    mocks.profile.mockReturnValue({ retry: mocks.retry, state: { status } });
    setup();

    expect(screen.getByText(words)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: copy.profile.retry }),
    ).not.toBeInTheDocument();
  });

  it("offers to read the profile again when the read failed", () => {
    mocks.profile.mockReturnValue({
      retry: mocks.retry,
      state: { status: "unavailable" },
    });
    setup();

    expect(screen.getByText(copy.profile.unavailable)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: copy.profile.retry }));
    expect(mocks.retry).toHaveBeenCalledOnce();
  });

  it("submits a decision with the time the card was showing, never over an hour", () => {
    const onSubmit = setup();
    const now = vi.spyOn(performance, "now");
    now.mockReturnValue(10_000_000_000);

    fireEvent.click(
      screen.getByRole("button", { name: copy.decision.approve }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: copy.decision.confirmApprove }),
    );

    const formData = onSubmit.mock.calls[0]![0].formData as FormData;
    expect(formData.get("dwellMs")).toBe("3600000");
    now.mockRestore();
  });
});
