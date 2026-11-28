import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../../messages/en.json";
import { pipelineFunnelSample } from "@/features/v2/sample-data/chat/pipeline-funnel";
import { renderWithIntl } from "@/test/render-with-intl";

import { recordingV2ChatPartActions } from "../recording-actions";
import { PipelineFunnelPart } from "./pipeline-funnel-part";
import type { PipelineFunnelData } from "./schema";

const copy = englishMessages.V2.Chat.parts.pipelineFunnel;

function renderFunnel(data: PipelineFunnelData) {
  const { actions, calls } = recordingV2ChatPartActions();
  renderWithIntl(<PipelineFunnelPart data={data} actions={actions} />);

  return {
    calls,
    rows: within(screen.getByRole("list")).getAllByRole("listitem"),
  };
}

function fillOf(row: HTMLElement): HTMLElement {
  const fill = row.querySelector<HTMLElement>("[aria-hidden='true'] > span");
  if (fill === null) throw new Error("The row has no bar fill.");

  return fill;
}

describe("PipelineFunnelPart", () => {
  it("shows the Founding Engineer funnel with a rate for each later stage", () => {
    const { calls, rows } = renderFunnel(pipelineFunnelSample);

    expect(
      screen.getByRole("heading", {
        level: 3,
        name: "Founding Engineer · String, last 90 days",
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole("list", { name: copy.label })).toBeInTheDocument();
    expect(rows.map((row) => row.textContent)).toEqual([
      "Approved88",
      "Contacted7080% of previous",
      "Replied1927% of previous",
      "Interested1368% of previous",
      "With client323% of previous",
      "Interviewing1Too few for a rate",
    ]);
    expect(calls.sendPrompt).toEqual([]);
    expect(calls.linkTo).toEqual([]);
  });

  it("draws bars that carry no meaning of their own", () => {
    const { rows } = renderFunnel(pipelineFunnelSample);

    expect(fillOf(rows[0]!).style.width).toBe("100%");
    expect(Number.parseFloat(fillOf(rows[1]!).style.width)).toBeCloseTo(
      79.5,
      1,
    );
    expect(
      rows.every((row) => row.querySelector("[aria-hidden='true']") !== null),
    ).toBe(true);
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it("reads every rate as too few for a role that has just started", () => {
    const { rows } = renderFunnel({
      roleId: "pe",
      windowDays: 90,
      stages: [
        { stage: "approved", count: 4 },
        { stage: "contacted", count: 3 },
        { stage: "replied", count: 0 },
        { stage: "interested", count: 0 },
      ],
    });

    expect(rows.map((row) => row.textContent)).toEqual([
      "Approved4",
      `Contacted3${copy.tooFew}`,
      `Replied0${copy.tooFew}`,
      `Interested0${copy.tooFew}`,
    ]);
    expect(fillOf(rows[1]!).style.minWidth).toBe("3px");
    expect(fillOf(rows[2]!).style.minWidth).toBe("");
    expect(fillOf(rows[2]!).style.width).toBe("0%");
  });

  it("caps a later count above the first and survives a first count of zero", () => {
    const capped = renderFunnel({
      roleId: "fe",
      windowDays: 30,
      stages: [
        { stage: "approved", count: 10 },
        { stage: "contacted", count: 14 },
      ],
    });

    expect(fillOf(capped.rows[1]!).style.width).toBe("100%");
    expect(capped.rows[1]).toHaveTextContent("140% of previous");
  });

  it("does not divide by zero when the first count is zero", () => {
    const { rows } = renderFunnel({
      roleId: "fe",
      windowDays: 30,
      stages: [
        { stage: "approved", count: 0 },
        { stage: "contacted", count: 2 },
      ],
    });

    expect(fillOf(rows[0]!).style.width).toBe("0%");
    expect(fillOf(rows[1]!).style.width).toBe("100%");
    expect(rows[1]).toHaveTextContent(copy.tooFew);
  });

  it.each([30, 365] as const)("titles a %i-day window", (windowDays) => {
    renderFunnel({ ...pipelineFunnelSample, windowDays });

    expect(
      screen.getByRole("heading", {
        name: `Founding Engineer · String, last ${windowDays} days`,
      }),
    ).toBeInTheDocument();
  });
});
