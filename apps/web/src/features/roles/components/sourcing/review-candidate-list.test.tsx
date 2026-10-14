import { act, fireEvent, screen, within } from "@testing-library/react";
import { useEffect, useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  approve: vi.fn(),
  reject: vi.fn(),
  statusDrawn: vi.fn(),
}));
vi.mock("@/features/roles/candidate-decision-actions", () => ({
  approveCandidateFromResultsAction: mocks.approve,
  rejectCandidateFromResultsAction: mocks.reject,
}));

vi.mock("./results-evidence", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./results-evidence")>();
  const { createElement } = await import("react");
  return {
    ...actual,
    // Drawn once per render of an item, so it counts the items that drew.
    CandidateStatus: (props: Parameters<typeof actual.CandidateStatus>[0]) => {
      mocks.statusDrawn();
      return createElement(actual.CandidateStatus, props);
    },
  };
});

import type {
  SourcingResultsDecisionView,
  SourcingResultsRowView,
} from "@/features/roles/sourcing-results-view-model";
import { renderWithIntl } from "@/test/render-with-intl";
import { useCandidateDecisionSaves } from "./candidate-decision-saves";
import { ReviewCandidateList } from "./review-candidate-list";
import { WithDecisionSaves } from "./results-test-harness";
import { reviewRow, roleId, row, run, threadId } from "./results-test-fixtures";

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
  overrides: Partial<SourcingResultsRowView> = {},
): SourcingResultsRowView => ({
  ...row,
  fullName,
  resultId,
  review: reviewRow(resultId),
  ...overrides,
});

const first = person("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "Jane Doe");
const second = person("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", "Dana Second", {
  evaluatedScore: 61.5,
});
const third = person("cccccccc-cccc-4ccc-8ccc-cccccccccccc", "Theo Third", {
  review: reviewRow("cccccccc-cccc-4ccc-8ccc-cccccccccccc", {
    decision: { ...decision, action: "reject", reasonText: "Too senior" },
    reviewable: false,
    reviewDisposition: "rejected",
  }),
});

/** Confirms a decision on the first candidate, as its controls would. */
function Confirm() {
  const saves = useCandidateDecisionSaves();
  return (
    <button
      onClick={() =>
        saves.submit({
          optimistic: decision,
          request: new FormData(),
          resultId: first.resultId,
          variant: "approve",
        })
      }
      type="button"
    >
      confirm first
    </button>
  );
}

function renderList(
  props: Readonly<{
    describedBy?: string;
    onSelect?: (resultId: string) => void;
    rows?: readonly SourcingResultsRowView[];
    runKind?: "checklist" | "legacy";
    selectedId?: string | null;
  }> = {},
) {
  const rows = props.rows ?? [first, second, third];
  return renderWithIntl(
    <WithDecisionSaves rows={rows}>
      <Confirm />
      <ReviewCandidateList
        describedBy={props.describedBy}
        onSelect={props.onSelect ?? vi.fn()}
        roleId={roleId}
        rows={rows}
        run={{ ...run, kind: props.runKind ?? "legacy" }}
        selectedId={props.selectedId ?? null}
        threadId={threadId}
      />
    </WithDecisionSaves>,
  );
}

const confirmFirst = async () => {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "confirm first" }));
  });
};

function item(name: string) {
  return screen.getByRole("button", { name: new RegExp(name, "u") });
}

const candidateButtons = () =>
  within(
    screen.getByRole("region", { name: "Candidates on this page" }),
  ).getAllByRole("button");

beforeEach(() => {
  mocks.approve.mockReset();
  mocks.reject.mockReset();
  mocks.statusDrawn.mockReset();
});

describe("ReviewCandidateList", () => {
  it("is a named region holding one button per candidate", () => {
    renderList();
    const region = screen.getByRole("region", {
      name: "Candidates on this page",
    });
    expect(within(region).getAllByRole("listitem")).toHaveLength(3);
    expect(within(region).getAllByRole("button")).toHaveLength(3);
  });

  it("shows each candidate's name, status in words and score", () => {
    renderList();
    expect(item("Jane Doe")).toHaveTextContent("Undecided · eligible");
    expect(item("Jane Doe")).toHaveTextContent("79.9999");
    expect(item("Dana Second")).toHaveTextContent("61.5");
    expect(item("Theo Third")).toHaveTextContent("Rejected · Too senior");
  });

  it("draws a decorative icon beside each status", () => {
    renderList();
    for (const name of ["Jane Doe", "Dana Second", "Theo Third"]) {
      const icon = item(name).querySelector("svg");
      expect(icon).toHaveAttribute("aria-hidden", "true");
    }
  });

  it("marks only the selected candidate as current", () => {
    renderList({ selectedId: second.resultId });
    expect(item("Dana Second")).toHaveAttribute("aria-current", "true");
    expect(item("Jane Doe")).not.toHaveAttribute("aria-current");
    expect(item("Theo Third")).not.toHaveAttribute("aria-current");
  });

  it("keeps the selected candidate alone in the tab order", () => {
    renderList({ selectedId: second.resultId });
    expect(item("Dana Second")).toHaveAttribute("tabindex", "0");
    expect(item("Jane Doe")).toHaveAttribute("tabindex", "-1");
    expect(item("Theo Third")).toHaveAttribute("tabindex", "-1");
  });

  it("puts the first candidate in the tab order when none is selected", () => {
    renderList();
    expect(item("Jane Doe")).toHaveAttribute("tabindex", "0");
    expect(item("Dana Second")).toHaveAttribute("tabindex", "-1");
  });

  it("marks each candidate as a list item for the shortcut handler", () => {
    renderList();
    for (const button of candidateButtons()) {
      expect(button).toHaveAttribute("data-slot", "review-candidate-item");
    }
  });

  it("describes only the selected candidate with the given element", () => {
    renderList({ describedBy: "shortcut-help", selectedId: second.resultId });
    expect(item("Dana Second")).toHaveAttribute(
      "aria-describedby",
      "shortcut-help",
    );
    expect(item("Jane Doe")).not.toHaveAttribute("aria-describedby");
  });

  it("marks nothing as current when nothing is selected", () => {
    renderList();
    for (const button of candidateButtons()) {
      expect(button).not.toHaveAttribute("aria-current");
    }
  });

  it("reads a decision just confirmed ahead of the stored one, before the server answers", async () => {
    let settle: (value: unknown) => void = () => undefined;
    mocks.approve.mockReturnValue(new Promise((resolve) => (settle = resolve)));
    renderList();
    await confirmFirst();
    expect(item("Jane Doe")).toHaveTextContent("Approved · in the Ready pool");
    expect(item("Jane Doe")).not.toHaveTextContent("Undecided");
    expect(item("Dana Second")).toHaveTextContent("Undecided");
    await act(async () => {
      settle({ decision, status: "success" });
    });
  });

  it("reads a refused decision as undecided again and says it was not recorded", async () => {
    mocks.approve.mockResolvedValue({ status: "error", code: "forbidden" });
    renderList();
    await confirmFirst();
    expect(item("Jane Doe")).toHaveTextContent("Undecided · eligible");
    expect(item("Jane Doe")).not.toHaveTextContent("Approved");
    expect(item("Jane Doe")).toHaveTextContent("Could not record the decision");
    const icons = item("Jane Doe").querySelectorAll("svg");
    for (const icon of icons)
      expect(icon).toHaveAttribute("aria-hidden", "true");
    expect(item("Dana Second")).not.toHaveTextContent("Could not record");
  });

  it("scores a checklist run by its displayed score and a legacy run by its match", () => {
    renderList({
      rows: [
        person("dddddddd-dddd-4ddd-8ddd-dddddddddddd", "Casey Match", {
          displayedScore: 90,
          evaluationKind: "checklist",
        }),
      ],
      runKind: "checklist",
    });
    expect(item("Casey Match")).toHaveTextContent("90");
    expect(item("Casey Match")).not.toHaveTextContent("79.9999");
  });

  it("keeps an Also-in status as words, without a link inside the button", () => {
    renderList({
      rows: [
        person("dddddddd-dddd-4ddd-8ddd-dddddddddddd", "Dana Duplicate", {
          alsoIn: {
            decision: "approved",
            runId: "44444444-4444-4444-8444-444444444444",
            runNumber: 3,
            strategyId: threadId,
            threadNumber: 1,
            threadTitle: null,
          },
          candidacyId: null,
          eligibility: "duplicate",
          review: null,
        }),
      ],
    });
    expect(item("Dana Duplicate")).toHaveTextContent(
      "Also in Run 3 · Approved",
    );
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("reads a row in a run still scoring as scoring", () => {
    renderList({
      rows: [
        person("dddddddd-dddd-4ddd-8ddd-dddddddddddd", "Sam Scoring", {
          review: null,
          eligibility: "awaiting_judgement",
        }),
      ],
    });
    expect(item("Sam Scoring")).toHaveTextContent("Scoring…");
  });

  it("reports the candidate chosen", () => {
    const onSelect = vi.fn();
    renderList({ onSelect });
    fireEvent.click(item("Dana Second"));
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(second.resultId);
  });

  it("is at least 44px tall for a thumb", () => {
    renderList();
    expect(item("Jane Doe")).toHaveClass("min-h-11");
  });
});

describe("ReviewCandidateList item memoisation (PRO-435)", () => {
  const onSelect = vi.fn();
  type View = Readonly<{
    rows: readonly SourcingResultsRowView[];
    select: (resultId: string) => void;
    selectedId: string | null;
  }>;
  const controls: { show: (view: View) => void } = { show: () => undefined };

  /** Holds the list's props in state, so changing them re-renders the list
   * and nothing above it: the test's own intl provider builds new messages on
   * every render, which would redraw every item whatever the list does. */
  function Harness({ initial }: Readonly<{ initial: View }>) {
    const [view, setView] = useState(initial);
    useEffect(() => {
      controls.show = setView;
    }, []);
    return (
      <WithDecisionSaves rows={view.rows}>
        <Confirm />
        <ReviewCandidateList
          onSelect={view.select}
          roleId={roleId}
          rows={view.rows}
          run={{ ...run, kind: "legacy" }}
          selectedId={view.selectedId}
          threadId={threadId}
        />
      </WithDecisionSaves>
    );
  }
  const renderHarness = (selectedId: string | null = null) => {
    const rows = [first, second, third];
    renderWithIntl(
      <Harness initial={{ rows, select: onSelect, selectedId }} />,
    );
    return rows;
  };
  const show = (view: View) => act(() => controls.show(view));

  it("draws every item once on first render", () => {
    renderHarness();

    expect(mocks.statusDrawn).toHaveBeenCalledTimes(3);
  });

  it("leaves every item alone when the page is read again with the same values", async () => {
    const rows = renderHarness(first.resultId);
    mocks.statusDrawn.mockClear();

    await show({
      rows: rows.map((candidate) => ({
        ...candidate,
        review: candidate.review && { ...candidate.review },
      })),
      select: onSelect,
      selectedId: first.resultId,
    });

    expect(mocks.statusDrawn).not.toHaveBeenCalled();
  });

  it("draws only the two items whose selection changed when the selection moves", async () => {
    const rows = renderHarness(first.resultId);
    mocks.statusDrawn.mockClear();

    await show({ rows, select: onSelect, selectedId: second.resultId });

    expect(mocks.statusDrawn).toHaveBeenCalledTimes(2);
    expect(item("Dana Second")).toHaveAttribute("aria-current", "true");
    expect(item("Jane Doe")).not.toHaveAttribute("aria-current");
  });

  it("draws only the candidate whose decision was just confirmed", async () => {
    let settle: (value: unknown) => void = () => undefined;
    mocks.approve.mockReturnValue(new Promise((resolve) => (settle = resolve)));
    renderHarness();
    mocks.statusDrawn.mockClear();

    await confirmFirst();

    expect(item("Jane Doe")).toHaveTextContent("Approved");
    expect(mocks.statusDrawn).toHaveBeenCalledTimes(1);
    await act(async () => {
      settle({ decision, status: "success" });
    });
  });

  it("draws an item again when what it shows changed, and every item when the handler did", async () => {
    const rows = renderHarness();
    mocks.statusDrawn.mockClear();
    const renamed = [first, { ...second, fullName: "Dana Renamed" }, third];

    await show({ rows: renamed, select: onSelect, selectedId: null });
    expect(mocks.statusDrawn).toHaveBeenCalledTimes(1);
    expect(item("Dana Renamed")).toBeInTheDocument();

    mocks.statusDrawn.mockClear();
    await show({ rows: renamed, select: () => undefined, selectedId: null });
    expect(mocks.statusDrawn).toHaveBeenCalledTimes(rows.length);
  });

  it("still selects the candidate that was clicked", () => {
    onSelect.mockClear();
    renderHarness();

    fireEvent.click(item("Dana Second"));

    expect(onSelect).toHaveBeenCalledExactlyOnceWith(second.resultId);
  });
});
