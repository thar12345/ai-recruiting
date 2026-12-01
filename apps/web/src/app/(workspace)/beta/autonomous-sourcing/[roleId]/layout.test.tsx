import { screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  loadAutonomousSourcingRoleData: vi.fn(),
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
  requireMember: vi.fn(async () => undefined),
}));
vi.mock("next/navigation", () => ({
  notFound: mocks.notFound,
  usePathname: () => "/beta/autonomous-sourcing/x/review",
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock("@/lib/auth/require-member", () => ({
  requireMember: mocks.requireMember,
}));
vi.mock("@/features/autonomous-sourcing/autonomous-sourcing-role-data", () => ({
  loadAutonomousSourcingRoleData: mocks.loadAutonomousSourcingRoleData,
}));
vi.mock(
  "@/features/autonomous-sourcing/autonomous-sourcing-cycle-actions",
  () => ({
    startAutonomousSourcingCycleAction: vi.fn(),
    resumeAutonomousSourcingAction: vi.fn(),
  }),
);

import englishMessages from "../../../../../../messages/en.json";
import { advanceView } from "@/features/autonomous-sourcing/autonomous-sourcing-advance-test-fixtures";
import type { AutonomousSourcingRoleView } from "@/features/autonomous-sourcing/autonomous-sourcing-role-state";
import { renderWithIntl } from "@/test/render-with-intl";

import AutonomousSourcingRoleLayout from "./layout";

const copy = englishMessages.Product.AutonomousSourcing;
const roleId = "00000000-0000-4000-8000-000000000201";
const view = (
  overrides: Partial<AutonomousSourcingRoleView> = {},
): AutonomousSourcingRoleView =>
  Object.freeze({
    advance: advanceView(),
    companyName: "Alpha Co",
    cycle: null,
    enabled: true,
    personaMode: "per_company",
    roleId,
    roleTitle: "Staff Engineer",
    spend: Object.freeze({ monthUsd: 0, monthlyCapUsd: 500 }),
    ...overrides,
  });

async function renderLayout() {
  const element = await AutonomousSourcingRoleLayout({
    children: <p>The page</p>,
    params: Promise.resolve({ roleId }),
  } as Parameters<typeof AutonomousSourcingRoleLayout>[0]);
  return renderWithIntl(element);
}

describe("AutonomousSourcingRoleLayout", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("draws the cycle controls, the pause banner and every tab for a per-company Role, and no link to the new sourcing", async () => {
    mocks.loadAutonomousSourcingRoleData.mockResolvedValue({
      status: "ready",
      view: view({
        advance: advanceView({
          overridable: true,
          pauseReason: "queue_full",
          runNowBlocker: "paused",
          state: "paused",
          undecidedTotal: 151,
        }),
      }),
    });

    await renderLayout();

    expect(
      screen.getByRole("heading", { level: 1, name: "Staff Engineer" }),
    ).toBeVisible();
    expect(
      screen.getByRole("region", { name: copy.role.pause.title }),
    ).toBeVisible();
    expect(
      screen.getByRole("heading", { name: copy.role.cycle.heading }),
    ).toBeVisible();
    const nav = screen.getByRole("navigation", { name: copy.role.nav.label });
    expect(
      within(nav)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual([
      copy.role.nav.review,
      copy.role.nav.companies,
      copy.role.nav.searches,
      copy.role.nav.learnings,
      copy.role.nav.activity,
      copy.role.nav.metrics,
    ]);
    expect(screen.queryByText(copy.rolePersonas.line)).toBeNull();
    expect(screen.queryByRole("link", { name: /new sourcing/u })).toBeNull();
    expect(screen.getByText("The page")).toBeVisible();
  });

  it("replaces the cycle controls, the pause banner and the Searches tab with one link line for a Role in Role personas", async () => {
    mocks.loadAutonomousSourcingRoleData.mockResolvedValue({
      status: "ready",
      view: view({
        advance: advanceView({
          overridable: true,
          pauseReason: "queue_full",
          runNowBlocker: "paused",
          state: "paused",
          undecidedTotal: 151,
        }),
        personaMode: "role_personas",
      }),
    });

    await renderLayout();

    expect(
      screen.getByRole("heading", { level: 1, name: "Staff Engineer" }),
    ).toBeVisible();
    expect(screen.getByText(copy.rolePersonas.line)).toBeVisible();
    expect(
      screen.getByRole("link", {
        name: "Open Staff Engineer in the new sourcing",
      }),
    ).toHaveAttribute("href", `/v2/sourcing?role=${roleId}`);
    expect(
      screen.queryByRole("region", { name: copy.role.pause.title }),
    ).toBeNull();
    expect(
      screen.queryByRole("heading", { name: copy.role.cycle.heading }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: copy.role.pause.resume })).toBe(
      null,
    );
    const nav = screen.getByRole("navigation", { name: copy.role.nav.label });
    expect(
      within(nav)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual([
      copy.role.nav.review,
      copy.role.nav.companies,
      copy.role.nav.learnings,
      copy.role.nav.activity,
      copy.role.nav.metrics,
    ]);
    expect(screen.getByText("The page")).toBeVisible();
  });

  it("asks for a Member first, and turns a missing Role into not found", async () => {
    mocks.loadAutonomousSourcingRoleData.mockResolvedValue({
      status: "not_found",
    });

    await expect(renderLayout()).rejects.toThrow("NEXT_NOT_FOUND");
    expect(mocks.requireMember).toHaveBeenCalledOnce();
  });

  it("does not draw an unavailable Role as a page of either mode", async () => {
    mocks.loadAutonomousSourcingRoleData.mockResolvedValue({
      status: "unavailable",
    });

    await expect(renderLayout()).rejects.toThrow(
      "Autonomous sourcing Role data is unavailable.",
    );
  });
});
