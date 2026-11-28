import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  LinkedInSenderTask,
  SlackOperatorTask,
} from "@provena/application";
const mocks = vi.hoisted(() => ({
  refresh: vi.fn(),
  dismiss: vi.fn(),
  restore: vi.fn(),
  slackDismiss: vi.fn(),
  slackRestore: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));
vi.mock("../tasks-actions", () => ({
  dismissTaskAction: mocks.slackDismiss,
  restoreTaskAction: mocks.slackRestore,
}));
vi.mock("../linkedin-task-actions", () => ({
  dismissLinkedInTaskAction: mocks.dismiss,
  restoreLinkedInTaskAction: mocks.restore,
}));
vi.mock("./tasks-refresher", () => ({ TasksRefresher: () => null }));
import englishMessages from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";
import { linkedInTaskFixture, taskFixture } from "../tasks-test-fixture";
import type { TaskSources, TasksPageState } from "../tasks-state";
import { TasksScreen } from "./tasks-screen";

const copy = englishMessages.Product.Tasks;
const generatedAt = "2026-09-23T12:00:00Z";
const sentence = "Sample Sender's LinkedIn account is disconnected";
function ready(
  linkedIn: readonly LinkedInSenderTask[],
  slack: readonly SlackOperatorTask[] = [],
  sources: TaskSources = { slack: "closed", linkedin: "ready" },
): TasksPageState {
  return {
    status: "ready",
    generatedAt,
    rows: [
      ...slack.map((task) => ({ source: "slack" as const, task })),
      ...linkedIn.map((task) => ({ source: "linkedin" as const, task })),
    ],
    truncated: false,
    sources,
  };
}
function openList() {
  return screen.getByRole("list", { name: copy.openTasks });
}

describe("LinkedIn sender task card", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("names the sender, scope and owner, and reconnects on the chosen Role", () => {
    const task = linkedInTaskFixture();
    renderWithIntl(<TasksScreen state={ready([task])} />);
    const list = openList();
    expect(within(list).getByText(sentence)).toBeVisible();
    expect(
      within(list).getByText("Synthetic Company · Synthetic Engineer"),
    ).toBeVisible();
    expect(within(list).getByText(copy.linkedin.ownerYou)).toBeVisible();
    expect(within(list).getByText(copy.linkedin.truth)).toBeVisible();
    expect(
      within(list).getByRole("link", {
        name: "Reconnect on Synthetic Engineer",
      }),
    ).toHaveAttribute(
      "href",
      `/roles/${task.reconnectRoleId}/outreach?linkedinReconnect=${task.senderAccountId}#linkedin-setup`,
    );
    expect(
      within(list).queryByRole("link", { name: copy.linkedin.takeOver }),
    ).not.toBeInTheDocument();
    expect(within(list).getByText("1h")).toBeVisible();
  });

  it("flags a needed handoff without clearing the owner and links to the Company", () => {
    renderWithIntl(
      <TasksScreen
        state={ready([
          linkedInTaskFixture({
            ownerAuthorized: false,
            viewerRelation: "owner",
            ownerName: "Former Owner",
          }),
        ])}
      />,
    );
    const list = openList();
    expect(within(list).getByText("Owner: Former Owner")).toBeVisible();
    expect(within(list).queryByText(copy.linkedin.ownerYou)).toBeNull();
    expect(
      within(list).getByText(
        "Former Owner no longer has an active Provena account, so this needs a new owner. Anyone with access to Synthetic Company can take it over on the Company page.",
      ),
    ).toBeVisible();
    expect(
      within(list).getByRole("link", { name: copy.linkedin.takeOver }),
    ).toHaveAttribute("href", "/companies/synthetic-company#linkedin-senders");
  });

  it("shows a Role CPL the owner and lists truncated Roles honestly", () => {
    renderWithIntl(
      <TasksScreen
        state={ready([
          linkedInTaskFixture({
            viewerRelation: "role_cpl",
            affectedRolesTruncated: true,
            affectedRoles: [
              {
                roleId: "00000000-0000-4000-8000-000000000003",
                title: "Synthetic Engineer",
                current: true,
              },
              {
                roleId: "00000000-0000-4000-8000-000000000033",
                title: "Synthetic Designer",
                current: false,
              },
            ],
          }),
        ])}
      />,
    );
    const list = openList();
    expect(within(list).getByText("Owner: Sample Owner")).toBeVisible();
    expect(
      within(list).getByText(
        "Synthetic Company · Synthetic Engineer and Synthetic Designer and more",
      ),
    ).toBeVisible();
  });

  it("sends a sender no Role uses to the Company, saying why", () => {
    renderWithIntl(
      <TasksScreen
        state={ready([
          linkedInTaskFixture({ reconnectRoleId: null, affectedRoles: [] }),
        ])}
      />,
    );
    const list = openList();
    expect(
      within(list).getByText(
        "Synthetic Company · No open Role uses this account",
      ),
    ).toBeVisible();
    expect(
      within(list).getByText(copy.linkedin.noRoleExplanation),
    ).toBeVisible();
    expect(
      within(list).getByRole("link", { name: "Open Synthetic Company" }),
    ).toHaveAttribute("href", "/companies/synthetic-company#linkedin-senders");
    expect(
      within(list).queryByRole("link", { name: /^Reconnect/u }),
    ).not.toBeInTheDocument();
  });

  it("dismisses through the LinkedIn action with a retained receipt key", async () => {
    mocks.dismiss
      .mockResolvedValueOnce({ status: "error", code: "unavailable" })
      .mockResolvedValueOnce({ status: "success" });
    const task = linkedInTaskFixture();
    renderWithIntl(<TasksScreen state={ready([task])} />);
    const button = screen.getByRole("button", {
      name: `Dismiss: ${sentence}`,
    });
    fireEvent.click(button);
    await screen.findByRole("alert");
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalledOnce());
    expect(mocks.dismiss.mock.calls[0]?.[0]).toEqual({
      taskId: task.id,
      idempotencyKey: expect.any(String),
    });
    expect(mocks.dismiss.mock.calls[0]?.[0]).toEqual(
      mocks.dismiss.mock.calls[1]?.[0],
    );
    expect(mocks.slackDismiss).not.toHaveBeenCalled();
    expect(screen.getByRole("status")).toHaveTextContent(copy.taskDismissed);
  });

  it("names a restore refused because the account reconnected", async () => {
    mocks.restore.mockResolvedValue({
      status: "error",
      code: "work_completed",
    });
    renderWithIntl(
      <TasksScreen
        state={ready([
          linkedInTaskFixture({
            status: "dismissed",
            dismissedAt: generatedAt,
          }),
        ])}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Dismissed this week (1)" }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: `Restore: ${sentence}` }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      copy.linkedin.errors.work_completed,
    );
    expect(mocks.slackRestore).not.toHaveBeenCalled();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it("never claims sending resumed or holds cleared", () => {
    renderWithIntl(<TasksScreen state={ready([linkedInTaskFixture()])} />);
    const text = openList().textContent ?? "";
    expect(text).not.toMatch(/resumed|cleared|released|sending again/iu);
  });
});

describe("Tasks screen with both sources", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders Slack and LinkedIn rows side by side in the given order", () => {
    renderWithIntl(
      <TasksScreen
        state={ready([linkedInTaskFixture()], [taskFixture()], {
          slack: "ready",
          linkedin: "ready",
        })}
      />,
    );
    const items = within(openList()).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent(
      "Synthetic Company approved Sample Candidate — send the intro",
    );
    expect(items[1]).toHaveTextContent(sentence);
  });

  it("keeps Slack tasks visible beside a LinkedIn read that failed", () => {
    renderWithIntl(
      <TasksScreen
        state={ready([], [taskFixture()], {
          slack: "ready",
          linkedin: "unavailable",
        })}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      copy.sourceUnavailable.linkedin,
    );
    expect(
      within(openList()).getByText(
        "Synthetic Company approved Sample Candidate — send the intro",
      ),
    ).toBeVisible();
    expect(screen.queryByText(copy.unavailable)).not.toBeInTheDocument();
  });

  it("names the Slack read that failed beside LinkedIn tasks", () => {
    renderWithIntl(
      <TasksScreen
        state={ready([linkedInTaskFixture()], [], {
          slack: "unavailable",
          linkedin: "ready",
        })}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      copy.sourceUnavailable.slack,
    );
    expect(within(openList()).getByText(sentence)).toBeVisible();
  });

  it.each([
    [{ slack: "ready", linkedin: "closed" }, copy.emptyDescription],
    [{ slack: "closed", linkedin: "ready" }, copy.emptyDescriptionLinkedIn],
    [{ slack: "ready", linkedin: "ready" }, copy.emptyDescriptionWithLinkedIn],
  ] as const)("describes the empty page for %o", (sources, description) => {
    renderWithIntl(<TasksScreen state={ready([], [], sources)} />);
    expect(screen.getByText(copy.emptyTitle)).toBeVisible();
    expect(screen.getByText(description)).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
