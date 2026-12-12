import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => import("@/test/next-link-stub"));
vi.mock("@/features/chat/components/job-status-card", () => ({
  JobStatusCard: ({ runId }: { runId: string }) => (
    <p data-testid="job-status-card">{runId}</p>
  ),
}));
vi.mock("@/features/chat/proposal-actions", () => ({
  confirmProposedActionAction: vi.fn(),
  dismissProposedActionAction: vi.fn(),
  loadProposedActionAction: vi.fn(),
}));

import type {
  ConfirmProposedActionState,
  LoadProposedActionState,
  ProposedActionView,
} from "@/features/chat/proposal-action-state";
import {
  confirmProposedActionAction,
  dismissProposedActionAction,
  loadProposedActionAction,
} from "@/features/chat/proposal-actions";
import { renderWithIntl } from "@/test/render-with-intl";

import { ProposedActionCard } from "./proposed-action-card";

const load = vi.mocked(loadProposedActionAction);
const confirm = vi.mocked(confirmProposedActionAction);
const dismiss = vi.mocked(dismissProposedActionAction);
const proposalId = "00000000-0000-4000-8000-000000000e01";
const sha = "a".repeat(64);

const pending: ProposedActionView = {
  canConfirm: true,
  excludedItemKeys: [],
  items: [],
  lockVersion: "4",
  outcomeCode: null,
  payloadSha256: sha,
  remainingMs: 90_000,
  result: null,
  status: "pending",
};
const loaded = (view: Partial<ProposedActionView> = {}) =>
  ({
    proposal: { ...pending, ...view },
    status: "loaded",
  }) satisfies LoadProposedActionState;

function fieldsOf(call: unknown): Record<string, string> {
  return Object.fromEntries(
    [...(call as FormData).entries()].map(([name, value]) => [
      name,
      String(value),
    ]),
  );
}

function setup(onSend = vi.fn(), sendDisabled = false) {
  renderWithIntl(
    <ProposedActionCard
      onSend={onSend}
      proposalId={proposalId}
      sendDisabled={sendDisabled}
    >
      <p>Run the saved search</p>
    </ProposedActionCard>,
  );
  return onSend;
}

/** Lets the pending promises settle without moving the fake clock. */
async function settle() {
  await act(async () => {
    await Promise.resolve();
  });
}

/**
 * The first read resolves outside act, so the card can be on screen before
 * React runs the effect that starts its clock; moving the fake clock earlier
 * would start that clock late.
 */
async function clockStarted() {
  await waitFor(() => {
    expect(vi.getTimerCount()).toBeGreaterThan(0);
  });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "performance"] });
  load.mockReset();
  confirm.mockReset();
  dismiss.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("ProposedActionCard reading its state", () => {
  it("reads the proposal by id once, and shows it", async () => {
    load.mockResolvedValue(loaded());
    setup();

    expect(screen.getByRole("status")).toHaveTextContent("Loading");
    expect(
      await screen.findByRole("button", { name: "Confirm" }),
    ).toBeVisible();
    expect(load).toHaveBeenCalledTimes(1);
    expect(fieldsOf(load.mock.calls[0]?.[0])).toEqual({ proposalId });
    expect(screen.getByText("Run the saved search")).toBeVisible();
  });

  it("says it could not be read, and reads again on Try again", async () => {
    load.mockResolvedValueOnce({ code: "unavailable", status: "error" });
    setup();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This proposal couldn't be loaded",
    );

    load.mockResolvedValueOnce(loaded());
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(
      await screen.findByRole("button", { name: "Confirm" }),
    ).toBeVisible();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("treats a read that throws as a read that failed", async () => {
    load.mockRejectedValueOnce(new Error("down"));
    setup();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This proposal couldn't be loaded",
    );
  });

  it("does not update after it is gone", async () => {
    let resolve: (state: LoadProposedActionState) => void = () => undefined;
    load.mockReturnValue(new Promise((done) => (resolve = done)));
    const errors = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const view = renderWithIntl(
      <ProposedActionCard
        onSend={vi.fn()}
        proposalId={proposalId}
        sendDisabled={false}
      >
        <p>Run the saved search</p>
      </ProposedActionCard>,
    );
    view.unmount();
    resolve(loaded());
    await settle();
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });
});

describe("ProposedActionCard counting down", () => {
  it("counts down from the database's clock and reads again when time is up", async () => {
    load.mockResolvedValueOnce(loaded({ remainingMs: 3_000 }));
    setup();
    expect(await screen.findByText("Expires in 0:03")).toBeVisible();
    await clockStarted();

    load.mockResolvedValueOnce(
      loaded({ canConfirm: false, remainingMs: 0, status: "expired" }),
    );
    await act(async () => {
      vi.advanceTimersByTime(1_000);
    });
    expect(screen.getByText("Expires in 0:02")).toBeVisible();
    await act(async () => {
      vi.advanceTimersByTime(2_000);
    });
    await settle();

    expect(load).toHaveBeenCalledTimes(2);
    expect(
      await screen.findByText(
        "This expired after 30 minutes, and nothing was started.",
      ),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "Confirm" })).toBeNull();
    expect(screen.getByRole("button", { name: "Propose again" })).toBeVisible();
  });

  it("stops counting once the proposal is no longer pending", async () => {
    load.mockResolvedValue(
      loaded({ canConfirm: false, outcomeCode: "x", status: "dismissed" }),
    );
    setup();
    await screen.findByText("You dismissed this. Nothing was started.");
    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });
    expect(load).toHaveBeenCalledTimes(1);
  });
});

describe("ProposedActionCard confirming", () => {
  it("sends the hash it read, a key and no excluded items, then reads what happened", async () => {
    load.mockResolvedValueOnce(loaded());
    confirm.mockResolvedValue({ status: "settled" });
    load.mockResolvedValueOnce(
      loaded({
        canConfirm: false,
        outcomeCode: "run_requested",
        result: { runNumber: 2 },
        status: "executed",
      }),
    );
    setup();

    fireEvent.click(await screen.findByRole("button", { name: "Confirm" }));

    expect(await screen.findByText("Done. Search 2 started.")).toBeVisible();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(fieldsOf(confirm.mock.calls[0]?.[0])).toEqual({
      confirmKey: expect.stringMatching(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u,
      ),
      excludedItemKeys: "",
      expectedPayloadSha256: sha,
      proposalId,
    });
    expect(load).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("button", { name: "Confirm" })).toBeNull();
  });

  it("sends a second click that arrives before the first finishes nowhere", async () => {
    load.mockResolvedValue(loaded());
    let finish: (state: ConfirmProposedActionState) => void = () => undefined;
    confirm.mockReturnValue(new Promise((done) => (finish = done)));
    setup();

    const button = await screen.findByRole("button", { name: "Confirm" });
    fireEvent.click(button);
    fireEvent.click(button);
    fireEvent.click(button);

    expect(confirm).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Confirming" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Dismiss" })).toBeDisabled();

    load.mockResolvedValue(
      loaded({ canConfirm: false, outcomeCode: "x", status: "executed" }),
    );
    await act(async () => {
      finish({ status: "settled" });
    });
    await settle();
    expect(await screen.findByRole("status")).toHaveTextContent("Done.");
  });

  it("reuses its key for a later click, so a retry is the same click", async () => {
    load.mockResolvedValue(loaded());
    confirm.mockResolvedValue({ code: "unavailable", status: "error" });
    setup();

    fireEvent.click(await screen.findByRole("button", { name: "Confirm" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "That didn't go through. Try again.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => {
      expect(confirm).toHaveBeenCalledTimes(2);
    });

    const keys = confirm.mock.calls.map((call) => fieldsOf(call[0]).confirmKey);
    expect(keys[0]).toBe(keys[1]);
  });

  it("treats a throwing action as unavailable", async () => {
    load.mockResolvedValue(loaded());
    confirm.mockRejectedValue(new Error("down"));
    setup();
    fireEvent.click(await screen.findByRole("button", { name: "Confirm" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "That didn't go through. Try again.",
    );
    expect(screen.getByRole("button", { name: "Confirm" })).toBeEnabled();
  });

  it("explains a closed gate and leaves the proposal confirmable", async () => {
    load.mockResolvedValue(loaded());
    confirm.mockResolvedValue({ code: "gate_closed", status: "error" });
    setup();
    fireEvent.click(await screen.findByRole("button", { name: "Confirm" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Searching isn't switched on yet, so this can't run.",
    );
    expect(screen.getByRole("button", { name: "Confirm" })).toBeEnabled();
  });

  it("waits and reads again while another click holds the proposal", async () => {
    load.mockResolvedValueOnce(loaded());
    confirm.mockResolvedValue({ status: "in_progress" });
    load.mockResolvedValueOnce(
      loaded({ canConfirm: false, status: "confirming" }),
    );
    setup();

    fireEvent.click(await screen.findByRole("button", { name: "Confirm" }));
    expect(
      await screen.findByText("Confirming now. This updates when it finishes."),
    ).toBeVisible();

    load.mockResolvedValueOnce(
      loaded({ canConfirm: false, status: "confirming" }),
    );
    await act(async () => {
      vi.advanceTimersByTime(2_000);
    });
    await settle();
    expect(load).toHaveBeenCalledTimes(3);

    load.mockResolvedValueOnce(
      loaded({
        canConfirm: false,
        outcomeCode: "run_requested",
        result: { runNumber: 5 },
        status: "executed",
      }),
    );
    await act(async () => {
      vi.advanceTimersByTime(4_000);
    });
    expect(await screen.findByText("Done. Search 5 started.")).toBeVisible();
    await act(async () => {
      vi.advanceTimersByTime(10_000);
    });
    expect(load).toHaveBeenCalledTimes(4);
  });

  it("lets the owner confirm again once the click that held the proposal went quiet", async () => {
    load.mockResolvedValueOnce(
      loaded({ canConfirm: true, status: "confirming" }),
    );
    confirm.mockResolvedValue({ status: "settled" });
    load.mockResolvedValue(
      loaded({ canConfirm: false, outcomeCode: "x", status: "executed" }),
    );
    setup();
    fireEvent.click(await screen.findByRole("button", { name: "Confirm" }));
    await screen.findByRole("status");
    expect(confirm).toHaveBeenCalledTimes(1);
  });
});

describe("ProposedActionCard polling", () => {
  const confirming = (view: Partial<ProposedActionView> = {}) =>
    loaded({ canConfirm: false, status: "confirming", ...view });
  const advance = async (milliseconds: number) => {
    for (let elapsed = 0; elapsed < milliseconds; elapsed += 1_000) {
      await act(async () => {
        vi.advanceTimersByTime(1_000);
      });
      await settle();
    }
  };

  it("backs off between reads while another click holds the proposal", async () => {
    load.mockResolvedValue(confirming());
    setup();
    await screen.findByText("Confirming now. This updates when it finishes.");
    await clockStarted();
    expect(load).toHaveBeenCalledTimes(1);

    await advance(2_000);
    expect(load).toHaveBeenCalledTimes(2);
    await advance(3_000);
    expect(load).toHaveBeenCalledTimes(2);
    await advance(1_000);
    expect(load).toHaveBeenCalledTimes(3);
    await advance(8_000);
    expect(load).toHaveBeenCalledTimes(4);
  });

  it("stops after a bounded time, whoever is looking", async () => {
    load.mockResolvedValue(confirming());
    setup();
    await screen.findByText("Confirming now. This updates when it finishes.");
    await clockStarted();

    await advance(100_000);
    const reads = load.mock.calls.length;

    // 2, 4, 8, 16 and then 30 second waits, within 90 seconds, after the first.
    expect(reads).toBeLessThanOrEqual(7);
    await advance(300_000);
    expect(load).toHaveBeenCalledTimes(reads);
    expect(
      screen.getByText("Confirming now. This updates when it finishes."),
    ).toBeVisible();
  });

  it("does not wait when the viewer can confirm again", async () => {
    load.mockResolvedValue(confirming({ canConfirm: true }));
    setup();
    expect(
      await screen.findByRole("button", { name: "Confirm" }),
    ).toBeVisible();

    await advance(60_000);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["the chat is archived", { code: "archived", status: "error" }],
    ["the gate is closed", { code: "gate_closed", status: "error" }],
  ] as const)(
    "does not wait on a proposal nobody can confirm when %s",
    async (_name, refusal: ConfirmProposedActionState) => {
      load.mockResolvedValueOnce(loaded());
      confirm.mockResolvedValue(refusal);
      load.mockResolvedValue(confirming());
      setup();

      fireEvent.click(await screen.findByRole("button", { name: "Confirm" }));
      await screen.findByRole("alert");
      expect(load).toHaveBeenCalledTimes(2);

      await advance(60_000);
      expect(load).toHaveBeenCalledTimes(2);
    },
  );

  it("keeps a card the Member has seen when one read fails, and reads again", async () => {
    load.mockResolvedValueOnce(loaded({ remainingMs: 1_000 }));
    setup();
    await screen.findByRole("button", { name: "Confirm" });
    await clockStarted();

    load.mockResolvedValueOnce({ code: "unavailable", status: "error" });
    load.mockResolvedValueOnce(
      loaded({ canConfirm: false, outcomeCode: "x", status: "dismissed" }),
    );
    await advance(1_000);
    expect(load).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: "Confirm" })).toBeVisible();

    await advance(2_000);
    expect(load).toHaveBeenCalledTimes(3);
    expect(
      await screen.findByText("You dismissed this. Nothing was started."),
    ).toBeVisible();
  });

  it("keeps a card whose read throws once", async () => {
    load.mockResolvedValueOnce(loaded({ remainingMs: 1_000 }));
    setup();
    await screen.findByRole("button", { name: "Confirm" });
    await clockStarted();

    load.mockRejectedValueOnce(new Error("down"));
    await advance(1_000);

    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: "Confirm" })).toBeVisible();
  });

  it("says it could not be read once reads keep failing", async () => {
    load.mockResolvedValueOnce(loaded({ remainingMs: 1_000 }));
    setup();
    await screen.findByRole("button", { name: "Confirm" });
    await clockStarted();

    load.mockResolvedValue({ code: "unavailable", status: "error" });
    await advance(100_000);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This proposal couldn't be loaded",
    );
    const reads = load.mock.calls.length;
    await advance(300_000);
    expect(load).toHaveBeenCalledTimes(reads);
  });

  it("replaces a card at once when the proposal can no longer be found", async () => {
    load.mockResolvedValueOnce(loaded({ remainingMs: 1_000 }));
    setup();
    await screen.findByRole("button", { name: "Confirm" });
    await clockStarted();

    load.mockResolvedValueOnce({ code: "not_found", status: "error" });
    await advance(1_000);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This proposal couldn't be loaded",
    );
  });
});

describe("ProposedActionCard with a batch", () => {
  const items = [{ key: "a" }, { key: "b" }, { key: "c" }];

  it("sends the items the Member removed, and lets them put one back", async () => {
    load.mockResolvedValue(loaded({ items }));
    confirm.mockResolvedValue({ status: "settled" });
    setup();

    fireEvent.click(await screen.findByRole("button", { name: "Remove b" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove c" }));
    expect(screen.getByText("1 of 3 included")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Restore c" }));
    expect(screen.getByText("2 of 3 included")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => {
      expect(confirm).toHaveBeenCalledTimes(1);
    });
    expect(fieldsOf(confirm.mock.calls[0]?.[0]).excludedItemKeys).toBe("b");
  });

  it("will not confirm when every item has been removed", async () => {
    load.mockResolvedValue(loaded({ items: [{ key: "a" }] }));
    setup();
    fireEvent.click(await screen.findByRole("button", { name: "Remove a" }));
    expect(screen.getByRole("button", { name: "Confirm" })).toBeDisabled();
    expect(confirm).not.toHaveBeenCalled();
  });

  it("shows what the first confirmation left out once it is settled", async () => {
    load.mockResolvedValue(
      loaded({
        canConfirm: false,
        excludedItemKeys: ["b"],
        items,
        outcomeCode: "x",
        status: "partially_executed",
      }),
    );
    setup();
    expect(await screen.findByText("2 of 3 included")).toBeVisible();
    expect(screen.getByText("Removed")).toBeVisible();
  });
});

describe("ProposedActionCard dismissing", () => {
  it("sends the version it read and shows the proposal dismissed", async () => {
    load.mockResolvedValueOnce(loaded());
    dismiss.mockResolvedValue({ status: "dismissed" });
    load.mockResolvedValueOnce(
      loaded({ canConfirm: false, lockVersion: "5", status: "dismissed" }),
    );
    setup();

    fireEvent.click(await screen.findByRole("button", { name: "Dismiss" }));

    expect(
      await screen.findByText("You dismissed this. Nothing was started."),
    ).toBeVisible();
    expect(fieldsOf(dismiss.mock.calls[0]?.[0])).toEqual({
      expectedLockVersion: "4",
      proposalId,
    });
  });

  it("explains a refusal and offers it again", async () => {
    load.mockResolvedValue(loaded());
    dismiss.mockResolvedValue({ code: "conflict", status: "error" });
    setup();
    fireEvent.click(await screen.findByRole("button", { name: "Dismiss" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This proposal changed. Reload the chat and try again.",
    );
    expect(screen.getByRole("button", { name: "Dismiss" })).toBeEnabled();
  });

  it("says unavailable when the action throws", async () => {
    load.mockResolvedValue(loaded());
    dismiss.mockRejectedValue(new Error("down"));
    setup();
    fireEvent.click(await screen.findByRole("button", { name: "Dismiss" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "That didn't go through. Try again.",
    );
  });

  it("sends no second dismissal while the first is in flight", async () => {
    load.mockResolvedValue(loaded());
    dismiss.mockReturnValue(new Promise(() => undefined));
    setup();
    const button = await screen.findByRole("button", { name: "Dismiss" });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(dismiss).toHaveBeenCalledTimes(1);
  });
});

describe("ProposedActionCard proposing again", () => {
  it.each(["stale", "expired", "cancelled"] as const)(
    "asks the agent, in the chat, to propose again after %s",
    async (status) => {
      load.mockResolvedValue(loaded({ canConfirm: false, status }));
      const onSend = setup();
      fireEvent.click(
        await screen.findByRole("button", { name: "Propose again" }),
      );
      expect(onSend).toHaveBeenCalledExactlyOnceWith(
        "Please propose that again.",
      );
    },
  );

  it("cannot while the chat is busy", async () => {
    load.mockResolvedValue(loaded({ canConfirm: false, status: "stale" }));
    setup(vi.fn(), true);
    expect(
      await screen.findByRole("button", { name: "Propose again" }),
    ).toBeDisabled();
  });
});

describe("ProposedActionCard following the search it started", () => {
  const runId = "00000000-0000-4000-8000-000000000f01";

  it("draws the job status card under an executed proposal that names its run", async () => {
    load.mockResolvedValue(
      loaded({
        outcomeCode: "run_requested",
        result: { runId, runNumber: 2 },
        status: "executed",
      }),
    );
    setup();
    expect(await screen.findByTestId("job-status-card")).toHaveTextContent(
      runId,
    );
    expect(screen.getAllByTestId("job-status-card")).toHaveLength(1);
    expect(screen.getByText("Done. Search 2 started.")).toBeVisible();
  });

  it.each([
    ["pending", { result: null, status: "pending" }],
    ["failed", { outcomeCode: "run_active", result: null, status: "failed" }],
    [
      "executed with no run id",
      {
        outcomeCode: "run_requested",
        result: { runNumber: 2 },
        status: "executed",
      },
    ],
    [
      "executed with a run id that is not a uuid",
      {
        outcomeCode: "run_requested",
        result: { runId: "r1" },
        status: "executed",
      },
    ],
  ] as const)("draws none for a proposal that is %s", async (_name, view) => {
    load.mockResolvedValue(loaded(view));
    setup();
    await screen.findByText("Run the saved search");
    expect(screen.queryByTestId("job-status-card")).not.toBeInTheDocument();
  });

  it("draws it after the Member confirms and the read says executed", async () => {
    load.mockResolvedValueOnce(loaded());
    confirm.mockResolvedValue({ status: "settled" });
    setup();
    const button = await screen.findByRole("button", { name: "Confirm" });
    expect(screen.queryByTestId("job-status-card")).not.toBeInTheDocument();
    load.mockResolvedValueOnce(
      loaded({
        outcomeCode: "run_requested",
        result: { runId, runNumber: 1 },
        status: "executed",
      }),
    );
    fireEvent.click(button);
    expect(await screen.findByTestId("job-status-card")).toHaveTextContent(
      runId,
    );
  });
});

describe("ProposedActionCard confirming a batch of candidate decisions", () => {
  function setupBatch() {
    renderWithIntl(
      <ProposedActionCard
        onSend={vi.fn()}
        outcomeKind="candidate_decisions"
        proposalId={proposalId}
        sendDisabled={false}
      >
        <p>Reject these candidates</p>
      </ProposedActionCard>,
    );
  }

  it("says how the batch ended in words once the Member's confirmation settles it", async () => {
    load.mockResolvedValueOnce(loaded({ items: [{ key: "a1" }] }));
    confirm.mockResolvedValue({ status: "settled" });
    load.mockResolvedValueOnce(
      loaded({
        canConfirm: false,
        items: [{ key: "a1" }],
        outcomeCode: "candidate_decisions_executed",
        result: {
          counts: {
            blocked: 0,
            changed: 0,
            decided: 1,
            failed: 0,
            suppressed: 0,
            superseded: 0,
          },
          decision: "reject",
          items: [{ key: "a1", outcome: "decided" }],
        },
        status: "executed",
      }),
    );
    setupBatch();

    fireEvent.click(await screen.findByRole("button", { name: "Confirm" }));

    expect(
      await screen.findByText("Done. 1 candidate was rejected."),
    ).toBeVisible();
  });
});

describe("ProposedActionCard approving a search prompt", () => {
  function setupSearch(superseded = false) {
    const onSend = vi.fn();
    renderWithIntl(
      <ProposedActionCard
        onSend={onSend}
        proposalId={proposalId}
        searchApproval={{
          requestChanges: { maxLength: 4_000, onSubmit: onSend },
          superseded,
        }}
        sendDisabled={false}
      >
        {({ expires, replaced }) => (
          <p>
            {replaced ? "Replaced prompt" : "Current prompt"} {expires}
          </p>
        )}
      </ProposedActionCard>,
    );
    return onSend;
  }

  it("approves through the same confirm path, bound to the hash it read", async () => {
    load.mockResolvedValue(loaded());
    confirm.mockResolvedValue({ status: "settled" });
    setupSearch();

    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    await settle();

    expect(confirm).toHaveBeenCalledOnce();
    expect(fieldsOf(confirm.mock.calls[0]?.[0])).toMatchObject({
      excludedItemKeys: "",
      expectedPayloadSha256: sha,
      proposalId,
    });
    expect(screen.getByText("Current prompt", { exact: false })).toBeVisible();
  });

  it("sends the Member's change request through the chat and leaves the proposal alone", async () => {
    load.mockResolvedValue(loaded());
    const onSend = setupSearch();

    fireEvent.click(
      await screen.findByRole("button", { name: "Request changes" }),
    );
    const field = screen.getByRole("textbox", { name: "What should change?" });
    fireEvent.change(field, { target: { value: "Make Go a nice-to-have" } });
    fireEvent.keyDown(field, { key: "Enter" });

    expect(onSend).toHaveBeenCalledExactlyOnceWith("Make Go a nice-to-have");
    expect(confirm).not.toHaveBeenCalled();
    expect(dismiss).not.toHaveBeenCalled();
  });

  it("draws a replaced proposal without buttons or a countdown", async () => {
    load.mockResolvedValue(loaded());
    setupSearch(true);

    expect(
      await screen.findByText("Replaced by a newer proposal"),
    ).toBeVisible();
    expect(screen.getByText("Replaced prompt", { exact: false })).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByText(/Expires in/u)).toBeNull();
  });
});
