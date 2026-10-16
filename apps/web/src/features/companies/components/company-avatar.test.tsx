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
  companyAvatarSrc,
  companyInitials,
  companyLogoUrl,
} from "./company-avatar";

const companyId = "00000000-0000-4000-8000-000000000301";

describe("CompanyAvatar", () => {
  it("renders the Company's own favicon when its primary domain is present", () => {
    const { container } = render(
      <CompanyAvatar
        companyId={companyId}
        logoVersion={null}
        name="Acme Corporation"
        primaryDomain="Acme.Example"
      />,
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

  it("prefers an uploaded logo, versioned in its URL, over the favicon", () => {
    const { container } = render(
      <CompanyAvatar
        companyId={companyId}
        logoVersion="3"
        name="Acme Corporation"
        primaryDomain="acme.example"
      />,
    );

    expect(container.querySelector("img")).toHaveAttribute(
      "src",
      `/api/companies/${companyId}/logo?v=3`,
    );
    expect(companyAvatarSrc(companyId, "0", null)).toBe(
      `/api/companies/${companyId}/logo?v=0`,
    );
    expect(screen.getByText("AC")).toBeInTheDocument();
  });

  it("keeps deterministic initials when no logo or safe domain is available", () => {
    const { container } = render(
      <CompanyAvatar
        companyId={companyId}
        logoVersion={null}
        name="Ångström"
        primaryDomain={null}
      />,
    );

    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText("Å")).toBeVisible();
    expect(companyInitials("  North Star Labs ")).toBe("NS");
    expect(companyLogoUrl("https://unsafe.example/path")).toBeNull();
  });
});
