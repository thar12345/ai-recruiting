import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import { CompanyLivePage } from "./company-live-page";

describe("CompanyLivePage", () => {
  it("renders persisted identity and opaque independently supplied slots", () => {
    renderWithIntl(
      <CompanyLivePage
        identity={{
          companyId: "00000000-0000-4000-8000-000000000301",
          name: "Acme Systems",
          primaryDomain: "acme.example",
          slug: "acme-systems",
          status: "active",
        }}
        brain={<section aria-label="brain-slot" />}
        roles={<section aria-label="roles-slot" />}
        dataUse={<section aria-label="data-use-slot" />}
        operations={<section aria-label="operations-slot" />}
      />,
    );

    expect(
      screen.getByRole("heading", { name: /Acme SystemsActive/u }),
    ).toBeVisible();
    expect(screen.getByText("AS")).toBeVisible();
    expect(screen.getByLabelText("brain-slot")).toBeInTheDocument();
    expect(screen.getByLabelText("roles-slot")).toBeInTheDocument();
    expect(screen.getByLabelText("data-use-slot")).toBeInTheDocument();
    expect(screen.getByLabelText("operations-slot")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Edit" }),
    ).not.toBeInTheDocument();
  });
});
