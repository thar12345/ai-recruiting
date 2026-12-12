import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SlackOperatorTask } from "@provena/application";
import { composeTaskSentence } from "@provena/domain";
const mocks = vi.hoisted(() => ({
  refresh: vi.fn(),
  dismiss: vi.fn(),
  restore: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));
vi.mock("../tasks-actions", () => ({
  dismissTaskAction: mocks.dismiss,
  restoreTaskAction: mocks.restore,
}));
vi.mock("../linkedin-task-actions", () => ({
  dismissLinkedInTaskAction: vi.fn(),
  restoreLinkedInTaskAction: vi.fn(),
}));
vi.mock("./tasks-refresher", () => ({ TasksRefresher: () => null }));
import { renderWithIntl } from "@/test/render-with-intl";
import { taskFixture } from "../tasks-test-fixture";
import type { TasksPageState } from "../tasks-state";
import { TasksScreen } from "./tasks-screen";
const generatedAt = "2026-09-23T12:00:00Z";
/** A Slack-only page: the LinkedIn gate is closed, as before LinkedIn tasks. */
function ready(rows: readonly SlackOperatorTask[]): TasksPageState {
  return {
    status: "ready",
    generatedAt,
    rows: rows.map((task) => ({ source: "slack", task })),
    truncated: false,
    sources: { slack: "ready", linkedin: "closed" },
  };
}
describe("TasksScreen", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  it("names the booking tool in booking task sentences, and none when it is unknown", () => {
    renderWithIntl(
      <TasksScreen
        state={ready([
          taskFixture({
            id: "1",
            type: "booking_ambiguous",
            reason: "calendly",
          }),
          taskFixture({
            id: "2",
            type: "booking_connection_unhealthy",
            reason: "calcom",
          }),
          taskFixture({ id: "3", type: "booking_ambiguous", reason: null }),
          taskFixture({
            id: "4",
            type: "booking_connection_unhealthy",
            reason: "synthetic_unknown",
          }),
        ])}
      />,
    );
    const company = "Synthetic Company";
    for (const sentence of [
      composeTaskSentence("booking_ambiguous", {
        company,
        provider: "Calendly",
      }),
      composeTaskSentence("booking_connection_unhealthy", {
        company,
        provider: "cal.com",
      }),
      composeTaskSentence("booking_ambiguous", { company, provider: null }),
      composeTaskSentence("booking_connection_unhealthy", {
        company,
        provider: null,
      }),
    ])
      expect(
        screen.getByRole("link", { name: new RegExp(sentence) }),
      ).toBeVisible();
    expect(document.body.textContent).not.toContain("synthetic_unknown");
  });
  it("renders all five canonical sentences and destinations without exposing provider codes", () => {
    const kinds = [
      "post_approval_intro",
      "client_passed",
      "pending_client_chase",
      "submission_delivery_failed",
      "slack_channel_unhealthy",
    ] as const;
    renderWithIntl(
      <TasksScreen
        state={ready(
          kinds.map((type, i) =>
            taskFixture({
              id: String(i),
              type,
              reason:
                type === "client_passed" ? "Skills mismatch" : "bot_removed",
            }),
          ),
        )}
      />,
    );
    const company = "Synthetic Company",
      candidate = "Sample Candidate";
    expect(
      screen.getByRole("link", {
        name: new RegExp(
          composeTaskSentence("post_approval_intro", { company, candidate }),
        ),
      }),
    ).toHaveAttribute("href", expect.stringContaining("/triage?thread="));
    expect(
      screen.getByText(
        composeTaskSentence("client_passed", {
          company,
          candidate,
          reasonLabel: "Skills mismatch",
        }),
      ),
    ).toBeVisible();
    expect(
      screen.getByRole("link", { name: new RegExp("card has waited 3 days") }),
    ).toHaveAttribute("href", taskFixture().cardUrl);
    expect(
      screen.getByText(
        composeTaskSentence("submission_delivery_failed", {
          candidate,
          reason: "bot_removed",
        }),
      ),
    ).toBeVisible();
    expect(
      screen.getByText(
        composeTaskSentence("slack_channel_unhealthy", {
          company,
          reason: "bot_removed",
        }),
      ),
    ).toBeVisible();
    expect(screen.getAllByText("1h")).toHaveLength(5);
    expect(screen.queryByText("bot_removed")).not.toBeInTheDocument();
  });
  it("keeps note-only Pass and unknown delivery reasons truthful", () => {
    renderWithIntl(
      <TasksScreen
        state={ready([
          taskFixture({ type: "client_passed" }),
          taskFixture({
            id: "other",
            type: "submission_delivery_failed",
            reason: "synthetic_private_code",
          }),
        ])}
      />,
    );
    expect(
      screen.getByText("Synthetic Company passed on Sample Candidate"),
    ).toBeVisible();
    expect(
      screen.getByText(
        "Could not deliver Sample Candidate's card — try delivery again",
      ),
    ).toBeVisible();
    expect(
      screen.queryByText(/synthetic_private_code/u),
    ).not.toBeInTheDocument();
  });
  it("expands and copies a chase with an honest missing-name greeting", async () => {
    const copy = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: copy },
    });
    renderWithIntl(
      <TasksScreen
        state={ready([
          taskFixture({
            type: "pending_client_chase",
            hiringManagerName: null,
          }),
        ])}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Chase template" }));
    await screen.findByText(
      "Hi, Sample Candidate has been waiting for a decision since Sep 18. Could you take a look when you get a moment?",
    );
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    await waitFor(() =>
      expect(copy).toHaveBeenCalledWith(
        "Hi, Sample Candidate has been waiting for a decision since Sep 18. Could you take a look when you get a moment?",
      ),
    );
    expect(await screen.findByRole("button", { name: "Copied" })).toBeVisible();
  });
  it("retains the receipt key across uncertain failures, then announces and focuses completion", async () => {
    mocks.dismiss
      .mockResolvedValueOnce({ status: "error", code: "unavailable" })
      .mockResolvedValueOnce({ status: "success" });
    renderWithIntl(<TasksScreen state={ready([taskFixture()])} />);
    const button = screen.getByRole("button", { name: /^Dismiss:/u });
    fireEvent.click(button);
    await screen.findByRole("alert");
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalledOnce());
    expect(mocks.dismiss.mock.calls[0]?.[0]).toEqual(
      mocks.dismiss.mock.calls[1]?.[0],
    );
    expect(screen.getByRole("status")).toHaveTextContent("Task dismissed.");
    expect(screen.getByText("My Tasks", { selector: "span" })).toHaveFocus();
  });
  it("leaves dismissed links available and names a restore refused after completion", async () => {
    mocks.restore.mockResolvedValue({
      status: "error",
      code: "work_completed",
    });
    renderWithIntl(
      <TasksScreen
        state={ready([
          taskFixture({ status: "dismissed", dismissedAt: generatedAt }),
        ])}
      />,
    );
    expect(screen.getByText("Nothing needs you right now.")).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", { name: "Dismissed this week (1)" }),
    );
    await screen.findByRole("link", { name: /approved Sample Candidate/u });
    fireEvent.click(screen.getByRole("button", { name: /^Restore:/u }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "That work is already complete.",
    );
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
  it("does not call unavailable an empty inbox and retries the page read", () => {
    renderWithIntl(<TasksScreen state={{ status: "unavailable" }} />);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "My tasks could not be loaded.",
    );
    expect(
      screen.queryByText("Nothing needs you right now."),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });
  it("preserves expanded copy while a refreshed projection changes another row", async () => {
    const task = taskFixture({ type: "pending_client_chase" });
    const view = renderWithIntl(<TasksScreen state={ready([task])} />);
    fireEvent.click(screen.getByRole("button", { name: "Chase template" }));
    await screen.findByRole("button", { name: "Copy" });
    await act(async () =>
      view.rerender(
        <TasksScreen state={ready([task, taskFixture({ id: "other" })])} />,
      ),
    );
    expect(screen.getByRole("button", { name: "Copy" })).toBeVisible();
  });
});
