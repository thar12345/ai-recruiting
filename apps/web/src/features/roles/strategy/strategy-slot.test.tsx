import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  loadExecution: vi.fn(),
  load: vi.fn(),
  notFound: vi.fn(() => {
    throw new Error("not-found-marker");
  }),
  panel: vi.fn(
    ({
      executionState,
      workspace,
    }: {
      compatibilityIdempotencyKey: string;
      executionState: { status: string };
      initialIdempotencyKey: string;
      workspace: { marker: string };
    }) => (
      <p>
        {workspace.marker} {executionState.status}
      </p>
    ),
  ),
}));

vi.mock("next/navigation", () => ({ notFound: mocks.notFound }));

vi.mock("@/features/roles/strategy/strategy-workspace-data", () => ({
  loadStrategyWorkspaceData: mocks.load,
}));

vi.mock("@/features/roles/strategy/strategy-execution-data", () => ({
  loadStrategyExecutionPanelData: mocks.loadExecution,
}));

vi.mock("@/features/roles/strategy/strategy-panel", () => ({
  StrategyPanel: mocks.panel,
}));

vi.mock("@/features/roles/strategy/sourcing-boundaries", () => ({
  SourcingLoadFailure: ({ correlationId }: { correlationId: string }) => (
    <p>load failure {correlationId}</p>
  ),
}));

import { renderWithIntl } from "@/test/render-with-intl";

import { StrategySlot } from "./strategy-slot";

describe("StrategySlot", () => {
  beforeEach(() => {
    mocks.load.mockReset();
    mocks.loadExecution
      .mockReset()
      .mockResolvedValue({ status: "unavailable" });
    mocks.notFound.mockClear();
    mocks.panel.mockClear();
  });

  it("renders only the authorized persisted projection", async () => {
    mocks.load.mockResolvedValue({
      status: "ready",
      workspace: { marker: "persisted-strategy-marker" },
    });

    renderWithIntl(await StrategySlot({ roleId: "role-marker" }));

    expect(mocks.load).toHaveBeenCalledWith("role-marker");
    expect(mocks.loadExecution).toHaveBeenCalledWith("role-marker");
    expect(
      screen.getByText("persisted-strategy-marker unavailable"),
    ).toBeInTheDocument();
    expect(mocks.panel).toHaveBeenCalledWith(
      expect.objectContaining({
        initialIdempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/u),
        compatibilityIdempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/u),
        executionState: { status: "unavailable" },
        workspace: { marker: "persisted-strategy-marker" },
      }),
      undefined,
    );
  });

  it("preserves the route not-found boundary", async () => {
    mocks.load.mockResolvedValue({ status: "not_found" });

    await expect(StrategySlot({ roleId: "missing-role" })).rejects.toThrow(
      "not-found-marker",
    );
    expect(mocks.notFound).toHaveBeenCalledOnce();
    expect(mocks.loadExecution).not.toHaveBeenCalled();
  });

  it("renders a controlled, correlated local Strategy failure", async () => {
    mocks.load.mockResolvedValue({
      correlationId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      status: "unavailable",
    });

    renderWithIntl(await StrategySlot({ roleId: "role-marker" }));

    expect(
      screen.getByText("load failure aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"),
    ).toBeInTheDocument();
    expect(mocks.loadExecution).not.toHaveBeenCalled();
  });

  it("keeps Strategy rendering when its independent execution read is unavailable", async () => {
    mocks.load.mockResolvedValue({
      status: "ready",
      workspace: { marker: "persisted-strategy-marker" },
    });
    mocks.loadExecution.mockResolvedValue({ status: "unavailable" });

    renderWithIntl(await StrategySlot({ roleId: "role-marker" }));

    expect(
      screen.getByText("persisted-strategy-marker unavailable"),
    ).toBeInTheDocument();
  });
});
