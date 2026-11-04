import { describe, expect, it, vi } from "vitest";

import { createCampaignBounceAcknowledgementRepository } from "../src/campaign-bounce-acknowledgement-repository.ts";
import type { CampaignPublicationQueryExecutor } from "../src/campaign-publication-repository.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const command = {
  actorMemberId: id(1),
  actorAuthUserId: id(2),
  roleId: id(3),
  token: "f".repeat(64),
  correlationId: id(4),
};

function setup(result: unknown) {
  const statements: string[] = [];
  const values: unknown[][] = [];
  const execute: CampaignPublicationQueryExecutor = vi.fn(
    async (sql, ...parameters) => {
      statements.push(sql.join("?"));
      values.push(parameters);
      return result;
    },
  );
  return {
    port: createCampaignBounceAcknowledgementRepository(
      execute,
      () => new Error("runtime database error"),
    ),
    execute,
    statements,
    values,
  };
}

describe("campaign bounce acknowledgement repository", () => {
  it("calls the protected door with the exact rendered token", async () => {
    const fixture = setup([{ outcome: "acknowledged", acknowledgedCount: 2 }]);
    expect(await fixture.port.acknowledgeCampaignBounces(command)).toEqual({
      outcome: "acknowledged",
      acknowledgedCount: 2,
    });
    expect(fixture.statements[0]).toContain(
      "private.acknowledge_campaign_bounces(",
    );
    expect(fixture.values[0]).toEqual([
      id(1),
      id(2),
      id(3),
      "f".repeat(64),
      id(4),
    ]);
  });

  it.each([
    "already_acknowledged",
    "stale",
    "archived",
    "not_found",
    "actor_forbidden",
    "invalid_request",
  ])("returns the closed refusal %s", async (outcome) => {
    const fixture = setup([{ outcome, acknowledgedCount: 0 }]);
    expect(await fixture.port.acknowledgeCampaignBounces(command)).toEqual({
      outcome,
    });
  });

  it("refuses a malformed token without calling the door", async () => {
    const fixture = setup([]);
    expect(
      await fixture.port.acknowledgeCampaignBounces({
        ...command,
        token: "not-a-token",
      }),
    ).toEqual({ outcome: "invalid_request" });
    expect(fixture.execute).not.toHaveBeenCalled();
  });

  it.each<[string, unknown]>([
    ["an unknown outcome", [{ outcome: "hidden", acknowledgedCount: 0 }]],
    ["a refusal that wrote rows", [{ outcome: "stale", acknowledgedCount: 1 }]],
    ["a negative count", [{ outcome: "acknowledged", acknowledgedCount: -1 }]],
    ["no row", []],
    [
      "an extra key",
      [{ outcome: "acknowledged", acknowledgedCount: 1, extra: true }],
    ],
  ])("raises the runtime error for %s", async (_, result) => {
    const fixture = setup(result);
    await expect(
      fixture.port.acknowledgeCampaignBounces(command),
    ).rejects.toThrow("runtime database error");
  });

  it("raises the runtime error for a malformed identifier", async () => {
    const fixture = setup([]);
    await expect(
      fixture.port.acknowledgeCampaignBounces({ ...command, roleId: "x" }),
    ).rejects.toThrow("runtime database error");
    expect(fixture.execute).not.toHaveBeenCalled();
  });
});
