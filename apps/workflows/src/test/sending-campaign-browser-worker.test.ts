import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { SyntheticCampaignTransport } from "../../testkit/sending-campaign-browser-worker";
import { createInstantlySendingCampaign } from "@provena/integrations/outreach/instantly";

const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const url = `https://api.instantly.ai/api/v2/campaigns/${id}`;

describe("synthetic campaign transport", () => {
  it("exercises the pinned production adapter without a socket", async () => {
    const transport = new SyntheticCampaignTransport({
      id,
      name: `provena:${id}:${id}`,
      status: 1,
      email_list: ["synthetic@example.invalid"],
    });
    const adapter = createInstantlySendingCampaign({
      apiKey: "synthetic-browser-day-credential",
      fetchApi: transport.fetch,
      telemetry: { record: vi.fn() },
    });
    const context = {
      correlationId: id,
      deadline: new Date(Date.now() + 10_000),
      idempotencyKey: id,
      providerConnectionId: id,
      reconciliationTag: "synthetic",
    };
    expect(await adapter.pauseCampaign(id, context)).toMatchObject({
      outcome: "accepted",
      value: { id, status: "paused" },
    });
    expect(await adapter.readCampaign(id, context)).toMatchObject({
      outcome: "accepted",
      value: { id, status: "paused" },
    });
    expect(transport.calls).toEqual(["pause", "read"]);
  });
  it("loses the first Pause readback after applying it, then returns the same retained state", async () => {
    const transport = new SyntheticCampaignTransport({ id, status: 1 });
    transport.losePauseReadback = true;
    await expect(
      transport.fetch(`${url}/pause`, { method: "POST" }),
    ).rejects.toThrow("readback lost");
    expect(transport.campaign.status).toBe(2);
    await expect(transport.fetch(url)).rejects.toThrow("readback lost");
    transport.restoreReadback();
    expect(await (await transport.fetch(url)).json()).toEqual({
      id,
      status: 2,
    });
    expect(transport.calls).toEqual(["pause", "read", "read"]);
  });
  it.each(["Africa/Abidjan", "Etc/GMT-12"])(
    "accepts the fixture's %s day zone through the pinned adapter",
    async (timezone) => {
      const transport = new SyntheticCampaignTransport({
        id,
        name: `provena:${id}:${id}`,
        status: 2,
        email_list: ["synthetic@example.invalid"],
      });
      const adapter = createInstantlySendingCampaign({
        apiKey: "synthetic-browser-day-credential",
        fetchApi: transport.fetch,
        telemetry: { record: vi.fn() },
      });
      expect(
        await adapter.configureCampaignDay(
          {
            campaignId: id,
            day: {
              policyDay: "2026-09-15",
              timezone,
              from: "00:00",
              to: "23:59",
              totalDailyLimit: 10,
            },
          },
          {
            correlationId: id,
            deadline: new Date(Date.now() + 10_000),
            idempotencyKey: id,
            providerConnectionId: id,
            reconciliationTag: "synthetic",
          },
        ),
      ).toMatchObject({ outcome: "accepted" });
      expect(transport.calls).toEqual(["update"]);
    },
  );
  it("records update and activation against the same owned fake resource", async () => {
    const transport = new SyntheticCampaignTransport({ id, status: 2 });
    await transport.fetch(url, {
      method: "PATCH",
      body: JSON.stringify({ daily_limit: 12, stop_on_reply: true }),
    });
    await transport.fetch(`${url}/activate`, { method: "POST" });
    expect(transport.campaign).toEqual({
      id,
      status: 1,
      daily_limit: 12,
      stop_on_reply: true,
    });
    await expect(
      transport.fetch("https://example.test/api/v2/campaigns/other"),
    ).rejects.toThrow();
  });
});
