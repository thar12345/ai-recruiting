import { screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => import("@/test/next-link-stub"));

import {
  chatFixtureIds as ids,
  candidateProfileBareFixture,
  candidateProfileFixture,
  okCall,
} from "@/features/chat/chat-fixtures";
import { toToolCallView } from "@/features/chat/tool-result-view-model";
import { renderWithIntl } from "@/test/render-with-intl";

import { CandidateProfileCard } from "./candidate-profile-card";

function modelOf(
  data: Parameters<typeof okCall<"candidate_profile">>[1],
  suppressedPersonIds?: readonly string[],
) {
  const { view } = toToolCallView(
    okCall(
      "candidate_profile",
      data,
      suppressedPersonIds === undefined
        ? undefined
        : { checkedPersonIds: [data.personId], suppressedPersonIds },
    ),
  );
  if (view.state !== "ready" || !("fullName" in view.model)) {
    throw new Error("expected a ready profile");
  }
  return view.model;
}

describe("CandidateProfileCard", () => {
  it("shows who the candidate is and how long they have worked", () => {
    renderWithIntl(
      <CandidateProfileCard model={modelOf(candidateProfileFixture)} />,
    );

    expect(screen.getByText("Ada Synthetic")).toBeVisible();
    expect(screen.getByText("Near miss")).toBeVisible();
    expect(screen.getByText("Builds ledgers")).toBeVisible();
    expect(
      screen.getByText("Staff Engineer at Northwind Synthetic"),
    ).toBeVisible();
    expect(screen.getByText("London")).toBeVisible();
    expect(screen.getByText("11 years of experience")).toBeVisible();
    expect(screen.getByText("19 months in the current role")).toBeVisible();
  });

  it("names each requirement's verdict in words, with the judge's reason where there is one", () => {
    renderWithIntl(
      <CandidateProfileCard model={modelOf(candidateProfileFixture)} />,
    );

    const rows = within(
      screen.getByRole("list", { name: "Requirements" }),
    ).getAllByRole("listitem");
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent("Held the role for two years");
    expect(within(rows[0]!).getByText("Met")).toBeVisible();
    expect(within(rows[1]!).getByText("Short")).toBeVisible();
    expect(
      within(rows[1]!).getByText(
        "Built the ledger but not a payments product.",
      ),
    ).toBeVisible();
    expect(rows[2]).toHaveTextContent("Early career builder");
    expect(within(rows[2]!).getByText("Not confirmed")).toBeVisible();
  });

  it("opens the Sourcing tab on the pack's thread", () => {
    renderWithIntl(
      <CandidateProfileCard model={modelOf(candidateProfileFixture)} />,
    );

    expect(
      screen.getByRole("link", { name: "Open in Sourcing" }),
    ).toHaveAttribute(
      "href",
      `/roles/${ids.roleA1}/sourcing?thread=${ids.threadA1}`,
    );
  });

  it("labels a suppressed candidate and offers no contact action", () => {
    renderWithIntl(
      <CandidateProfileCard
        model={modelOf(candidateProfileFixture, [ids.person(8)])}
      />,
    );

    expect(screen.getByText("Suppressed")).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("draws no label when the person was checked and is not suppressed, or nobody checked", () => {
    const checked = renderWithIntl(
      <CandidateProfileCard
        model={modelOf(candidateProfileFixture, [ids.person(1)])}
      />,
    );
    expect(screen.queryByText("Suppressed")).toBeNull();
    checked.unmount();

    renderWithIntl(
      <CandidateProfileCard model={modelOf(candidateProfileFixture)} />,
    );
    expect(screen.queryByText("Suppressed")).toBeNull();
  });

  it("leaves out the lines it has nothing for", () => {
    renderWithIntl(
      <CandidateProfileCard model={modelOf(candidateProfileBareFixture)} />,
    );

    expect(screen.getByText("Ada Synthetic")).toBeVisible();
    expect(screen.queryByText(/years? of experience/u)).toBeNull();
    expect(screen.queryByText(/in the current role/u)).toBeNull();
    expect(screen.getByText("This search has no requirements.")).toBeVisible();
  });
});
