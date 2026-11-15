// @vitest-environment node

import {
  Children,
  isValidElement,
  Suspense,
  type ReactElement,
  type ReactNode,
} from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RoleWorkspaceDataState } from "@/features/roles/role-workspace-data";
import type { SourcingCalibrationData } from "@/features/roles/sourcing-calibration-data";

const roleId = "10000000-0000-4000-8000-000000000001";
const conversationId = "30000000-0000-4000-8000-000000000001";

const readyWorkspace = {
  status: "ready",
  view: {
    companyId: "20000000-0000-4000-8000-000000000001",
    companyName: "Synthetic Company",
    companySlug: "synthetic-company",
    readiness: {
      checklist: [],
      tabGate: { state: "unlocked" as const },
    },
    setup: {
      hiringManagerEmail: null,
      hiringManagerName: null,
      jobDescription: null,
      schedulingUrl: null,
      slackChannelConfigured: false,
      weeklyApprovalTarget: 0,
    },
    roleId,
    status: "active" as const,
    title: "Synthetic Role",
  },
} satisfies RoleWorkspaceDataState;

const mocks = vi.hoisted(() => ({
  loadRoleChatConversation: vi.fn(),
  loadRoleWorkspaceData: vi.fn<() => Promise<RoleWorkspaceDataState>>(),
  loadSourcingCalibrationData: vi.fn<
    (roleId: string, runId: string | null) => Promise<SourcingCalibrationData>
  >(async () => ({ status: "hidden" })),
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
  readCurrentMemberChatPilot: vi.fn(),
  requireMember: vi.fn(async () => undefined),
}));

vi.mock("@/features/chat/chat-pilot.server", () => ({
  readCurrentMemberChatPilot: mocks.readCurrentMemberChatPilot,
}));
vi.mock("@/features/roles/role-chat-conversation-data", () => ({
  loadRoleChatConversation: mocks.loadRoleChatConversation,
}));
vi.mock("@/features/roles/components/sourcing-chat-landing", () => ({
  SourcingChatLanding: (props: unknown) => ({
    $$typeof: Symbol.for("react.transitional.element"),
    props,
    type: "sourcing-chat-landing-stub",
  }),
  SourcingChatLandingSkeleton: () => null,
}));
vi.mock("@/features/roles/components/sourcing-unavailable-card", () => ({
  SourcingUnavailableCard: () => null,
}));
vi.mock("@/features/roles/sourcing-calibration-data", () => ({
  loadSourcingCalibrationData: mocks.loadSourcingCalibrationData,
}));
vi.mock("@/features/roles/role-workspace-data", () => ({
  loadRoleWorkspaceData: mocks.loadRoleWorkspaceData,
}));
vi.mock(
  "@/features/roles/components/calibration/calibration-row-skeleton",
  () => ({
    CalibrationRowSkeleton: () => null,
  }),
);
vi.mock("@/features/roles/components/calibration/calibration-slot", () => ({
  CalibrationSlot: () => null,
}));
vi.mock("@/lib/auth/require-member", () => ({
  requireMember: mocks.requireMember,
}));
vi.mock("next/navigation", () => ({ notFound: mocks.notFound }));

import RoleSourcingPage from "./page";

async function renderPage() {
  const result = await RoleSourcingPage({
    params: Promise.resolve({ roleId }),
    searchParams: Promise.resolve({}),
  });
  expect(isValidElement(result)).toBe(true);
  return result as ReactElement<{ children: ReactNode }>;
}

async function renderLandingSection() {
  const page = await renderPage();
  const suspense = Children.toArray(page.props.children)[0];
  const section = (suspense as ReactElement<{ children: ReactElement }>).props
    .children;
  return (section.type as (props: unknown) => Promise<unknown>)(
    section.props,
  ) as Promise<
    ReactElement<{
      calibration: ReactElement<{ children: ReactElement }>;
      view: unknown;
    }>
  >;
}

describe("Role Sourcing route", () => {
  beforeEach(() => {
    mocks.readCurrentMemberChatPilot.mockResolvedValue("enrolled");
    mocks.loadRoleWorkspaceData.mockResolvedValue(readyWorkspace);
    mocks.loadRoleChatConversation.mockResolvedValue({
      conversationId,
      status: "ready",
    });
    mocks.loadSourcingCalibrationData.mockClear();
    mocks.requireMember.mockClear();
    mocks.readCurrentMemberChatPilot.mockClear();
  });

  it("requires an active Member and reads the chat state once, before anything else", async () => {
    await renderPage();

    expect(mocks.requireMember).toHaveBeenCalledOnce();
    expect(mocks.readCurrentMemberChatPilot).toHaveBeenCalledOnce();
  });

  it("wraps the landing in a Suspense boundary with its skeleton", async () => {
    const page = await renderPage();
    const suspense = Children.toArray(page.props.children)[0] as ReactElement<{
      fallback: ReactElement;
    }>;

    expect(suspense.type).toBe(Suspense);
    expect(isValidElement(suspense.props.fallback)).toBe(true);
  });

  it("reads the Role's Calibration samples once for no run, inside a Suspense boundary of its own", async () => {
    mocks.loadSourcingCalibrationData.mockReturnValueOnce(
      new Promise<SourcingCalibrationData>(() => undefined),
    );

    const landing = await renderLandingSection();

    expect(mocks.loadSourcingCalibrationData).toHaveBeenCalledExactlyOnceWith(
      roleId,
      null,
    );
    expect(landing.props.calibration.type).toBe(Suspense);
    expect(
      (landing.props.calibration.props.children.props as { roleId: string })
        .roleId,
    ).toBe(roleId);
  });

  it("hands the landing the Member's chat about the Role", async () => {
    const landing = await renderLandingSection();

    expect(landing.props.view).toEqual({
      href: `/chat/${conversationId}`,
      kind: "continue",
    });
  });

  it("offers to start a chat when there is none, and reads an archived Role as archived", async () => {
    mocks.loadRoleChatConversation.mockResolvedValue({
      conversationId: null,
      status: "ready",
    });
    expect((await renderLandingSection()).props.view).toEqual({
      href: `/chat?role=${roleId}`,
      kind: "start",
      lookupFailed: false,
    });

    mocks.loadRoleWorkspaceData.mockResolvedValue({
      status: "ready",
      view: { ...readyWorkspace.view, status: "archived" },
    });
    expect((await renderLandingSection()).props.view).toEqual({
      kind: "archived",
    });
  });

  it("404s for a Role that is not found, and throws for an unreadable one", async () => {
    mocks.loadRoleWorkspaceData.mockResolvedValue({ status: "not_found" });
    await expect(renderLandingSection()).rejects.toThrow("NEXT_NOT_FOUND");

    mocks.loadRoleWorkspaceData.mockResolvedValue(readyWorkspace);
    mocks.loadRoleChatConversation.mockResolvedValue({ status: "not_found" });
    await expect(renderLandingSection()).rejects.toThrow("NEXT_NOT_FOUND");

    mocks.loadRoleChatConversation.mockResolvedValue({
      conversationId: null,
      status: "ready",
    });
    mocks.loadRoleWorkspaceData.mockResolvedValue({ status: "unavailable" });
    await expect(renderLandingSection()).rejects.toThrow(
      "Role workspace data is unavailable.",
    );
  });

  it.each(["not_enrolled", "unavailable"])(
    "shows the unavailable card and starts no read for a chat state of %s",
    async (pilot) => {
      mocks.readCurrentMemberChatPilot.mockResolvedValue(pilot);
      mocks.loadRoleWorkspaceData.mockClear();
      mocks.loadRoleChatConversation.mockClear();

      const page = await renderPage();

      expect(Children.toArray(page.props.children)).toHaveLength(1);
      expect(
        (Children.toArray(page.props.children)[0] as ReactElement).type,
      ).not.toBe(Suspense);
      expect(mocks.loadRoleWorkspaceData).not.toHaveBeenCalled();
      expect(mocks.loadRoleChatConversation).not.toHaveBeenCalled();
      expect(mocks.loadSourcingCalibrationData).not.toHaveBeenCalled();
    },
  );
});
