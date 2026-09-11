// @vitest-environment node

import { isValidElement, type ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  campaignReleaseRuntimeAvailable: vi.fn(() => true),
  loadCampaignSendingStateData: vi.fn(async () => ({ status: "unavailable" })),
  loadCampaignSequenceData: vi.fn(async () => ({ status: "unavailable" })),
  loadMembersData: vi.fn(),
  loadOutreachSendingData: vi.fn(async () => ({ status: "unavailable" })),
  loadRoleMailboxHealthData: vi.fn(async () => ({ kind: "unavailable" })),
  loadRoleWorkspaceData: vi.fn(async () => ({
    status: "ready",
    view: {
      companyName: "Synthetic Company",
      companySlug: "synthetic-company",
      status: "active",
      title: "Synthetic Role",
    },
  })),
  notFound: vi.fn(),
  parseMembersPage: vi.fn(() => 1),
  requireMember: vi.fn(async () => undefined),
  toMembersGate: vi.fn(() => ({ kind: "locked" })),
}));

vi.mock("@/features/outreach/campaign-runtime-availability.server", () => ({
  campaignReleaseRuntimeAvailable: mocks.campaignReleaseRuntimeAvailable,
}));
vi.mock("@/features/outreach/campaign-sending-state-data", () => ({
  loadCampaignSendingStateData: mocks.loadCampaignSendingStateData,
}));
vi.mock("@/features/outreach/sequence-data", () => ({
  loadCampaignSequenceData: mocks.loadCampaignSequenceData,
}));
vi.mock("@/features/outreach/sending-setup-data", () => ({
  loadOutreachSendingData: mocks.loadOutreachSendingData,
}));
vi.mock("@/features/outreach/mailbox-health-data", () => ({
  loadRoleMailboxHealthData: mocks.loadRoleMailboxHealthData,
}));
vi.mock("@/features/roles/role-workspace-data", () => ({
  loadRoleWorkspaceData: mocks.loadRoleWorkspaceData,
}));
vi.mock("@/features/outreach/members-data", () => ({
  loadMembersData: mocks.loadMembersData,
}));
vi.mock("@/features/outreach/members-view-model", () => ({
  parseMembersPage: mocks.parseMembersPage,
  toMembersGate: mocks.toMembersGate,
}));
vi.mock("@/features/outreach/components/members-card", () => ({
  MembersCard: () => null,
  MembersSkeleton: () => null,
}));
vi.mock("@/features/roles/components/outreach-screen", () => ({
  OutreachScreen: () => null,
}));
vi.mock("@/lib/auth/require-member", () => ({
  requireMember: mocks.requireMember,
}));
vi.mock("next/navigation", () => ({ notFound: mocks.notFound }));

import RoleOutreachPage from "./page";

describe("Role Outreach route", () => {
  it("passes the server-validated release decision into the client tree", async () => {
    const result = await RoleOutreachPage({
      params: Promise.resolve({
        roleId: "10000000-0000-4000-8000-000000000001",
      }),
      searchParams: Promise.resolve({}),
    });

    expect(isValidElement(result)).toBe(true);
    const element = result as ReactElement<{
      campaignControlsRuntimeAvailable: boolean;
    }>;
    expect(element.props.campaignControlsRuntimeAvailable).toBe(true);
    expect(mocks.campaignReleaseRuntimeAvailable).toHaveBeenCalledOnce();
  });
});
