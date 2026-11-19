import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../messages/en.json";
import type { AutonomousSourcingCompaniesView } from "@/features/autonomous-sourcing/autonomous-sourcing-role-state";
import { renderWithIntl } from "@/test/render-with-intl";

import { AutonomousSourcingCompanyList } from "./autonomous-sourcing-company-list";

const copy = englishMessages.Product.AutonomousSourcing.role.companies;
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const none: AutonomousSourcingCompaniesView = Object.freeze({
  identified: Object.freeze([]),
  pending: Object.freeze([]),
  truncated: false,
  unidentified: Object.freeze([]),
});
const full: AutonomousSourcingCompaniesView = Object.freeze({
  identified: Object.freeze([
    {
      domain: "stripe.com",
      name: "Stripe",
      sourceText: "Stripe, payments",
      targetCompanyId: id(1),
    },
    {
      domain: null,
      name: "Adyen",
      sourceText: "Adyen",
      targetCompanyId: id(2),
    },
  ]),
  pending: Object.freeze([{ sourceText: "Next Co", targetCompanyId: id(5) }]),
  truncated: false,
  unidentified: Object.freeze([
    {
      reason: "no_match" as const,
      sourceText: "Quill Data",
      targetCompanyId: id(3),
    },
    {
      reason: "query_refused" as const,
      sourceText: "Acme, under 35",
      targetCompanyId: id(4),
    },
  ]),
});

describe("AutonomousSourcingCompanyList", () => {
  it("explains an empty list and how to fill it", () => {
    renderWithIntl(<AutonomousSourcingCompanyList companies={none} />);

    expect(screen.getByText(copy.empty.title)).toBeVisible();
    expect(screen.getByText(copy.empty.description)).toBeVisible();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("lists identified companies with their website and the Role Brain text", () => {
    renderWithIntl(<AutonomousSourcingCompanyList companies={full} />);

    const section = screen.getByRole("region", {
      name: `${copy.identified} (2)`,
    });
    const table = within(section).getByRole("table");
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((header) => header.textContent),
    ).toEqual([copy.companyColumn, copy.websiteColumn, copy.textColumn]);
    const rows = within(table).getAllByRole("row").slice(1);
    expect(
      rows.map((row) =>
        within(row)
          .getAllByRole("cell")
          .map((cell) => cell.textContent),
      ),
    ).toEqual([
      ["Stripe", "stripe.com", "Stripe, payments"],
      ["Adyen", copy.noWebsite, "Adyen"],
    ]);
  });

  it("lists companies the provider did not identify with the reason, and says they are never searched", () => {
    renderWithIntl(<AutonomousSourcingCompanyList companies={full} />);

    const section = screen.getByRole("region", {
      name: `${copy.notIdentified} (2)`,
    });
    expect(within(section).getByText(copy.notIdentifiedHint)).toBeVisible();
    const rows = within(section).getAllByRole("row").slice(1);
    expect(
      rows.map((row) =>
        within(row)
          .getAllByRole("cell")
          .map((cell) => cell.textContent),
      ),
    ).toEqual([
      ["Quill Data", copy.reasons.no_match],
      ["Acme, under 35", copy.reasons.query_refused],
    ]);
  });

  it("lists companies still waiting for their lookup", () => {
    renderWithIntl(<AutonomousSourcingCompanyList companies={full} />);

    const section = screen.getByRole("region", {
      name: `${copy.pending} (1)`,
    });
    expect(within(section).getByText("Next Co")).toBeVisible();
    expect(within(section).getByText(copy.pendingHint)).toBeVisible();
  });

  it.each(Object.keys(copy.reasons) as (keyof typeof copy.reasons)[])(
    "words the reason %s",
    (reason) => {
      renderWithIntl(
        <AutonomousSourcingCompanyList
          companies={{
            ...none,
            unidentified: [
              {
                reason: reason === "unknown" ? null : reason,
                sourceText: "Quill Data",
                targetCompanyId: id(3),
              },
            ],
          }}
        />,
      );

      expect(screen.getByText(copy.reasons[reason])).toBeVisible();
    },
  );

  it("omits groups with no company and says when the list was cut", () => {
    renderWithIntl(
      <AutonomousSourcingCompanyList
        companies={{ ...none, pending: full.pending, truncated: true }}
      />,
    );

    expect(
      screen.queryByRole("region", { name: new RegExp(copy.identified, "u") }),
    ).toBeNull();
    expect(
      screen.queryByRole("region", {
        name: new RegExp(copy.notIdentified, "u"),
      }),
    ).toBeNull();
    expect(screen.getByText(copy.truncated)).toBeVisible();
  });

  it("is read-only: no control to change a company", () => {
    renderWithIntl(<AutonomousSourcingCompanyList companies={full} />);

    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});
