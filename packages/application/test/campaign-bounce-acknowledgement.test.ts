import { describe, expect, it, vi } from "vitest";

import {
  acknowledgeCampaignBounces,
  type AcknowledgeCampaignBouncesCommand,
  type CampaignBounceAcknowledgementRead,
  type CampaignMembersOptionalRead,
  type CampaignMembersSnapshot,
  type CampaignMembersSnapshotPort,
} from "../src/index.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const token = "c".repeat(64);
const command: AcknowledgeCampaignBouncesCommand = {
  actorMemberId: id(1),
  actorAuthUserId: id(2),
  roleId: id(3),
  token,
  correlationId: id(4),
};
const zero = {
  email_eligible: 0,
  still_finding: 0,
  failed: 0,
  linkedin_only: 0,
  blocked: 0,
  bounced: 0,
  queued: 0,
  in_sequence: 0,
  replied: 0,
  no_response: 0,
  stopped: 0,
  status_unavailable: 0,
};

function snapshot(
  options: Readonly<{
    bounced?: number;
    failed?: number;
    blocked?: number;
    archived?: boolean;
    acknowledgement?: CampaignMembersOptionalRead<CampaignBounceAcknowledgementRead>;
  }> = {},
): CampaignMembersSnapshot {
  const bounced = options.bounced ?? 2;
  return {
    base: {
      companyId: id(5),
      roleId: id(3),
      campaignId: id(6),
      campaignStatus: "launched",
      roleArchived: options.archived ?? false,
      rows: [],
      summary: {
        statusCounts: {
          pending_enrichment: 0,
          email_eligible: 0,
          linkedin_only: 0,
          blocked: bounced,
          enrolled: 0,
          completed: 0,
        },
        unexportedLinkedinOnlyCount: 0,
        totalMembers: bounced,
        offset: 0,
        limit: 1,
        pageCount: 1,
      },
    },
    batches: { kind: "unavailable" },
    exports: { kind: "unavailable" },
    enrichment: { kind: "unavailable" },
    sending: { kind: "unavailable" },
    buckets: {
      ...zero,
      bounced,
      failed: options.failed ?? 0,
      blocked: options.blocked ?? 0,
    },
    bounceAcknowledgement: options.acknowledgement ?? {
      kind: "available",
      value: { acknowledgedCount: 0, unacknowledgedCount: bounced, token },
    },
  };
}

function ports(
  read: Awaited<
    ReturnType<CampaignMembersSnapshotPort["loadCampaignMembersSnapshot"]>
  >,
) {
  const loadCampaignMembersSnapshot = vi.fn(async () => read);
  const acknowledge = vi.fn(async () => ({
    outcome: "acknowledged" as const,
    acknowledgedCount: 2,
  }));
  return {
    port: {
      loadCampaignMembersSnapshot,
      acknowledgeCampaignBounces: acknowledge,
    },
    loadCampaignMembersSnapshot,
    acknowledge,
  };
}

describe("acknowledgeCampaignBounces", () => {
  it("acknowledges the exact bounces the rendered token names", async () => {
    const fixture = ports({ outcome: "loaded", snapshot: snapshot() });
    expect(await acknowledgeCampaignBounces(fixture.port, command)).toEqual({
      outcome: "acknowledged",
      acknowledgedCount: 2,
    });
    expect(fixture.loadCampaignMembersSnapshot).toHaveBeenCalledWith({
      actorMemberId: id(1),
      actorAuthUserId: id(2),
      roleId: id(3),
      offset: 0,
      limit: 1,
    });
    expect(fixture.acknowledge).toHaveBeenCalledWith(command);
  });

  it.each([
    { ...command, roleId: "not-a-uuid" },
    { ...command, correlationId: "" },
    { ...command, token: "C".repeat(64) },
    { ...command, token: "c".repeat(65) },
  ])("refuses malformed input before reading: %j", async (input) => {
    const fixture = ports({ outcome: "loaded", snapshot: snapshot() });
    expect(await acknowledgeCampaignBounces(fixture.port, input)).toEqual({
      outcome: "invalid_request",
    });
    expect(fixture.loadCampaignMembersSnapshot).not.toHaveBeenCalled();
  });

  it.each([
    ["actor_forbidden", "actor_forbidden"],
    ["role_not_found", "not_found"],
    ["unavailable", "unavailable"],
  ] as const)(
    "maps a %s scope read to %s without writing",
    async (outcome, expected) => {
      const fixture = ports({ outcome });
      expect(await acknowledgeCampaignBounces(fixture.port, command)).toEqual({
        outcome: expected,
      });
      expect(fixture.acknowledge).not.toHaveBeenCalled();
    },
  );

  it("refuses an archived Role", async () => {
    const fixture = ports({
      outcome: "loaded",
      snapshot: snapshot({ archived: true }),
    });
    expect(await acknowledgeCampaignBounces(fixture.port, command)).toEqual({
      outcome: "archived",
    });
    expect(fixture.acknowledge).not.toHaveBeenCalled();
  });

  it.each([
    ["a failed member appeared", { failed: 1 }],
    ["a blocked member appeared", { blocked: 1 }],
    [
      "a newer bounce changed the token",
      {
        bounced: 3,
        acknowledgement: {
          kind: "available" as const,
          value: {
            acknowledgedCount: 0,
            unacknowledgedCount: 3,
            token: "d".repeat(64),
          },
        },
      },
    ],
    [
      "the acknowledgement is unreadable",
      { acknowledgement: { kind: "unavailable" as const } },
    ],
  ])("refuses as stale when %s", async (_, options) => {
    const fixture = ports({ outcome: "loaded", snapshot: snapshot(options) });
    expect(await acknowledgeCampaignBounces(fixture.port, command)).toEqual({
      outcome: "stale",
    });
    expect(fixture.acknowledge).not.toHaveBeenCalled();
  });

  it("answers already acknowledged when another Member got there first", async () => {
    const fixture = ports({
      outcome: "loaded",
      snapshot: snapshot({
        acknowledgement: {
          kind: "available",
          value: { acknowledgedCount: 2, unacknowledgedCount: 0, token: null },
        },
      }),
    });
    expect(await acknowledgeCampaignBounces(fixture.port, command)).toEqual({
      outcome: "already_acknowledged",
    });
    expect(fixture.acknowledge).not.toHaveBeenCalled();
  });

  it("returns the protected door's own refusal", async () => {
    const fixture = ports({ outcome: "loaded", snapshot: snapshot() });
    fixture.acknowledge.mockResolvedValueOnce({ outcome: "stale" } as never);
    expect(await acknowledgeCampaignBounces(fixture.port, command)).toEqual({
      outcome: "stale",
    });
  });
});
