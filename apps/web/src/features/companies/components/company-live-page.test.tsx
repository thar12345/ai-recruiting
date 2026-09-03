import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import { CompanyLivePage, companyInitials } from "./company-live-page";

describe("CompanyLivePage", () => {
  it("renders persisted identity and opaque independently supplied slots", () => {
    renderWithIntl(
      <CompanyLivePage
        identity={{
          companyId: "00000000-0000-4000-8000-000000000301",
          name: "Acme Systems",
          slug: "acme-systems",
          status: "active",
        }}
        brain={<section aria-label="brain-slot" />}
        roles={<section aria-label="roles-slot" />}
        operations={<section aria-label="operations-slot" />}
      />,
    );

    expect(
      screen.getByRole("heading", { name: /Acme SystemsActive/u }),
    ).toBeVisible();
    expect(screen.getByText("AS")).toBeVisible();
    expect(screen.getByLabelText("brain-slot")).toBeInTheDocument();
    expect(screen.getByLabelText("roles-slot")).toBeInTheDocument();
    expect(screen.getByLabelText("operations-slot")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Edit" }),
    ).not.toBeInTheDocument();
  });

  it("derives deterministic initials without fixture identity", () => {
    expect(companyInitials("  North Star Labs ")).toBe("NS");
    expect(companyInitials("Ångström")).toBe("Å");
  });
});
