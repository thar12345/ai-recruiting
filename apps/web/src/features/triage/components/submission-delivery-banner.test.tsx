import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { SubmissionDeliveryView } from "@provena/application";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  withdraw: vi.fn(),
  retry: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("../submission-delivery-actions", () => ({
  withdrawSubmissionAction: mocks.withdraw,
  retrySubmissionDeliveryAction: mocks.retry,
}));
vi.mock("./triage-refresher", () => ({
  useTriageRefresher: () => ({ refreshNow: mocks.refresh }),
}));

import { renderWithIntl } from "@/test/render-with-intl";
import { SubmissionDeliveryBanner } from "./submission-delivery-banner";

const id = "00000000-0000-4000-8000-000000000001";
const base: SubmissionDeliveryView = {
  submissionId: id,
  status: "pending",
  holdReason: null,
  errorCode: null,
  lockVersion: 2,
  companyName: "Warp",
  companySlug: "warp",
  channelStatus: "connected",
  channelHealthReason: null,
  cardUrl:
    "https://app.slack.com/client/T0SYNTH/C0SYNTH/thread/C0SYNTH-123.456",
  postRequestedAt: "2025-12-30T00:00:00Z",
  postedAt: "2025-12-30T00:00:01Z",
  transcriptPostedAt: "2025-12-30T00:00:02Z",
  withdrawnAt: null,
  withdrawnByName: null,
};
function draw(overrides: Partial<SubmissionDeliveryView> = {}) {
  return renderWithIntl(
    <SubmissionDeliveryBanner
      state={{ status: "ready", delivery: { ...base, ...overrides } }}
      generatedAt="2026-01-01T00:00:02Z"
      submittedByName="Hayk"
      candidateName="Alex Kim"
    />,
  );
}
describe("submission client delivery", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("lets a Member withdraw a held card without offering a premature retry", async () => {
    mocks.withdraw.mockResolvedValue({ status: "success" });
    draw({
      status: "awaiting_delivery",
      holdReason: "channel_unhealthy",
      channelStatus: "disconnected",
      channelHealthReason: "bot_removed",
      postedAt: null,
    });
    expect(
      screen.getByText(
        "Submitted by Hayk on Dec 30 · Waiting for Warp to join Slack.",
      ),
    ).toBeVisible();
    expect(screen.getByText("bot not in channel")).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Open Company page" }),
    ).toHaveAttribute("href", "/companies/warp");
    expect(
      screen.queryByRole("button", { name: "Retry" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Withdraw" }));
    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).getByText("Withdraw Alex Kim's submission?"),
    ).toBeVisible();
    expect(within(dialog).getByText(/This stops delivery/)).toBeVisible();
    expect(mocks.withdraw).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Withdraw" }));
    await waitFor(() =>
      expect(mocks.withdraw).toHaveBeenCalledWith({
        submissionId: id,
        expectedLockVersion: 2,
        idempotencyKey: expect.any(String),
      }),
    );
  });

  it("lets a Member stop a submission while its card is posting", () => {
    draw({ status: "posting", postedAt: null });
    fireEvent.click(screen.getByRole("button", { name: "Withdraw" }));
    expect(
      within(screen.getByRole("dialog")).getByText(
        "Withdraw Alex Kim's submission?",
      ),
    ).toBeVisible();
  });

  it("separates queued posting from an environment hold", () => {
    const view = draw({ status: "posting", postedAt: null });
    expect(
      screen.getByText("Submitted by Hayk on Dec 30 · Posting to Slack…"),
    ).toBeVisible();
    view.unmount();
    draw({
      status: "awaiting_delivery",
      holdReason: "gate_off",
      postedAt: null,
    });
    expect(
      screen.getByText(
        "Submitted by Hayk on Dec 30 · Slack is not configured in this environment.",
      ),
    ).toBeVisible();
  });

  it("shows card age, a real link and independently delayed transcript", () => {
    draw({ transcriptPostedAt: null });
    expect(screen.getByText("With Warp since Dec 30 · 2 days.")).toBeVisible();
    expect(
      screen.getByText(
        "With Warp since Dec 30 · The email thread is still being posted.",
      ),
    ).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Open card in Slack" }),
    ).toHaveAttribute("href", base.cardUrl);
  });

  it("requires the explicit withdrawal confirmation and keeps the exact submission lock", async () => {
    mocks.withdraw.mockResolvedValue({ status: "success" });
    draw();
    fireEvent.click(screen.getByRole("button", { name: "Withdraw" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Withdraw Alex Kim's card?")).toBeVisible();
    expect(mocks.withdraw).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Withdraw" }));
    await waitFor(() =>
      expect(mocks.withdraw).toHaveBeenCalledWith({
        submissionId: id,
        expectedLockVersion: 2,
        idempotencyKey: expect.any(String),
      }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it("leaves a changed submission alone and offers Reload after a conflict", async () => {
    mocks.withdraw.mockResolvedValue({ status: "conflict" });
    draw();
    fireEvent.click(screen.getByRole("button", { name: "Withdraw" }));
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Withdraw",
      }),
    );
    await waitFor(() =>
      expect(
        screen.getByText(
          "This submission changed. Reload its current state before trying again.",
        ),
      ).toBeVisible(),
    );
    expect(mocks.refresh).not.toHaveBeenCalled();
    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).queryByRole("button", { name: "Withdraw" }),
    ).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Reload" }));
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it("retries a failed delivery and names a still-unhealthy refusal", async () => {
    mocks.retry.mockResolvedValue({
      status: "error",
      code: "channel_unhealthy",
      reason: "bot_removed",
    });
    draw({
      status: "post_failed",
      errorCode: "not_in_channel",
      postedAt: null,
    });
    expect(
      screen.getByText(
        "Submitted by Hayk on Dec 30 · Could not deliver: bot not in channel.",
      ),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() =>
      expect(
        screen.getByText(
          "Could not retry: bot not in channel. Fix the channel first.",
        ),
      ).toBeVisible(),
    );
    expect(mocks.retry).toHaveBeenCalledWith({
      submissionId: id,
      idempotencyKey: expect.any(String),
    });
  });

  it("renders withdrawal truth with no stale card action", () => {
    draw({
      status: "withdrawn",
      withdrawnAt: "2025-12-31T00:00:00Z",
      withdrawnByName: "Hayk",
    });
    expect(screen.getByText("Withdrawn by Hayk on Dec 31.")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Withdraw" }),
    ).not.toBeInTheDocument();
  });
});
