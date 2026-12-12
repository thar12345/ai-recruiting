import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import {
  V2Table,
  V2TableBody,
  V2TableCard,
  V2TableCell,
  V2TableHead,
  V2TableHeader,
  V2TableRow,
} from "./v2-table-card";

function renderCard(count: number, query?: string) {
  return renderWithIntl(
    <V2TableCard
      title="Companies"
      count={count}
      {...(query === undefined ? {} : { query })}
    >
      <V2Table>
        <V2TableHeader>
          <tr>
            <V2TableHead>Name</V2TableHead>
          </tr>
        </V2TableHeader>
        <V2TableBody>
          <V2TableRow>
            <V2TableCell>Quillpay</V2TableCell>
          </V2TableRow>
          <V2TableRow>
            <V2TableCell>Corvid Labs</V2TableCell>
          </V2TableRow>
        </V2TableBody>
      </V2Table>
    </V2TableCard>,
  );
}

describe("V2TableCard", () => {
  it("shows the title, the row count and the query line", () => {
    renderCard(2, "SELECT * FROM market_companies;");

    expect(
      screen.getByRole("heading", { level: 2, name: "Companies" }),
    ).toBeVisible();
    expect(screen.getByText("2 rows")).toBeVisible();
    expect(screen.getByText("SELECT * FROM market_companies;")).toBeVisible();
  });

  it("uses the singular for one row and omits a missing query", () => {
    const view = renderCard(1);

    expect(screen.getByText("1 row")).toBeVisible();
    expect(view.container.querySelector("code")).toBeNull();
  });

  it("puts the grid in a labelled, focusable scroll region", () => {
    renderCard(2);
    const region = screen.getByRole("region", { name: "Companies" });

    expect(region).toHaveAttribute("tabindex", "0");
    const table = within(region).getByRole("table");
    expect(within(table).getAllByRole("row")).toHaveLength(3);
    expect(
      within(table).getByRole("columnheader", { name: "Name" }),
    ).toHaveAttribute("scope", "col");
  });
});
