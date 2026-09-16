import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Suspense, startTransition, use, useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ refresh: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));

import { renderWithIntl } from "@/test/render-with-intl";

import type {
  StrategyAgentActionKeys,
  StrategyAgentConversationView,
  StrategyAgentMessageView,
  StrategyAgentProposalView,
} from "./strategy-agent-action-state";
import {
  StrategyAgentPanel,
  StrategyAgentPanelSkeleton,
  type StrategyAgentMutationAction,
  type StrategyAgentOlderPageAction,
} from "./strategy-agent-panel";

const ids = Object.freeze({
  companyBrainVersion: "11111111-1111-4111-8111-111111111111",
  conversation: "22222222-2222-4222-8222-222222222222",
  job: "33333333-3333-4333-8333-333333333333",
  memberMessage: "44444444-4444-4444-8444-444444444444",
  proposal: "55555555-5555-4555-8555-555555555555",
  role: "66666666-6666-4666-8666-666666666666",
  roleBrainVersion: "77777777-7777-4777-8777-777777777777",
  strategy: "88888888-8888-4888-8888-888888888888",
  strategyVersion: "99999999-9999-4999-8999-999999999999",
});

const noAction = vi.fn<StrategyAgentMutationAction>(async () => ({
  status: "idle" as const,
}));
const noOlder = vi.fn<StrategyAgentOlderPageAction>(async () => ({
  status: "idle" as const,
}));
const actionKeys: StrategyAgentActionKeys = Object.freeze({
  proposal: Object.freeze({
    [ids.proposal]: Object.freeze({
      confirm: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      reject: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    }),
  }),
  retry: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  submit: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
});

function proposal(
  overrides: Partial<StrategyAgentProposalView> = {},
): StrategyAgentProposalView {
  return Object.freeze({
    appliedStrategyVersionId: null,
    appliedStrategyVersionNumber: null,
    baseStrategyVersionId: ids.strategyVersion,
    baseStrategyVersionNumber: 3,
    changedBlocks: Object.freeze(["filters"] as const),
    checksum: "a".repeat(64),
    derivedStale: false,
    diffs: Object.freeze([
      Object.freeze({
        after: "Current title includes Staff Engineer.",
        before: "Current title includes Engineer.",
        block: "filters" as const,
      }),
    ]),
    id: ids.proposal,
    originatingMemberMessage: "Include Staff Engineers in the title filter.",
    originatingMemberMessageId: ids.memberMessage,
    persistedStatus: "pending",
    requiresWarningAcknowledgement: false,
    resolutionCode: null,
    resolvedAt: null,
    status: "pending",
    ...overrides,
  });
}

function message(
  overrides: Partial<StrategyAgentMessageView> = {},
): StrategyAgentMessageView {
  return Object.freeze({
    assistantKind: "proposed_change",
    content: "I prepared an exact Filters change for review.",
    createdAt: new Date("2026-09-04T12:00:00.000Z"),
    id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
    proposal: proposal(),
    refusalHelp: null,
    refusalTopic: null,
    role: "assistant",
    sequenceNumber: 2,
    sources: Object.freeze([
      Object.freeze({
        claimKey: "requested-title-change",
        contentChecksum: "b".repeat(64),
        sourceKey: "filters.current-title",
        sourceKind: "strategy_item" as const,
        sourceOrdinal: 0,
      }),
    ]),
    ...overrides,
  });
}

function conversation(
  overrides: Partial<StrategyAgentConversationView> = {},
): StrategyAgentConversationView {
  return Object.freeze({
    companyBrainVersionId: ids.companyBrainVersion,
    conversationId: ids.conversation,
    currentStrategyContentChecksum: "c".repeat(64),
    currentStrategyLockVersion: 4,
    currentStrategyVersionId: ids.strategyVersion,
    currentStrategyVersionNumber: 3,
    latestTurn: Object.freeze({
      attemptNumber: 1,
      errorCode: null,
      executionAttemptCount: 1,
      jobId: ids.job,
      retryEligible: false,
      status: "succeeded" as const,
    }),
    messages: Object.freeze([message()]),
    olderCursor: null,
    roleBrainVersionId: ids.roleBrainVersion,
    roleId: ids.role,
    strategyId: ids.strategy,
    submitEligible: true,
    unavailableReason: null,
    ...overrides,
  });
}

function renderPanel(
  value = conversation(),
  actions: Partial<{
    confirmAction: StrategyAgentMutationAction;
    loadOlderAction: StrategyAgentOlderPageAction;
    rejectAction: StrategyAgentMutationAction;
    retryAction: StrategyAgentMutationAction;
    submitAction: StrategyAgentMutationAction;
  }> = {},
) {
  return renderWithIntl(
    <StrategyAgentPanel
      actionKeys={actionKeys}
      confirmAction={actions.confirmAction ?? noAction}
      conversation={value}
      loadOlderAction={actions.loadOlderAction ?? noOlder}
      rejectAction={actions.rejectAction ?? noAction}
      retryAction={actions.retryAction ?? noAction}
      submitAction={actions.submitAction ?? noAction}
    />,
  );
}

describe("StrategyAgentPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.refresh.mockReset();
  });

  it("waits for a pending route refresh before scheduling another poll", async () => {
    vi.useFakeTimers();
    const releases: Array<() => void> = [];
    const active = conversation({
      latestTurn: Object.freeze({
        attemptNumber: 1,
        errorCode: null,
        executionAttemptCount: 0,
        jobId: ids.job,
        retryEligible: false,
        status: "pending",
      }),
      messages: Object.freeze([]),
      submitEligible: false,
      unavailableReason: "active_work",
    });

    function RoutePayload({ pending }: { pending: Promise<void> | null }) {
      if (pending !== null) use(pending);
      return <span>Route payload ready</span>;
    }

    function RouterHarness() {
      const [pending, setPending] = useState<Promise<void> | null>(null);
      mocks.refresh.mockImplementation(() => {
        const nextPayload = new Promise<void>((resolve) => {
          releases.push(resolve);
        });
        // Next's refresh dispatches a transition whose route payload can suspend.
        startTransition(() => setPending(nextPayload));
      });
      return (
        <>
          <Suspense fallback={<span>Route payload loading</span>}>
            <RoutePayload pending={pending} />
          </Suspense>
          <StrategyAgentPanel
            actionKeys={actionKeys}
            confirmAction={noAction}
            conversation={active}
            loadOlderAction={noOlder}
            rejectAction={noAction}
            retryAction={noAction}
            submitAction={noAction}
          />
        </>
      );
    }

    const view = renderWithIntl(<RouterHarness />);
    try {
      await act(async () => vi.advanceTimersByTime(2_000));
      expect(mocks.refresh).toHaveBeenCalledOnce();
      for (let interval = 0; interval < 4; interval += 1) {
        await act(async () => vi.advanceTimersByTime(2_000));
      }
      expect(mocks.refresh).toHaveBeenCalledOnce();
      expect(screen.getByText("Route payload ready")).toBeVisible();

      await act(async () => releases[0]?.());
      await act(async () => vi.advanceTimersByTime(1_999));
      expect(mocks.refresh).toHaveBeenCalledOnce();
      await act(async () => vi.advanceTimersByTime(1));
      expect(mocks.refresh).toHaveBeenCalledTimes(2);
      await act(async () => releases[1]?.());

      for (let poll = 2; poll < 60; poll += 1) {
        await act(async () => vi.advanceTimersByTime(2_000));
        expect(mocks.refresh).toHaveBeenCalledTimes(poll + 1);
        await act(async () => releases[poll]?.());
      }
      expect(
        screen.getByText("Automatic conversation updates paused"),
      ).toBeVisible();
      await act(async () => vi.advanceTimersByTime(10_000));
      expect(mocks.refresh).toHaveBeenCalledTimes(60);

      await act(async () => {
        fireEvent.click(
          screen.getByRole("button", { name: "Refresh conversation" }),
        );
      });
      expect(mocks.refresh).toHaveBeenCalledTimes(61);
      await act(async () => vi.advanceTimersByTime(4_000));
      expect(mocks.refresh).toHaveBeenCalledTimes(61);
      await act(async () => releases[60]?.());
      await act(async () => vi.advanceTimersByTime(2_000));
      expect(mocks.refresh).toHaveBeenCalledTimes(62);
      await act(async () => releases[61]?.());

      view.unmount();
      await act(async () => vi.advanceTimersByTime(10_000));
      expect(mocks.refresh).toHaveBeenCalledTimes(62);
    } finally {
      view.unmount();
      vi.useRealTimers();
    }
  });

  it("renders a named live log, grounded source, exact diff, and saved reason", () => {
    renderPanel();

    expect(
      screen.getByRole("heading", {
        level: 2,
        name: "Edit with the Strategy agent",
      }),
    ).toHaveAttribute("tabindex", "-1");
    const log = screen.getByRole("log", {
      name: "Strategy agent conversation",
    });
    expect(log.tagName).toBe("DIV");
    expect(log).toHaveAttribute("aria-live", "polite");
    expect(log).toHaveAttribute("aria-relevant", "additions");
    expect(within(log).getByRole("list")).toContainElement(
      within(log).getByRole("listitem"),
    );
    expect(
      within(log).queryByRole("region", { name: "Filters" }),
    ).not.toBeInTheDocument();
    expect(
      within(log).getByText("Current title includes Engineer."),
    ).toBeVisible();
    expect(
      within(log).getByText("Current title includes Staff Engineer."),
    ).toBeVisible();
    expect(
      within(log).getByText("Include Staff Engineers in the title filter."),
    ).toBeVisible();
    const source = within(log).getByRole("button", {
      name: "Open source Strategy",
    });
    expect(source).toBeVisible();
    fireEvent.click(source);
    expect(
      screen.getByText(
        "This response used the Strategy as supporting context.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText("requested-title-change")).toBeNull();
    expect(screen.queryByText("filters.current-title")).toBeNull();
    expect(screen.queryByText("b".repeat(64))).toBeNull();
    expect(
      within(log).getByRole("button", { name: "Confirm exact proposal" }),
    ).toBeEnabled();
    expect(
      within(log).getByRole("button", { name: "Reject proposal" }),
    ).toBeEnabled();
  });

  it("requires an explicit Brain-conflict acknowledgement before confirming", () => {
    renderPanel(
      conversation({
        messages: Object.freeze([
          message({
            assistantKind: "pushback_warning",
            proposal: proposal({ requiresWarningAcknowledgement: true }),
          }),
        ]),
      }),
    );

    const confirm = screen.getByRole("button", {
      name: "Apply despite this Brain conflict",
    });
    expect(confirm).toBeDisabled();
    const acknowledgement = screen.getByRole("checkbox", {
      name: /I reviewed the Brain conflict/u,
    });
    fireEvent.click(acknowledgement);
    expect(acknowledgement).toBeChecked();
    expect(confirm).toBeEnabled();
    expect(
      screen.getByText("This proposal conflicts with the current Brain"),
    ).toBeVisible();
  });

  it("moves focus to the Strategy version heading after confirmation", async () => {
    const confirm = vi.fn(async (_state, formData: FormData) => ({
      actionKey: String(formData.get("idempotencyKey")),
      kind: "confirmed" as const,
      status: "success" as const,
    }));
    renderWithIntl(
      <>
        <h2 id="sourcing-strategy-title" tabIndex={-1}>
          Strategy v4
        </h2>
        <StrategyAgentPanel
          actionKeys={actionKeys}
          confirmAction={confirm}
          conversation={conversation()}
          loadOlderAction={noOlder}
          rejectAction={noAction}
          retryAction={noAction}
          submitAction={noAction}
        />
      </>,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Confirm exact proposal" }),
    );
    await waitFor(() => expect(confirm).toHaveBeenCalledOnce());
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { level: 2, name: "Strategy v4" }),
      ).toHaveFocus(),
    );
  });

  it.each([
    ["submitted", "Send message"],
    ["retried", "Retry exact request"],
    ["confirmed", "Confirm exact proposal"],
    ["rejected", "Reject proposal"],
  ] as const)(
    "commits a %s mutation from its revalidating response without a second route refresh",
    async (kind, buttonName) => {
      const succeed = vi.fn<StrategyAgentMutationAction>(
        async (_state, formData) => ({
          actionKey: String(formData.get("idempotencyKey")),
          kind,
          status: "success" as const,
        }),
      );
      const value =
        kind === "retried"
          ? conversation({
              latestTurn: Object.freeze({
                attemptNumber: 1,
                errorCode: "provider_refused",
                executionAttemptCount: 1,
                jobId: ids.job,
                retryEligible: true,
                status: "failed",
              }),
              submitEligible: false,
              unavailableReason: "retry_required",
            })
          : conversation();
      renderPanel(value, {
        confirmAction: kind === "confirmed" ? succeed : noAction,
        rejectAction: kind === "rejected" ? succeed : noAction,
        retryAction: kind === "retried" ? succeed : noAction,
        submitAction: kind === "submitted" ? succeed : noAction,
      });
      if (kind === "submitted") {
        fireEvent.change(
          screen.getByRole("textbox", { name: "Message the Strategy agent" }),
          { target: { value: "Explain the current Filters." } },
        );
      }

      fireEvent.click(screen.getByRole("button", { name: buttonName }));
      await waitFor(() => expect(succeed).toHaveBeenCalledOnce());
      await waitFor(() =>
        expect(screen.getByRole("button", { name: buttonName })).toBeDisabled(),
      );
      expect(mocks.refresh).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["rejected", "This proposal was rejected and did not change Strategy."],
    [
      "stale",
      "The Strategy or a Brain input changed. This proposal cannot be applied.",
    ],
    [
      "no_change",
      "The normalized proposal matched current Strategy and created no version.",
    ],
  ] as const)(
    "renders durable %s without active proposal controls",
    (status, copy) => {
      renderPanel(
        conversation({
          messages: Object.freeze([
            message({
              proposal: proposal({ persistedStatus: status, status }),
            }),
          ]),
        }),
      );
      expect(screen.getByText(copy)).toBeVisible();
      expect(
        screen.queryByRole("button", { name: "Confirm exact proposal" }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Reject proposal" }),
      ).not.toBeInTheDocument();
    },
  );

  it("renders a derived-stale durable proposal as pending but read-only", () => {
    renderPanel(
      conversation({
        messages: Object.freeze([
          message({
            proposal: proposal({
              derivedStale: true,
              persistedStatus: "pending",
              resolutionCode: "base_stale",
              status: "stale",
            }),
          }),
        ]),
      }),
    );
    expect(screen.getByText(/proposal remains durably pending/u)).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Confirm exact proposal" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Reject proposal" }),
    ).not.toBeInTheDocument();
  });

  it("keeps pending proposals read-only while the Role is inactive", () => {
    renderPanel(
      conversation({
        submitEligible: false,
        unavailableReason: "inactive",
      }),
    );
    expect(
      screen.getByText(/retained as read-only because the Role or Company/u),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Confirm exact proposal" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Reject proposal" }),
    ).not.toBeInTheDocument();
  });

  it("names the exact applied version after reload", () => {
    renderPanel(
      conversation({
        messages: Object.freeze([
          message({
            proposal: proposal({
              appliedStrategyVersionId: "abcdefab-cdef-4abc-8def-abcdefabcdef",
              appliedStrategyVersionNumber: 4,
              resolutionCode: "member_confirmed",
              resolvedAt: new Date("2026-09-04T12:01:00.000Z"),
              persistedStatus: "confirmed",
              status: "confirmed",
            }),
          }),
        ]),
      }),
    );
    expect(screen.getByText(/Applied as immutable Strategy v4/u)).toBeVisible();
  });

  it("renders only server-owned real refusal links", () => {
    renderPanel(
      conversation({
        messages: Object.freeze([
          message({
            assistantKind: "out_of_scope_refusal",
            proposal: null,
            refusalHelp: Object.freeze({ href: `/roles/${ids.role}/outreach` }),
            refusalTopic: "outreach_or_messaging",
          }),
          message({
            id: "abcdefab-cdef-4abc-8def-abcdefabcdef",
            proposal: null,
            refusalHelp: Object.freeze({ href: null }),
            refusalTopic: "candidate_or_sourcing_execution",
            sequenceNumber: 3,
          }),
        ]),
      }),
    );

    expect(screen.getByRole("link", { name: "Open Outreach" })).toHaveAttribute(
      "href",
      `/roles/${ids.role}/outreach`,
    );
    expect(
      screen.queryByRole("link", { name: "Open Sourcing runs" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(/labelled sample data and cannot be started/u),
    ).toBeVisible();
  });

  it("uses the latest protected cursor until an older page has loaded", async () => {
    const loadOlder = vi.fn<StrategyAgentOlderPageAction>();
    loadOlder.mockResolvedValue({
      page: Object.freeze({ messages: Object.freeze([]), olderCursor: null }),
      proposalActionKeys: Object.freeze({}),
      status: "success",
    });
    const firstCursor = Object.freeze({
      id: "abcdefab-cdef-4abc-8def-abcdefabcdef",
      sequenceNumber: 40,
    });
    const latestCursor = Object.freeze({
      id: "fedcbafe-dcba-4fed-8cba-fedcbafedcba",
      sequenceNumber: 42,
    });
    const view = renderPanel(conversation({ olderCursor: firstCursor }), {
      loadOlderAction: loadOlder,
    });
    view.rerender(
      <StrategyAgentPanel
        actionKeys={actionKeys}
        confirmAction={noAction}
        conversation={conversation({ olderCursor: latestCursor })}
        loadOlderAction={loadOlder}
        rejectAction={noAction}
        retryAction={noAction}
        submitAction={noAction}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Load older messages" }),
    );
    await waitFor(() => expect(loadOlder).toHaveBeenCalledOnce());
    const submitted = loadOlder.mock.calls[0]?.[0] as FormData;
    expect(submitted.get("beforeMessageId")).toBe(latestCursor.id);
    expect(submitted.get("beforeSequenceNumber")).toBe("42");
  });

  it("merges server-issued controls for a pending proposal older than 50 messages", async () => {
    const olderProposalId = "abcdefab-cdef-4abc-8def-abcdefabcdef";
    const olderConfirmKey = "11111111-2222-4333-8444-555555555555";
    const olderRejectKey = "66666666-7777-4888-8999-aaaaaaaaaaaa";
    const recentMessages = Object.freeze(
      Array.from({ length: 50 }, (_, index) =>
        message({
          assistantKind: null,
          content: `Recent member message ${index + 1}`,
          id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
          proposal: null,
          role: "member",
          sequenceNumber: index + 3,
          sources: Object.freeze([]),
        }),
      ),
    );
    const olderMessage = message({
      content: "A historical proposal is still awaiting a decision.",
      id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      proposal: proposal({
        diffs: Object.freeze([
          Object.freeze({
            after: "Historical proposed title includes Staff Engineer.",
            before: "Historical current title includes Engineer.",
            block: "filters",
          }),
        ]),
        id: olderProposalId,
        originatingMemberMessage: "Keep the older exact proposal actionable.",
      }),
      sequenceNumber: 2,
    });
    const resolvedOlderMessage = message({
      ...olderMessage,
      proposal: proposal({
        ...olderMessage.proposal,
        id: olderProposalId,
        persistedStatus: "rejected",
        resolutionCode: "member_rejected",
        resolvedAt: new Date("2026-09-04T12:05:00.000Z"),
        status: "rejected",
      }),
    });
    const loadOlder = vi.fn<StrategyAgentOlderPageAction>();
    loadOlder.mockResolvedValueOnce({
      page: Object.freeze({
        messages: Object.freeze([olderMessage]),
        olderCursor: null,
      }),
      proposalActionKeys: Object.freeze({
        [olderProposalId]: Object.freeze({
          confirm: olderConfirmKey,
          reject: olderRejectKey,
        }),
      }),
      status: "success",
    });
    loadOlder.mockResolvedValueOnce({
      page: Object.freeze({
        messages: Object.freeze([resolvedOlderMessage]),
        olderCursor: null,
      }),
      proposalActionKeys: Object.freeze({}),
      status: "success",
    });
    const reject = vi.fn<StrategyAgentMutationAction>(
      async (_state, formData) => ({
        actionKey: String(formData.get("idempotencyKey")),
        kind: "rejected" as const,
        status: "success" as const,
      }),
    );
    renderPanel(
      conversation({
        messages: recentMessages,
        olderCursor: Object.freeze({
          id: recentMessages[0]!.id,
          sequenceNumber: recentMessages[0]!.sequenceNumber,
        }),
      }),
      { loadOlderAction: loadOlder, rejectAction: reject },
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Load older messages" }),
    );
    const confirm = await screen.findByRole("button", {
      name: "Confirm exact proposal",
    });
    expect(
      screen.getByText("Historical current title includes Engineer."),
    ).toBeVisible();
    const confirmForm = confirm.closest("form");
    expect(
      confirmForm?.querySelector('input[name="idempotencyKey"]'),
    ).toHaveValue(olderConfirmKey);
    expect(confirmForm?.querySelector('input[name="proposalId"]')).toHaveValue(
      olderProposalId,
    );
    const rejectForm = screen
      .getByRole("button", { name: "Reject proposal" })
      .closest("form");
    expect(
      rejectForm?.querySelector('input[name="idempotencyKey"]'),
    ).toHaveValue(olderRejectKey);

    fireEvent.click(screen.getByRole("button", { name: "Reject proposal" }));
    await waitFor(() => expect(reject).toHaveBeenCalledOnce());
    await waitFor(() => expect(loadOlder).toHaveBeenCalledTimes(2));
    expect(
      await screen.findByText(
        "This proposal was rejected and did not change Strategy.",
      ),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Confirm exact proposal" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Reject proposal" }),
    ).not.toBeInTheDocument();
  });

  it("keeps invalid composer content local and exposes its error", () => {
    renderPanel(conversation({ messages: Object.freeze([]) }));
    const composer = screen.getByRole("textbox", {
      name: "Message the Strategy agent",
    });
    fireEvent.change(composer, { target: { value: "\u0000" } });
    expect(composer).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText(/without control characters/u)).toBeVisible();
    expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();
  });

  it("accepts a domain-valid 500-code-point message containing emoji joiners", () => {
    renderPanel(conversation({ messages: Object.freeze([]) }));
    const composer = screen.getByRole("textbox", {
      name: "Message the Strategy agent",
    });
    const messageAtLimit = `${"👩‍💻".repeat(166)}ab`;
    expect(Array.from(messageAtLimit)).toHaveLength(500);
    fireEvent.change(composer, { target: { value: messageAtLimit } });
    expect(composer).not.toHaveAttribute("aria-invalid");
    expect(screen.getByRole("button", { name: "Send message" })).toBeEnabled();
  });

  it("submits with Ctrl+Enter and preserves the draft on a server conflict", async () => {
    const submit = vi.fn(async () => ({
      code: "stale" as const,
      correlationId: "abcdefab-cdef-4abc-8def-abcdefabcdef",
      status: "error" as const,
    }));
    renderPanel(conversation({ messages: Object.freeze([]) }), {
      submitAction: submit,
    });
    const composer = screen.getByRole("textbox", {
      name: "Message the Strategy agent",
    });
    fireEvent.change(composer, {
      target: { value: "Keep the exact draft after a conflict." },
    });
    fireEvent.keyDown(composer, { ctrlKey: true, key: "Enter" });

    await waitFor(() => expect(submit).toHaveBeenCalledOnce());
    expect(composer).toHaveValue("Keep the exact draft after a conflict.");
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/Brain inputs changed/u);
    await waitFor(() => expect(alert).toHaveFocus());
  });

  it("preserves focus through polling updates and permits a second submission", async () => {
    const firstKey = actionKeys.submit;
    const secondKey = "abcdefab-cdef-4abc-8def-abcdefabcdef";
    const thirdKey = "fedcbafe-dcba-4fed-8cba-fedcbafedcba";
    const submit = vi.fn(async (_state, formData: FormData) => ({
      actionKey: String(formData.get("idempotencyKey")),
      kind: "submitted" as const,
      status: "success" as const,
    }));
    const firstConversation = conversation({ messages: Object.freeze([]) });
    const view = renderPanel(firstConversation, { submitAction: submit });
    const composer = screen.getByRole("textbox", {
      name: "Message the Strategy agent",
    });
    composer.focus();
    fireEvent.change(composer, { target: { value: "First question" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() => expect(submit).toHaveBeenCalledOnce());

    const pending = conversation({
      latestTurn: Object.freeze({
        attemptNumber: 1,
        errorCode: null,
        executionAttemptCount: 0,
        jobId: ids.job,
        retryEligible: false,
        status: "pending",
      }),
      messages: Object.freeze([]),
      submitEligible: false,
      unavailableReason: "active_work",
    });
    view.rerender(
      <StrategyAgentPanel
        actionKeys={{ ...actionKeys, submit: secondKey }}
        confirmAction={noAction}
        conversation={pending}
        loadOlderAction={noOlder}
        rejectAction={noAction}
        retryAction={noAction}
        submitAction={submit}
      />,
    );
    expect(screen.getByRole("textbox")).toBe(composer);
    expect(composer).toHaveFocus();
    // The action's invocation precedes useActionState committing its success.
    await waitFor(() => expect(composer).toHaveValue(""));

    view.rerender(
      <StrategyAgentPanel
        actionKeys={{ ...actionKeys, submit: thirdKey }}
        confirmAction={noAction}
        conversation={conversation({ messages: Object.freeze([]) })}
        loadOlderAction={noOlder}
        rejectAction={noAction}
        retryAction={noAction}
        submitAction={submit}
      />,
    );
    expect(screen.getByRole("textbox")).toBe(composer);
    expect(composer).toHaveFocus();
    fireEvent.change(composer, { target: { value: "Second question" } });
    const send = screen.getByRole("button", { name: "Send message" });
    expect(send).toBeEnabled();
    fireEvent.click(send);
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(2));
    const secondForm = submit.mock.calls[1]?.[1] as FormData;
    expect(secondForm.get("idempotencyKey")).toBe(thirdKey);
    expect(firstKey).not.toBe(thirdKey);
  });

  it("shows exact retry only for an eligible terminal request", () => {
    renderPanel(
      conversation({
        latestTurn: Object.freeze({
          attemptNumber: 2,
          errorCode: "strategy_provider_timeout",
          executionAttemptCount: 5,
          jobId: ids.job,
          retryEligible: true,
          status: "failed",
        }),
        submitEligible: false,
        unavailableReason: "retry_required",
      }),
    );
    expect(
      screen.getByRole("button", { name: "Retry exact request" }),
    ).toBeEnabled();
    expect(screen.getByText(/Request attempt 2/u)).toBeVisible();
    expect(screen.getByText(/5 execution attempts/u)).toBeVisible();
    expect(screen.queryByText("strategy_provider_timeout")).toBeNull();
    expect(screen.getByRole("textbox")).toHaveAttribute("readonly");
    expect(screen.getByRole("textbox")).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  it("shows exact retry for a requester-revoked cancelled request", () => {
    renderPanel(
      conversation({
        latestTurn: Object.freeze({
          attemptNumber: 1,
          errorCode: "requester_revoked",
          executionAttemptCount: 1,
          jobId: ids.job,
          retryEligible: true,
          status: "cancelled",
        }),
        submitEligible: false,
        unavailableReason: "retry_required",
      }),
    );
    expect(
      screen.getByRole("button", { name: "Retry exact request" }),
    ).toBeEnabled();
    expect(screen.queryByText("requester_revoked")).toBeNull();
  });

  it("locks submission and suppresses retry when no agent prompt is active", () => {
    renderPanel(
      conversation({
        latestTurn: Object.freeze({
          attemptNumber: 1,
          errorCode: "prompt_retired",
          executionAttemptCount: 1,
          jobId: ids.job,
          retryEligible: true,
          status: "failed",
        }),
        submitEligible: false,
        unavailableReason: "prompt_unavailable",
      }),
    );
    expect(
      screen.getByText("Strategy agent responses are not configured."),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Retry exact request" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();
    expect(screen.getByRole("textbox")).toHaveAttribute("readonly");
    expect(screen.getByRole("textbox")).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  it("renders a localized independent loading state", () => {
    renderWithIntl(<StrategyAgentPanelSkeleton />);
    const status = screen.getByRole("status", {
      name: "Loading Strategy conversation",
    });
    expect(status).toHaveAttribute("aria-busy", "true");
    expect(status).toHaveTextContent(
      "The persisted conversation loads independently",
    );
  });
});
