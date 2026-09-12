import { render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  agentSlot: vi.fn(),
  expansionSlot: vi.fn(),
  feedbackSlot: vi.fn(),
  historySlot: vi.fn(),
  importSlot: vi.fn(),
  requireMember: vi.fn(),
  resultsSlot: vi.fn(),
  runSlot: vi.fn(),
  strategySlot: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/require-member", () => ({
  requireMember: mocks.requireMember,
}));
vi.mock("@/features/roles/strategy/strategy-panel", () => ({
  StrategyPanelSkeleton: () => <div>strategy loading</div>,
}));
vi.mock("@/features/roles/sourcing-run/sourcing-run-panel", () => ({
  SourcingRunPanelSkeleton: () => <div>sourcing run loading</div>,
}));
vi.mock("@/features/roles/candidate-import/candidate-import-panel", () => ({
  CandidateImportPanelSkeleton: () => <div>candidate import loading</div>,
}));
vi.mock("@/features/roles/candidate-import/candidate-import-slot", () => ({
  CandidateImportSlot: (props: Readonly<{ roleId: string }>) => {
    mocks.importSlot(props);
    return <div>persisted candidate imports</div>;
  },
}));
vi.mock("@/features/roles/strategy-expansion/strategy-expansion-panel", () => ({
  StrategyExpansionPanelSkeleton: () => <div>strategy expansion loading</div>,
}));
vi.mock("@/features/roles/strategy-expansion/strategy-expansion-slot", () => ({
  StrategyExpansionSlot: (props: Readonly<{ roleId: string }>) => {
    mocks.expansionSlot(props);
    return <div>persisted strategy expansion</div>;
  },
}));
vi.mock(
  "@/features/roles/strategy-feedback-review/strategy-feedback-review-panel",
  () => ({
    StrategyFeedbackReviewPanelSkeleton: () => (
      <div>feedback review loading</div>
    ),
  }),
);
vi.mock(
  "@/features/roles/strategy-feedback-review/strategy-feedback-review-slot",
  () => ({
    StrategyFeedbackReviewSlot: (props: Readonly<{ roleId: string }>) => {
      mocks.feedbackSlot(props);
      return <div>persisted feedback review</div>;
    },
  }),
);
vi.mock("@/features/roles/sourcing-run/sourcing-run-slot", () => ({
  SourcingRunSlot: (props: Readonly<{ roleId: string }>) => {
    mocks.runSlot(props);
    return <div>persisted sourcing run</div>;
  },
}));
vi.mock("@/features/roles/sourcing-results/sourcing-results-panel", () => ({
  SourcingResultsPanelSkeleton: () => <div>sourcing results loading</div>,
}));
vi.mock("@/features/roles/sourcing-results/sourcing-run-history-panel", () => ({
  SourcingRunHistorySkeleton: () => <div>sourcing history loading</div>,
}));
vi.mock("@/features/roles/sourcing-results/sourcing-run-history-slot", () => ({
  SourcingRunHistorySlot: (
    props: Readonly<{ roleId: string; selectedRunId: string | null }>,
  ) => {
    mocks.historySlot(props);
    return <div>persisted sourcing history</div>;
  },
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
    kind:
      | "agent"
      | "expansion"
      | "feedback"
      | "history"
      | "import"
      | "preview"
      | "run"
      | "strategy"
      | "surface";
  }>) => <section aria-label={`${kind} boundary`}>{children}</section>,
}));

import RoleSourcingPage from "./page";

describe("RoleSourcingPage", () => {
  beforeEach(() => {
    mocks.requireMember.mockReset().mockResolvedValue({});
    mocks.importSlot.mockReset();
    mocks.expansionSlot.mockReset();
    mocks.feedbackSlot.mockReset();
    mocks.runSlot.mockReset();
    mocks.historySlot.mockReset();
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
    expect(mocks.feedbackSlot).toHaveBeenCalledWith({ roleId });
    expect(mocks.runSlot).toHaveBeenCalledWith({ roleId });
    expect(mocks.importSlot).toHaveBeenCalledWith({ roleId });
    expect(mocks.expansionSlot).toHaveBeenCalledWith({ roleId });
    expect(mocks.historySlot).toHaveBeenCalledWith({
      roleId,
      selectedRunId: null,
    });
    expect(mocks.resultsSlot).toHaveBeenCalledWith({
      roleId,
      selection: { explicit: false, page: 1, runId: null, sort: "fit" },
    });
  });

  it("keeps Strategy, run, history and selected results in separate seams", async () => {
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
    const history = screen.getByRole("region", { name: "history boundary" });
    const expansion = screen.getByRole("region", {
      name: "expansion boundary",
    });
    const imports = screen.getByRole("region", { name: "import boundary" });
    const run = screen.getByRole("region", { name: "run boundary" });
    const surface = screen.getByRole("region", { name: "surface boundary" });
    expect(within(strategy).getByText("persisted strategy")).toBeVisible();
    expect(
      within(strategy).queryByText("persisted strategy conversation"),
    ).not.toBeInTheDocument();
    expect(
      within(agent).getByText("persisted strategy conversation"),
    ).toBeVisible();
    expect(
      within(agent).queryByText("persisted strategy"),
    ).not.toBeInTheDocument();
    expect(within(run).getByText("persisted sourcing run")).toBeVisible();
    expect(
      within(imports).getByText("persisted candidate imports"),
    ).toBeVisible();
    expect(
      within(history).getByText("persisted sourcing history"),
    ).toBeVisible();
    expect(
      within(expansion).getByText("persisted strategy expansion"),
    ).toBeVisible();
    expect(
      within(surface).getByText("persisted sourcing results"),
    ).toBeVisible();
    const boundaries = screen.getAllByRole("region");
    expect(boundaries.indexOf(run)).toBeLessThan(boundaries.indexOf(history));
    expect(boundaries.indexOf(run)).toBeLessThan(boundaries.indexOf(imports));
    expect(boundaries.indexOf(imports)).toBeLessThan(
      boundaries.indexOf(history),
    );
    expect(boundaries.indexOf(history)).toBeLessThan(
      boundaries.indexOf(expansion),
    );
    expect(boundaries.indexOf(expansion)).toBeLessThan(
      boundaries.indexOf(surface),
    );
    expect(view.container.firstElementChild).toHaveClass(
      "w-full",
      "max-w-7xl",
      "p-4",
      "md:p-6",
    );
  });
});
