import { render, screen } from "@testing-library/react";
import {
  createElement,
  type ComponentProps,
  type PropsWithChildren,
} from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/components/ui/avatar", () => ({
  Avatar: ({ children }: PropsWithChildren) => <div>{children}</div>,
  AvatarFallback: ({ children }: PropsWithChildren) => <span>{children}</span>,
  AvatarImage: (props: ComponentProps<"img">) => createElement("img", props),
}));

import {
  CompanyAvatar,
  companyInitials,
  companyLogoUrl,
} from "./company-avatar";

describe("CompanyAvatar", () => {
  it("renders the Company's own favicon when its primary domain is present", () => {
    const { container } = render(
      <CompanyAvatar name="Acme Corporation" primaryDomain="Acme.Example" />,
    );

    expect(companyLogoUrl("Acme.Example")).toBe(
      "https://acme.example/favicon.ico",
    );
    expect(container.querySelector("img")).toHaveAttribute(
      "src",
      "https://acme.example/favicon.ico",
    );
    expect(screen.getByText("AC")).toBeInTheDocument();
  });

  it("keeps deterministic initials when no safe domain is available", () => {
    const { container } = render(
      <CompanyAvatar name="Ångström" primaryDomain={null} />,
    );

    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText("Å")).toBeVisible();
    expect(companyInitials("  North Star Labs ")).toBe("NS");
    expect(companyLogoUrl("https://unsafe.example/path")).toBeNull();
  });
});
