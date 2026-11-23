// @vitest-environment node

import { isValidElement, type ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";
import type { CampaignSendingStateData } from "@/features/outreach/campaign-sending-state-data";
import type { CampaignSendingStateView } from "@/features/outreach/campaign-sending-state-view-model";

const mocks = vi.hoisted(() => ({
  campaignReleaseRuntimeAvailable: vi.fn(() => true),
  loadCampaignSendingStateData: vi.fn<() => Promise<CampaignSendingStateData>>(
    async () => ({ status: "unavailable" }),
  ),
  loadCampaignSequenceData: vi.fn(async () => ({ status: "unavailable" })),
  loadMembersData: vi.fn(),
  loadOutreachSendingData: vi.fn(async () => ({ status: "unavailable" })),
  loadRoleMailboxHealthData: vi.fn(async () => ({ kind: "unavailable" })),
  loadRoleWorkspaceData: vi.fn(async () => ({
    status: "ready",
    view: {
      companyId: "10000000-0000-4000-8000-000000000009",
      companyName: "Synthetic Company",
      roleId: "10000000-0000-4000-8000-000000000001",
      companySlug: "synthetic-company",
      status: "active",
      title: "Synthetic Role",
    },
  })),
  notFound: vi.fn(),
  parseMembersPage: vi.fn(() => 1),
  requireMember: vi.fn(async () => undefined),
  toMembersGate: vi.fn(() => ({ kind: "locked" })),
  triageInboxEnabled: vi.fn(() => false),
}));

vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () => ({ heyReachConnectionEnabled: false }),
}));
vi.mock("@/features/outreach/linkedin-control-data", () => ({
  loadLinkedInControlData: vi.fn(async () => ({ status: "unavailable" })),
}));
vi.mock("@/features/outreach/components/linkedin-controls", () => ({
  LinkedInRoleControls: () => null,
  LinkedInEnrollmentControlStates: () => null,
}));

vi.mock("@/features/outreach/client-linkedin-data", () => ({
  loadClientLinkedInSetupData: vi.fn(async () => ({ status: "unavailable" })),
  clientLinkedInConnectionAvailable: () => false,
}));
vi.mock("@/features/outreach/components/client-linkedin-setup-card", () => ({
  ClientLinkedInSetupCard: () => null,
}));

vi.mock("@/features/outreach/client-mailbox-data", () => ({
  loadClientMailboxesData: vi.fn(async () => ({ status: "unavailable" })),
}));

vi.mock("@/features/outreach/linkedin-sequence-data", () => ({
  loadLinkedInSequenceData: vi.fn(async () => ({ status: "unavailable" })),
}));

vi.mock("@/features/outreach/campaign-runtime-availability.server", () => ({
  campaignReleaseRuntimeAvailable: mocks.campaignReleaseRuntimeAvailable,
}));
vi.mock("@/features/triage/triage-runtime-availability.server", () => ({
  triageInboxEnabled: mocks.triageInboxEnabled,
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

  it("links the Members card to Unmatched across every Role while Triage is on", async () => {
    mocks.triageInboxEnabled.mockReturnValueOnce(true);
    const result = await RoleOutreachPage({
      params: Promise.resolve({
        roleId: "10000000-0000-4000-8000-000000000001",
      }),
      searchParams: Promise.resolve({}),
    });
    const section = result.props.members.props.children;
    expect(section.props.triageUnmatchedHref).toBe(
      "/triage?tab=unmatched&scope=all_roles&company=10000000-0000-4000-8000-000000000009&role=10000000-0000-4000-8000-000000000001",
    );
  });

  it("keeps refreshing active Sending when the setup and Members reads fail independently", async () => {
    mocks.loadCampaignSendingStateData.mockResolvedValueOnce({
      status: "ready",
      view: {
        roleId: "10000000-0000-4000-8000-000000000001",
        campaignId: "10000000-0000-4000-8000-000000000002",
        campaignStatus: { kind: "known", value: "launched" },
        currentVersionId: null,
        launchedVersionId: null,
        sendingApprovalRecorded: true,
        observedAt: "2026-09-14T12:00:00Z",
        aggregateState: "missing",
        providerCampaigns: [],
        mailboxes: [],
      },
    });
    mocks.loadMembersData.mockResolvedValueOnce({ status: "unavailable" });
    const result = await RoleOutreachPage({
      params: Promise.resolve({
        roleId: "10000000-0000-4000-8000-000000000001",
      }),
      searchParams: Promise.resolve({}),
    });
    const section = result.props.members.props.children;
    expect(section.props.refreshSending).toBe(true);
    expect(section.props.linkedinControlItems).toEqual([]);
    const states = await section.type(section.props);
    expect(states.props.items).toEqual([]);
    const card = states.props.children;
    expect(card.props).toMatchObject({
      data: { status: "unavailable" },
      refreshSending: true,
    });
  });

  it.each(["pausing", "stopped"] as const)(
    "refreshes archived Sending only until the provider stop is confirmed (%s)",
    async (aggregateState) => {
      const workspace = await mocks.loadRoleWorkspaceData();
      mocks.loadRoleWorkspaceData.mockResolvedValueOnce({
        ...workspace,
        view: { ...workspace.view, status: "archived" },
      });
      const provider: CampaignSendingStateView["providerCampaigns"][number] = {
        id: "10000000-0000-4000-8000-000000000003",
        sendingInboxId: "10000000-0000-4000-8000-000000000004",
        mailboxEmail: "sender@synthetic.example",
        launchState: { kind: "known", value: aggregateState },
        serializedVersion: null,
        desiredGeneration: 2,
        desiredState: { kind: "known", value: "stopped" },
        observedGeneration: 2,
        observedState: {
          kind: "known",
          value: aggregateState === "stopped" ? "stopped" : "active",
        },
        lastReconciledAt: null,
        mailboxHealthHalt: null,
        currentEvidence: {
          generation: aggregateState === "stopped",
          serializedVersion: true,
          authorizationWindow: false,
        },
        authorization: {
          state: { kind: "known", value: "expired" },
          ledgerDay: null,
          transitionId: null,
          confirmedDailyLimit: null,
          windowStartAt: null,
          windowEndAt: null,
          confirmedAt: null,
        },
        latestTransition: null,
      };
      mocks.loadCampaignSendingStateData.mockResolvedValueOnce({
        status: "ready",
        view: {
          roleId: "10000000-0000-4000-8000-000000000001",
          campaignId: "10000000-0000-4000-8000-000000000002",
          campaignStatus: { kind: "known", value: "archived" },
          currentVersionId: null,
          launchedVersionId: null,
          sendingApprovalRecorded: true,
          observedAt: "2026-09-14T12:00:00Z",
          aggregateState,
          providerCampaigns: [provider],
          mailboxes: [{ kind: "provider", value: provider }],
        },
      });
      const result = await RoleOutreachPage({
        params: Promise.resolve({
          roleId: "10000000-0000-4000-8000-000000000001",
        }),
        searchParams: Promise.resolve({}),
      });
      expect(result.props.members.props.children.props.refreshSending).toBe(
        aggregateState !== "stopped",
      );
    },
  );
});
