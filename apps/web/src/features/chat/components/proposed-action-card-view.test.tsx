import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => import("@/test/next-link-stub"));

import type { ProposedActionView } from "@/features/chat/proposal-action-state";
import { renderWithIntl } from "@/test/render-with-intl";

import {
  ProposedActionCardView,
  formatRemaining,
  type ProposedActionCardLoad,
  type ProposedActionCardViewProps,
} from "./proposed-action-card-view";

const pendingView: ProposedActionView = {
  canConfirm: true,
  excludedItemKeys: [],
  items: [],
  lockVersion: "0",
  outcomeCode: null,
  payloadSha256: "a".repeat(64),
  remainingMs: 24 * 60_000 + 31_000,
  result: null,
  status: "pending",
};

function setup(
  overrides: Partial<ProposedActionCardViewProps> & {
    view?: Partial<ProposedActionView>;
  } = {},
) {
  const { view, ...props } = overrides;
  const handlers = {
    onConfirm: vi.fn(),
    onDismiss: vi.fn(),
    onProposeAgain: vi.fn(),
    onRetry: vi.fn(),
    onToggleItem: vi.fn(),
  };
  const load: ProposedActionCardLoad = props.load ?? {
    kind: "loaded",
    view: { ...pendingView, ...view },
  };
  renderWithIntl(
    <ProposedActionCardView
      excludedItemKeys={[]}
      itemLabels={undefined}
      load={load}
      notice={null}
      remainingMs={pendingView.remainingMs}
      sendDisabled={false}
      submitting={null}
      {...handlers}
      {...props}
    >
      <p>Run the saved search for Staff Engineer</p>
    </ProposedActionCardView>,
  );
  return handlers;
}

const card = () => screen.getByRole("group", { name: "Proposed action" });

describe("formatRemaining", () => {
  it("counts minutes and seconds, rounding a part second up and never below zero", () => {
    expect(formatRemaining(30 * 60_000)).toBe("30:00");
    expect(formatRemaining(24 * 60_000 + 31_000)).toBe("24:31");
    expect(formatRemaining(61_001)).toBe("1:02");
    expect(formatRemaining(999)).toBe("0:01");
    expect(formatRemaining(0)).toBe("0:00");
    expect(formatRemaining(-5_000)).toBe("0:00");
  });
});

describe("ProposedActionCardView while the state is read", () => {
  it("shows a busy skeleton and no action", () => {
    setup({ load: { kind: "loading" } });
    expect(card()).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("status")).toHaveTextContent("Loading");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("says it could not be read and offers Try again", () => {
    const handlers = setup({ load: { kind: "failed" } });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "This proposal couldn't be loaded",
    );
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(handlers.onRetry).toHaveBeenCalledOnce();
  });
});

describe("ProposedActionCardView for a pending proposal", () => {
  it("shows what will run, the time left and Confirm and Dismiss", () => {
    const handlers = setup();

    expect(
      within(card()).getByText("Run the saved search for Staff Engineer"),
    ).toBeVisible();
    expect(within(card()).getByText("Waiting for confirmation")).toBeVisible();
    const time = within(card()).getByText("Expires in 24:31");
    expect(time).toHaveAttribute("datetime", "PT24M31S");
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(handlers.onConfirm).toHaveBeenCalledOnce();
    expect(handlers.onDismiss).toHaveBeenCalledOnce();
  });

  it("disables both buttons and marks the one that is working while a click is in flight", () => {
    setup({ submitting: "confirm" });
    const confirm = screen.getByRole("button", { name: "Confirming" });
    expect(confirm).toBeDisabled();
    expect(confirm).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("button", { name: "Dismiss" })).toBeDisabled();
  });

  it("marks Dismiss as working while it is", () => {
    setup({ submitting: "dismiss" });
    expect(screen.getByRole("button", { name: "Dismissing" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Confirm" })).toBeDisabled();
  });

  it("offers no action to someone who cannot confirm, and says why", () => {
    setup({ view: { canConfirm: false } });
    expect(screen.queryByRole("button")).toBeNull();
    expect(
      screen.getByText(
        "Only the person who started this chat can confirm this.",
      ),
    ).toBeVisible();
  });

  it("explains a click that did not go through, as an alert", () => {
    setup({ notice: "gate_closed" });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Searching isn't switched on yet, so this can't run.",
    );
    expect(screen.getByRole("button", { name: "Confirm" })).toBeEnabled();
  });

  it.each([
    ["archived", "This chat is archived. Restore it to confirm."],
    ["conflict", "This proposal changed. Reload the chat and try again."],
    ["invalid", "That request wasn't valid. Reload the chat and try again."],
    ["not_found", "I couldn't find this proposal."],
    ["stale", "This proposal is out of date. Ask me to propose it again."],
    ["unavailable", "That didn't go through. Try again."],
  ] as const)("says what %s means", (notice, words) => {
    setup({ notice });
    expect(screen.getByRole("alert")).toHaveTextContent(words);
  });
});

describe("ProposedActionCardView for a batch", () => {
  const items = [{ key: "a" }, { key: "b" }, { key: "c" }];

  it("lists each item with a Remove button named for the item, and counts what is included", () => {
    const handlers = setup({
      excludedItemKeys: ["b"],
      itemLabels: { a: "Ada Synthetic", b: "Bo Synthetic" },
      view: { items },
    });

    const list = screen.getByRole("list", { name: "Items" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(3);
    expect(screen.getByText("2 of 3 included")).toBeVisible();
    expect(within(list).getByText("Removed")).toBeVisible();
    // An item with no label is named by its key.
    fireEvent.click(
      within(list).getByRole("button", { name: "Remove Ada Synthetic" }),
    );
    expect(handlers.onToggleItem).toHaveBeenCalledWith("a");
    fireEvent.click(
      within(list).getByRole("button", { name: "Restore Bo Synthetic" }),
    );
    expect(handlers.onToggleItem).toHaveBeenCalledWith("b");
    expect(
      within(list).getByRole("button", { name: "Remove c" }),
    ).toBeVisible();
  });

  it("will not confirm with every item removed, and says to keep one", () => {
    setup({ excludedItemKeys: ["a", "b", "c"], view: { items } });
    expect(screen.getByRole("button", { name: "Confirm" })).toBeDisabled();
    expect(
      screen.getByText("Keep at least one item to confirm."),
    ).toBeVisible();
  });

  it("locks the items while a click is in flight and for a teammate", () => {
    setup({ submitting: "confirm", view: { items } });
    for (const button of within(
      screen.getByRole("list", { name: "Items" }),
    ).getAllByRole("button")) {
      expect(button).toBeDisabled();
    }
  });

  it("draws the items without Remove buttons for someone who cannot confirm", () => {
    setup({ view: { canConfirm: false, items } });
    expect(
      within(screen.getByRole("list", { name: "Items" })).queryByRole("button"),
    ).toBeNull();
  });

  it("shows the first confirmation's left-out items once it is no longer pending", () => {
    setup({
      excludedItemKeys: [],
      view: {
        canConfirm: false,
        excludedItemKeys: ["c"],
        items,
        outcomeCode: "items_partly_done",
        status: "partially_executed",
      },
    });
    expect(screen.getByText("2 of 3 included")).toBeVisible();
    expect(
      screen.getByText("Partly done. Some items were not applied."),
    ).toBeVisible();
  });
});

describe("ProposedActionCardView once it is no longer pending", () => {
  it("says it is being confirmed, with no countdown and no Dismiss", () => {
    setup({ view: { canConfirm: false, status: "confirming" } });
    expect(screen.getByRole("status")).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("status")).toHaveTextContent(
      "Confirming now. This updates when it finishes.",
    );
    expect(screen.queryByText(/Expires in/u)).toBeNull();
    expect(screen.queryByText("Waiting for confirmation")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("lets the owner confirm again once the click that held it has gone quiet", () => {
    const handlers = setup({
      view: { canConfirm: true, status: "confirming" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect(handlers.onConfirm).toHaveBeenCalledOnce();
    expect(screen.queryByRole("button", { name: "Dismiss" })).toBeNull();
  });

  it("says a search started, with its number", () => {
    setup({
      view: {
        canConfirm: false,
        outcomeCode: "run_requested",
        result: { runNumber: 3 },
        status: "executed",
      },
    });
    expect(screen.getByRole("status")).toHaveTextContent(
      "Done. Search 3 started.",
    );
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByText("Waiting for confirmation")).toBeNull();
  });

  it("says a search started even without a run number", () => {
    setup({ view: { canConfirm: false, result: null, status: "executed" } });
    expect(screen.getByRole("status")).toHaveTextContent(
      "Done. The search started.",
    );
  });

  it.each([
    ["actor_forbidden", "You don't have access to start this search."],
    ["company_inactive", "The company isn't active."],
    [
      "other_thread_run_active",
      "A search is already running for this Role in another chat.",
    ],
    ["plan_missing", "The saved search has no plan to run."],
    ["role_brain_not_approved", "The Role Brain isn't approved yet."],
    ["role_locked", "The Role isn't active."],
    ["run_active", "A search is already running for this Role."],
    ["turn_in_flight", "The search chat is busy. Try again in a moment."],
    [
      "continuation_unavailable",
      "This search can't be continued any more. Ask me for a new one.",
    ],
    ["plan_exhausted", "The plan has no searches left to run."],
    [
      "pool_changed",
      "The people this search draws from changed, so it can't be continued.",
    ],
    ["thread_archived", "This search was archived."],
  ])("explains a failure with the code %s", (outcomeCode, words) => {
    setup({ view: { canConfirm: false, outcomeCode, status: "failed" } });
    expect(screen.getByRole("status")).toHaveTextContent(words);
  });

  it("says plainly that nothing was started for a failure it has no words for", () => {
    setup({
      view: {
        canConfirm: false,
        outcomeCode: "something_new",
        status: "failed",
      },
    });
    expect(screen.getByRole("status")).toHaveTextContent(
      "This didn't go through, and nothing was started.",
    );
    expect(screen.queryByText("something_new")).toBeNull();
  });

  it.each([
    [
      "stale",
      "What this was based on changed after I proposed it, so nothing was started.",
    ],
    ["expired", "This expired after 30 minutes, and nothing was started."],
    ["cancelled", "This was withdrawn before you could confirm it."],
  ] as const)("offers Propose again after %s", (status, words) => {
    const handlers = setup({
      view: { canConfirm: false, outcomeCode: "x", status },
    });
    expect(screen.getByRole("status")).toHaveTextContent(words);
    fireEvent.click(screen.getByRole("button", { name: "Propose again" }));
    expect(handlers.onProposeAgain).toHaveBeenCalledOnce();
  });

  it("disables Propose again while the chat cannot send", () => {
    setup({
      sendDisabled: true,
      view: { canConfirm: false, status: "expired" },
    });
    expect(
      screen.getByRole("button", { name: "Propose again" }),
    ).toBeDisabled();
  });

  it.each(["dismissed", "executed", "failed", "partially_executed"] as const)(
    "offers no Propose again after %s",
    (status) => {
      setup({ view: { canConfirm: false, status } });
      expect(screen.queryByRole("button")).toBeNull();
    },
  );

  it("says it was dismissed", () => {
    setup({ view: { canConfirm: false, status: "dismissed" } });
    expect(screen.getByRole("status")).toHaveTextContent(
      "You dismissed this. Nothing was started.",
    );
  });
});

describe("ProposedActionCardView for a batch of candidate decisions", () => {
  const items = [{ key: "a1" }, { key: "a2" }, { key: "a3" }, { key: "a4" }];
  const labels = {
    a1: "Priya Synthetic, VP at Northbridge Bank. Near miss.",
    a2: "Marcus Example. Near miss.",
    a3: "Elena Sample. Near miss.",
    a4: "Tomas Fixture. Near miss.",
  };
  const settled = (
    decision: "approve" | "reject",
    outcomes: readonly string[],
  ) => ({
    counts: {
      blocked: 0,
      changed: outcomes.filter((outcome) => outcome === "changed").length,
      decided: outcomes.filter((outcome) => outcome === "decided").length,
      failed: 0,
      suppressed: outcomes.filter((outcome) => outcome === "suppressed").length,
      superseded: 0,
    },
    decision,
    items: outcomes.map((outcome, index) => ({
      key: `a${String(index + 1)}`,
      outcome,
    })),
  });
  const batch = (view: Partial<ProposedActionView>) =>
    setup({
      itemLabels: labels,
      outcomeKind: "candidate_decisions",
      view: { canConfirm: false, items, ...view },
    });

  it("names each person and offers Remove for them by name while pending", () => {
    setup({
      itemLabels: labels,
      outcomeKind: "candidate_decisions",
      view: { items },
    });
    const list = screen.getByRole("list", { name: "Items" });
    expect(
      within(list).getByText(
        "Priya Synthetic, VP at Northbridge Bank. Near miss.",
      ),
    ).toBeVisible();
    expect(
      within(list).getByRole("button", {
        name: "Remove Marcus Example. Near miss.",
      }),
    ).toBeVisible();
  });

  it("counts the people decided, and says what became of each, in words", () => {
    batch({
      outcomeCode: "candidate_decisions_executed",
      result: settled("reject", ["decided", "decided", "decided", "decided"]),
      status: "executed",
    });
    expect(screen.getByRole("status")).toHaveTextContent(
      "Done. 4 candidates were rejected.",
    );
    expect(screen.getAllByText("Rejected")).toHaveLength(4);
    expect(screen.queryByText(/Search/u)).toBeNull();
  });

  it("says approved for an approval batch", () => {
    batch({
      result: settled("approve", ["decided", "decided", "decided", "decided"]),
      status: "executed",
    });
    expect(screen.getByRole("status")).toHaveTextContent(
      "Done. 4 candidates were approved.",
    );
    expect(screen.getAllByText("Approved")).toHaveLength(4);
  });

  it("says one person was rejected in the singular", () => {
    setup({
      itemLabels: labels,
      outcomeKind: "candidate_decisions",
      view: {
        canConfirm: false,
        items: [{ key: "a1" }],
        result: settled("reject", ["decided"]),
        status: "executed",
      },
    });
    expect(screen.getByRole("status")).toHaveTextContent(
      "Done. 1 candidate was rejected.",
    );
  });

  it("shows a partly decided batch with an outcome on every person", () => {
    batch({
      outcomeCode: "candidate_decisions_partially_executed",
      result: settled("reject", ["decided", "decided", "decided", "changed"]),
      status: "partially_executed",
    });
    expect(screen.getByRole("status")).toHaveTextContent(
      "Partly done. 3 decided and 1 not. Each person below says which.",
    );
    expect(screen.getAllByText("Rejected")).toHaveLength(3);
    expect(screen.getByText("Changed since proposed")).toBeVisible();
  });

  it("says no one was decided when everyone changed, and offers Propose again", () => {
    const handlers = setup({
      itemLabels: labels,
      outcomeKind: "candidate_decisions",
      sendDisabled: false,
      view: {
        canConfirm: false,
        items,
        result: settled("reject", [
          "changed",
          "changed",
          "suppressed",
          "changed",
        ]),
        status: "stale",
      },
    });
    expect(screen.getByRole("status")).toHaveTextContent(
      "Everyone on this list changed after I proposed it, so no one was decided.",
    );
    expect(screen.getByText("Suppressed")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Propose again" }));
    expect(handlers.onProposeAgain).toHaveBeenCalledOnce();
  });

  it.each([
    ["failed", "This didn't go through, and no one was decided."],
    ["expired", "This expired after 30 minutes, and no one was decided."],
    ["dismissed", "You dismissed this. No one was decided."],
  ] as const)("words %s for people, not for a search", (status, text) => {
    batch({ status });
    expect(screen.getByRole("status")).toHaveTextContent(text);
  });

  it("keeps a removed person marked Removed and never gives them an outcome", () => {
    setup({
      itemLabels: labels,
      outcomeKind: "candidate_decisions",
      view: {
        canConfirm: false,
        excludedItemKeys: ["a4"],
        items,
        result: settled("reject", ["decided", "decided", "decided"]),
        status: "executed",
      },
    });
    expect(screen.getAllByText("Rejected")).toHaveLength(3);
    expect(screen.getByText("Removed")).toBeVisible();
  });

  it("draws no outcome from a result that is not exactly what the executor writes", () => {
    batch({
      result: {
        decision: "reject",
        items: [{ key: "a1", outcome: "decided" }],
        runId: "x",
      },
      status: "executed",
    });
    expect(screen.queryByText("Rejected")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Done. 4 candidates were rejected.",
    );
  });
});

describe("ProposedActionCardView for a Role activation", () => {
  const ended = (
    view: Partial<ProposedActionView>,
    overrides: Partial<ProposedActionCardViewProps> = {},
  ) =>
    setup({
      outcomeKind: "role_activation",
      view: { canConfirm: false, ...view },
      ...overrides,
    });

  it("offers Confirm and Dismiss while pending, with the time left", () => {
    setup({ outcomeKind: "role_activation" });
    expect(screen.getByRole("button", { name: "Confirm" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Dismiss" })).toBeEnabled();
    expect(screen.getByText("Expires in 24:31")).toBeVisible();
  });

  it("says the Role is now active, and says nothing about a search", () => {
    ended({ outcomeCode: "role_activated", status: "executed" });
    expect(screen.getByRole("status")).toHaveTextContent(
      "Done. This Role is now active.",
    );
    expect(screen.getByRole("status")).not.toHaveTextContent("search");
  });

  it.each([
    [
      "role_not_draft",
      "This Role is already active or isn't a draft any more. Nothing was changed.",
    ],
    [
      "role_brain_not_approved",
      "The Role Brain isn't approved yet, so nothing was changed.",
    ],
    ["company_inactive", "The company isn't active, so nothing was changed."],
    [
      "time_zone_missing",
      "That time zone can't be stored, so nothing was changed.",
    ],
    [
      "actor_forbidden",
      "You don't have access to activate this Role, so nothing was changed.",
    ],
    ["role_not_found", "I couldn't find this Role, so nothing was changed."],
    ["invalid_request", "That request wasn't valid, so nothing was changed."],
  ])("explains a failure with the code %s", (outcomeCode, words) => {
    ended({ outcomeCode, status: "failed" });
    expect(screen.getByRole("status")).toHaveTextContent(words);
  });

  it("says nothing was changed for a failure it has no words for, and never draws the code", () => {
    ended({ outcomeCode: "something_new", status: "failed" });
    expect(screen.getByRole("status")).toHaveTextContent(
      "This didn't go through, and nothing was changed.",
    );
    expect(screen.queryByText("something_new")).toBeNull();
  });

  it("does not use the search's failure words for a code only the search knows", () => {
    ended({ outcomeCode: "run_active", status: "failed" });
    expect(screen.getByRole("status")).toHaveTextContent(
      "This didn't go through, and nothing was changed.",
    );
  });

  it.each([
    ["stale", "This Role changed after I proposed it, so nothing was changed."],
    ["expired", "This expired after 30 minutes, and nothing was changed."],
    ["cancelled", "This was withdrawn before you could confirm it."],
  ] as const)("offers Propose again after %s", (status, words) => {
    const handlers = ended({ outcomeCode: "x", status });
    expect(screen.getByRole("status")).toHaveTextContent(words);
    fireEvent.click(screen.getByRole("button", { name: "Propose again" }));
    expect(handlers.onProposeAgain).toHaveBeenCalledOnce();
  });

  it("says it was dismissed and that nothing was changed", () => {
    ended({ status: "dismissed" });
    expect(screen.getByRole("status")).toHaveTextContent(
      "You dismissed this. Nothing was changed.",
    );
  });

  it("says it is being confirmed", () => {
    ended({ canConfirm: true, status: "confirming" });
    expect(screen.getByRole("status")).toHaveTextContent(
      "Confirming now. This updates when it finishes.",
    );
  });

  it("reads a partly done activation as one that did not go through", () => {
    ended({ status: "partially_executed" });
    expect(screen.getByRole("status")).toHaveTextContent(
      "This didn't go through, and nothing was changed.",
    );
  });
});

describe("ProposedActionCardView for a Role archive", () => {
  const ended = (view: Partial<ProposedActionView>) =>
    setup({
      outcomeKind: "role_archive",
      view: { canConfirm: false, ...view },
    });

  it("says the Role is archived, its outreach stopped and its mailboxes released", () => {
    ended({ outcomeCode: "role_archived", status: "executed" });
    expect(screen.getByRole("status")).toHaveTextContent(
      "Done. This Role is archived. Its outreach stopped and its mailboxes were released.",
    );
  });

  it("says a Role that was already archived is archived without claiming a change", () => {
    ended({ outcomeCode: "role_already_archived", status: "executed" });
    expect(screen.getByRole("status")).toHaveTextContent(
      "This Role is archived. It already was, so nothing more was changed.",
    );
    expect(screen.getByRole("status")).not.toHaveTextContent("Done.");
  });

  it.each([
    [
      "outreach_in_flight",
      "Candidates are still being prepared or contacted for this Role. Archive it once their outreach has finished.",
    ],
    [
      "intro_send_in_flight",
      "An introduction email for this Role is being sent. Try again once it has finished.",
    ],
    [
      "actor_forbidden",
      "You don't have access to archive this Role, so nothing was changed.",
    ],
    ["role_not_found", "I couldn't find this Role, so nothing was changed."],
    ["invalid_request", "That request wasn't valid, so nothing was changed."],
  ])("explains a failure with the code %s", (outcomeCode, words) => {
    ended({ outcomeCode, status: "failed" });
    expect(screen.getByRole("status")).toHaveTextContent(words);
  });

  it("says nothing was changed for a failure it has no words for", () => {
    ended({ outcomeCode: "something_new", status: "failed" });
    expect(screen.getByRole("status")).toHaveTextContent(
      "This didn't go through, and nothing was changed.",
    );
  });

  it.each([
    ["expired", "This expired after 30 minutes, and nothing was changed."],
    ["dismissed", "You dismissed this. Nothing was changed."],
  ] as const)("says %s and that nothing was changed", (status, words) => {
    ended({ status });
    expect(screen.getByRole("status")).toHaveTextContent(words);
  });
});

describe("a Company proposal's outcome", () => {
  const company = (view: Partial<ProposedActionView>) =>
    setup({
      outcomeKind: "company",
      view: { canConfirm: false, ...view },
    });

  it("says the Company was created and links to it from the result's slug", () => {
    company({
      outcomeCode: "company_created",
      result: {
        companyId: "00000000-0000-4000-8000-000000000e52",
        companySlug: "warp-synthetic",
        replayed: false,
      },
      status: "executed",
    });
    expect(screen.getByRole("status")).toHaveTextContent(
      "Done. The Company was created and its research has started.",
    );
    expect(
      screen.getByRole("link", { name: "Open the Company" }),
    ).toHaveAttribute("href", "/companies/warp-synthetic");
    expect(screen.queryByText(/Search/u)).toBeNull();
  });

  it.each([
    ["a result of another shape", { runId: "x" }],
    [
      "a slug that is not a path segment",
      {
        companyId: "00000000-0000-4000-8000-000000000e52",
        companySlug: "../roles",
        replayed: false,
      },
    ],
    ["no result", null],
  ])("draws no link from %s", (_name, result) => {
    company({ result, status: "executed" });
    expect(screen.getByRole("status")).toHaveTextContent(
      "Done. The Company was created",
    );
    expect(screen.queryByRole("link")).toBeNull();
  });

  it.each([
    [
      "company_already_exists",
      "A Company with that name already exists, so none was created.",
    ],
    [
      "company_inactive",
      "A Company with that name exists but isn't active, so none was created.",
    ],
    ["actor_forbidden", "You don't have access to create Companies."],
    [
      "something_internal",
      "This didn't go through, and no Company was created.",
    ],
    [null, "This didn't go through, and no Company was created."],
  ])("words the failure %s for a Company", (outcomeCode, text) => {
    company({ outcomeCode, status: "failed" });
    expect(screen.getByRole("status")).toHaveTextContent(text);
    expect(document.body).not.toHaveTextContent("something_internal");
  });

  it.each([
    ["expired", "This expired after 30 minutes, and no Company was created."],
    ["dismissed", "You dismissed this. No Company was created."],
    [
      "stale",
      "What this was based on changed after I proposed it, so no Company was created.",
    ],
    ["confirming", "Confirming now. This updates when it finishes."],
  ] as const)("words %s for a Company, not for a search", (status, text) => {
    company({ status });
    expect(screen.getByRole("status")).toHaveTextContent(text);
  });
});

describe("ProposedActionCardView for a search prompt", () => {
  const searchCard = () =>
    screen.getByRole("group", { name: "Is this who you want?" });
  const requestChanges = vi.fn();

  function search(
    overrides: Partial<ProposedActionCardViewProps> & {
      superseded?: boolean;
      view?: Partial<ProposedActionView>;
      withRequestChanges?: boolean;
    } = {},
  ) {
    const {
      superseded = false,
      withRequestChanges = true,
      ...rest
    } = overrides;
    requestChanges.mockReset();
    return setup({
      ...rest,
      searchApproval: {
        requestChanges: withRequestChanges
          ? { maxLength: 4_000, onSubmit: requestChanges }
          : null,
        superseded,
      },
    });
  }

  it("is named by its own question, says it waits for approval and offers Approve and Request changes", () => {
    const handlers = search();

    expect(
      within(searchCard()).getByText("Waiting for approval"),
    ).toBeVisible();
    expect(screen.queryByText("Waiting for confirmation")).toBeNull();
    expect(screen.queryByRole("button", { name: "Confirm" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Dismiss" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(handlers.onConfirm).toHaveBeenCalledOnce();
    expect(
      screen.getByRole("button", { name: "Request changes" }),
    ).toHaveAttribute("aria-expanded", "false");
  });

  it("hands the time left to the body, and draws no line of its own for it", () => {
    renderWithIntl(
      <ProposedActionCardView
        excludedItemKeys={[]}
        load={{ kind: "loaded", view: pendingView }}
        notice={null}
        onConfirm={vi.fn()}
        onDismiss={vi.fn()}
        onProposeAgain={vi.fn()}
        onRetry={vi.fn()}
        onToggleItem={vi.fn()}
        remainingMs={pendingView.remainingMs}
        searchApproval={{ requestChanges: null, superseded: false }}
        sendDisabled={false}
        submitting={null}
      >
        {({ expires, replaced }) => (
          <p>
            {replaced ? "replaced" : "current"} {expires}
          </p>
        )}
      </ProposedActionCardView>,
    );

    expect(screen.getAllByText("Expires in 24:31")).toHaveLength(1);
    expect(screen.getByText(/current/u)).toBeVisible();
  });

  it("opens a field under the buttons, which stay, and sends the words through the chat", () => {
    search();
    const button = screen.getByRole("button", { name: "Request changes" });
    fireEvent.click(button);

    const field = screen.getByRole("textbox", { name: "What should change?" });
    expect(field).toHaveFocus();
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(button).toHaveAttribute("aria-controls", field.parentElement?.id);
    expect(screen.getByRole("button", { name: "Approve" })).toBeVisible();
    fireEvent.change(field, { target: { value: "Also include Coinbase" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(requestChanges).toHaveBeenCalledExactlyOnceWith(
      "Also include Coinbase",
    );
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(button).toHaveFocus();
  });

  it("returns focus to Request changes after Update sends the words", () => {
    search();
    const button = screen.getByRole("button", { name: "Request changes" });
    fireEvent.click(button);
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "Drop Go" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Update" }));

    expect(requestChanges).toHaveBeenCalledExactlyOnceWith("Drop Go");
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(button).toHaveFocus();
  });

  it("closes the field with Escape and returns focus to Request changes", () => {
    search();
    const button = screen.getByRole("button", { name: "Request changes" });
    fireEvent.click(button);
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape" });

    expect(screen.queryByRole("textbox")).toBeNull();
    expect(button).toHaveFocus();
    expect(requestChanges).not.toHaveBeenCalled();
  });

  it("will not send words while the chat is busy", () => {
    search({ sendDisabled: true });
    fireEvent.click(screen.getByRole("button", { name: "Request changes" }));
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "Add Coinbase" },
    });
    expect(screen.getByRole("button", { name: "Update" })).toBeDisabled();
  });

  it("offers no Request changes where there is no composer to send through", () => {
    search({ withRequestChanges: false });
    expect(screen.getByRole("button", { name: "Approve" })).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Request changes" }),
    ).toBeNull();
  });

  it("disables both buttons and says Approving while the click is in flight", () => {
    search({ submitting: "confirm" });
    const approve = screen.getByRole("button", { name: "Approving" });
    expect(approve).toBeDisabled();
    expect(approve).toHaveAttribute("aria-busy", "true");
    expect(
      screen.getByRole("button", { name: "Request changes" }),
    ).toBeDisabled();
  });

  it("says Approving while another click holds it, and offers no Request changes", () => {
    search({ view: { status: "confirming" } });
    expect(within(searchCard()).getByText("Approving")).toBeVisible();
    expect(screen.getByRole("button", { name: "Approve" })).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Request changes" }),
    ).toBeNull();
  });

  it("says Approved once it has started, keeping the outcome and no buttons", () => {
    search({
      view: { result: { runNumber: 3 }, status: "executed" },
    });
    expect(within(searchCard()).getByText("Approved")).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Done. Search 3 started.",
    );
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("says a replaced proposal was replaced, with no buttons, no time and no outcome line", () => {
    search({ superseded: true });
    expect(
      within(searchCard()).getByText("Replaced by a newer proposal"),
    ).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByText("Waiting for approval")).toBeNull();
    expect(screen.queryByText(/Expires in/u)).toBeNull();
  });

  it.each(["stale", "expired", "cancelled"] as const)(
    "says a %s proposal that a newer one replaced was replaced, and does not offer Propose again",
    (status) => {
      search({ superseded: true, view: { outcomeCode: null, status } });
      expect(
        within(searchCard()).getByText("Replaced by a newer proposal"),
      ).toBeVisible();
      expect(screen.queryByRole("button")).toBeNull();
      expect(screen.queryByRole("status")).toBeNull();
    },
  );

  it.each([
    ["confirming", "Approving"],
    ["executed", "Approved"],
  ] as const)(
    "keeps the real state of a %s proposal even when a newer one exists",
    (status, badge) => {
      search({ superseded: true, view: { status } });
      expect(within(searchCard()).getByText(badge)).toBeVisible();
      expect(screen.queryByText("Replaced by a newer proposal")).toBeNull();
    },
  );

  it("keeps a stale proposal nothing replaced, with its words and Propose again", () => {
    const handlers = search({
      view: { outcomeCode: "brief_changed", status: "stale" },
    });
    expect(screen.getByRole("status")).toHaveTextContent(
      "What this was based on changed after I proposed it",
    );
    fireEvent.click(screen.getByRole("button", { name: "Propose again" }));
    expect(handlers.onProposeAgain).toHaveBeenCalledOnce();
  });

  it("names the loading and failed states by the same question", () => {
    search({ load: { kind: "loading" } });
    expect(searchCard()).toHaveAttribute("aria-busy", "true");
  });

  it("names a card that could not be read by the same question", () => {
    search({ load: { kind: "failed" } });
    expect(searchCard()).toBeVisible();
    expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();
  });

  it("explains a click that did not go through, even on a replaced proposal", () => {
    search({ notice: "stale", superseded: true });
    expect(screen.getByRole("alert")).toBeVisible();
  });
});
