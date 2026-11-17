import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  approve: vi.fn(),
  pollHold: vi.fn<(pending: boolean) => void>(),
  reject: vi.fn(),
}));
vi.mock("@/features/roles/components/sourcing/sourcing-status-poller", () => ({
  useSourcingPollHold: (pending: boolean) => mocks.pollHold(pending),
}));
vi.mock("@/features/roles/candidate-decision-actions", () => ({
  approveCandidateFromResultsAction: mocks.approve,
  rejectCandidateFromResultsAction: mocks.reject,
}));

import type {
  SourcingResultsDecisionView,
  SourcingResultsRowView,
} from "@/features/roles/sourcing-results-view-model";
import { renderWithIntl } from "@/test/render-with-intl";
import {
  CandidateDecisionSavesProvider,
  useCandidateDecisionSaves,
  type CandidateDecisionVariant,
} from "./candidate-decision-saves";
import { decisionActor, WithDecisionSaves } from "./results-test-harness";
import { reviewRow, row } from "./results-test-fixtures";

const firstId = row.resultId;
const secondId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const thirdId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

const person = (
  resultId: string,
  fullName: string,
  overrides: Parameters<typeof reviewRow>[1] = {},
): SourcingResultsRowView => ({
  ...row,
  fullName,
  resultId,
  review: reviewRow(resultId, overrides),
});
const storedDecision: SourcingResultsDecisionView = {
  action: "approve",
  actorDisplayName: "Second Reviewer",
  actorMemberId: "88888888-8888-4888-8888-888888888888",
  note: null,
  occurredAt: "2026-09-21T11:00:00.000Z",
  reasonText: "Exact skill match",
};
const rows = [
  person(firstId, "Jane Doe"),
  person(secondId, "Dana Second"),
  person(thirdId, "Theo Third", {
    decision: storedDecision,
    reviewable: false,
    reviewDisposition: "approved",
    unavailableReason: "already_decided",
  }),
];

const optimistic = (
  action: "approve" | "reject",
  reasonText: string,
): SourcingResultsDecisionView => ({
  action,
  actorDisplayName: decisionActor.displayName,
  actorMemberId: decisionActor.memberId,
  note: null,
  occurredAt: "2026-09-22T09:00:00.000Z",
  reasonText,
});
const receipt = (
  action: "approve" | "reject",
  reasonText: string | null,
): SourcingResultsDecisionView => ({
  ...optimistic(action, "unused"),
  occurredAt: "2026-09-22T09:00:01.000Z",
  reasonText,
});

function request(resultId: string, key: string): FormData {
  const data = new FormData();
  data.set("resultId", resultId);
  data.set("idempotencyKey", key);
  return data;
}

/** Controls named for what they do, and a line saying what the queue shows. */
function Probe() {
  const saves = useCandidateDecisionSaves();
  const confirm = (
    resultId: string,
    variant: CandidateDecisionVariant,
    key: string,
  ) =>
    saves.submit({
      optimistic: optimistic(
        variant,
        variant === "approve" ? "Strong trajectory" : "Too senior",
      ),
      request: request(resultId, key),
      resultId,
      variant,
    });
  return (
    <>
      <button
        onClick={() => confirm(firstId, "approve", "key-1")}
        type="button"
      >
        approve first
      </button>
      <button
        onClick={() => confirm(secondId, "reject", "key-2")}
        type="button"
      >
        reject second
      </button>
      <button
        onClick={() => confirm(thirdId, "approve", "key-3")}
        type="button"
      >
        approve third
      </button>
      <button onClick={() => saves.retry(firstId)} type="button">
        retry first
      </button>
      <p data-testid="shown">
        {[firstId, secondId, thirdId]
          .map((id) => {
            const decision = saves.decisionFor(id);
            const refusal = saves.refusalFor(id);
            return `${decision === null ? "none" : `${decision.action}:${decision.reasonText}:${decision.actorDisplayName}`}${refusal === null ? "" : `!${refusal.code}`}`;
          })
          .join(" | ")}
      </p>
      <p data-testid="counts">
        {`delta ${saves.decidedDelta} pending ${saves.anyPending} ids ${[...saves.decidedIds].length}`}
      </p>
    </>
  );
}

function renderProbe() {
  return renderWithIntl(
    <WithDecisionSaves rows={rows}>
      <Probe />
    </WithDecisionSaves>,
  );
}
const shown = () => screen.getByTestId("shown").textContent;
const counts = () => screen.getByTestId("counts").textContent;
const press = async (name: string) => {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });
};
const keyOf = (mock: typeof mocks.approve, call: number) =>
  (mock.mock.calls[call]?.[1] as FormData).get("idempotencyKey");

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}

beforeEach(() => {
  mocks.approve.mockReset();
  mocks.reject.mockReset();
  mocks.pollHold.mockReset();
});

describe("CandidateDecisionSavesProvider actions", () => {
  it("sends decisions through the actions it was given and never the Sourcing tab's", async () => {
    const panelApprove = vi.fn().mockResolvedValue({
      decision: receipt("approve", "Strong trajectory"),
      status: "success",
    });
    const panelReject = vi.fn().mockResolvedValue({
      decision: receipt("reject", "Too senior"),
      status: "success",
    });
    renderWithIntl(
      <CandidateDecisionSavesProvider
        actions={{ approve: panelApprove, reject: panelReject }}
        actor={decisionActor}
        rows={rows}
      >
        <Probe />
      </CandidateDecisionSavesProvider>,
    );

    await press("approve first");
    await press("reject second");

    expect(panelApprove).toHaveBeenCalledOnce();
    expect(panelReject).toHaveBeenCalledOnce();
    expect(mocks.approve).not.toHaveBeenCalled();
    expect(mocks.reject).not.toHaveBeenCalled();
  });
});

describe("CandidateDecisionSavesProvider", () => {
  it("shows a confirmed decision on the frame that confirms it, before the server answers", async () => {
    const save = deferred<unknown>();
    mocks.approve.mockReturnValue(save.promise);
    renderProbe();
    expect(shown()).toBe(
      "none | none | approve:Exact skill match:Second Reviewer",
    );

    await press("approve first");
    expect(shown()).toBe(
      "approve:Strong trajectory:Synthetic Operator | none | approve:Exact skill match:Second Reviewer",
    );
    expect(counts()).toBe("delta 1 pending true ids 1");
    expect(mocks.approve).toHaveBeenCalledOnce();

    await act(async () => {
      save.resolve({
        decision: receipt("approve", "Strong trajectory"),
        status: "success",
      });
    });
    expect(shown()).toContain("approve:Strong trajectory:Synthetic Operator");
    expect(counts()).toBe("delta 1 pending false ids 1");
  });

  it("saves one decision at a time, in the order they were confirmed", async () => {
    const first = deferred<unknown>();
    const second = deferred<unknown>();
    mocks.approve.mockReturnValue(first.promise);
    mocks.reject.mockReturnValue(second.promise);
    renderProbe();

    await press("approve first");
    await press("reject second");
    expect(shown()).toBe(
      "approve:Strong trajectory:Synthetic Operator | reject:Too senior:Synthetic Operator | approve:Exact skill match:Second Reviewer",
    );
    expect(counts()).toBe("delta 2 pending true ids 2");
    // The second waits: the server has seen only the first.
    expect(mocks.approve).toHaveBeenCalledOnce();
    expect(mocks.reject).not.toHaveBeenCalled();

    await act(async () => {
      first.resolve({
        decision: receipt("approve", "Strong trajectory"),
        status: "success",
      });
    });
    expect(mocks.reject).toHaveBeenCalledOnce();
    expect(counts()).toBe("delta 2 pending true ids 2");

    await act(async () => {
      second.resolve({
        decision: receipt("reject", "Too senior"),
        status: "success",
      });
    });
    expect(counts()).toBe("delta 2 pending false ids 2");
    expect(keyOf(mocks.approve, 0)).toBe("key-1");
    expect(keyOf(mocks.reject, 0)).toBe("key-2");
  });

  it("takes back only the refused decision while another is still saving", async () => {
    const first = deferred<unknown>();
    const second = deferred<unknown>();
    mocks.approve.mockReturnValue(first.promise);
    mocks.reject.mockReturnValue(second.promise);
    renderProbe();
    await press("approve first");
    await press("reject second");

    await act(async () => {
      first.resolve({ code: "forbidden", status: "error" });
    });
    expect(shown()).toBe(
      "none!forbidden | reject:Too senior:Synthetic Operator | approve:Exact skill match:Second Reviewer",
    );
    expect(counts()).toBe("delta 1 pending true ids 1");
    // The latest thing that happened is what the status region says.
    expect(screen.getByRole("status")).toHaveTextContent(
      "Decision for Jane Doe was not saved. Check that candidate to see why.",
    );

    await act(async () => {
      second.resolve({
        decision: receipt("reject", "Too senior"),
        status: "success",
      });
    });
    expect(shown()).toBe(
      "none!forbidden | reject:Too senior:Synthetic Operator | approve:Exact skill match:Second Reviewer",
    );
    expect(counts()).toBe("delta 1 pending false ids 1");
  });

  it("hands back the same refusal object on every render until something changes (PRO-435)", async () => {
    mocks.approve.mockResolvedValue({ code: "invalid", status: "error" });
    const seen: unknown[] = [];
    function Identity() {
      const saves = useCandidateDecisionSaves();
      const [, redraw] = useState(0);
      seen.push(saves.refusalFor(firstId));
      return (
        <button onClick={() => redraw((count) => count + 1)} type="button">
          redraw
        </button>
      );
    }
    renderWithIntl(
      <WithDecisionSaves rows={rows}>
        <Probe />
        <Identity />
      </WithDecisionSaves>,
    );
    await press("approve first");
    const refused = seen.filter((refusal) => refusal !== null);
    expect(refused.length).toBeGreaterThan(0);

    await press("redraw");
    await press("redraw");

    const afterwards = seen.filter((refusal) => refusal !== null);
    expect(afterwards.length).toBeGreaterThan(refused.length);
    expect(new Set(afterwards).size).toBe(1);
    expect(afterwards[0]).toMatchObject({
      code: "invalid",
      variant: "approve",
    });
  });

  it("keeps saving the queue after one save is refused, in order", async () => {
    mocks.approve.mockResolvedValue({ code: "invalid", status: "error" });
    mocks.reject.mockResolvedValue({
      decision: receipt("reject", "Too senior"),
      status: "success",
    });
    renderProbe();
    await press("approve first");
    await press("reject second");
    expect(mocks.approve).toHaveBeenCalledOnce();
    expect(mocks.reject).toHaveBeenCalledOnce();
    expect(shown()).toBe(
      "none!invalid | reject:Too senior:Synthetic Operator | approve:Exact skill match:Second Reviewer",
    );
  });

  it("shows the stored decision of another Member after a conflict, never the refused one", async () => {
    mocks.approve.mockResolvedValue({
      code: "conflict",
      existingDecision: { action: "approve", reason: null },
      status: "error",
    });
    renderWithIntl(
      <WithDecisionSaves
        rows={[
          person(firstId, "Jane Doe", {
            decision: storedDecision,
            reviewable: false,
            reviewDisposition: "approved",
            unavailableReason: "already_decided",
          }),
        ]}
      >
        <Probe />
      </WithDecisionSaves>,
    );
    await press("approve first");
    expect(shown()).toMatch(
      /^approve:Exact skill match:Second Reviewer!conflict /u,
    );
    await waitFor(() => expect(counts()).toBe("delta 0 pending false ids 0"));
  });

  it("retries an uncertain save under the same request and key, and nothing else", async () => {
    mocks.approve
      .mockResolvedValueOnce({ code: "unavailable", status: "error" })
      .mockResolvedValueOnce({
        decision: receipt("approve", "Strong trajectory"),
        status: "success",
      });
    renderProbe();
    await press("approve first");
    expect(shown()).toMatch(/^none!unavailable /u);

    await press("retry first");
    expect(mocks.approve).toHaveBeenCalledTimes(2);
    expect(mocks.approve.mock.calls[1]?.[1]).toBe(
      mocks.approve.mock.calls[0]?.[1],
    );
    expect(keyOf(mocks.approve, 1)).toBe("key-1");
    expect(shown()).toMatch(/^approve:Strong trajectory:Synthetic Operator /u);
  });

  it("drops an uncertain refusal once a later page stores the decision, and keeps a settled one", async () => {
    mocks.approve.mockResolvedValue({ code: "unavailable", status: "error" });
    mocks.reject.mockResolvedValue({ code: "forbidden", status: "error" });
    const { rerender } = renderProbe();
    await press("approve first");
    await press("reject second");
    expect(shown()).toMatch(/^none!unavailable \| none!forbidden /u);

    // The response to the first was lost after the write; the page the second
    // save refreshed carries the first as stored.
    rerender(
      <WithDecisionSaves
        rows={[
          person(firstId, "Jane Doe", {
            decision: {
              ...storedDecision,
              actorDisplayName: "Synthetic Operator",
            },
            reviewable: false,
            reviewDisposition: "approved",
            unavailableReason: "already_decided",
          }),
          rows[1]!,
          rows[2]!,
        ]}
      >
        <Probe />
      </WithDecisionSaves>,
    );
    expect(shown()).toMatch(
      /^approve:Exact skill match:Synthetic Operator \| none!forbidden /u,
    );
    expect(counts()).toBe("delta 0 pending false ids 0");
  });

  it("announces an uncertain save as unconfirmed, not as unsaved", async () => {
    mocks.approve.mockResolvedValue({ code: "unavailable", status: "error" });
    renderProbe();
    await press("approve first");
    expect(screen.getByRole("status")).toHaveTextContent(
      "Could not confirm whether the decision for Jane Doe was saved. Check that candidate and retry.",
    );
  });

  it("offers no retry for a settled refusal", async () => {
    mocks.approve.mockResolvedValue({ code: "forbidden", status: "error" });
    renderProbe();
    await press("approve first");
    await press("retry first");
    expect(mocks.approve).toHaveBeenCalledOnce();
  });

  it("treats a thrown action as an unknown outcome", async () => {
    mocks.approve.mockRejectedValue(new Error("network"));
    renderProbe();
    await press("approve first");
    expect(shown()).toMatch(/^none!unavailable /u);
  });

  it("counts only the candidates the page still stores as undecided", async () => {
    const save = deferred<unknown>();
    mocks.approve.mockReturnValue(save.promise);
    renderProbe();
    await press("approve first");
    // The third candidate was decided before this screen loaded.
    await press("approve third");
    expect(counts()).toBe("delta 1 pending true ids 2");
    // React settles actions together across roots, so none may outlive a test.
    await act(async () => {
      save.resolve({ code: "forbidden", status: "error" });
    });
  });

  it("holds the status poller from the first confirmation until the queue is empty", async () => {
    const first = deferred<unknown>();
    mocks.approve.mockReturnValue(first.promise);
    mocks.reject.mockResolvedValue({
      decision: receipt("reject", "Too senior"),
      status: "success",
    });
    renderProbe();
    expect(mocks.pollHold).toHaveBeenLastCalledWith(false);
    await press("approve first");
    await press("reject second");
    expect(mocks.pollHold).toHaveBeenLastCalledWith(true);
    expect(mocks.pollHold).not.toHaveBeenLastCalledWith(false);

    await act(async () => {
      first.resolve({
        decision: receipt("approve", "Strong trajectory"),
        status: "success",
      });
    });
    await waitFor(() => expect(mocks.pollHold).toHaveBeenLastCalledWith(false));
  });

  it("announces saving, saved and failed in one status region", async () => {
    const save = deferred<unknown>();
    mocks.approve.mockReturnValueOnce(save.promise);
    mocks.reject.mockResolvedValue({ code: "forbidden", status: "error" });
    renderProbe();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();

    await press("approve first");
    expect(screen.getByRole("status")).toHaveTextContent("Saving approval…");
    await act(async () => {
      save.resolve({
        decision: receipt("approve", "Strong trajectory"),
        status: "success",
      });
    });
    expect(screen.getByRole("status")).toHaveTextContent(
      "Decision saved for Jane Doe.",
    );
    await press("reject second");
    expect(screen.getByRole("status")).toHaveTextContent(
      "Decision for Dana Second was not saved. Check that candidate to see why.",
    );
    expect(screen.getAllByRole("status")).toHaveLength(1);
  });

  it("refuses to be read outside a results screen", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => renderWithIntl(<Probe />)).toThrow(
      "useCandidateDecisionSaves needs a CandidateDecisionSavesProvider.",
    );
    error.mockRestore();
  });
});
