import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../../messages/en.json";
import {
  roleSummaryOf,
  roleSummaryOfDraft,
  roleSummarySample,
} from "@/features/v2/sample-data/chat/role-summary";
import { v2Href, v2Routes } from "@/features/v2/shell/routes";
import { IntlTestProvider, renderWithIntl } from "@/test/render-with-intl";

import { recordingV2ChatPartActions } from "../recording-actions";
import { RoleSummaryPart } from "./role-summary-part";
import type { RoleSummaryData, RoleSummaryPause } from "./schema";

const copy = englishMessages.V2.Chat.parts.roleSummary;

function renderPart(data: RoleSummaryData) {
  const recording = recordingV2ChatPartActions();

  renderWithIntl(<RoleSummaryPart data={data} actions={recording.actions} />);

  return recording;
}

function tileValue(label: string): string | null {
  const term = screen.getByText(label, { selector: "dt" });

  return term.nextElementSibling?.textContent ?? null;
}

describe("RoleSummaryPart", () => {
  it("shows an active role with sourcing running", () => {
    const { calls } = renderPart(roleSummarySample);

    expect(screen.getByRole("group", { name: copy.label })).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 3, name: "Founding Engineer" }),
    ).toBeInTheDocument();
    expect(screen.getByText(copy.eyebrow)).toBeInTheDocument();
    expect(screen.getByText(copy.status.active)).toBeInTheDocument();
    expect(
      screen.getByText("String · Cycle 3 · reviewing"),
    ).toBeInTheDocument();
    expect(tileValue(copy.counts.awaitingReview)).toBe("4");
    expect(tileValue(copy.counts.contacted)).toBe("33");
    expect(tileValue(copy.counts.replied)).toBe("9");
    expect(tileValue(copy.counts.withClient)).toBe("3");
    expect(screen.getByText("6 of 10")).toBeInTheDocument();
    expect(
      screen.getByRole("progressbar", { name: copy.approvals.label }),
    ).toHaveAttribute("aria-valuenow", "6");
    expect(screen.getByText(copy.sourcing.label)).toBeInTheDocument();
    expect(screen.getByText(copy.sourcing.running)).toBeInTheDocument();
    expect(
      screen.getByText("When 80% of cycle 3 is reviewed"),
    ).toBeInTheDocument();
    expect(calls.sendPrompt).toEqual([]);
  });

  it("shows a paused role with the reason and what to do next", () => {
    renderPart(roleSummaryOf("pe"));

    expect(screen.getByText(copy.status.paused)).toBeInTheDocument();
    expect(
      screen.getByText("String · Cycle 2 · completed"),
    ).toBeInTheDocument();
    expect(tileValue(copy.counts.awaitingReview)).toBe("0");
    expect(tileValue(copy.counts.contacted)).toBe("12");
    expect(tileValue(copy.counts.replied)).toBe("3");
    expect(screen.getByText("1 of 8")).toBeInTheDocument();
    expect(
      screen.getByText("Paused: approvals stayed low for 2 cycles"),
    ).toBeInTheDocument();
    expect(screen.getByText(copy.next.checkBrief)).toBeInTheDocument();
  });

  it("shows an active role whose sourcing paused as active, with the reason", () => {
    renderPart(roleSummaryOf("hod"));

    expect(
      screen.getByRole("heading", { level: 3, name: "Head of Design" }),
    ).toBeInTheDocument();
    expect(screen.getByText(copy.status.active)).toBeInTheDocument();
    expect(screen.queryByText(copy.status.paused)).not.toBeInTheDocument();
    expect(screen.getByText("Lumen · Cycle 2 · completed")).toBeInTheDocument();
    expect(
      screen.getByText(copy.sourcing.paused.targets_exhausted),
    ).toBeInTheDocument();
    expect(screen.getByText(copy.next.addCompanies)).toBeInTheDocument();
  });

  it("shows an active role waiting for its outreach template", () => {
    renderPart(roleSummaryOf("ae"));

    expect(
      screen.getByText("Northwind · Cycle 1 · reviewing"),
    ).toBeInTheDocument();
    expect(screen.getByText("3 of 8")).toBeInTheDocument();
    expect(tileValue(copy.counts.awaitingReview)).toBe("2");
    expect(screen.getByText(copy.next.approveTemplate)).toBeInTheDocument();
  });

  it("shows a draft with no counts or bar, and what it still needs", () => {
    renderPart(roleSummaryOfDraft("draft-growth-marketer"));

    expect(
      screen.getByRole("heading", { level: 3, name: "Growth Marketer" }),
    ).toBeInTheDocument();
    expect(screen.getByText(copy.status.draft)).toBeInTheDocument();
    expect(
      screen.getByText("Northwind · Role Brain building"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    expect(screen.queryByRole("term")).not.toBeInTheDocument();
    expect(screen.getByText(copy.sourcing.notStarted)).toBeInTheDocument();
    expect(
      screen.getByText("Add the salary band and hiring manager"),
    ).toBeInTheDocument();
  });

  it("says what a draft waits for when the job description is missing", () => {
    renderPart({
      ...roleSummaryOfDraft("draft-growth-marketer"),
      setup: "awaitingJobDescription",
      missing: ["jobDescription"],
    });

    expect(
      screen.getByText("Northwind · Waiting for the job description"),
    ).toBeInTheDocument();
    expect(screen.getByText("Add the job description")).toBeInTheDocument();
  });

  const pauses: readonly (readonly [RoleSummaryPause, string])[] = [
    [
      { reason: "queue_full", count: 160, limit: 150 },
      "Paused: 160 results are waiting, over the limit of 150",
    ],
    [
      { reason: "monthly_cap_reached", date: "1 Dec 2026" },
      "Paused: the monthly spending limit was reached, resumes on 1 Dec 2026",
    ],
    [
      { reason: "low_approval", cycles: 1 },
      "Paused: approvals stayed low for 1 cycle",
    ],
    [
      { reason: "low_approval", cycles: 3 },
      "Paused: approvals stayed low for 3 cycles",
    ],
    [
      { reason: "targets_exhausted" },
      "Paused: every company on the list has been searched",
    ],
    [{ reason: "role_inactive" }, "Paused: the role isn't active"],
    [
      { reason: "role_brain_not_approved" },
      "Paused: the Role Brain isn't approved yet",
    ],
  ];

  it.each(pauses)("maps the pause %j to its sentence", (pause, sentence) => {
    renderPart({
      ...roleSummaryOf("pe"),
      sourcing: { state: "paused", pause },
    });

    expect(screen.getByText(sentence)).toBeInTheDocument();
  });

  it("caps the bar at the target and shows the real count beside it", () => {
    renderPart({ ...roleSummaryOf("fe"), approvedThisWeek: 12 });

    expect(screen.getByText("12 of 10")).toBeInTheDocument();
    expect(
      screen.getByRole("progressbar", { name: copy.approvals.label }),
    ).toHaveAttribute("aria-valuenow", "10");
  });

  it("links Open role to the role it summarises", () => {
    const { calls } = renderPart(roleSummarySample);
    const link = screen.getByRole("link", { name: copy.openRole });

    expect(calls.linkTo).toEqual([
      { screen: "clients", company: "string", role: "fe" },
    ]);
    expect(link).toHaveAttribute(
      "href",
      v2Href(v2Routes.clients, { company: "string", role: "fe" }),
    );
    expect(link).toHaveAccessibleDescription("Founding Engineer");
  });

  it("links a draft's Open role to the Draft tab", () => {
    const { calls } = renderPart(roleSummaryOfDraft("draft-growth-marketer"));

    expect(calls.linkTo).toEqual([{ screen: "clients", view: "draft" }]);
    expect(screen.getByRole("link", { name: copy.openRole })).toHaveAttribute(
      "href",
      v2Href(v2Routes.clients, { view: "draft" }),
    );
  });

  it("describes each card's link by its own role when two sit on one page", () => {
    const { actions } = recordingV2ChatPartActions();

    render(
      <IntlTestProvider>
        <RoleSummaryPart data={roleSummaryOf("fe")} actions={actions} />
        <RoleSummaryPart data={roleSummaryOf("pe")} actions={actions} />
      </IntlTestProvider>,
    );

    expect(
      screen.getByRole("link", {
        name: copy.openRole,
        description: "Founding Engineer",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", {
        name: copy.openRole,
        description: "Product Engineer",
      }),
    ).toBeInTheDocument();
  });
});
