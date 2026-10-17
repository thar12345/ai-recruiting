import { describe, expect, it, vi } from "vitest";
import {
  normalizeCompanyDomainInboxes,
  reuseCompanySendingDomain,
  type CompanySendingDomainsPort,
  type ReuseCompanySendingDomainCommand,
} from "../src/company-sending-domains.ts";

const inbox = {
  localPart: "  Jamie.Example ",
  firstName: " Jamie ",
  lastName: " Example ",
  title: " Founder ",
};
const command: ReuseCompanySendingDomainCommand = {
  actorMemberId: "00000000-0000-4000-8000-000000000001",
  actorAuthUserId: "00000000-0000-4000-8000-000000000002",
  roleId: "00000000-0000-4000-8000-000000000003",
  companySendingDomainId: "00000000-0000-4000-8000-000000000004",
  idempotencyKey: "00000000-0000-4000-8000-000000000005",
  correlationId: "00000000-0000-4000-8000-000000000006",
  expectedRoleLockVersion: BigInt(3),
  inboxes: [inbox],
};

describe("company sending domains", () => {
  it("normalizes new inboxes without changing the selected company domain or role", async () => {
    const port: CompanySendingDomainsPort = {
      loadReusableCompanySendingDomains: vi.fn(),
      reuseCompanySendingDomain: vi.fn().mockResolvedValue({
        outcome: "set_up",
        sendingDomainId: "setup",
        outboxEventIds: ["event"],
      }),
    };
    await reuseCompanySendingDomain(port, command);
    expect(port.reuseCompanySendingDomain).toHaveBeenCalledWith({
      ...command,
      inboxes: [
        {
          localPart: "jamie.example",
          firstName: "Jamie",
          lastName: "Example",
          title: "Founder",
        },
      ],
    });
  });
  it.each([
    [],
    [inbox, inbox],
    [{ ...inbox, localPart: "another@company.test" }],
    [{ ...inbox, firstName: "" }],
    [{ ...inbox, title: "" }],
    ["one", "two", "three", "four"].map((localPart) => ({
      ...inbox,
      localPart,
    })),
  ])(
    "refuses invalid or duplicate inboxes before storing an order",
    async (...inboxes) => {
      expect(normalizeCompanyDomainInboxes(inboxes)).toBeNull();
      const port: CompanySendingDomainsPort = {
        loadReusableCompanySendingDomains: vi.fn(),
        reuseCompanySendingDomain: vi.fn(),
      };
      expect(
        await reuseCompanySendingDomain(port, { ...command, inboxes }),
      ).toEqual({ outcome: "invalid_request" });
      expect(port.reuseCompanySendingDomain).not.toHaveBeenCalled();
    },
  );
});
