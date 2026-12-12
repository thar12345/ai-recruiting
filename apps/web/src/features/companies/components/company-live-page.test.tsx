import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

vi.mock("@/features/companies/company-logo-actions", () => ({
  uploadCompanyLogoAction: vi.fn(),
}));

import { CompanyLivePage } from "./company-live-page";

describe("CompanyLivePage", () => {
  it("renders persisted identity and opaque independently supplied slots", () => {
    renderWithIntl(
      <CompanyLivePage
        identity={{
          companyId: "00000000-0000-4000-8000-000000000301",
          logoVersion: null,
          name: "Acme Systems",
          primaryDomain: "acme.example",
          slug: "acme-systems",
          status: "active",
        }}
        brain={<section aria-label="brain-slot" />}
        clientStage={<section aria-label="client-stage-slot" />}
        roles={<section aria-label="roles-slot" />}
        dataUse={<section aria-label="data-use-slot" />}
        operations={<section aria-label="operations-slot" />}
      />,
    );

    expect(
      screen.getByRole("heading", { name: "Acme SystemsActive" }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Upload a logo for Acme Systems" }),
    ).toBeVisible();
    expect(screen.getByText("AS")).toBeVisible();
    expect(screen.getByLabelText("brain-slot")).toBeInTheDocument();
    expect(screen.getByLabelText("client-stage-slot")).toBeInTheDocument();
    expect(screen.getByLabelText("roles-slot")).toBeInTheDocument();
    expect(screen.getByLabelText("data-use-slot")).toBeInTheDocument();
    expect(screen.getByLabelText("operations-slot")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Edit" }),
    ).not.toBeInTheDocument();
  });
});
