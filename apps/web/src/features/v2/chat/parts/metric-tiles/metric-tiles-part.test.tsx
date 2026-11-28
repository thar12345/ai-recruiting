import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../../messages/en.json";
import {
  metricTilesSample,
  metricTilesTooFewSample,
} from "@/features/v2/sample-data/chat/metric-tiles";
import { renderWithIntl } from "@/test/render-with-intl";

import { V2ChatPart } from "../chat-part";
import { recordingV2ChatPartActions } from "../recording-actions";
import { MetricTilesPart } from "./metric-tiles-part";
import type { MetricTilesData } from "./schema";

const copy = englishMessages.V2.Chat.parts.metricTiles;
const unsupported = englishMessages.V2.Chat.message.unsupported;

function tile(label: string): HTMLElement {
  const term = screen.getByText(label, { exact: true });

  if (term.parentElement === null) throw new Error(`No tile for ${label}`);

  return term.parentElement;
}

function renderPart(data: MetricTilesData) {
  const { actions, calls } = recordingV2ChatPartActions();
  renderWithIntl(<MetricTilesPart data={data} actions={actions} />);

  return calls;
}

describe("MetricTilesPart", () => {
  it("shows every rate, the cost and the decision time with enough people", () => {
    renderPart(metricTilesSample);

    const approval = tile(copy.approval.label);
    expect(within(approval).getByText("54%")).toBeInTheDocument();
    expect(within(approval).getByText("88 of 164 decided")).toBeInTheDocument();

    const reply = tile(copy.reply.label);
    expect(within(reply).getByText("27%")).toBeInTheDocument();
    expect(within(reply).getByText("19 of 70 contacted")).toBeInTheDocument();

    const cost = tile(copy.cost.label);
    expect(within(cost).getByText("$8.90")).toBeInTheDocument();
    expect(within(cost).getByText("$800.59 spent")).toBeInTheDocument();

    const time = tile(copy.decisionTime.label);
    expect(within(time).getByText("41s")).toBeInTheDocument();
    expect(within(time).getByText("median · p90 2m 10s")).toBeInTheDocument();
  });

  it("names the group with a heading for the role and window", () => {
    renderPart(metricTilesSample);

    expect(
      screen.getByRole("heading", {
        level: 3,
        name: "Role health for Founding Engineer · String, last 90 days",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("region", {
        name: "Role health for Founding Engineer · String, last 90 days",
      }),
    ).toBeInTheDocument();
  });

  it("shows the counts, no percentage and no cost or time under the minimum", () => {
    const { container } = renderWithIntl(
      <MetricTilesPart
        data={metricTilesTooFewSample}
        actions={recordingV2ChatPartActions().actions}
      />,
    );

    const approval = tile(copy.approval.label);
    expect(within(approval).getByText("2 of 8")).toBeInTheDocument();
    expect(
      within(approval).getByText("rates show from 10 decided"),
    ).toBeInTheDocument();

    const reply = tile(copy.reply.label);
    expect(within(reply).getByText("0 of 2")).toBeInTheDocument();
    expect(
      within(reply).getByText("rates show from 10 contacted"),
    ).toBeInTheDocument();

    expect(container).not.toHaveTextContent("%");
    expect(screen.queryByText(copy.cost.label)).not.toBeInTheDocument();
    expect(screen.queryByText(copy.decisionTime.label)).not.toBeInTheDocument();
  });

  it("shows a rate for one base and the counts for the other", () => {
    renderPart({
      ...metricTilesSample,
      approval: { approved: 4, decided: 15 },
      reply: { replied: 0, contacted: 3 },
    });

    expect(
      within(tile(copy.approval.label)).getByText("27%"),
    ).toBeInTheDocument();
    expect(
      within(tile(copy.reply.label)).getByText("0 of 3"),
    ).toBeInTheDocument();
  });

  it("holds back the cost tile under 10 approvals and the time tile under 10 decided", () => {
    renderPart({
      ...metricTilesSample,
      approval: { approved: 4, decided: 9 },
      cost: { spentCents: 3_000, approvals: 9 },
    });

    expect(screen.queryByText(copy.cost.label)).not.toBeInTheDocument();
    expect(screen.queryByText(copy.decisionTime.label)).not.toBeInTheDocument();
  });

  it("makes no action call", () => {
    const calls = renderPart(metricTilesSample);

    expect(calls).toEqual({
      sendPrompt: [],
      openConfirmation: [],
      confirm: [],
      cancel: [],
      linkTo: [],
      showToast: [],
    });
  });

  it.each([
    ["more approved than decided", { approval: { approved: 9, decided: 8 } }],
    ["more replied than contacted", { reply: { replied: 5, contacted: 4 } }],
    [
      "a p90 faster than the median",
      { decisionTime: { medianSeconds: 60, p90Seconds: 30 } },
    ],
    ["an unknown window", { windowDays: 60 }],
  ])("shows the unsupported card for %s, never the payload", (_name, patch) => {
    const { actions } = recordingV2ChatPartActions();
    const { container } = renderWithIntl(
      <V2ChatPart
        part={{
          kind: "metric-tiles",
          data: { ...metricTilesSample, ...patch },
        }}
        actions={actions}
      />,
    );

    expect(
      screen.getByRole("heading", { name: unsupported.title }),
    ).toBeInTheDocument();
    expect(screen.queryByText(copy.approval.label)).not.toBeInTheDocument();
    expect(container).not.toHaveTextContent("164");
  });
});
