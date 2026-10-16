import { describe, expect, it, vi } from "vitest";
import { createCompanySendingDomainsRepository } from "../src/company-sending-domains-repository.ts";

const id = "00000000-0000-4000-8000-000000000001";
const actor = { actorMemberId: id, actorAuthUserId: id, roleId: id };
const command = {
  ...actor,
  companySendingDomainId: id,
  expectedRoleLockVersion: BigInt(0),
  idempotencyKey: id,
  correlationId: id,
  inboxes: [
    {
      localPart: "jamie",
      firstName: "Jamie",
      lastName: "Example",
      title: "Founder",
    },
  ],
};

describe("company sending domain repository", () => {
  it("loads only the protected role-scoped list and preserves bigint revisions", async () => {
    const execute = vi.fn().mockResolvedValue([
      {
        outcome: "ready",
        roleLockVersion: "9007199254740993",
        domains: [
          {
            id,
            domainName: "shared.example.test",
            unavailableLocalParts: ["alex"],
          },
        ],
      },
    ]);
    const result =
      await createCompanySendingDomainsRepository(
        execute,
      ).loadReusableCompanySendingDomains(actor);
    expect(result).toEqual({
      outcome: "ready",
      roleLockVersion: BigInt("9007199254740993"),
      domains: [
        {
          id,
          domainName: "shared.example.test",
          unavailableLocalParts: ["alex"],
        },
      ],
    });
    expect(execute.mock.calls[0]?.slice(1)).toEqual([id, id, id]);
  });
  it.each([
    [
      {
        outcome: "ready",
        roleLockVersion: "0",
        domains: [{ id, domainName: "https://bad", unavailableLocalParts: [] }],
      },
    ],
    [{ outcome: "ready", roleLockVersion: "-1", domains: [] }],
    [
      {
        outcome: "ready",
        roleLockVersion: "0",
        domains: [
          {
            id,
            domainName: "shared.example.test",
            unavailableLocalParts: [42],
          },
        ],
      },
    ],
    [{ outcome: "unknown", roleLockVersion: null, domains: null }],
    [{ outcome: "actor_forbidden", roleLockVersion: "0", domains: [] }],
  ])("rejects malformed domain results", async (result) => {
    await expect(
      createCompanySendingDomainsRepository(
        vi.fn().mockResolvedValue([result]),
      ).loadReusableCompanySendingDomains(actor),
    ).rejects.toThrow("Invalid company sending domain");
  });
  it("stores only the selected asset ID and new inboxes through the reuse door", async () => {
    const execute = vi
      .fn()
      .mockResolvedValue([
        { outcome: "set_up", sendingDomainId: id, outboxEventIds: [id] },
      ]);
    expect(
      await createCompanySendingDomainsRepository(
        execute,
      ).reuseCompanySendingDomain(command),
    ).toEqual({ outcome: "set_up", sendingDomainId: id, outboxEventIds: [id] });
    const values = execute.mock.calls[0]?.slice(1);
    expect(values?.slice(0, 5)).toEqual([id, id, id, id, BigInt(0)]);
    expect(JSON.parse(values?.[5])).toEqual(command.inboxes);
    expect(values?.slice(6)).toEqual([id, id]);
  });
  it.each([
    "actor_forbidden",
    "role_not_found",
    "domain_not_available",
    "role_already_set_up",
    "local_part_taken",
    "conflict",
    "invalid_request",
  ])("keeps the %s refusal", async (outcome) => {
    const execute = vi
      .fn()
      .mockResolvedValue([
        { outcome, sendingDomainId: null, outboxEventIds: null },
      ]);
    expect(
      await createCompanySendingDomainsRepository(
        execute,
      ).reuseCompanySendingDomain(command),
    ).toEqual({ outcome });
  });
  it("does not accept a partial or unknown order receipt", async () => {
    for (const result of [
      { outcome: "set_up", sendingDomainId: id, outboxEventIds: [] },
      { outcome: "unknown", sendingDomainId: null, outboxEventIds: null },
    ]) {
      await expect(
        createCompanySendingDomainsRepository(
          vi.fn().mockResolvedValue([result]),
        ).reuseCompanySendingDomain(command),
      ).rejects.toThrow();
    }
  });
  it("refuses invalid scope before opening a database query", async () => {
    const execute = vi.fn();
    await expect(
      createCompanySendingDomainsRepository(execute).reuseCompanySendingDomain({
        ...command,
        companySendingDomainId: "other-company",
      }),
    ).rejects.toThrow();
    expect(execute).not.toHaveBeenCalled();
  });
});
