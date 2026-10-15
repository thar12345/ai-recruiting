import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { SubmissionClientState } from "@provena/application";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ correct: vi.fn(), refresh: vi.fn() }));
vi.mock("../submission-correction-actions", () => ({
  recordSubmissionDecisionCorrectionAction: mocks.correct,
}));
vi.mock("./triage-refresher", () => ({
  useTriageRefresher: () => ({ refreshNow: mocks.refresh }),
}));

import english from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";
import {
  ClientDecisionPanel,
  ClientSlackThread,
} from "./client-decision-panel";

const id = "00000000-0000-4000-8000-000000000001";
const state: SubmissionClientState = {
  submissionId: id,
  candidacyId: id,
  conversationId: id,
  roleId: id,
  companyId: id,
  companyName: "Warp",
  candidateName: "Alex Kim",
  roleTitle: "Engineer",
  status: "passed",
  lockVersion: 4,
  postedAt: "2025-12-30T00:00:00Z",
  decidedAt: "2025-12-31T00:00:00Z",
  cardUrl: null,
  roleBrainVersionId: id,
  decision: {
    id,
    decision: "pass",
    externalActorId: id,
    actorName: "Jane Doe",
    workspaceId: "T0SYNTH",
    occurredAt: "2025-12-31T00:00:00Z",
    note: "Please revisit",
    reasonCodes: ["too_senior"],
    reasonLabels: ["Too senior"],
    roleBrainVersionId: id,
  },
  correction: null,
  messages: [],
  messagesTruncated: false,
};

describe("Triage client decision", () => {
  beforeEach(() => vi.clearAllMocks());

  it("shows the missing scheduling link on an approved thread and then the sent intro receipt", () => {
    const approved: SubmissionClientState = {
      ...state,
      status: "approved",
      decision: {
        ...state.decision!,
        decision: "approve",
        reasonCodes: [],
        reasonLabels: [],
      },
    };
    const view = renderWithIntl(
      <ClientDecisionPanel state={approved} roleId={id} schedulingUrl={null} />,
    );
    expect(
      screen.getByText("This Role has no scheduling link yet."),
    ).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Add one on the Role overview" }),
    ).toHaveAttribute("href", `/roles/${id}`);
    view.rerender(
      <ClientDecisionPanel
        state={approved}
        roleId={id}
        schedulingUrl="https://synthetic.example.invalid/schedule"
        introSentAt="2026-09-24T12:00:00Z"
      />,
    );
    expect(
      screen.queryByText("This Role has no scheduling link yet."),
    ).toBeNull();
    expect(screen.getByText(/Intro sent Sep 24\./u)).toBeVisible();
  });

  it("keeps the original Pass visible and records a correction to Approve", async () => {
    mocks.correct.mockResolvedValue({ status: "success" });
    renderWithIntl(<ClientDecisionPanel state={state} />);
    expect(
      screen.getByText("Passed by Jane Doe on Dec 31 · Too senior."),
    ).toBeVisible();
    expect(screen.getByText("“Please revisit”")).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", { name: "Record a correction" }),
    );
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("What Warp said"), {
      target: { value: "Warp now approves." },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Record" }));
    await waitFor(() =>
      expect(mocks.correct).toHaveBeenCalledWith(
        expect.objectContaining({
          submissionId: id,
          decision: "approve",
          noteText: "Warp now approves.",
          expectedLockVersion: 4,
        }),
      ),
    );
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it("allows Pass but explains the protected after-intro refusal", async () => {
    mocks.correct.mockResolvedValue({
      status: "error",
      code: "correction_not_supported",
    });
    renderWithIntl(<ClientDecisionPanel state={state} />);
    fireEvent.click(
      screen.getByRole("button", { name: "Record a correction" }),
    );
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("radio", { name: "Pass" }));
    fireEvent.change(within(dialog).getByLabelText("What Warp said"), {
      target: { value: "Warp declined." },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Record" }));
    await waitFor(() =>
      expect(mocks.correct).toHaveBeenCalledWith(
        expect.objectContaining({ decision: "pass" }),
      ),
    );
    expect(
      screen.getByText(
        "An intro is being sent or has already been sent. The decision cannot be changed to Pass.",
      ),
    ).toBeVisible();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it("reuses an uncertain request key unchanged and rotates it when the payload changes", async () => {
    mocks.correct.mockResolvedValue({ status: "error", code: "unavailable" });
    renderWithIntl(<ClientDecisionPanel state={state} />);
    fireEvent.click(
      screen.getByRole("button", { name: "Record a correction" }),
    );
    const dialog = screen.getByRole("dialog");
    const note = within(dialog).getByLabelText("What Warp said");
    const record = within(dialog).getByRole("button", { name: "Record" });
    fireEvent.change(note, { target: { value: "Warp approves." } });
    fireEvent.click(record);
    await waitFor(() => expect(mocks.correct).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(record).toBeEnabled());
    const firstKey = mocks.correct.mock.calls[0]?.[0].idempotencyKey;
    fireEvent.click(record);
    await waitFor(() => expect(mocks.correct).toHaveBeenCalledTimes(2));
    expect(mocks.correct.mock.calls[1]?.[0].idempotencyKey).toBe(firstKey);
    fireEvent.change(note, { target: { value: "Warp passes." } });
    fireEvent.click(within(dialog).getByRole("radio", { name: "Pass" }));
    fireEvent.click(record);
    await waitFor(() => expect(mocks.correct).toHaveBeenCalledTimes(3));
    expect(mocks.correct.mock.calls[2]?.[0].idempotencyKey).not.toBe(firstKey);
    expect(mocks.correct.mock.calls[2]?.[0]).toMatchObject({
      decision: "pass",
      noteText: "Warp passes.",
    });
  });

  it("pins the exact request across a poll that advances the submission lock", async () => {
    mocks.correct.mockResolvedValue({ status: "error", code: "unavailable" });
    const view = renderWithIntl(<ClientDecisionPanel state={state} />);
    fireEvent.click(
      screen.getByRole("button", { name: "Record a correction" }),
    );
    fireEvent.change(screen.getByLabelText("What Warp said"), {
      target: { value: "Warp approves." },
    });
    const record = screen.getByRole("button", { name: "Record" });
    fireEvent.click(record);
    await waitFor(() => expect(mocks.correct).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(record).toBeEnabled());
    const original = mocks.correct.mock.calls[0]?.[0];
    view.rerender(<ClientDecisionPanel state={{ ...state, lockVersion: 5 }} />);
    fireEvent.click(record);
    await waitFor(() => expect(mocks.correct).toHaveBeenCalledTimes(2));
    expect(mocks.correct.mock.calls[1]?.[0]).toEqual(original);
    expect(original.expectedLockVersion).toBe(4);
  });

  it("starts a fresh request after cancelling and reopening the dialog", async () => {
    mocks.correct.mockResolvedValue({ status: "error", code: "unavailable" });
    renderWithIntl(<ClientDecisionPanel state={state} />);
    fireEvent.click(
      screen.getByRole("button", { name: "Record a correction" }),
    );
    fireEvent.change(screen.getByLabelText("What Warp said"), {
      target: { value: "Warp approves." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Record" }));
    await waitFor(() => expect(mocks.correct).toHaveBeenCalledTimes(1));
    const firstKey = mocks.correct.mock.calls[0]?.[0].idempotencyKey;
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Record a correction" }),
    );
    fireEvent.change(screen.getByLabelText("What Warp said"), {
      target: { value: "Warp approves." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Record" }));
    await waitFor(() => expect(mocks.correct).toHaveBeenCalledTimes(2));
    expect(mocks.correct.mock.calls[1]?.[0].idempotencyKey).not.toBe(firstKey);
  });

  it.each([null, undefined, state])(
    "hides the Slack thread button when there is no history",
    (empty) => {
      renderWithIntl(<ClientSlackThread state={empty} />);
      expect(
        screen.queryByRole("button", {
          name: english.Product.Triage.client.thread.open,
        }),
      ).not.toBeInTheDocument();
    },
  );

  it("opens Slack history in a separate panel and retains edited and deleted messages", async () => {
    renderWithIntl(
      <ClientSlackThread
        state={{
          ...state,
          messages: [
            {
              id,
              externalMessageId: "123.456",
              actorName: "Jane Doe",
              workspaceId: "T0SYNTH",
              isBot: false,
              bodyText: "Original client text",
              attachments: [],
              occurredAt: "2025-12-31T00:00:00Z",
              editedAt: "2025-12-31T01:00:00Z",
              deletedAt: "2025-12-31T02:00:00Z",
            },
          ],
        }}
      />,
    );
    expect(screen.queryByText("Original client text")).not.toBeInTheDocument();
    const trigger = screen.getByRole("button", {
      name: english.Product.Triage.client.thread.open,
    });
    fireEvent.click(trigger);
    const panel = await screen.findByRole("dialog", {
      name: english.Product.Triage.client.thread.title,
    });
    expect(
      within(panel).getByText("Client conversation about Alex Kim with Warp."),
    ).toBeVisible();
    expect(within(panel).getByText("Original client text")).toBeVisible();
    expect(screen.getByText("Edited")).toBeVisible();
    expect(
      screen.getByText("Deleted in Slack · original text retained"),
    ).toBeVisible();
    fireEvent.click(
      within(panel).getByRole("button", { name: english.Product.Common.close }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    await waitFor(() => expect(trigger).toHaveFocus());
  });
});
