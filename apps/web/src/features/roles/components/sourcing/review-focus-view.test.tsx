import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  approve: vi.fn(),
  reject: vi.fn(),
  push: vi.fn(),
  refresh: vi.fn(),
  replace: vi.fn(),
}));
vi.mock("@/features/roles/sourcing-actions", () => ({
  requestSourcingRunRescoreAction: vi.fn(),
}));
vi.mock("@/features/roles/linkedin-import-actions", () => ({
  importLinkedInProfilesAction: vi.fn(),
}));
vi.mock("@/features/roles/candidate-decision-actions", () => ({
  approveCandidateFromResultsAction: mocks.approve,
  rejectCandidateFromResultsAction: mocks.reject,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: mocks.push,
    refresh: mocks.refresh,
    replace: mocks.replace,
  }),
  useSearchParams: () => new URLSearchParams(),
}));

import type { SourcingResultsData } from "@/features/roles/sourcing-results-data";
import {
  sourcingResultsQuerySignature,
  type SourcingResultsDecisionView,
  type SourcingResultsRowView,
} from "@/features/roles/sourcing-results-view-model";
import { renderWithIntl } from "@/test/render-with-intl";
import { decisionActor } from "./results-test-harness";
import { SourcingResults } from "./sourcing-results";
import { SourcingStatusPoller } from "./sourcing-status-poller";
import {
  data,
  loaded,
  query,
  reviewRow,
  riverProfile,
  roleId,
  row,
  runId,
} from "./results-test-fixtures";

const secondId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const thirdId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const decision: SourcingResultsDecisionView = {
  action: "approve",
  actorDisplayName: "Synthetic Operator",
  actorMemberId: "77777777-7777-4777-8777-777777777777",
  note: null,
  occurredAt: "2026-09-21T12:00:00.000Z",
  reasonText: null,
};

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
const decidedPerson = (resultId: string, fullName: string) =>
  person(resultId, fullName, {
    decision,
    reviewable: false,
    reviewDisposition: "approved",
    unavailableReason: "already_decided",
  });
const three = [
  person(row.resultId, "Jane Doe"),
  person(secondId, "Dana Second"),
  person(thirdId, "Theo Third"),
];

function render(
  dataValue: SourcingResultsData,
  state: typeof query & { view: "focus" | "cards" } = query,
) {
  return renderWithIntl(
    <SourcingResults
      actor={decisionActor}
      candidateId={null}
      data={dataValue}
      reviewRuns={{
        status: "ready",
        result: { outcome: "loaded", runs: [], hasMore: false },
      }}
      roleId={roleId}
      query={state}
      querySignature={sourcingResultsQuerySignature(new URLSearchParams())}
    />,
  );
}

const key = (target: Element, name: string, init: KeyboardEventInit = {}) =>
  fireEvent.keyDown(target, { key: name, ...init });
const list = () =>
  within(screen.getByRole("region", { name: "Candidates on this page" }));
const detail = () =>
  within(screen.getByRole("region", { name: "Selected candidate" }));
const item = (name: RegExp) => list().getByRole("button", { name });
const selectedNames = () =>
  list()
    .getAllByRole("button")
    .filter((button) => button.getAttribute("aria-current") === "true")
    .map((button) => button.textContent);
const approveButton = () =>
  detail().getByRole("button", { name: "Approve and next" });
const rejectButton = () => detail().getByRole("button", { name: "Reject" });

/** Picks a tag and presses the open Approve dialog's own Approve. */
async function confirmApproval(dialog: HTMLElement) {
  await act(async () => {
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Strong trajectory" }),
    );
  });
  await act(async () => {
    fireEvent.click(within(dialog).getByRole("button", { name: "Approve" }));
  });
}

async function pressInAct(
  target: Element,
  name: string,
  init?: KeyboardEventInit,
) {
  await act(async () => {
    key(target, name, init);
  });
}

describe("the Focus view's keyboard shortcuts", () => {
  let replaceState: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    mocks.approve.mockReset();
    mocks.reject.mockReset();
    replaceState = vi.spyOn(history, "replaceState");
  });
  afterEach(() => {
    replaceState.mockRestore();
    vi.unstubAllGlobals();
  });

  describe("hints", () => {
    it("print each key inside its button without changing the button's name", () => {
      render(data({ rows: three }));
      const hintIn = (element: HTMLElement) =>
        element.querySelector('kbd[data-slot="kbd"]');
      for (const [button, letter] of [
        [approveButton(), "A"],
        [rejectButton(), "R"],
        [detail().getByRole("button", { name: "Next candidate" }), "J"],
        [detail().getByRole("button", { name: "Previous candidate" }), "K"],
      ] as const) {
        const hint = hintIn(button);
        expect(hint).toHaveTextContent(letter);
        expect(hint).toHaveAttribute("aria-hidden", "true");
        expect(hint).toHaveClass("max-lg:hidden");
      }
    });

    it("describe the shortcuts to the selected candidate and move with the selection", () => {
      render(data({ rows: three }));
      const description = screen.getByText(
        "Shortcuts in this view: J next, K previous, A approve, R reject.",
      );
      expect(description).toHaveClass("max-lg:sr-only");
      expect(item(/Jane/u)).toHaveAccessibleDescription(
        description.textContent ?? "",
      );
      expect(item(/Dana/u)).not.toHaveAttribute("aria-describedby");
      key(item(/Jane/u), "j");
      expect(item(/Dana/u)).toHaveAccessibleDescription(
        description.textContent ?? "",
      );
      expect(item(/Jane/u)).not.toHaveAttribute("aria-describedby");
    });
  });

  describe("J and K", () => {
    it("move the selection and focus, and write the address without a request", () => {
      render(data({ rows: three }));
      item(/Jane/u).focus();
      key(item(/Jane/u), "j");
      expect(selectedNames()[0]).toContain("Dana Second");
      expect(item(/Dana/u)).toHaveFocus();
      expect(
        detail().getByRole("heading", { level: 3, name: "Dana Second" }),
      ).toBeInTheDocument();
      expect(replaceState).toHaveBeenLastCalledWith(
        null,
        "",
        `/roles/${roleId}/sourcing?candidate=${secondId}`,
      );
      key(item(/Dana/u), "k");
      expect(selectedNames()[0]).toContain("Jane Doe");
      expect(item(/Jane/u)).toHaveFocus();
      expect(replaceState).toHaveBeenLastCalledWith(
        null,
        "",
        `/roles/${roleId}/sourcing?candidate=${row.resultId}`,
      );
      expect(mocks.push).not.toHaveBeenCalled();
      expect(mocks.replace).not.toHaveBeenCalled();
      expect(mocks.refresh).not.toHaveBeenCalled();
    });

    it("visit a decided candidate too", () => {
      render(
        data({
          rows: [
            person(row.resultId, "Jane Doe"),
            decidedPerson(secondId, "Dana Second"),
            person(thirdId, "Theo Third"),
          ],
        }),
      );
      key(item(/Jane/u), "j");
      expect(selectedNames()[0]).toContain("Dana Second");
      expect(detail().getByText("Approved · in the Ready pool")).toBeVisible();
    });

    it("keep one candidate in the tab order, the selected one", () => {
      render(data({ rows: three }));
      const tabIndexes = () =>
        list()
          .getAllByRole("button")
          .map((button) => button.getAttribute("tabindex"));
      expect(tabIndexes()).toEqual(["0", "-1", "-1"]);
      key(item(/Jane/u), "j");
      expect(tabIndexes()).toEqual(["-1", "0", "-1"]);
      key(item(/Dana/u), "j");
      expect(tabIndexes()).toEqual(["-1", "-1", "0"]);
    });

    it("stop at the ends of the page", () => {
      render(data({ rows: three }));
      key(item(/Jane/u), "k");
      expect(selectedNames()[0]).toContain("Jane Doe");
      key(item(/Jane/u), "j");
      key(item(/Dana/u), "j");
      replaceState.mockClear();
      key(item(/Theo/u), "j");
      expect(selectedNames()[0]).toContain("Theo Third");
      expect(replaceState).not.toHaveBeenCalled();
    });

    it("write through the status poller's writer once the saves are done", async () => {
      let settle: (value: unknown) => void = () => undefined;
      mocks.approve.mockReturnValue(
        new Promise((resolve) => (settle = resolve)),
      );
      const ui = (rows: readonly SourcingResultsRowView[]) => (
        <SourcingStatusPoller
          activeImport={null}
          activeRun={null}
          currentVersionId={null}
          otherChatBusy={false}
          roleId={roleId}
          runActive={false}
          threadId={null}
          turn={null}
        >
          <SourcingResults
            actor={decisionActor}
            candidateId={null}
            data={data({ rows: [...rows] })}
            reviewRuns={{
              status: "ready",
              result: { outcome: "loaded", runs: [], hasMore: false },
            }}
            roleId={roleId}
            query={query}
            querySignature={sourcingResultsQuerySignature(
              new URLSearchParams(),
            )}
          />
        </SourcingStatusPoller>
      );
      // The poller parks an address against the page the Member is on.
      history.replaceState(null, "", `/roles/${roleId}/sourcing`);
      replaceState.mockClear();
      const { rerender } = renderWithIntl(ui(three));
      await pressInAct(item(/Jane/u), "a");
      await confirmApproval(await screen.findByRole("dialog"));
      expect(selectedNames()[0]).toContain("Dana Second");
      key(item(/Dana/u), "j");
      expect(selectedNames()[0]).toContain("Theo Third");
      // The save is on its way: writing the address now would drop the page
      // its action refreshes.
      expect(replaceState).not.toHaveBeenCalled();
      await act(async () => {
        settle({ decision, status: "success" });
      });
      rerender(
        ui([decidedPerson(row.resultId, "Jane Doe"), three[1]!, three[2]!]),
      );
      expect(replaceState).toHaveBeenCalledExactlyOnceWith(
        null,
        "",
        `/roles/${roleId}/sourcing?candidate=${thirdId}`,
      );
    });

    it("keep focus in the detail pane when pressed there", () => {
      render(data({ rows: three }));
      approveButton().focus();
      key(approveButton(), "j");
      expect(selectedNames()[0]).toContain("Dana Second");
      expect(
        detail().getByRole("heading", { level: 3, name: "Dana Second" }),
      ).toHaveFocus();
    });

    it("move focus to the detail heading on a phone", () => {
      vi.stubGlobal("matchMedia", () => ({ matches: false }));
      render(data({ rows: three }));
      key(item(/Jane/u), "j");
      expect(
        detail().getByRole("heading", { level: 3, name: "Dana Second" }),
      ).toHaveFocus();
    });

    it("are matched by the arrow keys on a candidate in the list only", () => {
      render(data({ rows: three }));
      key(approveButton(), "ArrowDown");
      expect(selectedNames()[0]).toContain("Jane Doe");
      key(item(/Jane/u), "ArrowDown");
      expect(selectedNames()[0]).toContain("Dana Second");
      key(item(/Dana/u), "ArrowUp");
      expect(selectedNames()[0]).toContain("Jane Doe");
    });

    it("are matched by Previous and Next, which stop at the ends", () => {
      render(data({ rows: three }));
      const previous = detail().getByRole("button", {
        name: "Previous candidate",
      });
      const next = detail().getByRole("button", { name: "Next candidate" });
      expect(previous).toBeDisabled();
      fireEvent.click(next);
      expect(selectedNames()[0]).toContain("Dana Second");
      expect(
        detail().getByRole("heading", { level: 3, name: "Dana Second" }),
      ).toHaveFocus();
      fireEvent.click(detail().getByRole("button", { name: "Next candidate" }));
      expect(selectedNames()[0]).toContain("Theo Third");
      expect(
        detail().getByRole("button", { name: "Next candidate" }),
      ).toBeDisabled();
      expect(
        detail().getByRole("button", { name: "Previous candidate" }),
      ).toBeEnabled();
    });
  });

  describe("A", () => {
    it("opens the Approve dialog and approves nothing until it is confirmed", async () => {
      render(data({ rows: three }));
      item(/Jane/u).focus();
      await pressInAct(item(/Jane/u), "a");
      const dialog = await screen.findByRole("dialog", {
        name: "Why are you approving this candidate?",
      });
      expect(mocks.approve).not.toHaveBeenCalled();
      expect(
        within(dialog).getByRole("button", { name: "Approve" }),
      ).toBeDisabled();
    });

    it("records the approval once with the selected candidate's fields, then moves on", async () => {
      mocks.approve.mockResolvedValue({ decision, status: "success" });
      render(data({ rows: three }));
      item(/Jane/u).focus();
      await pressInAct(item(/Jane/u), "a");
      await confirmApproval(await screen.findByRole("dialog"));
      expect(mocks.approve).toHaveBeenCalledOnce();
      const posted = Object.fromEntries(
        (mocks.approve.mock.calls[0]?.[1] as FormData).entries(),
      );
      expect(posted).toMatchObject({
        contextView: "focus",
        expectedLockVersion: "0",
        expectedReviewDisposition: "pending",
        reasonCodes: "strong_trajectory",
        resultId: row.resultId,
        roleId,
      });
      expect(item(/Jane/u)).toHaveTextContent("Approved");
      expect(selectedNames()[0]).toContain("Dana Second");
      expect(
        detail().getByRole("heading", { level: 3, name: "Dana Second" }),
      ).toHaveFocus();
    });

    it("reads a capital letter from Caps Lock the same way", async () => {
      render(data({ rows: three }));
      await pressInAct(item(/Jane/u), "A");
      expect(await screen.findByRole("dialog")).toBeInTheDocument();
    });

    it("does nothing on a decided candidate", async () => {
      render(
        data({
          rows: [decidedPerson(row.resultId, "Jane Doe"), three[1]!],
        }),
      );
      key(item(/Dana/u), "k");
      expect(selectedNames()[0]).toContain("Jane Doe");
      await pressInAct(item(/Jane/u), "a");
      await pressInAct(item(/Jane/u), "r");
      expect(mocks.approve).not.toHaveBeenCalled();
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });

  describe("R", () => {
    it("opens the rejection dialog, and a reason records the rejection", async () => {
      mocks.reject.mockResolvedValue({
        decision: { ...decision, action: "reject", reasonText: "Too senior" },
        status: "success",
      });
      render(data({ rows: three }));
      item(/Jane/u).focus();
      await pressInAct(item(/Jane/u), "r");
      const dialog = await screen.findByRole("dialog");
      expect(mocks.reject).not.toHaveBeenCalled();
      await act(async () => {
        fireEvent.click(
          within(dialog).getByRole("button", { name: "Too senior" }),
        );
      });
      expect(mocks.reject).toHaveBeenCalledOnce();
      expect(item(/Jane/u)).toHaveTextContent("Rejected · Too senior");
      expect(selectedNames()[0]).toContain("Dana Second");
    });
  });

  describe("ignored keys", () => {
    it("do nothing inside the open rejection dialog, in its text field too", async () => {
      render(data({ rows: three }));
      // The open dialog hides the page from queries, so keep the row.
      const jane = item(/Jane/u);
      await pressInAct(jane, "r");
      const dialog = await screen.findByRole("dialog");
      const reason = within(dialog).getByRole("textbox");
      replaceState.mockClear();
      for (const target of [
        dialog,
        reason,
        within(dialog).getAllByRole("button")[0]!,
      ]) {
        for (const name of ["a", "r", "j", "k"]) {
          await pressInAct(target, name);
        }
      }
      expect(mocks.approve).not.toHaveBeenCalled();
      expect(replaceState).not.toHaveBeenCalled();
      expect(jane).toHaveAttribute("aria-current", "true");
      expect(screen.getAllByRole("dialog")).toHaveLength(1);
    });

    it("do nothing inside the open Approve dialog, in its tags and note too", async () => {
      render(data({ rows: three }));
      const jane = item(/Jane/u);
      await pressInAct(jane, "a");
      const dialog = await screen.findByRole("dialog");
      const note = within(dialog).getByRole("textbox");
      const tag = within(dialog).getByRole("button", {
        name: "Strong trajectory",
      });
      replaceState.mockClear();
      for (const target of [dialog, note, tag]) {
        for (const name of ["a", "r", "j", "k"]) {
          await pressInAct(target, name);
        }
      }
      expect(mocks.approve).not.toHaveBeenCalled();
      expect(replaceState).not.toHaveBeenCalled();
      expect(jane).toHaveAttribute("aria-current", "true");
      expect(screen.getAllByRole("dialog")).toHaveLength(1);
      expect(
        within(dialog).getByRole("heading", {
          name: "Why are you approving this candidate?",
        }),
      ).toBeVisible();
    });

    it.each([
      ["Ctrl", { ctrlKey: true }],
      ["Meta", { metaKey: true }],
      ["Alt", { altKey: true }],
      ["Shift", { shiftKey: true }],
    ])("do nothing with %s held", async (_label, init) => {
      render(data({ rows: three }));
      replaceState.mockClear();
      for (const name of ["a", "r", "j", "k"]) {
        await pressInAct(item(/Jane/u), name, init);
      }
      expect(mocks.approve).not.toHaveBeenCalled();
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(replaceState).not.toHaveBeenCalled();
    });

    it("do nothing while the key is held down", async () => {
      render(data({ rows: three }));
      for (const name of ["a", "r", "j", "k"]) {
        await pressInAct(item(/Jane/u), name, { repeat: true });
      }
      expect(mocks.approve).not.toHaveBeenCalled();
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(selectedNames()[0]).toContain("Jane Doe");
    });

    it("do nothing outside the Review region, and nothing listens on the page", async () => {
      const addListener = vi.spyOn(EventTarget.prototype, "addEventListener");
      render(data({ rows: three }));
      // React listens at its root element; nothing is added to the document
      // or the window.
      const keydownTargets = addListener.mock.calls.flatMap((call, index) =>
        call[0] === "keydown" ? [addListener.mock.contexts[index]] : [],
      );
      expect(keydownTargets.every((target) => target instanceof Element)).toBe(
        true,
      );
      for (const target of [document.body, document.documentElement]) {
        await act(async () => {
          fireEvent.keyDown(target, { key: "a" });
          fireEvent.keyDown(target, { key: "j" });
        });
      }
      expect(mocks.approve).not.toHaveBeenCalled();
      expect(selectedNames()[0]).toContain("Jane Doe");
    });
  });

  describe("while earlier decisions save", () => {
    /** Opens a dialog from the selected candidate and picks its first answer. */
    async function approveSelected(target: Element) {
      await pressInAct(target, "a");
      await confirmApproval(await screen.findByRole("dialog"));
    }

    it("keeps every shortcut and the step buttons working", async () => {
      let settle: (value: unknown) => void = () => undefined;
      mocks.approve.mockReturnValue(
        new Promise((resolve) => (settle = resolve)),
      );
      render(data({ rows: three }));
      await approveSelected(item(/Jane/u));
      expect(mocks.approve).toHaveBeenCalledOnce();
      expect(item(/Jane/u)).toHaveTextContent("Approved");
      expect(selectedNames()[0]).toContain("Dana Second");
      const next = detail().getByRole("button", { name: "Next candidate" });
      const previous = detail().getByRole("button", {
        name: "Previous candidate",
      });
      expect(next).toBeEnabled();
      expect(previous).toBeEnabled();

      // J and K move the selection while the first save is out.
      await pressInAct(item(/Dana/u), "j");
      expect(selectedNames()[0]).toContain("Theo Third");
      await pressInAct(item(/Theo/u), "k");
      expect(selectedNames()[0]).toContain("Dana Second");
      await act(async () => {
        fireEvent.click(next);
      });
      expect(selectedNames()[0]).toContain("Theo Third");
      await act(async () => {
        fireEvent.click(
          detail().getByRole("button", { name: "Previous candidate" }),
        );
      });
      expect(selectedNames()[0]).toContain("Dana Second");

      // A opens the Approve dialog for the candidate now selected, R the
      // rejection dialog.
      await pressInAct(item(/Dana/u), "a");
      expect(
        await screen.findByRole("dialog", {
          name: "Why are you approving this candidate?",
        }),
      ).toBeVisible();
      await pressInAct(screen.getByRole("dialog"), "Escape");
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

      await act(async () => {
        settle({ decision, status: "success" });
      });
    });

    it("queues a second decision behind the first and saves them in the order they were confirmed", async () => {
      let settleFirst: (value: unknown) => void = () => undefined;
      let settleSecond: (value: unknown) => void = () => undefined;
      mocks.approve.mockReturnValue(
        new Promise((resolve) => (settleFirst = resolve)),
      );
      mocks.reject.mockReturnValue(
        new Promise((resolve) => (settleSecond = resolve)),
      );
      render(data({ rows: three }));
      await approveSelected(item(/Jane/u));
      expect(selectedNames()[0]).toContain("Dana Second");

      await pressInAct(item(/Dana/u), "r");
      const dialog = await screen.findByRole("dialog");
      await act(async () => {
        fireEvent.click(
          within(dialog).getByRole("button", { name: "Too senior" }),
        );
      });
      // Both are on screen, the Member is on the third candidate, and the
      // server has been asked for the first only.
      expect(item(/Jane/u)).toHaveTextContent("Approved");
      expect(item(/Dana/u)).toHaveTextContent("Rejected · Too senior");
      expect(selectedNames()[0]).toContain("Theo Third");
      expect(
        detail().getByRole("heading", { level: 3, name: "Theo Third" }),
      ).toHaveFocus();
      expect(mocks.approve).toHaveBeenCalledOnce();
      expect(mocks.reject).not.toHaveBeenCalled();

      await act(async () => {
        settleFirst({ decision, status: "success" });
      });
      expect(mocks.reject).toHaveBeenCalledOnce();
      await act(async () => {
        settleSecond({
          decision: { ...decision, action: "reject", reasonText: "Too senior" },
          status: "success",
        });
      });
      expect(item(/Jane/u)).toHaveTextContent("Approved");
      expect(item(/Dana/u)).toHaveTextContent("Rejected · Too senior");
      const [approval] = mocks.approve.mock.calls as [[unknown, FormData]];
      const [rejection] = mocks.reject.mock.calls as [[unknown, FormData]];
      expect(approval[1].get("resultId")).toBe(row.resultId);
      expect(rejection[1].get("resultId")).toBe(secondId);
      expect(approval[1].get("idempotencyKey")).not.toBe(
        rejection[1].get("idempotencyKey"),
      );
    });

    it("takes back only the decision the server refuses, shows why on that candidate and leaves the Member where they are", async () => {
      let settle: (value: unknown) => void = () => undefined;
      mocks.approve.mockReturnValue(
        new Promise((resolve) => (settle = resolve)),
      );
      render(data({ rows: three }));
      await approveSelected(item(/Jane/u));
      expect(item(/Jane/u)).toHaveTextContent("Approved");

      await act(async () => {
        settle({ status: "error", code: "forbidden" });
      });
      // Rolled back and named on the row, never drawn as a decision.
      expect(item(/Jane/u)).toHaveTextContent("Undecided · eligible");
      expect(item(/Jane/u)).not.toHaveTextContent("Approved");
      expect(item(/Jane/u)).toHaveTextContent("Could not record the decision");
      expect(item(/Dana/u)).not.toHaveTextContent("Could not record");
      expect(
        screen.getByText(
          "Decision for Jane Doe was not saved. Check that candidate to see why.",
        ),
      ).toHaveAttribute("role", "status");
      // The Member was not pulled back: focus stays on the candidate they
      // moved to.
      expect(selectedNames()[0]).toContain("Dana Second");
      expect(
        detail().getByRole("heading", { level: 3, name: "Dana Second" }),
      ).toHaveFocus();

      // Opening the candidate shows the existing copy and the controls again.
      await act(async () => {
        fireEvent.click(item(/Jane/u));
      });
      expect(detail().getByRole("alert")).toHaveTextContent(
        "Your Member access changed. Reload before continuing.",
      );
      expect(
        detail().getByRole("button", { name: "Approve and next" }),
      ).toBeEnabled();
      expect(detail().getByRole("button", { name: "Reject" })).toBeEnabled();
    });

    it("moves a refused candidate's place back into the candidates left to decide", async () => {
      mocks.approve.mockResolvedValueOnce({
        status: "error",
        code: "forbidden",
      });
      render(data({ rows: [three[0]!] }));
      await approveSelected(item(/Jane/u));
      expect(
        screen.queryByRole("heading", {
          name: "Every candidate on this page is decided",
        }),
      ).toBeNull();
      expect(
        detail().getByRole("heading", { level: 3, name: "Jane Doe" }),
      ).toBeInTheDocument();
    });

    it("moves focus to the refused candidate when the all-decided panel had it, so the keys keep working", async () => {
      let settle: (value: unknown) => void = () => undefined;
      mocks.approve.mockReturnValue(
        new Promise((resolve) => (settle = resolve)),
      );
      render(data({ rows: [three[0]!, three[1]!] }));
      await approveSelected(item(/Jane/u));
      await approveSelected(item(/Dana/u));
      const panel = screen.getByRole("heading", {
        name: "Every candidate on this page is decided",
      });
      expect(panel).toHaveFocus();

      await act(async () => {
        settle({ status: "error", code: "forbidden" });
      });
      expect(panel).not.toBeInTheDocument();
      // The first refused candidate is open, with its heading focused.
      expect(selectedNames()[0]).toContain("Jane Doe");
      expect(
        detail().getByRole("heading", { level: 3, name: "Jane Doe" }),
      ).toHaveFocus();
      expect(document.activeElement).not.toBe(document.body);
      await pressInAct(document.activeElement!, "a");
      expect(await screen.findByRole("dialog")).toBeVisible();
    });

    it("says every candidate is decided while the last one still saves", async () => {
      let settle: (value: unknown) => void = () => undefined;
      mocks.approve.mockReturnValue(
        new Promise((resolve) => (settle = resolve)),
      );
      render(data({ rows: [three[0]!] }));
      await approveSelected(item(/Jane/u));
      expect(
        screen.getByRole("heading", {
          name: "Every candidate on this page is decided",
        }),
      ).toHaveFocus();
      await act(async () => {
        settle({ decision, status: "success" });
      });
    });
  });

  describe("in the Cards view", () => {
    it("are inert, with no hints, no description and no refs to act on", async () => {
      render(data({ rows: three }), { ...query, view: "cards" });
      expect(document.querySelector('[data-slot="kbd"]')).toBeNull();
      expect(screen.queryByText(/Shortcuts in this view/u)).toBeNull();
      const card = screen.getAllByRole("button", { name: "Approve" })[0]!;
      card.focus();
      // The results canonicalize the address once on load (PRO-366); only a
      // write caused by a key would be a shortcut acting.
      replaceState.mockClear();
      for (const name of ["a", "r", "j", "k"]) {
        await pressInAct(card, name);
        await pressInAct(document.body, name);
      }
      expect(mocks.approve).not.toHaveBeenCalled();
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(replaceState).not.toHaveBeenCalled();
      expect(card).toHaveFocus();
    });
  });
});

describe("the selected candidate's profile (PRO-435)", () => {
  type Answer = (response: Response) => void;
  let answers: Map<string, Answer>;
  let requests: string[];
  let replaceState: ReturnType<typeof vi.spyOn>;

  const profileOf = (school: string) => ({
    ...riverProfile,
    schools: [{ ...riverProfile.schools[0]!, name: school }],
  });
  const body = (school: string) => ({
    profile: profileOf(school),
    schemaVersion: 4,
    status: "loaded",
  });
  const urlFor = (resultId: string) =>
    `/api/roles/${roleId}/sourcing/profile?run=${runId}&result=${resultId}`;
  const answer = (resultId: string, response: Response) =>
    act(async () => {
      answers.get(urlFor(resultId))?.(response);
    });

  function renderOpenOnFirst() {
    const base = data({ rows: three });
    if (base.status !== "ready") throw new Error("Fixture must be ready.");
    return render({
      ...base,
      selectedProfile: {
        profile: loaded(profileOf("Jane University")),
        resultId: row.resultId,
      },
    });
  }

  beforeEach(() => {
    answers = new Map();
    requests = [];
    replaceState = vi.spyOn(history, "replaceState");
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (url: string) =>
          new Promise<Response>((resolve) => {
            requests.push(url);
            answers.set(url, resolve);
          }),
      ),
    );
  });
  afterEach(() => {
    replaceState.mockRestore();
    vi.unstubAllGlobals();
  });

  it("opens on the profile the page carried and reads only the next candidate's ahead", async () => {
    renderOpenOnFirst();

    expect(detail().getByText("Jane University")).toBeInTheDocument();
    expect(detail().getByRole("status")).toBeEmptyDOMElement();
    await waitFor(() => expect(requests).toEqual([urlFor(secondId)]));
  });

  it("shows a fixed-height skeleton with the header and controls while a chosen candidate's profile is read, then the profile", async () => {
    renderOpenOnFirst();
    await waitFor(() => expect(requests).toHaveLength(1));

    fireEvent.click(item(/Theo/u));

    expect(
      detail().getByRole("heading", { level: 3, name: "Theo Third" }),
    ).toBeInTheDocument();
    expect(detail().getByRole("status")).toHaveTextContent("Loading profile");
    expect(approveButton()).toBeEnabled();
    expect(detail().queryByText("Jane University")).toBeNull();
    await waitFor(() => expect(requests).toContain(urlFor(thirdId)));
    expect(requests.filter((url) => url === urlFor(thirdId))).toHaveLength(1);

    await answer(thirdId, Response.json(body("Theo University")));

    expect(await detail().findByText("Theo University")).toBeInTheDocument();
    expect(detail().getByRole("status")).toBeEmptyDOMElement();
  });

  it("says the profile is unavailable when the read is refused, and keeps the controls", async () => {
    renderOpenOnFirst();
    await waitFor(() => expect(requests).toHaveLength(1));

    fireEvent.click(item(/Theo/u));
    await waitFor(() => expect(requests).toContain(urlFor(thirdId)));
    await answer(thirdId, new Response(null, { status: 403 }));

    expect(
      await detail().findByText("Profile details aren't available right now"),
    ).toBeInTheDocument();
    expect(approveButton()).toBeEnabled();
    expect(requests.filter((url) => url === urlFor(thirdId))).toHaveLength(1);
  });

  it("moves with J at once and draws the profile when it arrives, and K back needs no request", async () => {
    renderOpenOnFirst();
    await waitFor(() => expect(requests).toEqual([urlFor(secondId)]));
    item(/Jane/u).focus();

    key(item(/Jane/u), "j");

    expect(selectedNames()[0]).toContain("Dana Second");
    expect(
      detail().getByRole("heading", { level: 3, name: "Dana Second" }),
    ).toBeInTheDocument();
    expect(detail().getByRole("status")).toHaveTextContent("Loading profile");

    await answer(secondId, Response.json(body("Dana University")));
    expect(await detail().findByText("Dana University")).toBeInTheDocument();

    key(item(/Dana/u), "k");
    expect(detail().getByText("Jane University")).toBeInTheDocument();
    expect(requests.filter((url) => url === urlFor(row.resultId))).toHaveLength(
      0,
    );
  });

  it("shows the next candidate's profile at once after Approve and next, having read it ahead", async () => {
    mocks.approve.mockResolvedValue({ decision, status: "success" });
    renderOpenOnFirst();
    await waitFor(() => expect(requests).toEqual([urlFor(secondId)]));
    await answer(secondId, Response.json(body("Dana University")));
    item(/Jane/u).focus();

    await pressInAct(item(/Jane/u), "a");
    await confirmApproval(await screen.findByRole("dialog"));

    expect(selectedNames()[0]).toContain("Dana Second");
    expect(detail().getByText("Dana University")).toBeInTheDocument();
    expect(detail().getByRole("status")).toBeEmptyDOMElement();
    expect(requests.filter((url) => url === urlFor(secondId))).toHaveLength(1);
    // The Member is now on Dana, so Theo is the one read ahead.
    await waitFor(() => expect(requests).toContain(urlFor(thirdId)));
  });

  it("makes no profile request in the Cards view, which draws every profile from its rows", () => {
    const base = data({
      rows: [
        {
          ...three[0]!,
          review: reviewRow(row.resultId, { profile: loaded(riverProfile) }),
        },
      ],
    });

    render(base, { ...query, view: "cards" });

    expect(screen.getByText("Baruch College")).toBeInTheDocument();
    expect(requests).toEqual([]);
  });
});
