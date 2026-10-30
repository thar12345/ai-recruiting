// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createCrustPersonEnrich: vi.fn(),
  enrich: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@provena/integrations/crust", () => ({
  createCrustPersonEnrich: mocks.createCrustPersonEnrich,
}));

import { createLinkedInProfileEnrich } from "./linkedin-profile-enrich";

const request = {
  phase: "profile" as const,
  profileUrl: "https://www.linkedin.com/in/jane-doe",
};
const context = { correlationId: "job", deadline: new Date(0) };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.createCrustPersonEnrich.mockReturnValue({ enrich: mocks.enrich });
});

describe("createLinkedInProfileEnrich", () => {
  it("fails closed and builds no provider when no key is configured", async () => {
    const port = createLinkedInProfileEnrich({});

    await expect(port.enrich(request, context)).resolves.toMatchObject({
      dispatched: false,
      errorCode: "provider_not_configured",
      outcome: "failed",
    });
    expect(mocks.createCrustPersonEnrich).not.toHaveBeenCalled();
  });

  it("passes the request through and keeps only the closed outcome and cost", async () => {
    mocks.enrich.mockResolvedValue({
      dispatched: true,
      metadata: { creditsUsedMilli: 1000, requestId: "req-1", checksum: "x" },
      outcome: "accepted",
      value: { matchStatus: "matched", personData: { name: "Jane" } },
    });
    const port = createLinkedInProfileEnrich({ crustDataApiKey: "test-key" });

    const result = await port.enrich(request, context);

    expect(mocks.enrich).toHaveBeenCalledWith(request, context);
    expect(result).toEqual({
      dispatched: true,
      metadata: { creditsUsedMilli: 1000 },
      outcome: "accepted",
      value: { matchStatus: "matched", personData: { name: "Jane" } },
    });
  });

  it.each(["not_found", "redacted"] as const)(
    "drops the person data of a %s answer",
    async (matchStatus) => {
      mocks.enrich.mockResolvedValue({
        dispatched: true,
        metadata: { creditsUsedMilli: 1000 },
        outcome: "accepted",
        value: { matchStatus, personData: null },
      });
      const port = createLinkedInProfileEnrich({ crustDataApiKey: "test-key" });

      await expect(port.enrich(request, context)).resolves.toEqual({
        dispatched: true,
        metadata: { creditsUsedMilli: 1000 },
        outcome: "accepted",
        value: { matchStatus, personData: null },
      });
    },
  );

  it("maps an ambiguous outcome and a failure", async () => {
    const port = createLinkedInProfileEnrich({ crustDataApiKey: "test-key" });

    mocks.enrich.mockResolvedValueOnce({
      dispatched: true,
      errorCode: "provider_timeout",
      metadata: { creditsUsedMilli: null },
      outcome: "ambiguous",
    });
    await expect(port.enrich(request, context)).resolves.toEqual({
      dispatched: true,
      errorCode: "provider_timeout",
      metadata: { creditsUsedMilli: null },
      outcome: "ambiguous",
    });

    mocks.enrich.mockResolvedValueOnce({
      dispatched: false,
      errorCode: "provider_credits_exhausted",
      metadata: { creditsUsedMilli: null },
      outcome: "failed",
    });
    await expect(port.enrich(request, context)).resolves.toEqual({
      dispatched: false,
      errorCode: "provider_credits_exhausted",
      metadata: { creditsUsedMilli: null },
      outcome: "failed",
    });
  });
});
