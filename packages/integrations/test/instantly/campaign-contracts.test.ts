import { describe, expect, it, vi } from "vitest";
import type {
  ProviderCampaignSerialization,
  SendingCampaignDay,
} from "@provena/application";
import { inactiveCampaignReadbackMismatchFields } from "@provena/application";
import {
  createInstantlyReplySync,
  createInstantlySendingCampaign,
  type InstantlyCampaignTelemetryEvent,
} from "../../src/outreach/instantly/index.ts";
import {
  API_KEY,
  context,
  createFakeFetch,
  jsonResponse,
  type FakeRoute,
} from "./support.ts";

const CAMPAIGN = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const INBOX = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const LEAD = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const ENROLLMENT = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const NEXT = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const EMAIL = "candidate@example.invalid";
const MAILBOX = "sender@example.invalid";
const URL = "https://hooks.example.invalid/api/webhooks/instantly/test";
const SECRET = "synthetic-webhook-secret";
const FROM = "2026-09-07T00:00:00Z";
const THROUGH = "2026-09-08T00:00:00Z";
const NAME = `provena:${CAMPAIGN}:${INBOX}`;
const DAY: SendingCampaignDay = {
  policyDay: "2026-09-07",
  timezone: "America/Chicago",
  from: "08:00",
  to: "16:00",
  totalDailyLimit: 30,
};
const COPY: ProviderCampaignSerialization = {
  serializerVersion: "sending-copy-v1",
  sourceVersionId: CAMPAIGN,
  senderSnapshot: {
    inboxId: INBOX,
    firstName: "Synthetic",
    lastName: "Sender",
    title: "Recruiter",
    companyName: "Example",
  },
  roleTitle: "Engineer",
  sourceSteps: [
    { sourceStepId: CAMPAIGN, position: 1, dayOffset: 0 },
    { sourceStepId: INBOX, position: 2, dayOffset: 3 },
  ],
  sequences: [
    {
      steps: [
        {
          type: "email",
          delay: 3,
          delay_unit: "days",
          variants: [{ subject: "Hello", body: "<p>Hello {{firstName}}</p>" }],
        },
        {
          type: "email",
          delay: 0,
          delay_unit: "days",
          variants: [{ subject: "", body: "<p>Following up</p>" }],
        },
      ],
    },
  ],
  payloadSha256: "a".repeat(64),
};
const PAGE = { cursor: null, previousCursors: [], limit: 10 };
const MAIL_PAGE = {
  ...PAGE,
  campaignId: CAMPAIGN,
  mailboxEmail: MAILBOX,
  createdFrom: FROM,
  createdThrough: THROUGH,
};
const markDispatched = async () => ({ outcome: "marked" as const });
function campaign(overrides: Record<string, unknown> = {}) {
  return {
    id: CAMPAIGN,
    name: NAME,
    status: 0,
    email_list: [MAILBOX],
    daily_limit: 30,
    daily_max_leads: 30,
    stop_on_reply: true,
    open_tracking: false,
    link_tracking: false,
    insert_unsubscribe_header: false,
    sequences: COPY.sequences,
    campaign_schedule: {
      start_date: DAY.policyDay,
      end_date: DAY.policyDay,
      schedules: [
        {
          name: "day",
          timezone: DAY.timezone,
          timing: { from: DAY.from, to: DAY.to },
          days: { "1": true },
        },
      ],
    },
    ...overrides,
  };
}
function lead(overrides: Record<string, unknown> = {}) {
  return {
    id: LEAD,
    campaign: CAMPAIGN,
    email: EMAIL,
    status: 1,
    email_reply_count: 0,
    lt_interest_status: null,
    payload: { provena_enrollment_id: ENROLLMENT },
    status_summary: {},
    ...overrides,
  };
}
function mail(overrides: Record<string, unknown> = {}) {
  return {
    id: LEAD,
    message_id: "<synthetic@example.invalid>",
    thread_id: "provider-thread",
    campaign_id: CAMPAIGN,
    lead_id: LEAD,
    lead: EMAIL,
    eaccount: MAILBOX,
    timestamp_created: "2026-09-07T10:00:00Z",
    timestamp_email: "2026-09-07T09:59:58Z",
    subject: "Synthetic mail",
    from_address_email: EMAIL,
    to_address_email_list: MAILBOX,
    body: { text: "Synthetic body", html: "<p>Synthetic body</p>" },
    step: "1",
    ue_type: 2,
    ...overrides,
  };
}
function webhook(overrides: Record<string, unknown> = {}) {
  return {
    id: INBOX,
    campaign: null,
    target_hook_url: URL,
    event_type: "all_events",
    status: 1,
    headers: { Authorization: `Bearer ${SECRET}` },
    ...overrides,
  };
}
function harness(route: FakeRoute, now?: () => number) {
  const transport = createFakeFetch(route);
  const events: InstantlyCampaignTelemetryEvent[] = [];
  return {
    ...transport,
    events,
    adapter: createInstantlySendingCampaign({
      apiKey: API_KEY,
      fetchApi: transport.fetchApi,
      ...(now === undefined ? {} : { now }),
      telemetry: { record: (event) => events.push(event) },
    }),
  };
}

describe("campaign contracts over the pinned SDK", () => {
  it("creates inactive with one mailbox, exact canonical copy and a total day allowance", async () => {
    const h = harness(() => jsonResponse(campaign()));
    const result = await h.adapter.createCampaign(
      { name: NAME, mailboxEmail: MAILBOX, copy: COPY, day: DAY },
      context(),
    );
    expect(result).toMatchObject({
      outcome: "accepted",
      value: { status: "draft", day: DAY },
    });
    expect(h.requests).toHaveLength(1);
    expect(h.requests[0]).toMatchObject({
      method: "POST",
      body: {
        name: NAME,
        email_list: [MAILBOX],
        sequences: COPY.sequences,
        daily_limit: 30,
        daily_max_leads: 30,
        stop_on_reply: true,
        open_tracking: false,
        link_tracking: false,
        insert_unsubscribe_header: false,
        campaign_schedule: {
          start_date: "2026-09-07",
          end_date: "2026-09-07",
          schedules: [
            {
              name: "Provena authorized day",
              timezone: "America/Chicago",
              timing: { from: "08:00", to: "16:00" },
              days: {
                "0": false,
                "1": true,
                "2": false,
                "3": false,
                "4": false,
                "5": false,
                "6": false,
              },
            },
          ],
        },
      },
    });
    expect(h.requests[0]?.url.pathname).toBe("/api/v2/campaigns");
    expect(JSON.stringify(h.requests[0]?.body)).not.toContain("_1");
  });
  it("preserves an empty first subject through create, update and readback", async () => {
    const copy: ProviderCampaignSerialization = {
      ...COPY,
      sequences: [
        {
          steps: COPY.sequences[0].steps.map((step) => ({
            ...step,
            variants: [{ ...step.variants[0], subject: "" }],
          })),
        },
      ],
    };
    const h = harness(() =>
      jsonResponse(campaign({ sequences: copy.sequences })),
    );
    expect(
      await h.adapter.createCampaign(
        { name: NAME, mailboxEmail: MAILBOX, copy, day: DAY },
        context(),
      ),
    ).toMatchObject({ outcome: "accepted" });
    expect(
      await h.adapter.updateCampaignSequence(
        { campaignId: CAMPAIGN, copy },
        context(),
      ),
    ).toMatchObject({ outcome: "accepted" });
    for (const request of h.requests) {
      expect(request.body).toMatchObject({ sequences: copy.sequences });
    }
    expect(h.requests.map((request) => request.method)).toEqual([
      "POST",
      "PATCH",
    ]);
  });

  it.each([1, 2, 3, 999])(
    "does not certify an unexpectedly non-draft create response %i",
    async (status) => {
      const h = harness(() => jsonResponse(campaign({ status })));
      expect(
        await h.adapter.createCampaign(
          { name: NAME, mailboxEmail: MAILBOX, copy: COPY, day: DAY },
          context(),
        ),
      ).toMatchObject({ outcome: "ambiguous" });
      expect(h.requests).toHaveLength(1);
    },
  );
  it.each([10, 14, 18, 22, 26, 30, 7, 60, 150])(
    "configures total allowance %i unchanged, never account limits or headroom",
    async (limit) => {
      const h = harness(() => jsonResponse(campaign({ daily_limit: limit })));
      await h.adapter.configureCampaignDay(
        { campaignId: CAMPAIGN, day: { ...DAY, totalDailyLimit: limit } },
        context(),
      );
      expect(h.requests[0]).toMatchObject({
        method: "PATCH",
        body: { daily_limit: limit, daily_max_leads: Math.max(30, limit) },
      });
      expect(h.requests[0]?.url.pathname).toBe(`/api/v2/campaigns/${CAMPAIGN}`);
    },
  );
  it.each(["2026-09-22", "2026-09-23", "2026-09-24"])(
    "translates Tokyo to an SDK-supported equivalent window on %s",
    async (policyDay) => {
      const requested = {
        ...DAY,
        policyDay,
        timezone: "Asia/Tokyo",
        totalDailyLimit: 3,
      };
      const h = harness(({ body }) =>
        jsonResponse(campaign(body as Record<string, unknown>)),
      );
      expect(
        await h.adapter.configureCampaignDay(
          { campaignId: CAMPAIGN, day: requested },
          context(),
        ),
      ).toMatchObject({ outcome: "accepted", value: { day: requested } });
      expect(h.requests).toHaveLength(1);
      expect(h.requests[0]?.body).toMatchObject({
        daily_limit: 3,
        campaign_schedule: {
          start_date: policyDay,
          end_date: policyDay,
          schedules: [
            {
              name: "Provena authorized day [tz=Asia/Tokyo]",
              timezone: "Asia/Dili",
              timing: { from: "08:00", to: "16:00" },
            },
          ],
        },
      });
    },
  );
  it.each(["2026-01-12", "2026-07-13"])(
    "preserves London policy identity across seasonal offsets on %s",
    async (policyDay) => {
      const requested = { ...DAY, policyDay, timezone: "Europe/London" };
      const h = harness(({ body }) =>
        jsonResponse(campaign(body as Record<string, unknown>)),
      );
      expect(
        await h.adapter.configureCampaignDay(
          { campaignId: CAMPAIGN, day: requested },
          context(),
        ),
      ).toMatchObject({ outcome: "accepted", value: { day: requested } });
      expect(h.requests).toHaveLength(1);
    },
  );
  it.each([
    ["Provena authorized day [tz=Asia/Tokyo]", "America/Chicago", null],
    ["Provena authorized day [tz=Asia/Tokyo", "Asia/Dili", null],
    ["Provena authorized day [tz=not-a-zone]", "Asia/Dili", null],
    ["Provena authorized day", "Asia/Dili", "Asia/Dili"],
    ["Provena authorized day [tz=Asia/Tokyo]", "Asia/Dili", "Asia/Tokyo"],
  ])(
    "requires physical equivalence before trusting marker %s with %s",
    async (name, timezone, expected) => {
      const raw = campaign();
      raw.campaign_schedule.schedules[0]!.name = name;
      raw.campaign_schedule.schedules[0]!.timezone = timezone;
      const h = harness(() => jsonResponse(raw));
      expect(await h.adapter.readCampaign(CAMPAIGN, context())).toMatchObject({
        outcome: "accepted",
        value: {
          day: expected === null ? null : { ...DAY, timezone: expected },
        },
      });
    },
  );
  it("refuses a nonexistent DST window before sending a request", async () => {
    const h = harness(() => jsonResponse(campaign()));
    expect(
      await h.adapter.configureCampaignDay(
        {
          campaignId: CAMPAIGN,
          day: {
            ...DAY,
            policyDay: "2026-03-08",
            timezone: "America/New_York",
            from: "02:15",
            to: "03:15",
          },
        },
        context(),
      ),
    ).toMatchObject({
      outcome: "rejected",
      errorCode: "provider_request_invalid",
    });
    expect(h.requests).toHaveLength(0);
  });
  it.each([0, -1, 151, 2.5, NaN])(
    "refuses an unsupported total allowance %s before HTTP",
    async (limit) => {
      const h = harness(() => jsonResponse(campaign()));
      expect(
        await h.adapter.configureCampaignDay(
          { campaignId: CAMPAIGN, day: { ...DAY, totalDailyLimit: limit } },
          context(),
        ),
      ).toMatchObject({
        outcome: "rejected",
        errorCode: "provider_request_invalid",
      });
      expect(h.requests).toHaveLength(0);
    },
  );
  it.each([
    { policyDay: "2026-02-30" },
    { timezone: "not-a-zone" },
    { from: "16:00", to: "08:00" },
    { to: "24:00" },
  ])("refuses malformed day windows %j", async (change) => {
    const h = harness(() => jsonResponse(campaign()));
    expect(
      await h.adapter.configureCampaignDay(
        { campaignId: CAMPAIGN, day: { ...DAY, ...change } },
        context(),
      ),
    ).toMatchObject({ outcome: "rejected" });
    expect(h.requests).toHaveLength(0);
  });
  it("reasserts only the canonical sequence and full safe-switch set", async () => {
    const h = harness(() => jsonResponse(campaign()));
    await h.adapter.updateCampaignSequence(
      { campaignId: CAMPAIGN, copy: COPY },
      context(),
    );
    expect(h.requests[0]?.body).toEqual({
      sequences: COPY.sequences,
      is_evergreen: false,
      stop_on_reply: true,
      open_tracking: false,
      link_tracking: false,
      insert_unsubscribe_header: false,
    });
  });
  it.each([
    ["activateCampaign", "activate", 1],
    ["pauseCampaign", "pause", 2],
  ] as const)(
    "%s performs one explicit SDK mutation",
    async (method, path, status) => {
      const h = harness(() => jsonResponse(campaign({ status })));
      expect(await h.adapter[method](CAMPAIGN, context())).toMatchObject({
        outcome: "accepted",
        value: { rawStatus: status },
      });
      expect(h.requests[0]?.url.pathname).toBe(
        `/api/v2/campaigns/${CAMPAIGN}/${path}`,
      );
      expect(h.requests).toHaveLength(1);
    },
  );
  it("preserves unknown statuses and missing readback operands without ready defaults", async () => {
    const h = harness(() =>
      jsonResponse({ id: CAMPAIGN, name: NAME, status: 876 }),
    );
    expect(await h.adapter.readCampaign(CAMPAIGN, context())).toMatchObject({
      outcome: "accepted",
      value: {
        status: "unknown",
        rawStatus: 876,
        day: null,
        mailboxEmails: null,
        dailyLimit: null,
        stopOnReply: null,
      },
    });
    expect(h.events[0]?.unknownEnumCount).toBe(1);
  });
  it("exposes the three omitted switches observed on a real newly created draft to launch verification", async () => {
    // The local Instantly read on 2026-09-21 omitted these keys entirely.
    // Keep this response independent of the switches sent by create/update.
    const observedDraft = campaign({
      is_evergreen: undefined,
      link_tracking: undefined,
      insert_unsubscribe_header: undefined,
    });
    const h = harness(() => jsonResponse(observedDraft));
    const result = await h.adapter.readCampaign(CAMPAIGN, context());
    expect(result.outcome).toBe("accepted");
    if (result.outcome !== "accepted") throw new Error("Expected draft read");
    expect(
      inactiveCampaignReadbackMismatchFields(result.value, CAMPAIGN, {
        name: NAME,
        mailboxEmail: MAILBOX,
        copy: COPY,
        day: DAY,
      }),
    ).toEqual(["evergreen", "linkTracking", "unsubscribeHeader"]);
    expect(h.requests).toHaveLength(1);
  });
  it("keeps duplicate-name rows for full-traversal create reconciliation", async () => {
    const h = harness(() =>
      jsonResponse({
        items: [campaign(), campaign({ id: INBOX })],
        next_starting_after: NEXT,
      }),
    );
    expect(
      await h.adapter.listCampaigns({ ...PAGE, name: NAME }, context()),
    ).toMatchObject({
      outcome: "accepted",
      value: {
        items: [{ id: CAMPAIGN }, { id: INBOX }],
        nextCursor: NEXT,
        pagination: "more",
      },
    });
  });
  it("refuses a readback for a different campaign", async () => {
    const h = harness(() => jsonResponse(campaign({ id: INBOX })));
    expect(await h.adapter.readCampaign(CAMPAIGN, context())).toMatchObject({
      outcome: "rejected",
      errorCode: "provider_response_malformed",
    });
    expect(await h.adapter.pauseCampaign(CAMPAIGN, context())).toMatchObject({
      outcome: "ambiguous",
    });
  });
});

describe("campaign-scoped lead contracts", () => {
  const INPUT = {
    campaignId: CAMPAIGN,
    leads: [
      {
        enrollmentId: ENROLLMENT,
        email: EMAIL,
        firstName: "Synthetic",
        lastName: null,
      },
    ],
  };
  it("cannot perform a lead mutation without a durable dispatch boundary", async () => {
    const h = harness(() =>
      jsonResponse({
        status: "success",
        total_sent: 1,
        leads_uploaded: 1,
        skipped_count: 0,
      }),
    );

    // @ts-expect-error The mutation contract requires the durable boundary.
    expect(await h.adapter.addLeads(INPUT, context())).toEqual({
      outcome: "not_dispatched",
      reasonCode: "dispatch_boundary_required",
    });
    expect(h.requests).toHaveLength(0);
  });
  it.each([
    ["undefined", async () => undefined],
    ["empty", async () => ({})],
    ["unknown", async () => ({ outcome: "unknown" })],
  ])(
    "refuses a malformed %s dispatch-boundary result",
    async (_name, boundary) => {
      const h = harness(() =>
        jsonResponse({
          status: "success",
          total_sent: 1,
          leads_uploaded: 1,
          skipped_count: 0,
        }),
      );

      expect(
        await h.adapter.addLeads(INPUT, context(), boundary as never),
      ).toEqual({
        outcome: "not_dispatched",
        reasonCode: "dispatch_boundary_invalid",
      });
      expect(h.requests).toHaveLength(0);
      expect(h.events[0]).toMatchObject({
        code: "dispatch_boundary_invalid",
        outcome: "not_dispatched",
        statusBucket: "no_response",
      });
    },
  );
  it("checks deadline viability before persisting the dispatch marker", async () => {
    const h = harness(() =>
      jsonResponse({
        status: "success",
        total_sent: 1,
        leads_uploaded: 1,
        skipped_count: 0,
      }),
    );
    const boundary = vi.fn(async () => ({ outcome: "marked" as const }));

    expect(
      await h.adapter.addLeads(
        INPUT,
        context({ deadline: new Date(0) }),
        boundary,
      ),
    ).toEqual({
      outcome: "not_dispatched",
      reasonCode: "provider_deadline_expired_before_call",
    });
    expect(boundary).not.toHaveBeenCalled();
    expect(h.requests).toHaveLength(0);
    expect(h.events[0]).toMatchObject({
      code: "provider_deadline_expired_before_call",
      outcome: "not_dispatched",
      statusBucket: "no_response",
    });
  });
  it("keeps expiration after the marker in the reconcile-only ambiguity window", async () => {
    const times = [0, 0, 200];
    const h = harness(
      () =>
        jsonResponse({
          status: "success",
          total_sent: 1,
          leads_uploaded: 1,
          skipped_count: 0,
        }),
      () => times.shift() ?? 200,
    );
    const boundary = vi.fn(async () => ({ outcome: "marked" as const }));

    expect(
      await h.adapter.addLeads(
        INPUT,
        context({ deadline: new Date(100) }),
        boundary,
      ),
    ).toEqual({
      outcome: "ambiguous",
      reasonCode: "provider_deadline_expired_before_call",
    });
    expect(boundary).toHaveBeenCalledTimes(1);
    expect(h.requests).toHaveLength(0);
  });
  it("validates locally before crossing the durable dispatch boundary", async () => {
    const h = harness(() => jsonResponse({}));
    const boundary = vi.fn(async () => ({ outcome: "marked" as const }));

    expect(
      await h.adapter.addLeads(
        { ...INPUT, leads: [{ ...INPUT.leads[0]!, firstName: "<unsafe>" }] },
        context(),
        boundary,
      ),
    ).toMatchObject({
      outcome: "rejected",
      kind: "invalid_request",
      retryable: false,
    });
    expect(boundary).not.toHaveBeenCalled();
    expect(h.requests).toHaveLength(0);
  });

  it("refuses transport when the durable dispatch boundary is not marked", async () => {
    const h = harness(() => jsonResponse({}));
    const boundary = vi.fn(async () => ({
      outcome: "not_started" as const,
      reasonCode: "dispatch_marker_stale",
    }));

    expect(await h.adapter.addLeads(INPUT, context(), boundary)).toEqual({
      outcome: "not_dispatched",
      reasonCode: "dispatch_marker_stale",
    });
    expect(boundary).toHaveBeenCalledTimes(1);
    expect(h.requests).toHaveLength(0);
    expect(h.events[0]).toMatchObject({
      code: "dispatch_marker_stale",
      outcome: "not_dispatched",
      statusBucket: "no_response",
    });
  });

  it("marks immediately before transport and keeps malformed success ambiguous", async () => {
    const h = harness(() => jsonResponse({ status: "success" }));
    const boundary = vi.fn(async () => {
      expect(h.requests).toHaveLength(0);
      return { outcome: "marked" as const };
    });

    expect(await h.adapter.addLeads(INPUT, context(), boundary)).toMatchObject({
      outcome: "ambiguous",
    });
    expect(boundary).toHaveBeenCalledTimes(1);
    expect(h.requests).toHaveLength(1);
  });

  it.each([
    [400, "invalid_request"],
    [401, "unauthorized"],
    [409, "conflict"],
  ] as const)(
    "returns a definite non-retryable lead-add HTTP%i as %s",
    async (status, kind) => {
      const h = harness(() => jsonResponse({ message: "synthetic" }, status));
      const boundary = vi.fn(async () => ({ outcome: "marked" as const }));

      expect(
        await h.adapter.addLeads(INPUT, context(), boundary),
      ).toMatchObject({ outcome: "rejected", kind, retryable: false });
      expect(boundary).toHaveBeenCalledTimes(1);
      expect(h.requests).toHaveLength(1);
    },
  );
  it.each([
    '<a href="https://example.invalid">Synthetic</a>',
    "&lt;Synthetic&gt;",
    "&#60;Synthetic",
    "Ｓｙｎｔｈｅｔｉｃ＜name＞",
    "A",
    "  Synthetic",
    "{first_name}",
  ])(
    "refuses unsafe or noncanonical first name %s before HTTP",
    async (firstName) => {
      const h = harness(() =>
        jsonResponse({
          status: "success",
          total_sent: 1,
          leads_uploaded: 1,
          skipped_count: 0,
        }),
      );
      expect(
        await h.adapter.addLeads(
          {
            ...INPUT,
            leads: [
              {
                enrollmentId: ENROLLMENT,
                email: EMAIL,
                firstName,
                lastName: null,
              },
            ],
          },
          context(),
          markDispatched,
        ),
      ).toMatchObject({
        outcome: "rejected",
        errorCode: "provider_request_invalid",
      });
      expect(h.requests).toHaveLength(0);
    },
  );
  it.each(["Élodie", "李明", "محمد", "O'Connor"])(
    "preserves plain Unicode name %s",
    async (firstName) => {
      const h = harness(() =>
        jsonResponse({
          status: "success",
          total_sent: 1,
          leads_uploaded: 1,
          skipped_count: 0,
        }),
      );
      expect(
        await h.adapter.addLeads(
          {
            ...INPUT,
            leads: [
              {
                enrollmentId: ENROLLMENT,
                email: EMAIL,
                firstName,
                lastName: "李",
              },
            ],
          },
          context(),
          markDispatched,
        ),
      ).toMatchObject({ outcome: "accepted" });
      expect(h.requests[0]?.body).toMatchObject({
        leads: [{ first_name: firstName, last_name: "李" }],
      });
    },
  );
  it("refuses unsafe optional surname and contradictory aggregate counts", async () => {
    const h = harness(() =>
      jsonResponse({
        status: "success",
        total_sent: 1,
        leads_uploaded: 1,
        skipped_count: 1,
      }),
    );
    expect(
      await h.adapter.addLeads(INPUT, context(), markDispatched),
    ).toMatchObject({
      outcome: "ambiguous",
    });
    expect(
      await h.adapter.addLeads(
        {
          ...INPUT,
          leads: [
            {
              enrollmentId: ENROLLMENT,
              email: EMAIL,
              firstName: "Synthetic",
              lastName: "<b>Name</b>",
            },
          ],
        },
        context(),
        markDispatched,
      ),
    ).toMatchObject({
      outcome: "rejected",
      errorCode: "provider_request_invalid",
    });
    expect(h.requests).toHaveLength(1);
  });
  it("writes custom_variables, disables enrichment and preserves count-only uncertainty", async () => {
    const h = harness(() =>
      jsonResponse({
        status: "success",
        total_sent: 1,
        leads_uploaded: 1,
        skipped_count: 0,
      }),
    );
    expect(await h.adapter.addLeads(INPUT, context(), markDispatched)).toEqual({
      outcome: "accepted",
      value: { requested: 1, uploaded: 1, skipped: 0, created: [] },
    });
    expect(h.requests[0]?.body).toEqual({
      campaign_id: CAMPAIGN,
      leads: [
        {
          email: EMAIL,
          first_name: "Synthetic",
          custom_variables: { provena_enrollment_id: ENROLLMENT },
        },
      ],
      verify_leads_on_import: false,
      skip_if_in_workspace: false,
      skip_if_in_campaign: false,
      skip_if_in_list: false,
    });
    expect(h.requests[0]?.url.pathname).toBe("/api/v2/leads/add");
  });
  it("retains optional per-item receipts but refuses contradictory indices", async () => {
    const valid = {
      status: "success",
      total_sent: 1,
      leads_uploaded: 1,
      skipped_count: 0,
      created_leads: [{ id: LEAD, email: EMAIL, index: 0 }],
    };
    expect(
      await harness(() => jsonResponse(valid)).adapter.addLeads(
        INPUT,
        context(),
        markDispatched,
      ),
    ).toMatchObject({
      outcome: "accepted",
      value: { created: valid.created_leads },
    });
    expect(
      await harness(() =>
        jsonResponse({
          ...valid,
          created_leads: [{ id: LEAD, email: EMAIL, index: 1 }],
        }),
      ).adapter.addLeads(INPUT, context(), markDispatched),
    ).toMatchObject({ outcome: "ambiguous" });
  });
  it("preserves mixed-case provider addresses after case-insensitive scope validation", async () => {
    const h = harness(() =>
      jsonResponse({ items: [lead({ email: EMAIL.toUpperCase() })] }),
    );
    expect(
      await h.adapter.listLeads(
        { ...PAGE, campaignId: CAMPAIGN, emails: [EMAIL] },
        context(),
      ),
    ).toMatchObject({
      outcome: "accepted",
      value: {
        items: [{ email: EMAIL.toUpperCase(), enrollmentId: ENROLLMENT }],
      },
    });
  });
  it.each([
    null,
    {},
    { provena_enrollment_id: "not-an-id" },
    { another_owner: ENROLLMENT },
  ])("does not invent ownership from missing metadata %j", async (payload) => {
    const h = harness(() => jsonResponse({ items: [lead({ payload })] }));
    expect(
      await h.adapter.listLeads(
        { ...PAGE, campaignId: CAMPAIGN, emails: [EMAIL] },
        context(),
      ),
    ).toMatchObject({
      outcome: "accepted",
      value: { items: [{ enrollmentId: null }] },
    });
  });
  it.each([INBOX, "0_0_0", "0_2_0"])(
    "reads exact enrollment metadata and observed step/status evidence for %s",
    async (stepId) => {
      const h = harness(() =>
        jsonResponse({
          items: [
            lead({
              status_summary: {
                lastStep: {
                  stepID: stepId,
                  from: "campaign",
                  timestamp_executed: FROM,
                },
              },
            }),
          ],
        }),
      );
      expect(
        await h.adapter.listLeads(
          { ...PAGE, campaignId: CAMPAIGN, emails: [EMAIL] },
          context(),
        ),
      ).toMatchObject({
        outcome: "accepted",
        value: {
          items: [
            {
              enrollmentId: ENROLLMENT,
              lastStep: { id: stepId, source: "campaign", executedAt: FROM },
            },
          ],
        },
      });
      expect(h.requests[0]?.body).toEqual({
        campaign: CAMPAIGN,
        contacts: [EMAIL],
        limit: 10,
      });
    },
  );
  it.each([
    ["stopLead", -1],
    ["resumeLead", null],
  ] as const)("%s always supplies campaign scope", async (method, interest) => {
    const h = harness(() => jsonResponse({ message: "accepted" }, 202));
    expect(
      await h.adapter[method](
        { campaignId: CAMPAIGN, email: EMAIL },
        context(),
      ),
    ).toEqual({ outcome: "accepted", value: { acknowledged: true } });
    expect(h.requests[0]?.body).toEqual({
      campaign_id: CAMPAIGN,
      lead_email: EMAIL,
      interest_value: interest,
    });
    expect(h.requests[0]?.method).toBe("POST");
  });
  it("refuses an absent campaign before HTTP", async () => {
    const h = harness(() => jsonResponse({ message: "accepted" }));
    expect(
      await h.adapter.stopLead({ campaignId: "", email: EMAIL }, context()),
    ).toMatchObject({ outcome: "rejected" });
    expect(h.requests).toHaveLength(0);
  });
});

describe("complete mail page boundary and legacy compatibility", () => {
  it.each(["2026-09-07T10:00:00.123Z", "opaque cursor+/=="])(
    "round-trips opaque pagination token %s unchanged",
    async (cursor) => {
      const h = harness((request) =>
        jsonResponse(
          request.url.searchParams.has("starting_after")
            ? { items: [] }
            : { items: [mail()], next_starting_after: cursor },
        ),
      );
      expect(
        await h.adapter.fetchInboundPage(MAIL_PAGE, context()),
      ).toMatchObject({
        outcome: "accepted",
        value: { nextCursor: cursor, pagination: "more" },
      });
      expect(
        await h.adapter.fetchInboundPage({ ...MAIL_PAGE, cursor }, context()),
      ).toMatchObject({
        outcome: "accepted",
        value: { pagination: "exhausted" },
      });
      expect(h.requests[1]?.url.searchParams.get("starting_after")).toBe(
        cursor,
      );
      const repeated = harness(() =>
        jsonResponse({ items: [mail()], next_starting_after: cursor }),
      );
      expect(
        await repeated.adapter.fetchInboundPage(
          { ...MAIL_PAGE, previousCursors: [cursor] },
          context(),
        ),
      ).toMatchObject({ outcome: "rejected" });
    },
  );
  it.each([
    ["fetchInboundPage", "received", "inbound"],
    ["fetchOutboundPage", "sent", "outbound"],
  ] as const)(
    "%s requests full chronological pages",
    async (method, emailType, direction) => {
      const h = harness(() =>
        jsonResponse({ items: [mail()], next_starting_after: NEXT }),
      );
      expect(await h.adapter[method](MAIL_PAGE, context())).toMatchObject({
        outcome: "accepted",
        value: {
          pagination: "more",
          nextCursor: NEXT,
          items: [
            {
              direction,
              occurredAt: "2026-09-07T09:59:58Z",
              createdAt: "2026-09-07T10:00:00Z",
              bodyText: "Synthetic body",
              bodyHtml: "<p>Synthetic body</p>",
            },
          ],
        },
      });
      expect(Object.fromEntries(h.requests[0]?.url.searchParams ?? [])).toEqual(
        {
          email_type: emailType,
          campaign_id: CAMPAIGN,
          eaccount: MAILBOX,
          min_timestamp_created: FROM,
          max_timestamp_created: THROUGH,
          limit: "10",
          preview_only: "false",
          mode: "emode_all",
          latest_of_thread: "false",
          scheduled_only: "false",
          sort_order: "asc",
        },
      );
    },
  );
  it("preserves null provider links for future provisional matching", async () => {
    const h = harness(() =>
      jsonResponse({
        items: [
          mail({
            thread_id: null,
            campaign_id: null,
            lead_id: null,
            lead: null,
            from_address_email: null,
            step: null,
          }),
        ],
      }),
    );
    expect(
      await h.adapter.fetchInboundPage(MAIL_PAGE, context()),
    ).toMatchObject({
      outcome: "accepted",
      value: {
        pagination: "exhausted",
        items: [
          {
            externalConversationId: null,
            campaignId: null,
            leadId: null,
            leadEmail: null,
            fromEmail: null,
            providerStep: null,
          },
        ],
      },
    });
  });
  it.each([
    { thread_id: 10 },
    { campaign_id: "wrong" },
    { eaccount: "other@example.invalid" },
    { campaign_id: INBOX },
    { timestamp_created: "2026-09-01T00:00:00Z" },
    { body: {} },
    { to_address_email_list: "bad address" },
  ])("refuses a malformed or out-of-scope whole page %j", async (change) => {
    const h = harness(() =>
      jsonResponse({ items: [mail(), mail({ ...change, id: NEXT })] }),
    );
    expect(
      await h.adapter.fetchInboundPage(MAIL_PAGE, context()),
    ).toMatchObject({
      outcome: "rejected",
      errorCode: "provider_response_malformed",
    });
  });
  it.each([
    { items: [mail()], next_starting_after: NEXT },
    { items: [mail()], next_starting_after: INBOX },
    { items: [], next_starting_after: LEAD },
    { items: [mail()], has_more: true },
    { items: [mail(), mail()] },
  ])(
    "refuses repeated, cyclic, empty-continuation or truncated pages %j",
    async (body) => {
      const h = harness(() => jsonResponse(body));
      expect(
        await h.adapter.fetchInboundPage(
          { ...MAIL_PAGE, cursor: NEXT, previousCursors: [INBOX] },
          context(),
        ),
      ).toMatchObject({ outcome: "rejected" });
    },
  );
  it("follows returned cursors without dropping earlier pages", async () => {
    const h = harness((request) =>
      jsonResponse(
        request.url.searchParams.has("starting_after")
          ? {
              items: [
                mail({ id: INBOX, message_id: "<second@example.invalid>" }),
              ],
            }
          : { items: [mail()], next_starting_after: NEXT },
      ),
    );
    const first = await h.adapter.fetchOutboundPage(MAIL_PAGE, context());
    expect(first.outcome).toBe("accepted");
    const second = await h.adapter.fetchOutboundPage(
      { ...MAIL_PAGE, cursor: NEXT },
      context(),
    );
    expect(second).toMatchObject({
      outcome: "accepted",
      value: { pagination: "exhausted", items: [{ id: INBOX }] },
    });
    expect(h.requests[1]?.url.searchParams.get("starting_after")).toBe(NEXT);
  });
  it("refuses contradictory endpoint exhaustion and over-limit pages", async () => {
    const contradictory = harness(() =>
      jsonResponse({
        items: [mail()],
        next_starting_after: NEXT,
        has_more: false,
      }),
    );
    expect(
      await contradictory.adapter.fetchInboundPage(MAIL_PAGE, context()),
    ).toMatchObject({ outcome: "rejected" });
    const oversized = harness(() =>
      jsonResponse({ items: [mail(), mail({ id: NEXT })] }),
    );
    expect(
      await oversized.adapter.fetchInboundPage(
        { ...MAIL_PAGE, limit: 1 },
        context(),
      ),
    ).toMatchObject({ outcome: "rejected" });
  });
  it("keeps the legacy port content-free and cursor-free for an unattributable page", async () => {
    const h = harness(() =>
      jsonResponse({
        items: [mail(), mail({ id: NEXT, thread_id: null })],
        next_starting_after: INBOX,
      }),
    );
    const legacy = createInstantlyReplySync(
      h.adapter,
      { campaignId: CAMPAIGN, mailboxEmail: MAILBOX },
      () => new Date(THROUGH),
    );
    await expect(
      legacy.fetchPage(
        { cursor: null, overlapFrom: new Date(FROM), limit: 10 },
        context(),
      ),
    ).rejects.toMatchObject({
      message: "provider_reply_page_unattributable",
      retryable: false,
    });
  });
  it("maps the complete attributable legacy page and its endpoint watermark", async () => {
    const h = harness(() => jsonResponse({ items: [mail()] }));
    const legacy = createInstantlyReplySync(
      h.adapter,
      { campaignId: CAMPAIGN, mailboxEmail: MAILBOX },
      () => new Date(THROUGH),
    );
    expect(
      await legacy.fetchPage(
        { cursor: null, overlapFrom: new Date(FROM), limit: 10 },
        context(),
      ),
    ).toMatchObject({
      nextCursor: null,
      watermarkAt: new Date(THROUGH),
      observations: [
        {
          body: "Synthetic body",
          externalConversationId: "provider-thread",
          occurredAt: new Date("2026-09-07T09:59:58Z"),
        },
      ],
    });
  });
});

describe("webhook metadata operations", () => {
  it.each(["readWebhook", "resumeWebhook"] as const)(
    "%s refuses an unrelated registration id",
    async (method) => {
      const h = harness(() => jsonResponse(webhook({ id: NEXT })));
      expect(await h.adapter[method](INBOX, context())).toMatchObject({
        outcome: method === "readWebhook" ? "rejected" : "ambiguous",
      });
    },
  );
  it.each([
    [1, "active"],
    [-1, "disabled"],
    [123, "unknown"],
    [null, "unknown"],
  ] as const)(
    "maps webhook status %s to %s lifecycle",
    async (status, lifecycle) => {
      const h = harness(() => jsonResponse(webhook({ status })));
      expect(await h.adapter.readWebhook(INBOX, context())).toMatchObject({
        outcome: "accepted",
        value: { lifecycle, rawStatus: status },
      });
    },
  );
  it.each([
    { id: NEXT },
    { campaign: CAMPAIGN },
    { target_hook_url: "https://other.example.invalid/hook" },
  ])(
    "updateWebhook keeps mismatched association ambiguous %j",
    async (override) => {
      const h = harness(() => jsonResponse(webhook(override)));
      expect(
        await h.adapter.updateWebhook(
          { id: INBOX, campaignId: null, targetUrl: URL, bearerSecret: SECRET },
          context(),
        ),
      ).toMatchObject({ outcome: "ambiguous" });
    },
  );
  it.each([
    { campaign: CAMPAIGN },
    { target_hook_url: "https://other.example.invalid/hook" },
  ])(
    "createWebhook keeps mismatched association ambiguous %j",
    async (override) => {
      const h = harness(() => jsonResponse(webhook(override)));
      expect(
        await h.adapter.createWebhook(
          { campaignId: null, targetUrl: URL, bearerSecret: SECRET },
          context(),
        ),
      ).toMatchObject({ outcome: "ambiguous" });
    },
  );
  it.each(["createWebhook", "updateWebhook"] as const)(
    "%s sends all-events bearer settings but returns no secret",
    async (method) => {
      const h = harness(() => jsonResponse(webhook()));
      const result = await h.adapter[method](
        { id: INBOX, campaignId: null, targetUrl: URL, bearerSecret: SECRET },
        context(),
      );
      expect(result).toMatchObject({
        outcome: "accepted",
        value: { id: INBOX, eventType: "all_events" },
      });
      expect(h.requests[0]?.body).toEqual({
        campaign: null,
        target_hook_url: URL,
        event_type: "all_events",
        headers: { Authorization: `Bearer ${SECRET}` },
      });
      expect(JSON.stringify(result)).not.toContain(SECRET);
    },
  );
  it.each(["readWebhook", "resumeWebhook"] as const)(
    "%s preserves unknown enums",
    async (method) => {
      const h = harness(() =>
        jsonResponse(webhook({ event_type: "future-event", status: 123 })),
      );
      expect(await h.adapter[method](INBOX, context())).toMatchObject({
        outcome: "accepted",
        value: { eventType: "unknown", rawStatus: 123 },
      });
    },
  );
  it("lists registrations without dropping scope needed for URL reconciliation", async () => {
    const h = harness(() => jsonResponse({ items: [webhook()] }));
    expect(
      await h.adapter.listWebhooks({ ...PAGE, campaignId: null }, context()),
    ).toMatchObject({
      outcome: "accepted",
      value: {
        pagination: "exhausted",
        items: [{ campaignId: null, targetUrl: URL }],
      },
    });
  });
  it("returns delivery lag metadata, never payload, error text, lead address or URL", async () => {
    const h = harness(() =>
      jsonResponse({
        items: [
          {
            id: LEAD,
            timestamp_created: FROM,
            success: false,
            status_code: 503,
            retry_count: 1,
            will_retry: true,
            retry_group_id: INBOX,
            timestamp_next_retry: THROUGH,
            webhook_url: URL,
            payload: { body: "sensitive" },
            lead_email: EMAIL,
            error_message: "sensitive",
          },
        ],
      }),
    );
    expect(
      await h.adapter.listWebhookDeliveries(
        {
          ...PAGE,
          targetUrl: URL,
          fromDay: "2026-09-07",
          throughDay: "2026-09-08",
        },
        context(),
      ),
    ).toEqual({
      outcome: "accepted",
      value: {
        pagination: "exhausted",
        nextCursor: null,
        items: [
          {
            id: LEAD,
            createdAt: FROM,
            success: false,
            statusCode: 503,
            retryCount: 1,
            willRetry: true,
            retryGroupId: INBOX,
            nextRetryAt: THROUGH,
          },
        ],
      },
    });
  });
});

describe("operation-aware deadlines, refusal and telemetry", () => {
  it("carries a Retry-After delay on a rate-limited mail read", async () => {
    const h = harness(() =>
      jsonResponse({ message: "synthetic rate limit" }, 429, {
        "retry-after": "30",
      }),
    );

    await expect(
      h.adapter.fetchInboundPage(MAIL_PAGE, context()),
    ).resolves.toMatchObject({
      kind: "rate_limited",
      outcome: "rejected",
      retryAfterMs: 30_000,
      retryable: true,
    });
  });

  it.each([
    "-1",
    "1.5",
    "9007199254741",
    "1e3",
    "not-a-delay",
    "Wed, 31 Feb 2027 13:00:00 GMT",
    "Thu, 16 Sep 2026 13:00:00 GMT",
    "2026-09-17T13:00:00Z",
  ])("drops unsafe Retry-After value %s", async (retryAfter) => {
    const h = harness(() =>
      jsonResponse({ message: "synthetic rate limit" }, 429, {
        "retry-after": retryAfter,
      }),
    );

    await expect(
      h.adapter.fetchInboundPage(MAIL_PAGE, context()),
    ).resolves.toMatchObject({
      outcome: "rejected",
      retryAfterMs: null,
    });
  });

  it.each(["0", "999999", "9007199254740", "0000000000000000000999999"])(
    "preserves long safe Retry-After seconds %s without an automatic retry",
    async (header) => {
      const h = harness(() => jsonResponse({}, 429, { "retry-after": header }));
      await expect(
        h.adapter.fetchInboundPage(MAIL_PAGE, context()),
      ).resolves.toMatchObject({
        outcome: "rejected",
        retryAfterMs: Number(header) * 1_000,
      });
      expect(h.requests).toHaveLength(1);
    },
  );

  it.each([
    "Thu, 17 Sep 2026 13:00:00 GMT",
    "Thursday, 17-Sep-26 13:00:00 GMT",
    "Thu Sep 17 13:00:00 2026",
  ])("honors HTTP-date %s from the response clock", async (header) => {
    let now = Date.parse("2026-09-16T12:00:00.000Z");
    const h = harness(
      () => {
        now += 1_234;
        return jsonResponse({}, 429, { "retry-after": header });
      },
      () => now,
    );
    await expect(
      h.adapter.fetchInboundPage(MAIL_PAGE, {
        ...context(),
        deadline: new Date(now + 10_000),
      }),
    ).resolves.toMatchObject({
      outcome: "rejected",
      retryAfterMs: 90_000_000 - 1_234,
    });
    expect(h.requests).toHaveLength(1);
  });

  it.each([undefined, "Wed, 16 Sep 2026 11:59:59 GMT"])(
    "handles missing or elapsed Retry-After without retrying",
    async (header) => {
      const now = Date.parse("2026-09-16T12:00:00.000Z");
      const h = harness(
        () =>
          jsonResponse(
            {},
            429,
            header === undefined ? {} : { "retry-after": header },
          ),
        () => now,
      );
      await expect(
        h.adapter.fetchInboundPage(MAIL_PAGE, {
          ...context(),
          deadline: new Date(now + 10_000),
        }),
      ).resolves.toMatchObject({
        outcome: "rejected",
        retryAfterMs: header === undefined ? null : 0,
      });
      expect(h.requests).toHaveLength(1);
    },
  );

  it("does not retry a rate-limited mutation with a valid HTTP-date", async () => {
    const now = Date.parse("2026-09-16T12:00:00.000Z");
    const h = harness(
      () =>
        jsonResponse({}, 429, {
          "retry-after": "Thu, 17 Sep 2026 13:00:00 GMT",
        }),
      () => now,
    );
    await expect(
      h.adapter.pauseCampaign(CAMPAIGN, {
        ...context(),
        deadline: new Date(now + 10_000),
      }),
    ).resolves.toMatchObject({ outcome: "rejected", retryAfterMs: 90_000_000 });
    expect(h.requests).toHaveLength(1);
  });

  it.each([
    [401, "unauthorized", false],
    [403, "unauthorized", false],
    [429, "rate_limited", true],
    [500, "transient", true],
    [503, "transient", true],
  ] as const)("classifies read HTTP%i", async (status, kind, retryable) => {
    const h = harness(() =>
      jsonResponse({ message: `${API_KEY} ${EMAIL} private` }, status),
    );
    expect(await h.adapter.readCampaign(CAMPAIGN, context())).toMatchObject({
      outcome: "rejected",
      kind,
      retryable,
    });
    expect(JSON.stringify(h.events)).not.toMatch(
      /private|synthetic-instantly|candidate@/u,
    );
    expect(h.requests).toHaveLength(1);
  });
  it.each([408, 500, 503])(
    "keeps mutation HTTP%i ambiguous with no automatic retry",
    async (status) => {
      const h = harness(() => jsonResponse({ message: API_KEY }, status));
      expect(await h.adapter.pauseCampaign(CAMPAIGN, context())).toMatchObject({
        outcome: "ambiguous",
      });
      expect(h.requests).toHaveLength(1);
    },
  );
  it.each([{}, { id: "wrong" }])(
    "keeps malformed mutation responses ambiguous %j",
    async (body) => {
      const h = harness(() => jsonResponse(body));
      expect(await h.adapter.pauseCampaign(CAMPAIGN, context())).toMatchObject({
        outcome: "ambiguous",
      });
      expect(h.events[0]?.statusBucket).toBe("http_2xx");
    },
  );
  it("never exposes malformed JSON or socket errors", async () => {
    const malformed = harness(
      () => new Response("private response", { status: 200 }),
    );
    expect(
      await malformed.adapter.pauseCampaign(CAMPAIGN, context()),
    ).toMatchObject({ outcome: "ambiguous" });
    const socket = harness(() => {
      throw new Error(`${API_KEY} ${MAILBOX}`);
    });
    expect(
      await socket.adapter.pauseCampaign(CAMPAIGN, context()),
    ).toMatchObject({ outcome: "ambiguous" });
    expect(JSON.stringify(socket.events)).not.toContain(API_KEY);
  });
  it("enforces the deadline even when the injected transport ignores abort", async () => {
    vi.useFakeTimers();
    try {
      const h = harness(() => new Promise<Response>(() => {}));
      const pending = h.adapter.pauseCampaign(
        CAMPAIGN,
        context({ deadline: new Date(Date.now() + 50) }),
      );
      await vi.advanceTimersByTimeAsync(51);
      expect(await pending).toMatchObject({
        outcome: "ambiguous",
        reasonCode: "provider_call_deadline_exceeded",
      });
      expect(h.requests[0]?.signal?.aborted).toBe(true);
      expect(h.requests).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });
  it("does not dispatch after an already expired deadline", async () => {
    const h = harness(() => jsonResponse(campaign()));
    expect(
      await h.adapter.pauseCampaign(
        CAMPAIGN,
        context({ deadline: new Date(0) }),
      ),
    ).toMatchObject({
      outcome: "ambiguous",
      reasonCode: "provider_deadline_expired_before_call",
    });
    expect(h.requests).toHaveLength(0);
  });
});

describe("scoped campaign inventory", () => {
  it("lists full campaign leads without a contacts filter", async () => {
    const h = harness(() =>
      jsonResponse({ items: [lead()], next_starting_after: null }),
    );
    const result = await h.adapter.listCampaignLeads!(
      { ...PAGE, campaignId: CAMPAIGN },
      context(),
    );
    expect(result).toMatchObject({
      outcome: "accepted",
      value: { items: [{ id: LEAD }], pagination: "exhausted" },
    });
    expect(h.requests[0]?.body).toEqual({ campaign: CAMPAIGN, limit: 10 });
    expect(h.requests).toHaveLength(1);
  });
  it("refuses unfiltered lead rows with unknown campaign ownership", async () => {
    const h = harness(() =>
      jsonResponse({
        items: [lead({ campaign: null })],
        next_starting_after: null,
      }),
    );
    expect(
      (
        await h.adapter.listCampaignLeads!(
          { ...PAGE, campaignId: CAMPAIGN },
          context(),
        )
      ).outcome,
    ).not.toBe("accepted");
    expect(h.requests).toHaveLength(1);
  });
  it("lists exact parent subsequences and retains endpoint pagination", async () => {
    const h = harness(() =>
      jsonResponse({
        items: [{ id: LEAD, parent_campaign: CAMPAIGN }],
        next_starting_after: NEXT,
      }),
    );
    const result = await h.adapter.listCampaignSubsequences!(
      { ...PAGE, campaignId: CAMPAIGN },
      context(),
    );
    expect(result).toMatchObject({
      outcome: "accepted",
      value: {
        items: [{ id: LEAD, parentCampaignId: CAMPAIGN }],
        nextCursor: NEXT,
        pagination: "more",
      },
    });
    expect(h.requests[0]?.url.pathname).toBe("/api/v2/subsequences");
    expect(h.requests[0]?.url.searchParams.get("parent_campaign")).toBe(
      CAMPAIGN,
    );
  });
  it.each([undefined, null, false, true])(
    "preserves evergreen %s without default false",
    async (value) => {
      const h = harness(() => jsonResponse(campaign({ is_evergreen: value })));
      expect(await h.adapter.readCampaign(CAMPAIGN, context())).toMatchObject({
        outcome: "accepted",
        value: { evergreen: value ?? null },
      });
    },
  );
});
