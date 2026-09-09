import { render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  agentSlot: vi.fn(),
  requireMember: vi.fn(),
  resultsSlot: vi.fn(),
  runSlot: vi.fn(),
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
vi.mock("@/features/roles/sourcing-run/sourcing-run-panel", () => ({
  SourcingRunPanelSkeleton: () => <div>sourcing run loading</div>,
}));
vi.mock("@/features/roles/sourcing-run/sourcing-run-slot", () => ({
  SourcingRunSlot: (props: Readonly<{ roleId: string }>) => {
    mocks.runSlot(props);
    return <div>persisted sourcing run</div>;
  },
}));
vi.mock("@/features/roles/sourcing-results/sourcing-results-panel", () => ({
  SourcingResultsPanelSkeleton: () => <div>sourcing results loading</div>,
}));
vi.mock("@/features/roles/sourcing-results/sourcing-results-slot", () => ({
  SourcingResultsSlot: (props: Readonly<{ roleId: string }>) => {
    mocks.resultsSlot(props);
    return <div>persisted sourcing results</div>;
  },
}));
vi.mock("@/features/roles/strategy/strategy-agent-panel", () => ({
  StrategyAgentPanelSkeleton: () => <div>agent loading</div>,
}));
vi.mock("@/features/roles/strategy/strategy-agent-slot", () => ({
  StrategyAgentSlot: (props: Readonly<{ roleId: string }>) => {
    mocks.agentSlot(props);
    return <div>persisted strategy conversation</div>;
  },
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
    kind: "agent" | "preview" | "run" | "strategy" | "surface";
  }>) => <section aria-label={`${kind} boundary`}>{children}</section>,
}));

import RoleSourcingPage from "./page";

describe("RoleSourcingPage", () => {
  beforeEach(() => {
    mocks.requireMember.mockReset().mockResolvedValue({});
    mocks.runSlot.mockReset();
    mocks.resultsSlot.mockReset();
    mocks.agentSlot.mockReset();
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
    expect(mocks.agentSlot).toHaveBeenCalledWith({ roleId });
    expect(mocks.runSlot).toHaveBeenCalledWith({ roleId });
    expect(mocks.resultsSlot).toHaveBeenCalledWith({ roleId });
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
    const agent = screen.getByRole("region", { name: "agent boundary" });
    const preview = screen.getByRole("region", { name: "preview boundary" });
    const run = screen.getByRole("region", { name: "run boundary" });
    const surface = screen.getByRole("region", { name: "surface boundary" });
    expect(within(strategy).getByText("persisted strategy")).toBeVisible();
    expect(
      within(strategy).queryByText("static sourcing preview"),
    ).not.toBeInTheDocument();
    expect(
      within(strategy).queryByText("persisted strategy conversation"),
    ).not.toBeInTheDocument();
    expect(
      within(agent).getByText("persisted strategy conversation"),
    ).toBeVisible();
    expect(
      within(agent).queryByText("persisted strategy"),
    ).not.toBeInTheDocument();
    expect(
      within(agent).queryByText("static sourcing preview"),
    ).not.toBeInTheDocument();
    expect(within(preview).getByText("static sourcing preview")).toBeVisible();
    expect(within(run).getByText("persisted sourcing run")).toBeVisible();
    expect(
      within(surface).getByText("persisted sourcing results"),
    ).toBeVisible();
    expect(
      within(run).queryByText("static sourcing preview"),
    ).not.toBeInTheDocument();
    expect(
      within(preview).queryByText("persisted strategy"),
    ).not.toBeInTheDocument();
    expect(
      within(surface).queryByText("static sourcing preview"),
    ).not.toBeInTheDocument();
    expect(
      within(preview).queryByText("persisted sourcing results"),
    ).not.toBeInTheDocument();
    const boundaries = screen.getAllByRole("region");
    expect(boundaries.indexOf(run)).toBeLessThan(boundaries.indexOf(surface));
    expect(boundaries.indexOf(surface)).toBeLessThan(
      boundaries.indexOf(preview),
    );
    expect(view.container.firstElementChild).toHaveClass(
      "w-full",
      "max-w-7xl",
      "p-4",
      "md:p-6",
    );
  });
});
