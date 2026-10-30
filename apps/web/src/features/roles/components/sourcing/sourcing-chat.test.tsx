import { soleThreadView } from "@/test/sourcing-thread-view";
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type {
  SourcingChatActionState,
  SourcingChatAnswerActionState,
  SourcingChatStopActionState,
} from "@/features/roles/sourcing-action-state";
import type { SourcingWorkspaceView } from "@/features/roles/sourcing-view-model";
import { renderWithIntl } from "@/test/render-with-intl";

const sendSourcingMessageAction = vi.fn<
  (
    previous: SourcingChatActionState,
    formData: FormData,
  ) => Promise<SourcingChatActionState>
>(async () => ({ status: "sent" }));

const answerSourcingChatQuestionsAction = vi.fn<
  (
    previous: SourcingChatAnswerActionState,
    formData: FormData,
  ) => Promise<SourcingChatAnswerActionState>
>(async () => ({ status: "sent" }));

const stopSourcingMessageAction = vi.fn<
  (
    previous: SourcingChatStopActionState,
    formData: FormData,
  ) => Promise<SourcingChatStopActionState>
>(async () => ({ memberMessage: "Find founding AEs", status: "stopped" }));

const pollHold = vi.fn<(pending: boolean) => void>();

vi.mock("@/features/roles/sourcing-actions", () => ({
  answerSourcingChatQuestionsAction: (
    previous: SourcingChatAnswerActionState,
    formData: FormData,
  ) => answerSourcingChatQuestionsAction(previous, formData),
  sendSourcingMessageAction: (
    previous: SourcingChatActionState,
    formData: FormData,
  ) => sendSourcingMessageAction(previous, formData),
  stopSourcingMessageAction: (
    previous: SourcingChatStopActionState,
    formData: FormData,
  ) => stopSourcingMessageAction(previous, formData),
}));

vi.mock("./sourcing-status-poller", () => ({
  useSourcingPollHold: (pending: boolean) => pollHold(pending),
}));

import { SourcingChat } from "./sourcing-chat";

const roleId = "11111111-1111-4111-8111-111111111111";

function baseView(
  overrides: Partial<SourcingWorkspaceView> = {},
): SourcingWorkspaceView {
  return Object.freeze({
    ...soleThreadView,
    analysis: null,
    analyzeBlockedReason: "empty_strategy" as const,
    approval: Object.freeze({ kind: "unavailable" as const }),
    approveBlockedReason: "empty_strategy" as const,
    brainApproved: true,
    checklistDefinitions: Object.freeze([]),
    checklistRequirements: Object.freeze([]),
    currentVersionId: null,
    filterGroups: Object.freeze([]),
    hasActiveTurn: false,
    hasStrategy: false,
    isChecklist: false,
    latestEstimate: null,
    latestRun: null,
    lockVersion: null,
    ranking: Object.freeze([]),
    roleId,
    runActive: false,
    runBlockedReason: "not_approved" as const,
    sort: "stable" as const,
    turns: Object.freeze([]),
    undoBlockedReason: null,
    versionMeta: null,
    ...overrides,
  });
}

function assumptionsTurn(
  id: string,
  assumptions: readonly string[],
): SourcingWorkspaceView["turns"][number] {
  return {
    agentReply: "I added a title filter.",
    assumptions,
    createdAt: "2026-09-18T00:00:00.000Z",
    answers: null,
    estimate: null,
    questions: null,
    errorCode: null,
    id,
    isActive: false,
    kind: "message",
    memberMessage: "Find founding AEs",
    preview: null,
    webSources: [],
    progressDetail: null,
    progressLabel: "drafting_filters",
    status: "succeeded",
  };
}

function analysisTurn(
  overrides: Partial<SourcingWorkspaceView["turns"][number]> = {},
): SourcingWorkspaceView["turns"][number] {
  return {
    agentReply:
      "The title filter alone is too broad.\n\n1. Add a requirement for go-to-market work.",
    answers: null,
    assumptions: [],
    createdAt: "2026-09-18T00:00:00.000Z",
    errorCode: null,
    estimate: null,
    id: "analysis-turn-1",
    isActive: false,
    kind: "analysis",
    memberMessage: "Analyze the current sourcing strategy.",
    preview: null,
    progressDetail: null,
    progressLabel: "drafting_filters",
    questions: null,
    status: "succeeded",
    webSources: [],
    ...overrides,
  };
}

describe("SourcingChat analysis turns (PRO-467)", () => {
  beforeEach(() => {
    sendSourcingMessageAction.mockClear();
  });

  it("shows nothing of an analysis in the transcript, finished or failed", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          turns: [
            analysisTurn({ id: "analysis-turn-1" }),
            analysisTurn({
              agentReply: null,
              errorCode: "provider_timeout",
              id: "analysis-turn-2",
              status: "failed",
            }),
          ],
        })}
      />,
    );

    expect(
      screen.queryByText("Analyze the current sourcing strategy."),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(/The title filter alone is too broad\./u),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("The sourcing agent took too long to answer."),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(
        "Describe who you want, and the agent will set up a search strategy.",
      ),
    ).toBeInTheDocument();
  });

  it("keeps the ordinary turns around an analysis", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          turns: [
            analysisTurn({
              agentReply: "I added a title filter.",
              id: "message-turn-1",
              kind: "message",
              memberMessage: "Find founding AEs",
            }),
            analysisTurn({ id: "analysis-turn-1" }),
          ],
        })}
      />,
    );

    expect(screen.getByText("Find founding AEs")).toBeInTheDocument();
    expect(screen.getByText("I added a title filter.")).toBeInTheDocument();
    expect(screen.queryByText("Analysis")).not.toBeInTheDocument();
  });

  it("closes the composer with its own caption and shows no thinking bubble while an analysis runs", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          hasActiveTurn: true,
          turns: [
            analysisTurn({
              agentReply: null,
              isActive: true,
              status: "processing",
            }),
          ],
        })}
      />,
    );

    expect(
      screen.getByRole("textbox", { name: "Message the sourcing agent" }),
    ).toBeDisabled();
    expect(screen.getByText("Analysis running…")).toBeInTheDocument();
    expect(screen.queryByText(/Waiting to start/u)).not.toBeInTheDocument();
    expect(screen.queryByText(/Drafting filters/u)).not.toBeInTheDocument();
    expect(screen.queryByText(/Estimating pool/u)).not.toBeInTheDocument();
  });

  it("does not claim the analysis is running when a message turn is", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          hasActiveTurn: true,
          turns: [
            analysisTurn({
              agentReply: null,
              id: "message-turn-1",
              isActive: true,
              kind: "message",
              status: "processing",
            }),
          ],
        })}
      />,
    );

    expect(screen.queryByText("Analysis running…")).not.toBeInTheDocument();
    expect(screen.getByText(/Drafting filters/u)).toBeInTheDocument();
  });

  it("reopens the composer once the analysis has finished", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({ turns: [analysisTurn()] })}
      />,
    );

    expect(
      screen.getByRole("textbox", { name: "Message the sourcing agent" }),
    ).toBeEnabled();
    expect(screen.queryByText("Analysis running…")).not.toBeInTheDocument();
  });
});

function runningTurn(
  overrides: Partial<SourcingWorkspaceView["turns"][number]> = {},
): SourcingWorkspaceView["turns"][number] {
  return {
    agentReply: null,
    answers: null,
    assumptions: [],
    createdAt: "2026-09-18T00:00:00.000Z",
    errorCode: null,
    estimate: null,
    id: "turn-1",
    isActive: true,
    kind: "message",
    memberMessage: "Find founding AEs",
    preview: null,
    progressDetail: null,
    progressLabel: "drafting_filters",
    questions: null,
    status: "processing",
    webSources: [],
    ...overrides,
  };
}

describe("SourcingChat stopping a message (PRO-454)", () => {
  beforeEach(() => {
    sendSourcingMessageAction.mockClear();
    stopSourcingMessageAction.mockClear();
    stopSourcingMessageAction.mockResolvedValue({
      memberMessage: "Find founding AEs",
      status: "stopped",
    });
    pollHold.mockClear();
  });

  it("offers Stop instead of Send while a message is being answered", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({ hasActiveTurn: true, turns: [runningTurn()] })}
      />,
    );

    expect(screen.getByRole("button", { name: "Stop" })).toBeEnabled();
    expect(
      screen.queryByRole("button", { name: "Send" }),
    ).not.toBeInTheDocument();
  });

  it("offers Stop for a message that is still queued", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          hasActiveTurn: true,
          turns: [runningTurn({ progressLabel: "queued", status: "pending" })],
        })}
      />,
    );

    expect(screen.getByRole("button", { name: "Stop" })).toBeEnabled();
  });

  it("offers Send, not Stop, when nothing is running", () => {
    renderWithIntl(<SourcingChat archived={false} view={baseView()} />);

    expect(screen.getByRole("button", { name: "Send" })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Stop" }),
    ).not.toBeInTheDocument();
  });

  it("keeps the sending spinner until the turn is persisted", async () => {
    let resolveAction: (state: SourcingChatActionState) => void = () => {};
    sendSourcingMessageAction.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveAction = resolve;
        }),
    );
    renderWithIntl(<SourcingChat archived={false} view={baseView()} />);
    fireEvent.change(screen.getByLabelText("Message the sourcing agent"), {
      target: { value: "Find founding AEs" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Send" })).toBeDisabled(),
    );
    expect(
      screen.queryByRole("button", { name: "Stop" }),
    ).not.toBeInTheDocument();

    await act(async () => resolveAction({ status: "sent" }));
  });

  it("does not offer Stop for an analysis, which has no stop control", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          hasActiveTurn: true,
          turns: [analysisTurn({ isActive: true, status: "processing" })],
        })}
      />,
    );

    expect(
      screen.queryByRole("button", { name: "Stop" }),
    ).not.toBeInTheDocument();
  });

  it("does not offer Stop on an archived chat or Role", () => {
    const view = baseView({ hasActiveTurn: true, turns: [runningTurn()] });
    const { rerender } = renderWithIntl(
      <SourcingChat archived={true} view={view} />,
    );
    expect(
      screen.queryByRole("button", { name: "Stop" }),
    ).not.toBeInTheDocument();

    rerender(
      <SourcingChat
        archived={false}
        view={{ ...view, threadArchived: true }}
      />,
    );
    expect(
      screen.queryByRole("button", { name: "Stop" }),
    ).not.toBeInTheDocument();
  });

  it("posts only the Role, chat and turn, and holds the poller while stopping", async () => {
    let resolveAction: (state: SourcingChatStopActionState) => void = () => {};
    stopSourcingMessageAction.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveAction = resolve;
        }),
    );
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({ hasActiveTurn: true, turns: [runningTurn()] })}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Stop" }));

    await waitFor(() => expect(pollHold).toHaveBeenLastCalledWith(true));
    const stopButton = screen.getByRole("button", { name: "Stopping…" });
    expect(stopButton).toBeDisabled();
    expect(stopButton).toHaveAttribute("aria-busy", "true");
    const formData = stopSourcingMessageAction.mock.calls[0]![1];
    expect(Object.fromEntries(formData.entries())).toEqual({
      roleId,
      threadId: soleThreadView.threadId,
      turnId: "turn-1",
    });

    await act(async () =>
      resolveAction({ memberMessage: "Find founding AEs", status: "stopped" }),
    );
    await waitFor(() => expect(pollHold).toHaveBeenLastCalledWith(false));
  });

  it("puts the stopped message back in the composer and focuses it once the turn has left", async () => {
    const { rerender } = renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({ hasActiveTurn: true, turns: [runningTurn()] })}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await waitFor(() => expect(stopSourcingMessageAction).toHaveBeenCalled());

    // The action refreshed the page: the stopped turn is no longer in it.
    rerender(<SourcingChat archived={false} view={baseView()} />);

    const composer = screen.getByLabelText("Message the sourcing agent");
    await waitFor(() => expect(composer).toBeEnabled());
    expect(composer).toHaveValue("Find founding AEs");
    await waitFor(() => expect(composer).toHaveFocus());
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
    expect(
      within(screen.getByRole("log")).queryByText("Find founding AEs"),
    ).not.toBeInTheDocument();
  });

  it("leaves the composer as it is when the stopped turn hands back no words", async () => {
    stopSourcingMessageAction.mockResolvedValueOnce({
      memberMessage: null,
      status: "stopped",
    });
    const { rerender } = renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({ hasActiveTurn: true, turns: [runningTurn()] })}
      />,
    );
    const composer = screen.getByLabelText("Message the sourcing agent");
    fireEvent.change(composer, { target: { value: "Actually, seed stage" } });

    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await waitFor(() => expect(stopSourcingMessageAction).toHaveBeenCalled());
    rerender(<SourcingChat archived={false} view={baseView()} />);

    expect(screen.getByLabelText("Message the sourcing agent")).toHaveValue(
      "Actually, seed stage",
    );
  });

  it("restores nothing for a turn that carried no words of the Member's", async () => {
    stopSourcingMessageAction.mockResolvedValueOnce({
      memberMessage: null,
      status: "stopped",
    });
    const { rerender } = renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({ hasActiveTurn: true, turns: [runningTurn()] })}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await waitFor(() => expect(stopSourcingMessageAction).toHaveBeenCalled());
    rerender(<SourcingChat archived={false} view={baseView()} />);

    expect(screen.getByLabelText("Message the sourcing agent")).toHaveValue("");
  });

  it("says the agent had already answered when the answer won the race", async () => {
    stopSourcingMessageAction.mockResolvedValueOnce({
      code: "already-finished",
      status: "error",
    });
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({ hasActiveTurn: true, turns: [runningTurn()] })}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Stop" }));

    const notice = await screen.findByText(
      "The agent had already answered, so nothing was stopped.",
    );
    expect(notice.closest("[role='status']")).not.toBeNull();
    expect(screen.getByLabelText("Message the sourcing agent")).toHaveValue("");
  });

  it("reports a stop that could not be made and leaves the turn stoppable", async () => {
    stopSourcingMessageAction.mockResolvedValueOnce({
      code: "unavailable",
      status: "error",
    });
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({ hasActiveTurn: true, turns: [runningTurn()] })}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Stop" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The message could not be stopped. Try again.",
    );
    expect(screen.getByRole("button", { name: "Stop" })).toBeEnabled();
  });

  it("clears an old stop refusal when the Member sends the next message", async () => {
    stopSourcingMessageAction.mockResolvedValueOnce({
      code: "already-finished",
      status: "error",
    });
    const { rerender } = renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({ hasActiveTurn: true, turns: [runningTurn()] })}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await screen.findByText(
      "The agent had already answered, so nothing was stopped.",
    );

    rerender(<SourcingChat archived={false} view={baseView()} />);
    fireEvent.change(screen.getByLabelText("Message the sourcing agent"), {
      target: { value: "Try again" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() =>
      expect(
        screen.queryByText(
          "The agent had already answered, so nothing was stopped.",
        ),
      ).not.toBeInTheDocument(),
    );
  });
});

describe("SourcingChat", () => {
  beforeEach(() => {
    sendSourcingMessageAction.mockClear();
    answerSourcingChatQuestionsAction.mockClear();
    answerSourcingChatQuestionsAction.mockResolvedValue({ status: "sent" });
    pollHold.mockClear();
  });

  it("holds the status poller while a message is being sent, and only then", async () => {
    let resolveAction: (state: SourcingChatActionState) => void = () => {};
    sendSourcingMessageAction.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveAction = resolve;
        }),
    );

    renderWithIntl(<SourcingChat archived={false} view={baseView()} />);
    expect(pollHold).toHaveBeenLastCalledWith(false);

    fireEvent.change(screen.getByLabelText("Message the sourcing agent"), {
      target: { value: "Find founding AEs" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(pollHold).toHaveBeenLastCalledWith(true));

    await act(async () => resolveAction({ status: "sent" }));
    await waitFor(() => expect(pollHold).toHaveBeenLastCalledWith(false));
  });

  it("shows the empty state and an enabled composer for an approved Brain", () => {
    renderWithIntl(<SourcingChat archived={false} view={baseView()} />);
    expect(
      screen.getByText(
        "Describe who you want, and the agent will set up a search strategy.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Message the sourcing agent")).toBeEnabled();
  });

  it("disables the composer and names an archived chat's own reason", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({ threadArchived: true })}
      />,
    );
    expect(screen.getByLabelText("Message the sourcing agent")).toBeDisabled();
    expect(
      screen.getByText("This chat is archived. Restore it to keep chatting."),
    ).toBeVisible();
    expect(screen.queryByText(/This Role is archived/u)).toBeNull();
  });

  it("posts no chat for a Role that has none yet, so the first message opens one", async () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({ threadId: null, threads: [] })}
      />,
    );
    fireEvent.change(screen.getByLabelText("Message the sourcing agent"), {
      target: { value: "Find founding AEs" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(sendSourcingMessageAction).toHaveBeenCalled());
    const [, formData] = sendSourcingMessageAction.mock.calls.at(-1)!;
    expect(formData.get("threadId")).toBe("");
  });

  it("disables the composer and names why on an archived Role", () => {
    renderWithIntl(<SourcingChat archived view={baseView()} />);
    expect(screen.getByLabelText("Message the sourcing agent")).toBeDisabled();
    expect(
      screen.getByText("This Role is archived, so chat is unavailable."),
    ).toBeInTheDocument();
  });

  it("disables the composer while the Role Brain is not approved", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({ brainApproved: false })}
      />,
    );
    expect(screen.getByLabelText("Message the sourcing agent")).toBeDisabled();
    expect(
      screen.getByText("The Role Brain must be approved before you can chat."),
    ).toBeInTheDocument();
  });

  it("shows the Member's message immediately and a thinking bubble while sending", async () => {
    let resolveAction: (state: SourcingChatActionState) => void = () => {};
    sendSourcingMessageAction.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveAction = resolve;
        }),
    );

    renderWithIntl(<SourcingChat archived={false} view={baseView()} />);
    const textarea = screen.getByLabelText("Message the sourcing agent");
    fireEvent.change(textarea, {
      target: { value: "Find founding AEs who worked at Ramp" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => {
      expect(
        screen.getByText("Find founding AEs who worked at Ramp"),
      ).toBeInTheDocument();
      expect(screen.getByText("Waiting to start…")).toBeInTheDocument();
    });

    resolveAction({ status: "sent" });
    await waitFor(() => expect(sendSourcingMessageAction).toHaveBeenCalled());
  });

  it("mints a fresh idempotency key per submission", async () => {
    renderWithIntl(<SourcingChat archived={false} view={baseView()} />);
    const textarea = screen.getByLabelText("Message the sourcing agent");
    fireEvent.change(textarea, { target: { value: "Find founding AEs" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() =>
      expect(sendSourcingMessageAction).toHaveBeenCalledOnce(),
    );
    const [, formData] = sendSourcingMessageAction.mock.calls[0]!;
    expect(formData.get("roleId")).toBe(roleId);
    expect(formData.get("threadId")).toBe(soleThreadView.threadId);
    expect(formData.get("message")).toBe("Find founding AEs");
    expect(typeof formData.get("idempotencyKey")).toBe("string");
    expect(formData.get("idempotencyKey")).not.toBe("");
  });

  it("shows a thinking bubble for a persisted active turn", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          hasActiveTurn: true,
          turns: [
            {
              agentReply: null,
              assumptions: [],
              createdAt: "2026-09-18T00:00:00.000Z",
              answers: null,
              estimate: null,
              questions: null,
              errorCode: null,
              id: "turn-1",
              isActive: true,
              kind: "message",
              memberMessage: "Find founding AEs",
              preview: null,
              webSources: [],
              progressDetail: null,
              progressLabel: "drafting_filters",
              status: "processing",
            },
          ],
        })}
      />,
    );
    expect(screen.getByText("Find founding AEs")).toBeInTheDocument();
    expect(screen.getByText("Drafting filters…")).toBeInTheDocument();
    expect(screen.getByLabelText("Message the sourcing agent")).toBeDisabled();
  });

  it("shows the looking_up label with its detail while the tool loop resolves a name", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          hasActiveTurn: true,
          turns: [
            {
              agentReply: null,
              assumptions: [],
              createdAt: "2026-09-18T00:00:00.000Z",
              answers: null,
              estimate: null,
              questions: null,
              errorCode: null,
              id: "turn-1",
              isActive: true,
              kind: "message",
              memberMessage: "Find founding AEs who worked at Ramp",
              preview: null,
              webSources: [],
              progressDetail: "Ramp",
              progressLabel: "looking_up",
              status: "processing",
            },
          ],
        })}
      />,
    );
    expect(screen.getByText("Looking up Ramp…")).toBeInTheDocument();
  });

  it("shows the generic looking_up label when no detail is stored", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          hasActiveTurn: true,
          turns: [
            {
              agentReply: null,
              assumptions: [],
              createdAt: "2026-09-18T00:00:00.000Z",
              answers: null,
              estimate: null,
              questions: null,
              errorCode: null,
              id: "turn-1",
              isActive: true,
              kind: "message",
              memberMessage: "Find founding AEs",
              preview: null,
              webSources: [],
              progressDetail: null,
              progressLabel: "looking_up",
              status: "processing",
            },
          ],
        })}
      />,
    );
    expect(screen.getByText("Looking something up…")).toBeInTheDocument();
  });

  it("shows the agent's reply for a succeeded turn", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          turns: [
            {
              agentReply: "I added a title filter.",
              assumptions: [],
              createdAt: "2026-09-18T00:00:00.000Z",
              answers: null,
              estimate: null,
              questions: null,
              errorCode: null,
              id: "turn-1",
              isActive: false,
              kind: "message",
              memberMessage: "Find founding AEs",
              preview: null,
              webSources: [],
              progressDetail: null,
              progressLabel: "drafting_filters",
              status: "succeeded",
            },
          ],
        })}
      />,
    );
    expect(screen.getByText("I added a title filter.")).toBeInTheDocument();
  });

  it("folds the stated assumptions behind an 'N assumptions' toggle", async () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          turns: [
            assumptionsTurn("turn-1", [
              'Read "senior" as the Senior seniority level.',
              "Treated Ramp as a judgement criterion, not a filter.",
            ]),
          ],
        })}
      />,
    );
    const toggle = screen.getByRole("button", { name: "2 assumptions" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.queryByRole("list", { name: "Assumptions" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText('Read "senior" as the Senior seniority level.'),
    ).not.toBeInTheDocument();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const list = screen.getByRole("list", { name: "Assumptions" });
    expect(toggle.getAttribute("aria-controls")).toBe(
      list.parentElement?.id ?? null,
    );
    expect(
      screen.getByText('Read "senior" as the Senior seniority level.'),
    ).toBeVisible();
    expect(
      screen.getByText("Treated Ramp as a judgement criterion, not a filter."),
    ).toBeVisible();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await waitFor(() =>
      expect(
        screen.queryByRole("list", { name: "Assumptions" }),
      ).not.toBeInTheDocument(),
    );
  });

  it("names a single assumption in the singular", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          turns: [assumptionsTurn("turn-1", ["Treated Ramp as a criterion."])],
        })}
      />,
    );
    expect(
      screen.getByRole("button", { name: "1 assumption" }),
    ).toHaveAttribute("aria-expanded", "false");
  });

  it("keeps the assumptions open when the same turn re-renders after a refresh", () => {
    const view = baseView({
      turns: [assumptionsTurn("turn-1", ["Treated Ramp as a criterion."])],
    });
    const { rerender } = renderWithIntl(
      <SourcingChat archived={false} view={view} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "1 assumption" }));
    rerender(
      <SourcingChat
        archived={false}
        view={baseView({
          turns: [assumptionsTurn("turn-1", ["Treated Ramp as a criterion."])],
        })}
      />,
    );
    expect(
      screen.getByRole("button", { name: "1 assumption" }),
    ).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Treated Ramp as a criterion.")).toBeVisible();
  });

  it("states what the chat uses in one caption instead of context chips", () => {
    renderWithIntl(<SourcingChat archived={false} view={baseView()} />);
    expect(
      screen.getByText("Uses the Role Brain and Company Brain"),
    ).toBeVisible();
    expect(screen.queryByText("Context")).toBeNull();
    expect(screen.queryByText("Role Brain")).toBeNull();
    expect(screen.queryByText("Company Brain")).toBeNull();
    expect(
      screen.getByRole("log", { name: "Sourcing chat" }),
    ).toBeInTheDocument();
  });

  it("caps the transcript height from the desktop breakpoint so the composer stays near the viewport", () => {
    renderWithIntl(<SourcingChat archived={false} view={baseView()} />);
    const log = screen.getByRole("log", { name: "Sourcing chat" });
    expect(log).toHaveClass("lg:max-h-[70vh]", "overflow-y-auto");
    // A scrollable region with no focusable content is unreachable by keyboard
    // unless it is a tab stop itself.
    expect(log).toHaveAttribute("tabindex", "0");
  });

  it("shows no assumptions section when the agent stated none", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          turns: [
            {
              agentReply: "I added a title filter.",
              assumptions: [],
              createdAt: "2026-09-18T00:00:00.000Z",
              answers: null,
              estimate: null,
              questions: null,
              errorCode: null,
              id: "turn-1",
              isActive: false,
              kind: "message",
              memberMessage: "Find founding AEs",
              preview: null,
              webSources: [],
              progressDetail: null,
              progressLabel: "drafting_filters",
              status: "succeeded",
            },
          ],
        })}
      />,
    );
    expect(
      screen.queryByRole("list", { name: "Assumptions" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /assumption/u })).toBeNull();
  });

  it.each([
    [
      "configuration_unavailable",
      "The sourcing agent isn't configured right now.",
    ],
    ["provider_credits_exhausted", "The sourcing agent is out of credit."],
    ["provider_refused", "The sourcing agent declined to answer that message."],
    ["provider_timeout", "The sourcing agent took too long to answer."],
    [
      "sourcing_chat_output_invalid",
      "The sourcing agent's answer couldn't be used.",
    ],
    [
      "workflow_retries_exhausted",
      "The sourcing agent couldn't finish this request.",
    ],
    ["sourcing_chat_base_stale", "The sourcing agent couldn't finish."],
  ] as const)(
    "names the failure %s with a Resend control",
    (errorCode, text) => {
      renderWithIntl(
        <SourcingChat
          archived={false}
          view={baseView({
            turns: [
              {
                agentReply: null,
                assumptions: [],
                createdAt: "2026-09-18T00:00:00.000Z",
                answers: null,
                estimate: null,
                questions: null,
                errorCode,
                id: "turn-1",
                isActive: false,
                kind: "message",
                memberMessage: "Find founding AEs",
                preview: null,
                webSources: [],
                progressDetail: null,
                progressLabel: "drafting_filters",
                status: "failed",
              },
            ],
          })}
        />,
      );
      expect(screen.getByText(text)).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Resend" }),
      ).toBeInTheDocument();
    },
  );

  it("resends the failed turn's own message when Resend is pressed", async () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          turns: [
            {
              agentReply: null,
              assumptions: [],
              createdAt: "2026-09-18T00:00:00.000Z",
              answers: null,
              estimate: null,
              questions: null,
              errorCode: "provider_timeout",
              id: "turn-1",
              isActive: false,
              kind: "message",
              memberMessage: "Find founding AEs who worked at Ramp",
              preview: null,
              webSources: [],
              progressDetail: null,
              progressLabel: "drafting_filters",
              status: "failed",
            },
          ],
        })}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Resend" }));
    await waitFor(() =>
      expect(sendSourcingMessageAction).toHaveBeenCalledOnce(),
    );
    const [, formData] = sendSourcingMessageAction.mock.calls[0]!;
    expect(formData.get("message")).toBe(
      "Find founding AEs who worked at Ramp",
    );
    expect(formData.get("roleId")).toBe(roleId);
  });

  it("keeps Resend disabled while another turn is still active", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          hasActiveTurn: true,
          turns: [
            {
              agentReply: null,
              assumptions: [],
              createdAt: "2026-09-18T00:00:00.000Z",
              answers: null,
              estimate: null,
              questions: null,
              errorCode: "provider_timeout",
              id: "turn-1",
              isActive: false,
              kind: "message",
              memberMessage: "Find founding AEs",
              preview: null,
              webSources: [],
              progressDetail: null,
              progressLabel: "drafting_filters",
              status: "failed",
            },
            {
              agentReply: null,
              assumptions: [],
              createdAt: "2026-09-18T00:01:00.000Z",
              answers: null,
              estimate: null,
              questions: null,
              errorCode: null,
              id: "turn-2",
              isActive: true,
              kind: "message",
              memberMessage: "Find founding AEs who worked at Ramp",
              preview: null,
              webSources: [],
              progressDetail: null,
              progressLabel: "queued",
              status: "pending",
            },
          ],
        })}
      />,
    );
    expect(screen.getByRole("button", { name: "Resend" })).toBeDisabled();
    expect(sendSourcingMessageAction).not.toHaveBeenCalled();
  });

  it("sends on Enter and inserts a newline on Shift+Enter", () => {
    renderWithIntl(<SourcingChat archived={false} view={baseView()} />);
    const textarea = screen.getByLabelText(
      "Message the sourcing agent",
    ) as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "Find founding AEs" } });
    fireEvent.keyDown(textarea, { key: "Enter", shiftKey: true });
    expect(sendSourcingMessageAction).not.toHaveBeenCalled();
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(sendSourcingMessageAction).toHaveBeenCalledOnce();
  });

  it("shows a send-error alert without claiming the message was sent", async () => {
    sendSourcingMessageAction.mockResolvedValueOnce({
      code: "turn-in-flight",
      status: "error",
    });
    renderWithIntl(<SourcingChat archived={false} view={baseView()} />);
    fireEvent.change(screen.getByLabelText("Message the sourcing agent"), {
      target: { value: "Find founding AEs" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("A message is already being answered.");
  });

  it("shows the previewing_people thinking label (F9, PRO-259)", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          hasActiveTurn: true,
          turns: [
            {
              agentReply: null,
              assumptions: [],
              createdAt: "2026-09-18T00:00:00.000Z",
              answers: null,
              estimate: null,
              questions: null,
              errorCode: null,
              id: "turn-1",
              isActive: true,
              kind: "message",
              memberMessage: "Find founding AEs",
              preview: null,
              webSources: [],
              progressDetail: null,
              progressLabel: "previewing_people",
              status: "processing",
            },
          ],
        })}
      />,
    );
    expect(screen.getByText("Checking who matches…")).toBeInTheDocument();
  });

  it("shows the exploring_values thinking label (F10, PRO-260)", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          hasActiveTurn: true,
          turns: [
            {
              agentReply: null,
              assumptions: [],
              createdAt: "2026-09-18T00:00:00.000Z",
              answers: null,
              estimate: null,
              questions: null,
              errorCode: null,
              id: "turn-1",
              isActive: true,
              kind: "message",
              memberMessage: "Find founding AEs",
              preview: null,
              webSources: [],
              progressDetail: null,
              progressLabel: "exploring_values",
              status: "processing",
            },
          ],
        })}
      />,
    );
    expect(
      screen.getByText("Checking what the data calls this…"),
    ).toBeInTheDocument();
  });

  it("shows the finding_companies thinking label (F11, PRO-261)", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          hasActiveTurn: true,
          turns: [
            {
              agentReply: null,
              assumptions: [],
              createdAt: "2026-09-18T00:00:00.000Z",
              answers: null,
              estimate: null,
              questions: null,
              errorCode: null,
              id: "turn-1",
              isActive: true,
              kind: "message",
              memberMessage: "Find engineers from high-growth startups",
              preview: null,
              webSources: [],
              progressDetail: null,
              progressLabel: "finding_companies",
              status: "processing",
            },
          ],
        })}
      />,
    );
    expect(screen.getByText("Finding companies that fit…")).toBeInTheDocument();
  });

  it("shows the match count and sample list for a kept preview (F9, PRO-259)", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          turns: [
            {
              agentReply: "I set up a search for founding AEs.",
              assumptions: [],
              createdAt: "2026-09-18T00:00:00.000Z",
              answers: null,
              estimate: null,
              questions: null,
              errorCode: null,
              id: "turn-1",
              isActive: false,
              kind: "message",
              memberMessage: "Find founding AEs",
              preview: {
                matchCount: 1_240,
                matchCountRelation: null,
                samples: [
                  {
                    currentCompanyName: "Fake Fintech Co",
                    currentTitle: "Founding Account Executive",
                    fullName: "Fake Preview Person",
                    linkedinUrl:
                      "https://www.linkedin.com/in/fake-preview-person",
                  },
                ],
              },
              progressDetail: null,
              progressLabel: "drafting_filters",
              status: "succeeded",
              webSources: [],
            },
          ],
        })}
      />,
    );
    expect(screen.getByText("About 1240 people match.")).toBeInTheDocument();
    expect(screen.getByText("Fake Preview Person")).toBeInTheDocument();
    expect(
      screen.getByText("Founding Account Executive · Fake Fintech Co", {
        exact: false,
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", {
        name: "LinkedIn profile for Fake Preview Person",
      }),
    ).toHaveAttribute(
      "href",
      "https://www.linkedin.com/in/fake-preview-person",
    );
  });

  it("shows the consulted web sources for a turn that searched (F12, PRO-262)", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          turns: [
            {
              agentReply:
                "I searched the web for the YC W21 batch and resolved two companies.",
              assumptions: [],
              createdAt: "2026-09-18T00:00:00.000Z",
              answers: null,
              estimate: null,
              questions: null,
              errorCode: null,
              id: "turn-1",
              isActive: false,
              kind: "message",
              memberMessage: "Find engineers at YC W21 companies",
              preview: null,
              progressDetail: null,
              progressLabel: "drafting_filters",
              status: "succeeded",
              webSources: [
                {
                  title: "YC W21 batch",
                  url: "https://www.ycombinator.com/companies?batch=W21",
                },
                { title: null, url: "https://example.com/w21-list" },
              ],
            },
          ],
        })}
      />,
    );
    expect(screen.getByText("Sources")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Opens YC W21 batch in a new tab" }),
    ).toHaveAttribute(
      "href",
      "https://www.ycombinator.com/companies?batch=W21",
    );
    // No title recorded -- the visible label falls back to the hostname.
    const hostnameFallback = screen.getByRole("link", {
      name: "Opens example.com in a new tab",
    });
    expect(hostnameFallback).toHaveAttribute(
      "href",
      "https://example.com/w21-list",
    );
    expect(hostnameFallback).toHaveAttribute("target", "_blank");
    expect(hostnameFallback).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("shows no sources list when the turn ran no search", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          turns: [
            {
              agentReply: "I set up a search for founding AEs.",
              assumptions: [],
              createdAt: "2026-09-18T00:00:00.000Z",
              answers: null,
              estimate: null,
              questions: null,
              errorCode: null,
              id: "turn-1",
              isActive: false,
              kind: "message",
              memberMessage: "Find founding AEs",
              preview: null,
              progressDetail: null,
              progressLabel: "drafting_filters",
              status: "succeeded",
              webSources: [],
            },
          ],
        })}
      />,
    );
    expect(screen.queryByText("Sources")).not.toBeInTheDocument();
  });

  it("shows no sample list when the turn kept no preview", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          turns: [
            {
              agentReply: "I set up a search for founding AEs.",
              assumptions: [],
              createdAt: "2026-09-18T00:00:00.000Z",
              answers: null,
              estimate: null,
              questions: null,
              errorCode: null,
              id: "turn-1",
              isActive: false,
              kind: "message",
              memberMessage: "Find founding AEs",
              preview: null,
              webSources: [],
              progressDetail: null,
              progressLabel: "drafting_filters",
              status: "succeeded",
            },
          ],
        })}
      />,
    );
    expect(screen.queryByText("Sample matches")).not.toBeInTheDocument();
  });

  it("shows the estimating thinking label (S4, PRO-304)", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          hasActiveTurn: true,
          turns: [
            {
              agentReply: null,
              assumptions: [],
              createdAt: "2026-09-27T00:00:00.000Z",
              answers: null,
              estimate: null,
              questions: null,
              errorCode: null,
              id: "turn-1",
              isActive: true,
              kind: "message",
              memberMessage: "Find founding AEs",
              preview: null,
              webSources: [],
              progressDetail: null,
              progressLabel: "estimating",
              status: "processing",
            },
          ],
        })}
      />,
    );
    expect(
      screen.getByText("Estimating pool size and cost…"),
    ).toBeInTheDocument();
  });

  it("shows the estimate line from a kept estimate (S4, PRO-304)", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          isChecklist: true,
          turns: [
            {
              agentReply: "I estimated the pool for you.",
              assumptions: [],
              createdAt: "2026-09-27T00:00:00.000Z",
              answers: null,
              estimate: {
                companyCreditsMilli: 0,
                companyFacts: {
                  cached: 0,
                  fetched: 0,
                  needed: 0,
                  unfetched: 0,
                },
                matchCount: 24,
                nearMissCount: 10,
                peopleCreditsMilli: 3000,
                projection: {
                  creditsMilli: 13_000,
                  exceedsPageCap: false,
                  pages: 3,
                  requestedMatchCount: 50,
                },
                requirementPassCounts: [],
                sampleSize: 100,
                scannedCount: 100,
                totalCount: 18_500,
                totalCountRelation: null,
              },
              questions: null,
              errorCode: null,
              id: "turn-1",
              isActive: false,
              kind: "message",
              memberMessage: "Find founding AEs",
              preview: null,
              webSources: [],
              progressDetail: null,
              progressLabel: "drafting_filters",
              status: "succeeded",
            },
          ],
        })}
      />,
    );
    expect(
      screen.getByText(
        "~18,500 in pool · 24% of a 100-person sample pass · about 13 credits for 50 matches",
      ),
    ).toBeInTheDocument();
  });

  it("reads an estimate with no sample matches as an honest empty state (S4, PRO-304)", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          isChecklist: true,
          turns: [
            {
              agentReply: "I estimated the pool for you.",
              assumptions: [],
              createdAt: "2026-09-27T00:00:00.000Z",
              answers: null,
              estimate: {
                companyCreditsMilli: 0,
                companyFacts: {
                  cached: 0,
                  fetched: 0,
                  needed: 0,
                  unfetched: 0,
                },
                matchCount: 0,
                nearMissCount: 0,
                peopleCreditsMilli: 3000,
                projection: null,
                requirementPassCounts: [],
                sampleSize: 100,
                scannedCount: 100,
                totalCount: null,
                totalCountRelation: null,
              },
              questions: null,
              errorCode: null,
              id: "turn-1",
              isActive: false,
              kind: "message",
              memberMessage: "Find founding AEs",
              preview: null,
              webSources: [],
              progressDetail: null,
              progressLabel: "drafting_filters",
              status: "succeeded",
            },
          ],
        })}
      />,
    );
    expect(
      screen.getByText("no matches in a 100-person sample"),
    ).toBeInTheDocument();
  });

  it("names partial company-fact coverage on the estimate (S4, PRO-304)", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          isChecklist: true,
          turns: [
            {
              agentReply: "I estimated the pool for you.",
              assumptions: [],
              createdAt: "2026-09-27T00:00:00.000Z",
              answers: null,
              estimate: {
                companyCreditsMilli: 300,
                companyFacts: {
                  cached: 2,
                  fetched: 8,
                  needed: 40,
                  unfetched: 30,
                },
                matchCount: 5,
                nearMissCount: 2,
                peopleCreditsMilli: 3000,
                projection: null,
                requirementPassCounts: [],
                sampleSize: 100,
                scannedCount: 100,
                totalCount: null,
                totalCountRelation: null,
              },
              questions: null,
              errorCode: null,
              id: "turn-1",
              isActive: false,
              kind: "message",
              memberMessage: "Find founding AEs at high-growth startups",
              preview: null,
              webSources: [],
              progressDetail: null,
              progressLabel: "drafting_filters",
              status: "succeeded",
            },
          ],
        })}
      />,
    );
    expect(
      screen.getByText("Company data available for 10 of 40 companies"),
    ).toBeInTheDocument();
  });

  const teamSizeQuestion = Object.freeze({
    defaultOptionId: "5-plus",
    id: "team-size",
    options: Object.freeze([
      Object.freeze({ id: "1-to-4", label: "1-4 people" }),
      Object.freeze({ id: "5-plus", label: "5+ people" }),
    ]),
    prompt: "How big is the hiring team?",
  });

  it("preselects the default option and posts the chosen answer (S4, PRO-304)", async () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          turns: [
            {
              agentReply: "Quick question before I search.",
              assumptions: [],
              createdAt: "2026-09-27T00:00:00.000Z",
              answers: null,
              estimate: null,
              questions: [teamSizeQuestion],
              errorCode: null,
              id: "turn-1",
              isActive: false,
              kind: "message",
              memberMessage: "Find founding AEs",
              preview: null,
              webSources: [],
              progressDetail: null,
              progressLabel: "drafting_filters",
              status: "succeeded",
            },
          ],
        })}
      />,
    );

    expect(screen.getByRole("radio", { name: "5+ people" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "1-4 people" })).not.toBeChecked();

    fireEvent.click(screen.getByRole("radio", { name: "1-4 people" }));
    fireEvent.click(screen.getByRole("button", { name: "Answer" }));

    await waitFor(() =>
      expect(answerSourcingChatQuestionsAction).toHaveBeenCalledOnce(),
    );
    const [, formData] = answerSourcingChatQuestionsAction.mock.calls[0]!;
    expect(formData.get("roleId")).toBe(roleId);
    expect(formData.get("questionTurnId")).toBe("turn-1");
    expect(JSON.parse(formData.get("answers") as string)).toEqual([
      { optionId: "1-to-4", questionId: "team-size" },
    ]);
  });

  it("submits the default answer unchanged when the Member keeps it (S4, PRO-304)", async () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          turns: [
            {
              agentReply: "Quick question before I search.",
              assumptions: [],
              createdAt: "2026-09-27T00:00:00.000Z",
              answers: null,
              estimate: null,
              questions: [teamSizeQuestion],
              errorCode: null,
              id: "turn-1",
              isActive: false,
              kind: "message",
              memberMessage: "Find founding AEs",
              preview: null,
              webSources: [],
              progressDetail: null,
              progressLabel: "drafting_filters",
              status: "succeeded",
            },
          ],
        })}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Answer" }));

    await waitFor(() =>
      expect(answerSourcingChatQuestionsAction).toHaveBeenCalledOnce(),
    );
    const [, formData] = answerSourcingChatQuestionsAction.mock.calls[0]!;
    expect(JSON.parse(formData.get("answers") as string)).toEqual([
      { optionId: "5-plus", questionId: "team-size" },
    ]);
  });

  it("shows an answered bundle's chosen label read-only, with no radios or Submit (S4, PRO-304)", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          turns: [
            {
              agentReply: "Quick question before I search.",
              assumptions: [],
              createdAt: "2026-09-27T00:00:00.000Z",
              answers: null,
              estimate: null,
              questions: [teamSizeQuestion],
              errorCode: null,
              id: "turn-1",
              isActive: false,
              kind: "message",
              memberMessage: "Find founding AEs",
              preview: null,
              webSources: [],
              progressDetail: null,
              progressLabel: "drafting_filters",
              status: "succeeded",
            },
            {
              agentReply: "Thanks, searching now.",
              assumptions: [],
              createdAt: "2026-09-27T00:05:00.000Z",
              answers: [
                {
                  label: "1-4 people",
                  optionId: "1-to-4",
                  prompt: "How big is the hiring team?",
                  questionId: "team-size",
                },
              ],
              estimate: null,
              questions: null,
              errorCode: null,
              id: "turn-2",
              isActive: false,
              kind: "message",
              memberMessage: "",
              preview: null,
              webSources: [],
              progressDetail: null,
              progressLabel: "drafting_filters",
              status: "succeeded",
            },
          ],
        })}
      />,
    );

    expect(screen.getByText("You answered: 1-4 people")).toBeInTheDocument();
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Answer" }),
    ).not.toBeInTheDocument();
  });

  it("disables an unanswered bundle once it is no longer the newest turn (S4, PRO-304)", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          turns: [
            {
              agentReply: "Quick question before I search.",
              assumptions: [],
              createdAt: "2026-09-27T00:00:00.000Z",
              answers: null,
              estimate: null,
              questions: [teamSizeQuestion],
              errorCode: null,
              id: "turn-1",
              isActive: false,
              kind: "message",
              memberMessage: "Find founding AEs",
              preview: null,
              webSources: [],
              progressDetail: null,
              progressLabel: "drafting_filters",
              status: "succeeded",
            },
            {
              agentReply: "Understood, I'll look at seniority instead.",
              assumptions: [],
              createdAt: "2026-09-27T00:05:00.000Z",
              answers: null,
              estimate: null,
              questions: null,
              errorCode: null,
              id: "turn-2",
              isActive: false,
              kind: "message",
              memberMessage: "Never mind, focus on seniority",
              preview: null,
              webSources: [],
              progressDetail: null,
              progressLabel: "drafting_filters",
              status: "succeeded",
            },
          ],
        })}
      />,
    );

    expect(
      screen.getByText(
        "A newer message was sent, so this question can no longer be answered.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "5+ people" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(screen.getByRole("button", { name: "Answer" })).toBeDisabled();
  });

  it("disables an unanswered bundle while another turn is active (S4, PRO-304)", () => {
    renderWithIntl(
      <SourcingChat
        archived={false}
        view={baseView({
          hasActiveTurn: true,
          turns: [
            {
              agentReply: "Quick question before I search.",
              assumptions: [],
              createdAt: "2026-09-27T00:00:00.000Z",
              answers: null,
              estimate: null,
              questions: [teamSizeQuestion],
              errorCode: null,
              id: "turn-1",
              isActive: false,
              kind: "message",
              memberMessage: "Find founding AEs",
              preview: null,
              webSources: [],
              progressDetail: null,
              progressLabel: "drafting_filters",
              status: "succeeded",
            },
          ],
        })}
      />,
    );

    expect(screen.getByRole("radio", { name: "5+ people" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(screen.getByRole("button", { name: "Answer" })).toBeDisabled();
  });
});
