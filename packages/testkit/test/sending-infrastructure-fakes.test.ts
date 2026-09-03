import {
  describeSendingInfrastructureCall,
  sendingInfrastructureCallNames,
  type DomainOrderRequest,
  type MailboxConfiguration,
  type MailboxObservation,
  type MailboxSelection,
  type ProviderCallContext,
  type SendingInfrastructureCallFailure,
  type SendingInfrastructureCallInputs,
} from "@provena/application";
import { describe, expect, it } from "vitest";

import {
  assertNoPersonalData,
  FakeSendingInfrastructureProvider,
  syntheticPersonalData,
  testUuid,
} from "../src/index.js";

const context: ProviderCallContext = Object.freeze({
  correlationId: testUuid(21),
  deadline: new Date("2026-09-02T12:00:30.000Z"),
  idempotencyKey:
    "v1|order_sending_domain|00000000-0000-4000-8000-000000000022",
  providerConnectionId: testUuid(23),
  reconciliationTag:
    "pvna1.order-sending-domain.00000000000040008000000000000022",
});

/**
 * Every input seeded with values that would match a personal-data detector if
 * a description carried them: addresses, a person's names, a signature with a
 * phone number and a profile link, and a domain that names a client.
 */
const orderRequest: DomainOrderRequest = Object.freeze({
  domainName: "northwindcareers.com",
  mailboxes: Object.freeze([
    Object.freeze({
      firstName: "Dana",
      lastName: "Synthetic",
      localPart: "dana",
    }),
    Object.freeze({
      firstName: "Sam",
      lastName: "Synthetic",
      localPart: "sam",
    }),
  ]),
  orderType: "dfy",
  product: "google",
});

const selection: MailboxSelection = Object.freeze({
  emails: Object.freeze([
    syntheticPersonalData.emailAddress,
    "sam@northwindcareers.com",
  ]),
});

const configuration: MailboxConfiguration = Object.freeze({
  email: syntheticPersonalData.emailAddress,
  firstName: "Dana",
  lastName: "Synthetic",
  signature: `Dana Synthetic, Head of Talent\n${syntheticPersonalData.phoneNumber}\n${syntheticPersonalData.linkedInUrl}`,
  slowRamp: true,
});

const personalInputs: SendingInfrastructureCallInputs = Object.freeze({
  checkDomainAvailability: Object.freeze({
    domainName: "northwindcareers.com",
  }),
  configureMailbox: configuration,
  enableWarmup: selection,
  listOrderedAccounts: Object.freeze({ domainName: "northwindcareers.com" }),
  listOrderedDomains: null,
  placeDomainOrder: orderRequest,
  probe: null,
  readBackgroundJob: Object.freeze({ jobId: testUuid(24) }),
  readMailboxes: selection,
  readWarmupAnalytics: selection,
  simulateDomainOrder: orderRequest,
  suggestSimilarDomains: Object.freeze({ domainName: "northwindcareers.com" }),
});

const observation: MailboxObservation = Object.freeze({
  accountStatus: "active",
  dailyLimit: 30,
  email: syntheticPersonalData.emailAddress,
  firstName: "Dana",
  lastName: "Synthetic",
  setupPending: false,
  signature: null,
  slowRampEnabled: true,
  warmupScore: 88,
  warmupStartedAt: new Date("2026-08-28T09:00:00.000Z"),
  warmupStatus: "active",
});

const rateLimited: SendingInfrastructureCallFailure = Object.freeze({
  errorCode: "http_429",
  kind: "rate_limited",
  outcome: "rejected",
  retryable: true,
});

describe("describeSendingInfrastructureCall", () => {
  it.each(
    Object.keys(personalInputs) as (keyof SendingInfrastructureCallInputs)[],
  )("describes %s without personal data", (method) => {
    const description = describeSendingInfrastructureCall(
      method,
      personalInputs[method],
    );

    expect(description.call).toBe(sendingInfrastructureCallNames[method]);
    assertNoPersonalData(`${method} description`, description);
    expect(JSON.stringify(description)).not.toContain("northwind");
    expect(JSON.stringify(description)).not.toContain("Dana");
  });

  it("projects counts and lengths only", () => {
    expect(
      describeSendingInfrastructureCall("placeDomainOrder", orderRequest),
    ).toEqual({
      domainNameLength: "northwindcareers.com".length,
      mailboxCount: 2,
      call: "place_domain_order",
      signatureLength: null,
    });
    expect(
      describeSendingInfrastructureCall("configureMailbox", configuration),
    ).toEqual({
      domainNameLength: null,
      mailboxCount: 1,
      call: "configure_mailbox",
      signatureLength: configuration.signature?.length ?? null,
    });
    expect(describeSendingInfrastructureCall("probe", null)).toEqual({
      domainNameLength: null,
      mailboxCount: null,
      call: "probe",
      signatureLength: null,
    });
  });
});

describe("FakeSendingInfrastructureProvider", () => {
  it("replays scripted outcomes per method in order, then the happy path", async () => {
    const provider = new FakeSendingInfrastructureProvider();
    provider.behaveOnSimulate({
      outcome: "accepted",
      value: {
        mailboxReasons: [{ localPart: "sam", reason: "last_name_required" }],
        reason: "mailbox_invalid",
        valid: false,
      },
    });
    provider.behaveOnSimulate({
      outcome: "ambiguous",
      reasonCode: "provider_call_deadline_exceeded",
    });
    provider.behaveOnReadMailboxes({
      outcome: "accepted",
      value: [observation],
    });

    const first = await provider.simulateDomainOrder(orderRequest, context);
    const second = await provider.simulateDomainOrder(orderRequest, context);
    const third = await provider.simulateDomainOrder(orderRequest, context);
    const mailboxes = await provider.readMailboxes(selection, context);
    const placement = await provider.placeDomainOrder(orderRequest, context);

    expect(first).toEqual({
      outcome: "accepted",
      value: {
        mailboxReasons: [{ localPart: "sam", reason: "last_name_required" }],
        reason: "mailbox_invalid",
        valid: false,
      },
    });
    expect(second).toEqual({
      outcome: "ambiguous",
      reasonCode: "provider_call_deadline_exceeded",
    });
    expect(third).toEqual({
      outcome: "accepted",
      value: { accountsOrdered: 2, domainsOrdered: 1, valid: true },
    });
    expect(mailboxes).toEqual({ outcome: "accepted", value: [observation] });
    expect(placement).toEqual({
      outcome: "accepted",
      value: { accountsOrdered: 2, domainsOrdered: 1, placed: true },
    });
  });

  it("fails the next call of any method once, leaving scripts in place", async () => {
    const provider = new FakeSendingInfrastructureProvider();
    provider.behaveOnPlaceOrder({
      outcome: "accepted",
      value: { accountsOrdered: 1, domainsOrdered: 1, placed: true },
    });
    provider.failNextWith(rateLimited);

    expect(await provider.probe(context)).toEqual(rateLimited);
    expect(await provider.placeDomainOrder(orderRequest, context)).toEqual({
      outcome: "accepted",
      value: { accountsOrdered: 1, domainsOrdered: 1, placed: true },
    });
  });

  it("records a ledger of method, context, and redacted description", async () => {
    const provider = new FakeSendingInfrastructureProvider();

    await provider.probe(context);
    await provider.checkDomainAvailability(
      personalInputs.checkDomainAvailability,
      context,
    );
    await provider.suggestSimilarDomains(
      personalInputs.suggestSimilarDomains,
      context,
    );
    await provider.simulateDomainOrder(orderRequest, context);
    await provider.placeDomainOrder(orderRequest, context);
    await provider.listOrderedDomains(context);
    await provider.listOrderedAccounts(
      personalInputs.listOrderedAccounts,
      context,
    );
    await provider.readMailboxes(selection, context);
    await provider.readWarmupAnalytics(selection, context);
    await provider.configureMailbox(configuration, context);
    await provider.enableWarmup(selection, context);
    await provider.readBackgroundJob(personalInputs.readBackgroundJob, context);

    expect(provider.calls.map(({ method }) => method)).toEqual([
      "probe",
      "checkDomainAvailability",
      "suggestSimilarDomains",
      "simulateDomainOrder",
      "placeDomainOrder",
      "listOrderedDomains",
      "listOrderedAccounts",
      "readMailboxes",
      "readWarmupAnalytics",
      "configureMailbox",
      "enableWarmup",
      "readBackgroundJob",
    ]);
    for (const entry of provider.calls) {
      expect(entry.context).toBe(context);
      assertNoPersonalData(`${entry.method} ledger entry`, entry.description);
    }
    expect(provider.calls[7]?.description).toEqual({
      domainNameLength: null,
      mailboxCount: 2,
      call: "read_mailboxes",
      signatureLength: null,
    });
  });
});
