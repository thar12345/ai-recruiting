import { describe, expect, it, vi } from "vitest";
import {
  ensureProviderCampaignDayAuthorization,
  prepareSendingDayControlInput,
  prepareSendingLaunchInput,
  runSendingLaunch,
  type SendingControlReceipt,
  type SendingControlStore,
  type SendingDayAuthorizationRequest,
  type SendingDayPolicySource,
  type SendingLaunchIdentity,
} from "@provena/application";
import {
  resolveSendingDayWindow,
  sendingDayProofRequirements,
} from "@provena/domain";
import { campaignBodySanitizer } from "../../src/campaign-copy/sanitizer.ts";
import { createInstantlySendingCampaign } from "../../src/outreach/instantly/index.ts";
import { API_KEY, createFakeFetch, jsonResponse } from "./support.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const now = Date.parse("2026-09-14T15:00:00Z");
const source: SendingDayPolicySource = {
  externalId: id(90),
  mailboxEmail: "sender@example.invalid",
  policyRevision: "synthetic-policy-v1",
  policyDay: "2026-09-14",
  policy: {
    dailyCap: 30,
    rampStart: 10,
    rampIncrement: 4,
    rampRestartDays: 7,
    timeZone: "America/Chicago",
    weekdays: [1, 2, 3, 4, 5],
    windowStartMinute: 480,
    windowEndMinute: 960,
  },
  firstPossibleSendDay: "2026-09-14",
  history: [],
  providerReportedCap: null,
  totalAllowance: 10,
  copy: {
    versionId: id(10),
    roleTitle: "Engineer",
    sender: {
      inboxId: id(6),
      firstName: "Synthetic",
      lastName: "Sender",
      title: "Recruiter",
      companyName: "Example",
    },
    steps: [
      {
        id: id(11),
        position: 1,
        dayOffset: 0,
        subject: "A role",
        body: "<p>Hello {first_name}.</p>",
      },
      {
        id: id(12),
        position: 2,
        dayOffset: 3,
        subject: null,
        body: "<p>Hello {first_name}.</p>",
      },
    ],
  },
};
const identity: SendingLaunchIdentity = {
  requestId: id(1),
  providerCampaignId: id(2),
  campaignId: id(3),
  roleId: id(4),
  companyId: id(5),
  sendingInboxId: id(6),
  providerConnectionId: id(7),
  controlOrdinal: 1,
  desiredGeneration: 1,
  subject: {
    kind: "provider_campaign_transition",
    id: id(8),
    transitionKind: "launch",
  },
  operation: "create",
};

/** Real serializer, pinned SDK and production use cases; only durable stores and
 * HTTP transport are synthetic. No database or external request is made. */
describe("campaign rejection across adapter and application", () => {
  it.each(["create", "configure_day"] as const)(
    "%s retains pre-transport validation and definite 400/429 rejections from the real adapter",
    async (operation) => {
      for (const status of [0, 400, 429]) {
        const transport = createFakeFetch(() =>
          jsonResponse(
            { message: "Synthetic rejection" },
            status,
            status === 429 ? { "retry-after": "60" } : {},
          ),
        );
        const adapter = createInstantlySendingCampaign({
          apiKey: API_KEY,
          fetchApi: transport.fetchApi,
          now: () => now,
          telemetry: { record: vi.fn() },
        });
        // Fault injection changes the argument before the real adapter schema,
        // proving its no-transport validation rejection crosses the same binder.
        const provider =
          status === 0
            ? {
                ...adapter,
                createCampaign: ((input, context) =>
                  adapter.createCampaign(
                    { ...input, day: { ...input.day, totalDailyLimit: 151 } },
                    context,
                  )) satisfies typeof adapter.createCampaign,
                configureCampaignDay: ((input, context) =>
                  adapter.configureCampaignDay(
                    { ...input, day: { ...input.day, totalDailyLimit: 151 } },
                    context,
                  )) satisfies typeof adapter.configureCampaignDay,
              }
            : adapter;
        const request: SendingDayAuthorizationRequest = {
          providerCampaignId: id(2),
          requestOutboxId: id(40),
          caller: "daily_opening",
          correlationId: id(41),
        };
        const preparedDay = await prepareSendingDayControlInput(
          {
            identity: {
              ...identity,
              operation: "configure_day",
              subject: { ...identity.subject, transitionKind: "authorize_day" },
            },
            source,
          },
          campaignBodySanitizer,
        );
        const launchSource = {
          mailboxEmail: source.mailboxEmail,
          copy: source.copy,
          day: {
            policyDay: source.policyDay,
            timezone: source.policy.timeZone,
            from: "08:00",
            to: "16:00",
            totalDailyLimit: 10,
          },
        };
        const preparedLaunch = await prepareSendingLaunchInput(
          { identity, source: launchSource },
          campaignBodySanitizer,
        );
        if (preparedDay === null || preparedLaunch.outcome !== "prepared")
          throw Error("Synthetic source failed preparation");
        const intent =
          operation === "create"
            ? preparedLaunch.value.intent
            : preparedDay.intent;
        const window = resolveSendingDayWindow(source.policyDay, source.policy);
        if (window.status !== "available")
          throw Error("Synthetic window unavailable");
        const fence = {
          ownerToken: id(20),
          ownerGeneration: 1,
          effectToken: id(21),
          effectGeneration: 1,
          acquiredAt: now,
          expiresAt: now + 60_000,
        };
        let saved: SendingControlReceipt | null = null;
        const settle: SendingControlStore["settle"] = vi.fn<
          SendingControlStore["settle"]
        >(async (input) => {
          saved = {
            intent: input.intent,
            fence: input.fence,
            observation: input.observation,
            projection: "evidence_only",
          };
          return { outcome: "settled", receipt: saved };
        });
        const controls: SendingControlStore = {
          admit: vi.fn<SendingControlStore["admit"]>(async () => ({
            outcome: "admitted",
            admissionId: id(200),
          })),
          claim: vi.fn<SendingControlStore["claim"]>(async () => ({
            outcome: "claimed",
            intent,
            fence,
            mode: "perform",
          })),
          recheck: vi.fn<SendingControlStore["recheck"]>(async () => ({
            outcome: "ready",
            intent,
            fence,
            checkedAt: now,
            validUntil: now + 20_000,
            headOrdinal: 1,
            desiredGeneration: 1,
            predecessorUnresolved: false,
            dayControl: null,
            configurationWindow: operation === "create" ? null : window.value,
          })),
          settle,
          readSettlement: vi.fn<SendingControlStore["readSettlement"]>(
            async () =>
              saved === null
                ? { outcome: "unavailable" }
                : { outcome: "settled", receipt: saved },
          ),
        };
        const clock = { now: () => new Date(now) };
        const resolution =
          status === 429 ? "rejected_retryable" : "rejected_permanently";
        if (operation === "create") {
          const result = await runSendingLaunch(
            {
              provider,
              controls,
              sanitizer: campaignBodySanitizer,
              launch: {
                load: async () => ({
                  outcome: "loaded",
                  intent,
                  source: launchSource,
                  externalId: null,
                }),
                recordSerialization: async ({ serialization }) => ({
                  outcome: "recorded",
                  intent,
                  payloadSha256: serialization.payloadSha256,
                }),
              },
            },
            {
              intent,
              correlationId: request.correlationId,
              priorUnknownSettlement: null,
            },
            clock,
          );
          expect(result).toMatchObject({ outcome: "settled", resolution });
        } else {
          const result = await ensureProviderCampaignDayAuthorization(
            {
              provider,
              controls,
              sanitizer: campaignBodySanitizer,
              days: {
                loadNext: async () => ({
                  outcome: "control",
                  request,
                  intent,
                  source,
                  safety: {
                    verifiedCapabilities: sendingDayProofRequirements,
                    countsComplete: true,
                    priorOutcomesComplete: true,
                    unresolvedControl: false,
                    lifecycleReady: true,
                    reviewCurrent: true,
                    campaignHeld: false,
                    mailboxHeld: false,
                    remainingObligationsComplete: true,
                    inactivity: "confirmed",
                    authorization: null,
                  },
                }),
                settle,
              },
            },
            { request, priorUnknownSettlement: null },
            clock,
          );
          expect(result).toMatchObject({
            outcome: "control_result",
            result: { outcome: "settled", resolution },
          });
        }
        expect(settle).toHaveBeenCalledOnce();
        expect(transport.requests).toHaveLength(status === 0 ? 0 : 1);
        if (status === 0) continue;
        expect(transport.requests[0]?.method).toBe(
          operation === "create" ? "POST" : "PATCH",
        );
        expect(transport.requests[0]?.url.pathname).toBe(
          operation === "create"
            ? "/api/v2/campaigns"
            : `/api/v2/campaigns/${source.externalId}`,
        );
      }
    },
  );
});
