// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  redirect: vi.fn(),
  requireActiveMember: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import { loadCompanyEventsData } from "./company-events-data";

const actor = Object.freeze({
  authUserId: "00000000-0000-4000-8000-000000000001",
  id: "00000000-0000-4000-8000-000000000002",
});
const event = Object.freeze({
  affectedCount: 40,
  affectedPercentBp: 1000,
  attribution: "Layoffs.fyi",
  attributionUrl: "https://layoffs.fyi/",
  companyDomain: null,
  companyName: "Synthetic Layoff Co",
  eventDate: "2026-08-01",
  id: "00000000-0000-4000-8000-000000000003",
  kind: "layoff" as const,
  location: "New York City",
  source: "layoffs_fyi" as const,
  sourceUrl: null,
});

describe("company events data", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.redirect.mockImplementation((destination: string) => {
      throw new Error(`redirect:${destination}`);
    });
  });

  it("reads the bounded recent events after authorizing and closes the handle", async () => {
    const loadCompanyEvents = vi.fn().mockResolvedValue({
      events: [event],
      outcome: "ready",
      schemaVersion: 1,
      totalCount: 7,
    });
    const close = vi.fn().mockResolvedValue(undefined);
    await expect(
      loadCompanyEventsData(() => ({ close, loadCompanyEvents })),
    ).resolves.toEqual({ events: [event], status: "ready", totalCount: 7 });
    expect(loadCompanyEvents).toHaveBeenCalledWith({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      limit: 20,
    });
    expect(close).toHaveBeenCalledOnce();
  });

  it("keeps a failed read visible as unavailable", async () => {
    const close = vi.fn().mockResolvedValue(undefined);
    await expect(
      loadCompanyEventsData(() => ({
        close,
        loadCompanyEvents: vi.fn().mockRejectedValue(new Error("offline")),
      })),
    ).resolves.toEqual({ status: "unavailable" });
    expect(close).toHaveBeenCalledOnce();
  });

  it("redirects when the protected read refuses the Member", async () => {
    await expect(
      loadCompanyEventsData(() => ({
        close: vi.fn().mockResolvedValue(undefined),
        loadCompanyEvents: vi
          .fn()
          .mockResolvedValue({ outcome: "forbidden", schemaVersion: 1 }),
      })),
    ).rejects.toThrow("redirect:/not-authorized");
  });
});
