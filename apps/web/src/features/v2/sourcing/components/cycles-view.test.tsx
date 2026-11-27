import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import { sampleSourcingByRole } from "../../sample-data/sourcing";
import { CyclesView } from "./cycles-view";

const copy = englishMessages.V2.Sourcing.cycles;

describe("CyclesView", () => {
  it("lists each cycle with its verdicts, cost and start date", () => {
    renderWithIntl(<CyclesView cycles={sampleSourcingByRole.fe.cycles} />);

    const rows = screen.getAllByRole("row");
    expect(rows).toHaveLength(4);
    const latest = within(rows[1] as HTMLElement);
    expect(latest.getByText("14 strong · 7 maybe · 36 no")).toBeVisible();
    expect(latest.getByText("$41.20")).toBeVisible();
    expect(latest.getByText("Nov 25")).toBeVisible();
    expect(latest.getByText(copy.status.reviewing)).toBeVisible();
    expect(latest.getByText(copy.trigger.threshold)).toBeVisible();
    expect(
      within(rows[3] as HTMLElement).getByText(copy.trigger.switchOn),
    ).toBeVisible();
    expect(
      screen.getByRole("region", { name: copy.title }),
    ).toBeInTheDocument();
  });

  it("explains an empty list", () => {
    renderWithIntl(<CyclesView cycles={[]} />);

    expect(screen.getByText(copy.empty)).toBeVisible();
    expect(screen.queryByRole("table")).toBeNull();
  });
});
