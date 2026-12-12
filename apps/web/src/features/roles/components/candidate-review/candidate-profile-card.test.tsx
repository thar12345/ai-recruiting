import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";
import {
  CandidateEducation,
  CandidateExperience,
} from "./candidate-profile-card";
import { riverProfile } from "./results-test-fixtures";

function sections(profile = riverProfile) {
  return renderWithIntl(
    <>
      <CandidateExperience asOfUtc="2026-01-15" profile={profile} />
      <CandidateEducation profile={profile} />
    </>,
  );
}

describe("CandidateExperience", () => {
  it("groups the stints by employer and gives each a dated range", () => {
    sections();
    const experience = screen
      .getByRole("heading", { level: 4, name: "Recent experience" })
      .closest("section")!;
    const employers = within(experience)
      .getAllByText(/^(Rippling|Ping Identity)$/u)
      .filter((element) => element.classList.contains("font-medium"))
      .map((element) => element.textContent);
    expect(employers).toEqual(["Rippling", "Ping Identity"]);
    for (const range of [
      "Oct 2025 → Now (4 mos)",
      "Jul 2024 → Oct 2025 (1 yr 4 mos)",
      "Apr 2022 → Nov 2023 (1 yr 8 mos)",
      "Sep 2021 → Apr 2022 (8 mos)",
      "Jun 2021 → Sep 2021 (4 mos)",
    ]) {
      expect(within(experience).getByText(range)).toBeInTheDocument();
    }
  });

  it("keeps the compact sizes unless the host asks for reading size", () => {
    renderWithIntl(
      <CandidateExperience asOfUtc="2026-01-15" profile={riverProfile} />,
    );
    const heading = screen.getByRole("heading", {
      level: 4,
      name: "Recent experience",
    });
    expect(heading).toHaveClass("type-section-title");
    expect(heading).not.toHaveClass("type-reading");
    expect(heading.closest("section")).not.toHaveClass("type-reading");
    const range = screen.getByText("Oct 2025 → Now (4 mos)");
    expect(range).toHaveClass("type-caption");
    expect(range).not.toHaveClass("type-body");
  });

  it("reads at the reading size when the host asks for it", () => {
    renderWithIntl(
      <CandidateExperience
        asOfUtc="2026-01-15"
        profile={riverProfile}
        typography="reading"
      />,
    );
    const heading = screen.getByRole("heading", {
      level: 4,
      name: "Recent experience",
    });
    expect(heading).toHaveClass("type-reading", "font-semibold");
    expect(heading).not.toHaveClass("type-section-title");
    expect(heading.closest("section")).toHaveClass("type-reading");
    const range = screen.getByText("Oct 2025 → Now (4 mos)");
    expect(range).toHaveClass("type-body");
    expect(range).not.toHaveClass("type-caption");
  });

  it("draws an employer's favicon service icon from its domain and keeps the initials beneath it", () => {
    sections();
    const experience = screen
      .getByRole("heading", { level: 4, name: "Recent experience" })
      .closest("section")!;
    const logos = experience.querySelectorAll("img");
    expect(logos).toHaveLength(1);
    expect(logos[0]).toHaveAttribute(
      "src",
      "https://www.google.com/s2/favicons?domain=rippling.example&sz=64",
    );
    expect(logos[0]).toHaveAttribute("alt", "");
    expect(logos[0]).toHaveAttribute("referrerpolicy", "no-referrer");
    expect(logos[0]!.closest("[aria-hidden='true']")).not.toBeNull();
    expect(within(experience).getByText("R")).toBeInTheDocument();
    expect(within(experience).getByText("PI")).toBeInTheDocument();
  });

  it("draws no image for an employer with no known domain", () => {
    const withoutDomains = {
      ...riverProfile,
      currentEmployment: riverProfile.currentEmployment.map((position) => ({
        ...position,
        employerDomain: null,
      })),
      pastEmployment: riverProfile.pastEmployment.map((position) => ({
        ...position,
        employerDomain: null,
      })),
    };
    const { container } = sections(withoutDomains);
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText("R")).toBeInTheDocument();
    expect(screen.getByText("PI")).toBeInTheDocument();
  });

  it("says when no work history was saved", () => {
    sections({
      ...riverProfile,
      currentEmployment: [],
      pastEmployment: [],
    });
    expect(screen.getByText("No work history saved")).toBeInTheDocument();
  });
});

describe("CandidateEducation", () => {
  it("shows each school with its dates, degree and location", () => {
    sections();
    const education = screen
      .getByRole("heading", { level: 4, name: "Education" })
      .closest("section")!;
    expect(within(education).getByText("Baruch College")).toBeInTheDocument();
    expect(within(education).getByText("2017 → 2021")).toBeInTheDocument();
    expect(
      within(education).getByText("Bachelor of Arts - BA"),
    ).toBeInTheDocument();
    expect(within(education).getByText("New York")).toBeInTheDocument();
  });

  it("says an older snapshot's details were not saved", () => {
    sections({
      ...riverProfile,
      currentEmployment: [],
      pastEmployment: [],
      richerDetailsSaved: false,
      schools: [],
    });
    expect(
      screen.getByText(
        "Degree, location, and school description details were not saved in this older profile.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("No education saved")).toBeInTheDocument();
    expect(screen.getByText("No work history saved")).toBeInTheDocument();
  });

  it("renders the description as text and notes shortened source text", () => {
    const description = "Robotics lab\n<a href='https://x.example'>Society</a>";
    sections({
      ...riverProfile,
      schools: [
        {
          ...riverProfile.schools[0]!,
          description,
          descriptionTruncated: true,
        },
      ],
    });
    const rendered = screen.getByText(
      (_content, element) =>
        element?.tagName === "P" && element.textContent === description,
    );
    expect(rendered).toHaveClass("whitespace-pre-wrap");
    expect(screen.queryByRole("link", { name: "Society" })).toBeNull();
    expect(
      screen.getByText("Saved source text was shortened by Provena."),
    ).toBeVisible();
  });

  it("names omitted and unreadable entries", () => {
    sections({
      ...riverProfile,
      collectionEvidence: {
        ...riverProfile.collectionEvidence,
        pastEmployment: {
          invalidWithinLimitCount: 1,
          omittedByLimitCount: 2,
          receivedCount: 7,
        },
      },
    });
    expect(
      screen.getByText(
        "2 additional returned entries were omitted by the saved-profile limit.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "1 returned entry was incomplete or unreadable and could not be saved.",
      ),
    ).toBeInTheDocument();
  });
});
