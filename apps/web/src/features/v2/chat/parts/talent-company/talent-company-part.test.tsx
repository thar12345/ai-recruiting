import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../../messages/en.json";
import { talentCompanySamples } from "@/features/v2/sample-data/chat/talent-company";
import { renderWithIntl } from "@/test/render-with-intl";

import { V2ChatPart } from "../chat-part";
import { recordingV2ChatPartActions } from "../recording-actions";
import type { TalentCompanyData } from "./schema";
import { TalentCompanyPart } from "./talent-company-part";

const copy = englishMessages.V2.Chat.parts.talentCompany;
const { brightforge, otterly, quillpay, tessellate } = talentCompanySamples;

function renderPart(data: TalentCompanyData) {
  const { actions, calls } = recordingV2ChatPartActions();
  renderWithIntl(<TalentCompanyPart data={data} actions={actions} />);

  return calls;
}

function fact(name: string) {
  const term = screen.getByText(name, { selector: "dt" });

  return term.nextElementSibling?.textContent;
}

describe("TalentCompanyPart", () => {
  it("shows a tracked company with its openness, facts and live signals", () => {
    renderPart(quillpay);

    expect(
      screen.getByRole("heading", { level: 3, name: "Quillpay" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Openness 60")).toBeInTheDocument();
    expect(
      screen.getByText("Fintech · quillpay.example · checked today"),
    ).toBeInTheDocument();
    expect(fact(copy.facts.headcount)).toBe("420");
    expect(fact(copy.facts.change)).toBe("-14%");
    expect(fact(copy.facts.lastRound)).toBe("Series C · Feb 2024");
    expect(fact(copy.facts.raised)).toBe("$140M");

    const list = screen.getByRole("list");
    const items = within(list).getAllByRole("listitem");

    expect(items).toHaveLength(2);
    expect(within(items[0]!).getByText("Layoffs · high")).toBeInTheDocument();
    expect(
      within(items[0]!).getByText("Around 12% of staff, engineering included"),
    ).toBeInTheDocument();
    expect(
      within(items[1]!).getByText(
        "Rule over headcount, Oct 12 · fades while true",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 4, name: copy.signals.heading }),
    ).toBeInTheDocument();
  });

  it("leaves out a signal that has faded", () => {
    renderPart(tessellate);

    expect(screen.getByText("Leadership exits · medium")).toBeInTheDocument();
    expect(screen.queryByText("Hiring freeze · low")).not.toBeInTheDocument();
    expect(
      screen.queryByText("Hiring paused across product"),
    ).not.toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
  });

  it("says so when a tracked company has no live signals", () => {
    renderPart(brightforge);

    expect(screen.getByText("Openness 0")).toBeInTheDocument();
    expect(screen.getByText(copy.signals.none)).toBeInTheDocument();
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
  });

  it("shows a dormant company as dormant, with no openness and no signals", () => {
    renderPart(otterly);

    expect(screen.getByText(copy.dormant)).toBeInTheDocument();
    expect(screen.queryByText(/^Openness/u)).not.toBeInTheDocument();
    expect(
      screen.getByText("Developer tools · otterly.example · checked Nov 26"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Dormant since Nov 27. No new data for 90 days, so it isn't checked daily and has no live signals.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 4 })).not.toBeInTheDocument();
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
    expect(fact(copy.facts.change)).toBe("0%");
  });

  it("says a fact is not known when the company has no round or raise on record", () => {
    renderPart({ ...quillpay, lastRound: null, raisedUsd: null });

    expect(fact(copy.facts.lastRound)).toBe(copy.facts.unknown);
    expect(fact(copy.facts.raised)).toBe(copy.facts.unknown);
  });

  it("gives screen readers the twelve months of headcount as a table", () => {
    renderPart(quillpay);

    const table = screen.getByRole("table", {
      name: copy.chart.tableCaption,
    });

    expect(within(table).getAllByRole("row")).toHaveLength(13);
    expect(
      screen.getByText(copy.chart.title, { selector: "figcaption" }),
    ).toBeInTheDocument();
  });

  it("has no controls and calls no action", () => {
    const calls = renderPart(quillpay);

    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(calls).toEqual({
      sendPrompt: [],
      openConfirmation: [],
      confirm: [],
      cancel: [],
      linkTo: [],
      showToast: [],
    });
  });

  it("shows the unsupported card, never the payload, for an invalid company", () => {
    const { actions } = recordingV2ChatPartActions();
    const { container } = renderWithIntl(
      <V2ChatPart
        part={{
          kind: "talent-company",
          data: { ...quillpay, status: "archived" },
        }}
        actions={actions}
      />,
    );

    expect(container.querySelector('[data-part-kind="unsupported"]')).not.toBe(
      null,
    );
    expect(container.textContent).not.toContain("Quillpay");
  });
});
