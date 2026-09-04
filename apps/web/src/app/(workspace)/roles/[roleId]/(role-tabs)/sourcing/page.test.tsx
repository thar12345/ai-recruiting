import { render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireMember: vi.fn(),
  strategySlot: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/require-member", () => ({
  requireMember: mocks.requireMember,
}));
vi.mock("@/features/roles/components/sourcing-screen", () => ({
  SourcingScreen: () => <div>static sourcing preview</div>,
}));
vi.mock("@/features/roles/strategy/strategy-panel", () => ({
  StrategyPanelSkeleton: () => <div>strategy loading</div>,
}));
vi.mock("@/features/roles/strategy/strategy-slot", () => ({
  StrategySlot: (props: Readonly<{ roleId: string }>) => {
    mocks.strategySlot(props);
    return <div>persisted strategy</div>;
  },
}));
vi.mock("@/features/roles/strategy/sourcing-boundaries", () => ({
  SourcingBoundary: ({
    children,
    kind,
  }: Readonly<{
    children: ReactNode;
    kind: "preview" | "strategy";
  }>) => <section aria-label={`${kind} boundary`}>{children}</section>,
}));

import RoleSourcingPage from "./page";

describe("RoleSourcingPage", () => {
  beforeEach(() => {
    mocks.requireMember.mockReset().mockResolvedValue({});
    mocks.strategySlot.mockReset();
  });

  it("authorizes and passes the awaited Role identity to the Strategy slot", async () => {
    const roleId = "00000000-0000-4000-8000-000000000301";

    render(
      await RoleSourcingPage({
        params: Promise.resolve({ roleId }),
        searchParams: Promise.resolve({}),
      }),
    );

    expect(mocks.requireMember).toHaveBeenCalledOnce();
    expect(mocks.strategySlot).toHaveBeenCalledWith({ roleId });
  });

  it("keeps persisted Strategy and static sourcing preview in separate seams", async () => {
    const view = render(
      await RoleSourcingPage({
        params: Promise.resolve({
          roleId: "00000000-0000-4000-8000-000000000301",
        }),
        searchParams: Promise.resolve({}),
      }),
    );

    const strategy = screen.getByRole("region", { name: "strategy boundary" });
    const preview = screen.getByRole("region", { name: "preview boundary" });
    expect(within(strategy).getByText("persisted strategy")).toBeVisible();
    expect(
      within(strategy).queryByText("static sourcing preview"),
    ).not.toBeInTheDocument();
    expect(within(preview).getByText("static sourcing preview")).toBeVisible();
    expect(
      within(preview).queryByText("persisted strategy"),
    ).not.toBeInTheDocument();
    expect(view.container.firstElementChild).toHaveClass(
      "w-full",
      "max-w-7xl",
      "p-4",
      "md:p-6",
    );
  });
});
