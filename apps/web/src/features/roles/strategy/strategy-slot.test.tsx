import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  load: vi.fn(),
  notFound: vi.fn(() => {
    throw new Error("not-found-marker");
  }),
  panel: vi.fn(
    ({
      workspace,
    }: {
      initialIdempotencyKey: string;
      workspace: { marker: string };
    }) => <p>{workspace.marker}</p>,
  ),
}));

vi.mock("next/navigation", () => ({ notFound: mocks.notFound }));

vi.mock("@/features/roles/strategy/strategy-workspace-data", () => ({
  loadStrategyWorkspaceData: mocks.load,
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
    expect(screen.getByText("persisted-strategy-marker")).toBeInTheDocument();
    expect(mocks.panel).toHaveBeenCalledWith(
      expect.objectContaining({
        initialIdempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/u),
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
  });
});
