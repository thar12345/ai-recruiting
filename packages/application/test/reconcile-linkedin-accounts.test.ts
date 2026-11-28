import { describe, expect, it, vi } from "vitest";
import type { HeyReachLoginPort } from "../src/heyreach-login-port.ts";
import type {
  LinkedInAccountHealthPort,
  LinkedInAccountHealthClaim,
} from "../src/client-linkedin-health.ts";
import { reconcileLinkedInAccounts } from "../src/reconcile-linkedin-accounts.ts";

const claim: LinkedInAccountHealthClaim = {
  senderAccountId: "account-fixture",
  companyId: "company-fixture",
  providerConnectionId: "connection-fixture",
  providerWorkspaceId: "12",
  providerAccountId: "34",
  expectedProfileUrl: "https://www.linkedin.com/in/test-sender/",
  claimToken: "claim-fixture",
  generation: 2,
};
function fixture() {
  const repository = {
    claimLinkedInAccountHealth: vi
      .fn<LinkedInAccountHealthPort["claimLinkedInAccountHealth"]>()
      .mockResolvedValue([claim]),
    settleLinkedInAccountHealth: vi
      .fn<LinkedInAccountHealthPort["settleLinkedInAccountHealth"]>()
      .mockResolvedValue("settled"),
  };
  const provider = {
    observe: vi.fn<HeyReachLoginPort["observe"]>().mockResolvedValue({
      outcome: "observed",
      observation: {
        providerAccountId: "34",
        status: "connected",
        profile: {
          fullName: "Synthetic Sender",
          email: "synthetic@example.test",
          profileUrl: "https://linkedin.com/in/TEST-SENDER?view=1",
        },
      },
    }),
  };
  return { repository, provider };
}

describe("LinkedIn account health reconciliation", () => {
  it("requires configured provider and workspace before claiming", async () => {
    const { repository, provider } = fixture();
    await reconcileLinkedInAccounts(repository, null, "12");
    await reconcileLinkedInAccounts(repository, provider, undefined);
    expect(repository.claimLinkedInAccountHealth).not.toHaveBeenCalled();
  });
  it("normalizes and verifies original identity, exposing counts only", async () => {
    const { repository, provider } = fixture();
    const result = await reconcileLinkedInAccounts(repository, provider, "12");
    expect(repository.claimLinkedInAccountHealth).toHaveBeenCalledWith({
      providerWorkspaceId: "12",
      limit: 10,
    });
    expect(repository.settleLinkedInAccountHealth).toHaveBeenCalledWith({
      senderAccountId: claim.senderAccountId,
      claimToken: claim.claimToken,
      generation: 2,
      status: "connected",
      profileUrl: claim.expectedProfileUrl,
    });
    expect(result).toEqual({
      claimed: 1,
      observed: 1,
      unavailable: 0,
      stale: 0,
      deferred: 0,
    });
    expect(JSON.stringify(result)).not.toContain("Synthetic");
  });
  it("does not contact a mismatched workspace", async () => {
    const { repository, provider } = fixture();
    await reconcileLinkedInAccounts(repository, provider, "99");
    expect(provider.observe).not.toHaveBeenCalled();
    expect(repository.settleLinkedInAccountHealth).toHaveBeenCalledWith(
      expect.objectContaining({ status: "unknown" }),
    );
  });
  it("holds wrong sender identity", async () => {
    const { repository, provider } = fixture();
    provider.observe.mockResolvedValue({
      outcome: "observed",
      observation: {
        providerAccountId: "35",
        status: "connected",
        profile: null,
      },
    });
    expect(
      (await reconcileLinkedInAccounts(repository, provider, "12")).unavailable,
    ).toBe(1);
    expect(repository.settleLinkedInAccountHealth).toHaveBeenCalledWith(
      expect.objectContaining({ status: "unknown", profileUrl: null }),
    );
  });
  it("invalidates readiness after disconnect", async () => {
    const { repository, provider } = fixture();
    provider.observe.mockResolvedValue({
      outcome: "observed",
      observation: {
        providerAccountId: "34",
        status: "disconnected",
        profile: null,
      },
    });
    await reconcileLinkedInAccounts(repository, provider, "12");
    expect(repository.settleLinkedInAccountHealth).toHaveBeenCalledWith(
      expect.objectContaining({ status: "disconnected" }),
    );
  });
  it("settles failed reads as unknown without exposing the error", async () => {
    const { repository, provider } = fixture();
    provider.observe.mockRejectedValue(new Error("synthetic-private-detail"));
    const result = await reconcileLinkedInAccounts(repository, provider, "12");
    expect(result.unavailable).toBe(1);
    expect(
      JSON.stringify(repository.settleLinkedInAccountHealth.mock.calls),
    ).not.toContain("synthetic-private-detail");
  });
  it("respects the settlement fence", async () => {
    const { repository, provider } = fixture();
    repository.settleLinkedInAccountHealth.mockResolvedValue("stale");
    expect(
      (await reconcileLinkedInAccounts(repository, provider, "12")).stale,
    ).toBe(1);
  });
  it("leaves remaining claims to lease recovery after its time budget", async () => {
    const { repository, provider } = fixture();
    const now = vi.fn().mockReturnValueOnce(0).mockReturnValue(180000);
    expect(
      (await reconcileLinkedInAccounts(repository, provider, "12", now))
        .deferred,
    ).toBe(1);
    expect(provider.observe).not.toHaveBeenCalled();
    expect(repository.settleLinkedInAccountHealth).not.toHaveBeenCalled();
  });
});
