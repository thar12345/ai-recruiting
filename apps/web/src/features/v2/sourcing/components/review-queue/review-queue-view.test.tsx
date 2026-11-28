import { fireEvent, screen, within } from "@testing-library/react";
import { useReducer } from "react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import type { SampleRoleId } from "../../../sample-data/shared";
import {
  awaitingReview,
  createInitialSourcingState,
  sourcingReducer,
} from "../../sourcing-state";
import { ReviewQueueView } from "./review-queue-view";

const copy = englishMessages.V2.Sourcing.queue;
const decision =
  englishMessages.Product.AutonomousSourcing.role.review.decision;

function Harness({ roleId = "fe" }: Readonly<{ roleId?: SampleRoleId }>) {
  const [state, dispatch] = useReducer(
    sourcingReducer,
    undefined,
    createInitialSourcingState,
  );
  const role = state[roleId];

  return (
    <ReviewQueueView
      queue={awaitingReview(role)}
      decided={role.decisions.flatMap((entry) => {
        const result = role.queue.find((item) => item.id === entry.resultId);
        return result === undefined ? [] : [{ decision: entry, result }];
      })}
      onApprove={(resultId, shownAtMs) =>
        dispatch({
          roleId,
          type: "decide",
          input: {
            resultId,
            outcome: "approved",
            quickPicks: [],
            note: "",
            shownAtMs,
            nowMs: shownAtMs + 1_000,
          },
        })
      }
      onReject={(resultId, quickPicks, note, shownAtMs) =>
        dispatch({
          roleId,
          type: "decide",
          input: {
            resultId,
            outcome: "rejected",
            quickPicks,
            note,
            shownAtMs,
            nowMs: shownAtMs + 1_000,
          },
        })
      }
      onUndo={(resultId) => dispatch({ roleId, type: "undo", resultId })}
    />
  );
}

function names() {
  return screen
    .getAllByRole("heading", { level: 3 })
    .map((heading) => heading.textContent)
    .filter((text) => text !== copy.decided.title);
}

describe("ReviewQueueView", () => {
  it("lists the strongest verdicts first", () => {
    renderWithIntl(<Harness />);

    expect(names()).toEqual([
      "Aiko Tanaka",
      "Tom Okafor",
      "Rahul Mehta",
      "Grace Liu",
    ]);
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent(
      copy.title,
    );
  });

  it("names each candidate card and shows the judge's check in words", () => {
    renderWithIntl(<Harness />);

    const card = screen.getByRole("article", { name: "Rahul Mehta" });
    expect(within(card).getByText(copy.verdict.maybe)).toBeVisible();
    expect(within(card).getByText(copy.reading.unclear)).toBeVisible();
    expect(within(card).getAllByText(copy.noEvidence)).toHaveLength(1);
    expect(
      within(card).getByText("“Rebuilt the editor in TypeScript and React”"),
    ).toBeVisible();
    expect(within(card).getByText(copy.opennessHint)).toBeVisible();
  });

  it("opens LinkedIn in a new tab, safely, with a name that says so", () => {
    renderWithIntl(<Harness />);

    const link = screen.getByRole("link", {
      name: "View Aiko Tanaka on LinkedIn (opens in a new tab)",
    });
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(link.getAttribute("href")).toContain("provena-sample");
  });

  it("approves at once, then moves focus to the next card", () => {
    renderWithIntl(<Harness />);

    fireEvent.click(
      screen.getByRole("button", { name: "Approve Aiko Tanaka" }),
    );

    expect(names()).toEqual(["Tom Okafor", "Rahul Mehta", "Grace Liu"]);
    expect(screen.getByRole("heading", { name: "Tom Okafor" })).toHaveFocus();
    const decided = screen.getByRole("region", {
      hidden: false,
      name: copy.decided.title,
    });
    expect(decided).toHaveTextContent("Aiko Tanaka");
    expect(decided).toHaveTextContent(copy.decided.approved);
  });

  it("asks why before rejecting, and Cancel returns focus to Reject", () => {
    renderWithIntl(<Harness />);
    const reject = screen.getByRole("button", { name: "Reject Aiko Tanaka" });

    fireEvent.click(reject);

    const group = screen.getByRole("group", { name: copy.rejectPrompt });
    expect(
      within(group).getByRole("button", { name: decision.picks.wrong_level }),
    ).toHaveFocus();
    expect(within(group).getAllByRole("button")).toHaveLength(8);
    expect(
      screen.queryByRole("button", { name: "Approve Aiko Tanaka" }),
    ).toBeNull();

    fireEvent.click(
      within(group).getByRole("button", { name: decision.cancel }),
    );

    expect(screen.queryByRole("group", { name: copy.rejectPrompt })).toBeNull();
    expect(
      screen.getByRole("button", { name: "Reject Aiko Tanaka" }),
    ).toHaveFocus();
  });

  it("closes the reasons on Escape and returns focus to Reject", () => {
    renderWithIntl(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Reject Aiko Tanaka" }));

    fireEvent.keyDown(screen.getByRole("group", { name: copy.rejectPrompt }), {
      key: "Escape",
    });

    expect(screen.queryByRole("group", { name: copy.rejectPrompt })).toBeNull();
    expect(
      screen.getByRole("button", { name: "Reject Aiko Tanaka" }),
    ).toHaveFocus();
  });

  it("rejects at once on a reason, and lists the reason in Decided just now", () => {
    renderWithIntl(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Reject Aiko Tanaka" }));

    fireEvent.click(
      screen.getByRole("button", { name: decision.picks.location }),
    );

    expect(names()).toEqual(["Tom Okafor", "Rahul Mehta", "Grace Liu"]);
    expect(
      screen.getByRole("region", { name: copy.decided.title }),
    ).toHaveTextContent("Rejected · location");
  });

  it("will not save Other without a note", () => {
    renderWithIntl(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Reject Aiko Tanaka" }));
    fireEvent.click(screen.getByRole("button", { name: decision.picks.other }));

    const note = screen.getByRole("textbox", { name: copy.otherNoteLabel });
    expect(note).toHaveFocus();

    fireEvent.click(
      screen.getByRole("button", { name: decision.confirmReject }),
    );

    expect(screen.getByRole("alert")).toHaveTextContent(decision.needNote);
    expect(note).toHaveAttribute("aria-invalid", "true");
    expect(names()).toHaveLength(4);

    fireEvent.change(note, { target: { value: "Prefers contract work" } });
    fireEvent.click(
      screen.getByRole("button", { name: decision.confirmReject }),
    );

    expect(names()).toHaveLength(3);
    const decided = screen.getByRole("region", { name: copy.decided.title });
    expect(decided).toHaveTextContent("Rejected · other");
    expect(decided).toHaveTextContent("Note: Prefers contract work");
  });

  it("undoes a decision and puts the card back in its sorted place", () => {
    renderWithIntl(<Harness />);
    fireEvent.click(
      screen.getByRole("button", { name: "Approve Aiko Tanaka" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Approve Tom Okafor" }));
    expect(names()).toEqual(["Rahul Mehta", "Grace Liu"]);

    fireEvent.click(
      screen.getByRole("button", { name: "Undo the decision on Aiko Tanaka" }),
    );

    expect(names()).toEqual(["Aiko Tanaka", "Rahul Mehta", "Grace Liu"]);
    expect(
      screen.getByRole("region", { name: copy.decided.title }),
    ).not.toHaveTextContent("Aiko Tanaka");
  });

  it("shows the empty state when nothing is waiting", () => {
    renderWithIntl(<Harness roleId="pe" />);

    expect(screen.getByText(copy.empty)).toBeVisible();
    expect(screen.queryByRole("article")).toBeNull();
    expect(
      screen.queryByRole("region", { name: copy.decided.title }),
    ).toBeNull();
  });

  it("moves focus to the empty state after the last decision", () => {
    renderWithIntl(<Harness roleId="hod" />);

    fireEvent.click(
      screen.getByRole("button", { name: "Approve Jonas Weber" }),
    );

    const empty = screen.getByText(copy.empty);
    expect(empty).toBeVisible();
    expect(empty.closest("[tabindex='-1']")).toHaveFocus();
  });
});
