import { screen } from "@testing-library/react";
import {
  createElement,
  type ComponentProps,
  type PropsWithChildren,
} from "react";
import { describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

// The real image only mounts once the browser has loaded it.
vi.mock("@/components/ui/avatar", () => ({
  Avatar: ({ children }: PropsWithChildren) => <div>{children}</div>,
  AvatarFallback: ({ children }: PropsWithChildren) => <span>{children}</span>,
  AvatarImage: (props: ComponentProps<"img">) => createElement("img", props),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("@/features/companies/company-creation-actions", () => ({
  createCompanyAction: vi.fn(),
}));

import { CompaniesScreen } from "./companies-screen";

describe("CompaniesScreen", () => {
  it("links persisted Companies to their existing Company pages", () => {
    renderWithIntl(
      <CompaniesScreen
        state={{
          companies: [
            {
              companyId: "00000000-0000-4000-8000-000000000401",
              logoVersion: null,
              name: "Acme Corporation",
              primaryDomain: "acme.example",
              slug: "acme",
            },
          ],
          status: "ready",
        }}
      />,
    );

    expect(
      screen.getByRole("link", { name: "Acme Corporation" }),
    ).toHaveAttribute("href", "/companies/acme");
    expect(screen.getByText("AC")).toBeVisible();
    expect(screen.getByText("acme.example")).toBeVisible();
    expect(screen.queryByText("Preview data")).not.toBeInTheDocument();
  });

  it("draws an uploaded logo by its version instead of the favicon service icon", () => {
    const { container } = renderWithIntl(
      <CompaniesScreen
        state={{
          companies: [
            {
              companyId: "00000000-0000-4000-8000-000000000401",
              logoVersion: "5",
              name: "Acme Corporation",
              primaryDomain: "acme.example",
              slug: "acme",
            },
          ],
          status: "ready",
        }}
      />,
    );

    expect(container.querySelector("img")).toHaveAttribute(
      "src",
      "/api/companies/00000000-0000-4000-8000-000000000401/logo?v=5",
    );
  });

  it("renders the empty state when no persisted Companies exist", () => {
    renderWithIntl(
      <CompaniesScreen state={{ companies: [], status: "ready" }} />,
    );

    expect(screen.getByText("No companies yet")).toBeVisible();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("renders read failures explicitly instead of as an empty register", () => {
    renderWithIntl(<CompaniesScreen state={{ status: "unavailable" }} />);

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Companies are temporarily unavailable",
    );
    expect(screen.queryByText("No companies yet")).not.toBeInTheDocument();
  });
});
