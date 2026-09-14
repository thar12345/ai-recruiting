import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { info, warn } = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn() }));
vi.mock("../observability", () => ({ workflowsLogger: { info, warn } }));

import {
  createSendingCampaign,
  createSendingEnrollmentControl,
  createSendingInfrastructure,
  createSendingReleaseCampaign,
  sendingCampaignReadbackTelemetry,
} from "./sending-infrastructure";

describe("campaign readback telemetry", () => {
  it("records only the closed mismatch labels", () => {
    sendingCampaignReadbackTelemetry.recordMismatch([
      "dailyLimit",
      "sequences",
    ]);

    expect(warn).toHaveBeenCalledExactlyOnceWith(
      { mismatchFields: ["dailyLimit", "sequences"] },
      "sending_campaign_readback_mismatch",
    );
    expect(info).not.toHaveBeenCalled();
  });
});

describe("Instantly provider execution boundary", () => {
  it("keeps order, simulation, reconciliation, warm-up, and lead control unavailable with a retained key while the global gate is off", () => {
    const fetchApi = vi.fn();
    const config = {
      instantlyApiKey: "synthetic-key",
      instantlyProviderExecutionEnabled: false,
    } as const;

    expect(
      createSendingInfrastructure(config, {
        fetchApi,
        telemetry: { record: vi.fn() },
      }),
    ).toBeNull();
    expect(createSendingEnrollmentControl(config, { fetchApi })).toBeNull();
    expect(fetchApi).not.toHaveBeenCalled();
  });

  it("constructs the infrastructure adapter only when the global gate and key are both present", () => {
    const fetchApi = vi.fn();
    const port = createSendingInfrastructure(
      {
        instantlyApiKey: "synthetic-key",
        instantlyProviderExecutionEnabled: true,
      },
      { fetchApi, telemetry: { record: vi.fn() } },
    );

    expect(port?.provider).toBe("instantly");
    expect(fetchApi).not.toHaveBeenCalled();
  });
});

describe("SND-06 provider composition", () => {
  it.each([
    [false, undefined],
    [false, "synthetic-key"],
    [true, undefined],
  ] as const)(
    "is unavailable unless both exact gate and key are present",
    (snd06InactiveCampaignEnabled, instantlyApiKey) => {
      expect(
        createSendingCampaign(
          {
            instantlyProviderExecutionEnabled: true,
            snd06InactiveCampaignEnabled,
            ...(instantlyApiKey === undefined ? {} : { instantlyApiKey }),
          },
          { fetchApi: vi.fn() },
        ),
      ).toBeNull();
    },
  );

  it("projects the real adapter to the exact inactive-campaign capability set", () => {
    const fetchApi = vi.fn();
    const adapter = createSendingCampaign(
      {
        instantlyApiKey: "synthetic-key",
        instantlyProviderExecutionEnabled: true,
        snd06InactiveCampaignEnabled: true,
      },
      { fetchApi },
    );

    expect(adapter).not.toBeNull();
    expect(Object.keys(adapter ?? {}).sort()).toEqual([
      "createCampaign",
      "listCampaigns",
      "readCampaign",
      "updateCampaignSequence",
    ]);
    expect(Object.isFrozen(adapter)).toBe(true);
    expect(adapter).not.toHaveProperty("provider");
    expect(adapter).not.toHaveProperty("activateCampaign");
    expect(adapter).not.toHaveProperty("addLeads");
    expect(adapter).not.toHaveProperty("listLeads");
    expect(adapter).not.toHaveProperty("createWebhook");
    expect(adapter).not.toHaveProperty("listWebhooks");
    expect(adapter).not.toHaveProperty("fetchInboundPage");
    expect(adapter).not.toHaveProperty("fetchOutboundPage");
    expect(fetchApi).not.toHaveBeenCalled();
  });
});

describe("SND-09 provider composition", () => {
  it.each([
    [false, undefined],
    [false, "synthetic-key"],
    [true, undefined],
  ] as const)(
    "requires its own exact gate and key",
    (sendingReleaseEnabled, instantlyApiKey) => {
      expect(
        createSendingReleaseCampaign(
          {
            instantlyProviderExecutionEnabled: true,
            sendingReleaseEnabled,
            ...(instantlyApiKey === undefined ? {} : { instantlyApiKey }),
          },
          { fetchApi: vi.fn() },
        ),
      ).toBeNull();
    },
  );

  it("constructs the complete lead adapter without making a call", () => {
    const fetchApi = vi.fn();
    const port = createSendingReleaseCampaign(
      {
        sendingReleaseEnabled: true,
        instantlyApiKey: "synthetic-key",
        instantlyProviderExecutionEnabled: true,
      },
      { fetchApi },
    );
    expect(port?.provider).toBe("instantly");
    expect(typeof port?.addLeads).toBe("function");
    expect(typeof port?.listLeads).toBe("function");
    expect(fetchApi).not.toHaveBeenCalled();
  });

  it("keeps every Instantly adapter unavailable when the global execution gate is off", () => {
    const fetchApi = vi.fn();
    expect(
      createSendingCampaign(
        {
          instantlyApiKey: "synthetic-key",
          instantlyProviderExecutionEnabled: false,
          snd06InactiveCampaignEnabled: true,
        },
        { fetchApi },
      ),
    ).toBeNull();
    expect(
      createSendingReleaseCampaign(
        {
          instantlyApiKey: "synthetic-key",
          instantlyProviderExecutionEnabled: false,
          sendingReleaseEnabled: true,
        },
        { fetchApi },
      ),
    ).toBeNull();
    expect(fetchApi).not.toHaveBeenCalled();
  });
});
