import type { InboxWarmupWrite, ObservationResult } from "@provena/application";
import type { SendingPolicy } from "@provena/domain";

/**
 * The transition and validation cases every sync store must agree on. They are
 * data rather than tests so the in-memory store and the database adapter run
 * the same table: the testkit suite runs it against the fake, and the local
 * worker lane runs it against PostgreSQL through the worker login. A store that
 * passed one and not the other would let a use-case test pass against rules
 * the database does not have.
 *
 * The fixture every sequence assumes is one domain at `requested` with three
 * `not_started` mailboxes, addressed here by position because the identifiers
 * differ between backends. The cases are ordered: each one's expectation
 * depends on what the cases before it stored.
 */

/** The stored policy the expectations were computed against. */
export const sendingSyncCasePolicy: SendingPolicy = Object.freeze({
  inboxDailySendCap: 15,
  minimumHealthScore: 70,
  minimumWarmupHours: 96,
});

export type SendingSyncFixtureMailbox = "first" | "second" | "third";

export type SendingSyncObservationCase = Readonly<{
  expected: ObservationResult;
  mailbox: SendingSyncFixtureMailbox;
  name: string;
  write: Omit<InboxWarmupWrite, "sendingInboxId">;
}>;

/**
 * An input both stores refuse before writing anything. Each is one field away
 * from a write that would be accepted, so a store that let it through would be
 * missing exactly one rule.
 */
export type SendingSyncRejectedWrite = Readonly<{
  mailbox: SendingSyncFixtureMailbox;
  name: string;
  write: Omit<InboxWarmupWrite, "sendingInboxId">;
}>;

const startedEarly = new Date("2026-09-05T06:00:00.000Z");
const startedLate = new Date("2026-09-09T06:00:00.000Z");
const startedDuringSetup = new Date("2026-09-10T06:00:00.000Z");
const startedExactlyAtFloor = new Date("2026-09-06T15:00:00.000Z");

function write(
  overrides: Partial<Omit<InboxWarmupWrite, "sendingInboxId">>,
): Omit<InboxWarmupWrite, "sendingInboxId"> {
  return Object.freeze({
    origin: "provisioned",
    healthStatus: "warming",
    observedAt: new Date("2026-09-10T12:00:00.000Z"),
    providerReportedDailyCap: 30,
    setupPending: false,
    slowRampEnabled: true,
    warmupHealthScore: 50,
    warmupInboxCount: 11,
    warmupSentCount: 12,
    warmupStartedAt: startedLate,
    warmupStatus: "warming",
    ...overrides,
  });
}

export const sendingSyncObservationCases: readonly SendingSyncObservationCase[] =
  Object.freeze([
    {
      expected: { domainStatus: "provisioning", inboxStatus: "not_started" },
      mailbox: "first",
      name: "an observed account moves a requested domain to provisioning",
      write: write({
        healthStatus: "setup_pending",
        providerReportedDailyCap: null,
        setupPending: true,
        warmupHealthScore: null,
        warmupInboxCount: null,
        warmupSentCount: null,
        warmupStartedAt: null,
        warmupStatus: "not_started",
      }),
    },
    {
      expected: { domainStatus: "provisioning", inboxStatus: "warming" },
      mailbox: "second",
      name: "a pending setup keeps the domain at provisioning",
      write: write({
        setupPending: true,
        warmupHealthScore: 30,
        warmupInboxCount: 4,
        warmupSentCount: 4,
        warmupStartedAt: startedDuringSetup,
      }),
    },
    {
      expected: { domainStatus: "warming", inboxStatus: "warming" },
      mailbox: "second",
      name: "a finished setup lets the warming mailbox move the domain to warming",
      write: write({
        observedAt: new Date("2026-09-10T13:00:00.000Z"),
        warmupHealthScore: 30,
        warmupInboxCount: 8,
        warmupSentCount: 8,
        warmupStartedAt: startedDuringSetup,
      }),
    },
    {
      expected: { domainStatus: "warming", inboxStatus: "warming" },
      mailbox: "first",
      name: "a warming mailbox is stored as warming",
      write: write({}),
    },
    {
      expected: { domainStatus: "warming", inboxStatus: "warming" },
      mailbox: "first",
      name: "a ready observation inside the time floor is stored as warming",
      write: write({
        healthStatus: "healthy",
        observedAt: new Date("2026-09-10T13:00:00.000Z"),
        warmupHealthScore: 95,
        warmupInboxCount: 39,
        warmupSentCount: 40,
        warmupStatus: "ready",
      }),
    },
    {
      expected: { domainStatus: "warming", inboxStatus: "warming" },
      mailbox: "first",
      name: "a ready observation with a score below the floor is stored as warming",
      write: write({
        healthStatus: "healthy",
        observedAt: new Date("2026-09-10T14:00:00.000Z"),
        warmupHealthScore: 61,
        warmupInboxCount: 80,
        warmupSentCount: 120,
        warmupStartedAt: startedEarly,
        warmupStatus: "ready",
      }),
    },
    {
      expected: { domainStatus: "ready", inboxStatus: "ready" },
      mailbox: "first",
      name: "a warming observation over both floors is stored as ready and readies the domain",
      write: write({
        healthStatus: "healthy",
        observedAt: new Date("2026-09-10T15:00:00.000Z"),
        warmupHealthScore: 95,
        warmupInboxCount: 124,
        warmupSentCount: 130,
        warmupStartedAt: startedEarly,
      }),
    },
    {
      expected: { domainStatus: "ready", inboxStatus: "paused" },
      mailbox: "first",
      name: "a paused account stores paused with its error and does not move the domain back",
      write: write({
        healthStatus: "connection_error",
        observedAt: new Date("2026-09-10T16:00:00.000Z"),
        warmupHealthScore: 95,
        warmupInboxCount: 124,
        warmupSentCount: 130,
        warmupStartedAt: startedEarly,
        warmupStatus: "paused",
      }),
    },
    {
      expected: { domainStatus: "ready", inboxStatus: "not_started" },
      mailbox: "first",
      name: "a not_started observation needs no start time and leaves the domain ready",
      write: write({
        healthStatus: "unknown",
        observedAt: new Date("2026-09-10T17:00:00.000Z"),
        providerReportedDailyCap: null,
        warmupHealthScore: null,
        warmupInboxCount: null,
        warmupSentCount: null,
        warmupStartedAt: null,
        warmupStatus: "not_started",
      }),
    },
    {
      expected: { domainStatus: "ready", inboxStatus: "ready" },
      mailbox: "third",
      name: "a mailbox exactly at both floors is ready",
      write: write({
        healthStatus: "healthy",
        observedAt: new Date("2026-09-10T15:00:00.000Z"),
        warmupHealthScore: 70,
        warmupInboxCount: 60,
        warmupSentCount: 64,
        warmupStartedAt: startedExactlyAtFloor,
      }),
    },
    {
      expected: { domainStatus: "ready", inboxStatus: "warming" },
      mailbox: "third",
      name: "a ready mailbox whose score drops below the floor goes back to warming",
      write: write({
        healthStatus: "healthy",
        observedAt: new Date("2026-09-10T16:00:00.000Z"),
        warmupHealthScore: 69,
        warmupInboxCount: 62,
        warmupSentCount: 68,
        warmupStartedAt: startedExactlyAtFloor,
        warmupStatus: "ready",
      }),
    },
    {
      expected: { domainStatus: "ready", inboxStatus: "failed" },
      mailbox: "third",
      name: "a failed account needs no start time and leaves the domain alone",
      write: write({
        healthStatus: "banned",
        observedAt: new Date("2026-09-10T17:00:00.000Z"),
        warmupHealthScore: null,
        warmupInboxCount: null,
        warmupSentCount: null,
        warmupStartedAt: null,
        warmupStatus: "failed",
      }),
    },
  ]);

export const sendingSyncRejectedWrites: readonly SendingSyncRejectedWrite[] =
  Object.freeze([
    {
      mailbox: "first",
      name: "a warming observation without a start time",
      write: write({ warmupStartedAt: null }),
    },
    {
      mailbox: "first",
      name: "a ready observation without a start time",
      write: write({ warmupStartedAt: null, warmupStatus: "ready" }),
    },
    {
      mailbox: "first",
      name: "a paused observation without a start time",
      write: write({ warmupStartedAt: null, warmupStatus: "paused" }),
    },
    {
      mailbox: "first",
      name: "an observation that would retire the mailbox",
      write: write({
        warmupStatus: "retired" as InboxWarmupWrite["warmupStatus"],
      }),
    },
    {
      mailbox: "first",
      name: "a health status outside the label shape",
      write: write({ healthStatus: "Spam Folder" }),
    },
    {
      mailbox: "first",
      name: "a health score above one hundred",
      write: write({ warmupHealthScore: 101 }),
    },
    {
      mailbox: "first",
      name: "a fractional health score",
      write: write({ warmupHealthScore: 70.5 }),
    },
    {
      mailbox: "first",
      name: "a negative sent count",
      write: write({ warmupSentCount: -1 }),
    },
    {
      mailbox: "first",
      name: "a negative inbox count",
      write: write({ warmupInboxCount: -1 }),
    },
    {
      mailbox: "first",
      name: "a provider-reported cap of zero",
      write: write({ providerReportedDailyCap: 0 }),
    },
    {
      mailbox: "first",
      name: "an observation without its time",
      write: write({ observedAt: new Date(Number.NaN) }),
    },
  ]);
