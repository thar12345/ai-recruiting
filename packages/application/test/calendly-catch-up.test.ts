import { describe, expect, it } from "vitest";

import type { MeetingBookingChange } from "@provena/contracts";

import {
  calendlyCatchUpEmails,
  decodeCalendlyCatchUpToken,
  encodeCalendlyCatchUpToken,
  listCalendlyChanges,
  type CalendlyCallResult,
  type CalendlyCatchUpClient,
  type CalendlyCatchUpLimits,
  type CalendlyPage,
} from "../src/booking-sync/calendly-catch-up.ts";
import type {
  BookingChangePage,
  BookingChangeQuery,
  BookingCursorInvalid,
  BookingProviderResult,
  BookingRateLimit,
} from "../src/booking-sync/ports.ts";

const userUri = "https://api.calendly.com/users/host-1";
const windowStart = "2026-12-03T12:00:00.000Z";
const resetAt = "2026-12-10T12:00:30.000Z";
const shortResetAt = "2026-12-10T12:00:10.000Z";
const startToken = "calendly.v1.0.0";
const now = new Date("2026-12-10T12:00:00.000Z");

type FakeEvent = Readonly<{ uri: string }>;
type FakeInvitee = Readonly<{ uri: string; email: string; eventUri: string }>;

type Interrupt =
  | Readonly<{ outcome: "rate_limited"; rateLimit: BookingRateLimit | null }>
  | Readonly<{ outcome: "unauthorized"; status: 401 | 403 }>
  | Readonly<{ outcome: "refused"; errorCode: string }>
  | Readonly<{ outcome: "failed"; errorCode: string; retryable: boolean }>;

type CallLog = Readonly<{
  kind: "events" | "invitees";
  inviteeEmail: string;
  userUri?: string;
  minStartTime?: string;
  eventUri?: string;
  pageToken: string | null;
}>;

/**
 * A Calendly account in memory: events per invitee email, listed in start
 * order, with invitees per event, and a per-window allowance that a test
 * resets the way the next minute would.
 */
class FakeCalendly implements CalendlyCatchUpClient<FakeEvent, FakeInvitee> {
  readonly calls: CallLog[] = [];
  remaining: number | null;
  readonly interrupts = new Map<number, Interrupt>();

  constructor(
    private readonly eventsByEmail: ReadonlyMap<string, readonly string[]>,
    private readonly inviteesByEvent: ReadonlyMap<
      string,
      readonly FakeInvitee[]
    >,
    private readonly options: Readonly<{
      eventPageSize: number;
      inviteePageSize: number;
      limit: number | null;
    }> = { eventPageSize: 100, inviteePageSize: 100, limit: null },
  ) {
    this.remaining = options.limit;
  }

  resetWindow(): void {
    this.remaining = this.options.limit;
  }

  async listScheduledEvents(
    query: Readonly<{
      userUri: string;
      inviteeEmail: string;
      minStartTime: string;
      pageToken: string | null;
    }>,
  ): Promise<CalendlyCallResult<CalendlyPage<FakeEvent>>> {
    this.calls.push({ kind: "events", ...query });
    const interrupt = this.take();
    if (interrupt !== null) return interrupt;
    const events = this.eventsByEmail.get(query.inviteeEmail) ?? [];
    return this.page(
      events.map((uri) => ({ uri })),
      query.pageToken,
      this.options.eventPageSize,
    );
  }

  async listEventInvitees(
    query: Readonly<{
      eventUri: string;
      inviteeEmail: string;
      pageToken: string | null;
    }>,
  ): Promise<CalendlyCallResult<CalendlyPage<FakeInvitee>>> {
    this.calls.push({ kind: "invitees", ...query });
    const interrupt = this.take();
    if (interrupt !== null) return interrupt;
    const invitees = (this.inviteesByEvent.get(query.eventUri) ?? []).filter(
      (invitee) => invitee.email === query.inviteeEmail,
    );
    return this.page(invitees, query.pageToken, this.options.inviteePageSize);
  }

  project(event: FakeEvent, invitee: FakeInvitee): MeetingBookingChange | null {
    return {
      uid: invitee.uri,
      previousUid: null,
      status: "accepted",
      startAt: "2026-12-11T15:00:00.000Z",
      endAt: "2026-12-11T15:30:00.000Z",
      eventTypeRef: event.uri,
      attendeeEmails: [invitee.email],
      declinedAttendeeEmails: [],
      provenaRef: null,
      providerUpdatedAt: "2026-12-09T10:00:00.000Z",
    };
  }

  private take(): Interrupt | null {
    const interrupt = this.interrupts.get(this.calls.length) ?? null;
    if (interrupt !== null) return interrupt;
    if (this.remaining !== null) {
      if (this.remaining === 0) {
        return {
          outcome: "rate_limited",
          rateLimit: { remaining: 0, resetAt },
        };
      }
      this.remaining -= 1;
    }
    return null;
  }

  private page<T>(
    items: readonly T[],
    pageToken: string | null,
    size: number,
  ): CalendlyCallResult<CalendlyPage<T>> {
    const from = pageToken === null ? 0 : Number(pageToken.slice("p".length));
    const to = from + size;
    return {
      outcome: "ok",
      value: {
        items: items.slice(from, to),
        nextPageToken: to < items.length ? `p${to}` : null,
      },
      rateLimit:
        this.remaining === null ? null : { remaining: this.remaining, resetAt },
    };
  }
}

function account(
  shape: Readonly<Record<string, number>>,
  options?: ConstructorParameters<typeof FakeCalendly>[2],
): FakeCalendly {
  const eventsByEmail = new Map<string, string[]>();
  const inviteesByEvent = new Map<string, FakeInvitee[]>();
  for (const [email, count] of Object.entries(shape)) {
    const events: string[] = [];
    for (let index = 0; index < count; index += 1) {
      const eventUri = `https://api.calendly.com/scheduled_events/${email.split("@")[0]}-${index}`;
      events.push(eventUri);
      inviteesByEvent.set(eventUri, [
        { uri: `${eventUri}/invitees/1`, email, eventUri },
      ]);
    }
    eventsByEmail.set(email, events);
  }
  return new FakeCalendly(eventsByEmail, inviteesByEvent, options);
}

function query(
  candidateEmails: readonly string[],
  cursor: string | null = null,
): BookingChangeQuery {
  return {
    cursor,
    windowStart,
    pageToken: null,
    providerUserId: userUri,
    candidateEmails,
  };
}

type Run = BookingProviderResult<BookingChangePage> | BookingCursorInvalid;

/** One hourly run with a fixed clock and a recorded, instant sleep. */
function list(
  calendly: FakeCalendly,
  request: BookingChangeQuery,
  limits?: CalendlyCatchUpLimits,
  sleeps: number[] = [],
): Promise<Run> {
  return listCalendlyChanges(calendly, request, {
    ...(limits === undefined ? {} : { limits }),
    now: () => now,
    sleep: async (milliseconds) => {
      sleeps.push(milliseconds);
      calendly.resetWindow();
    },
  });
}

function okPage(result: Run): BookingChangePage {
  if (result.outcome !== "ok") {
    throw new Error(`Expected a page, got ${result.outcome}.`);
  }
  return result.value;
}

function uids(page: BookingChangePage): string[] {
  return page.changes.map((change) => change.uid);
}

function expectNoEmail(value: unknown): void {
  expect(JSON.stringify(value ?? null)).not.toMatch(/@|example\.test/u);
}

describe("Calendly catch-up position token", () => {
  it("round-trips a position and starts from the beginning without one", () => {
    const token = encodeCalendlyCatchUpToken({ emailIndex: 3, eventOffset: 7 });
    expect(token).toBe("calendly.v1.3.7");
    expect(decodeCalendlyCatchUpToken(token)).toEqual({
      emailIndex: 3,
      eventOffset: 7,
    });
    expect(decodeCalendlyCatchUpToken(null)).toEqual({
      emailIndex: 0,
      eventOffset: 0,
    });
    expect(decodeCalendlyCatchUpToken("calendly.v1.999999.999999999")).toEqual({
      emailIndex: 999_999,
      eventOffset: 999_999_999,
    });
  });

  it.each([
    "",
    "calendly.v1.1",
    "calendly.v1.-1.0",
    "calendly.v1.1.2.3",
    "calendly.v2.1.2",
    "calendly.v1.ada@example.test.0",
    "calendly.v1.1234567.0",
    "calendly.v1.0.1234567890",
    " calendly.v1.1.2",
  ])("refuses %j", (token) => {
    expect(decodeCalendlyCatchUpToken(token)).toBeNull();
  });

  it("refuses to encode a position it could not decode", () => {
    expect(() =>
      encodeCalendlyCatchUpToken({ emailIndex: -1, eventOffset: 0 }),
    ).toThrow(RangeError);
    expect(() =>
      encodeCalendlyCatchUpToken({ emailIndex: 0, eventOffset: 1.5 }),
    ).toThrow(RangeError);
    expect(() =>
      encodeCalendlyCatchUpToken({ emailIndex: 1_000_000, eventOffset: 0 }),
    ).toThrow(RangeError);
  });
});

describe("calendlyCatchUpEmails", () => {
  it("trims, lowercases, removes blanks and duplicates, and sorts", () => {
    expect(
      calendlyCatchUpEmails([
        " Zoe@Example.test",
        "ada@example.test",
        "",
        "ADA@example.test",
        "   ",
      ]),
    ).toEqual(["ada@example.test", "zoe@example.test"]);
  });
});

describe("listCalendlyChanges", () => {
  it("queries the connected user per candidate email from the window start, then that invitee per event", async () => {
    const calendly = account({ "ada@example.test": 2, "bo@example.test": 1 });

    const page = okPage(
      await list(calendly, query(["Bo@example.test", "ada@example.test"])),
    );

    expect(uids(page)).toEqual([
      "https://api.calendly.com/scheduled_events/ada-0/invitees/1",
      "https://api.calendly.com/scheduled_events/ada-1/invitees/1",
      "https://api.calendly.com/scheduled_events/bo-0/invitees/1",
    ]);
    expect(page.nextPageToken).toBeNull();
    expect(page.nextCursor).toBe(startToken);
    expect(page.rateLimit).toBeNull();
    expect(calendly.calls).toEqual([
      {
        kind: "events",
        userUri,
        inviteeEmail: "ada@example.test",
        minStartTime: windowStart,
        pageToken: null,
      },
      {
        kind: "invitees",
        eventUri: "https://api.calendly.com/scheduled_events/ada-0",
        inviteeEmail: "ada@example.test",
        pageToken: null,
      },
      {
        kind: "invitees",
        eventUri: "https://api.calendly.com/scheduled_events/ada-1",
        inviteeEmail: "ada@example.test",
        pageToken: null,
      },
      {
        kind: "events",
        userUri,
        inviteeEmail: "bo@example.test",
        minStartTime: windowStart,
        pageToken: null,
      },
      {
        kind: "invitees",
        eventUri: "https://api.calendly.com/scheduled_events/bo-0",
        inviteeEmail: "bo@example.test",
        pageToken: null,
      },
    ]);
  });

  it("finishes at once with no candidates and starts the next cycle", async () => {
    const calendly = account({});
    await expect(list(calendly, query([]))).resolves.toEqual({
      outcome: "ok",
      value: {
        changes: [],
        nextPageToken: null,
        nextCursor: startToken,
        rateLimit: null,
        skippedCandidates: 0,
        answered: false,
        failure: null,
      },
    });
    expect(calendly.calls).toEqual([]);
  });

  it("skips candidates with no events and invitees the projection drops", async () => {
    const calendly = account({ "ada@example.test": 2 });
    calendly.project = (event, invitee) =>
      event.uri.endsWith("ada-0")
        ? null
        : FakeCalendly.prototype.project.call(calendly, event, invitee);

    const page = okPage(
      await list(calendly, query(["ada@example.test", "nobody@example.test"])),
    );

    expect(uids(page)).toEqual([
      "https://api.calendly.com/scheduled_events/ada-1/invitees/1",
    ]);
    expect(page.nextCursor).toBe(startToken);
  });

  it("follows Calendly's own pages for events and invitees within one run", async () => {
    const eventUri = "https://api.calendly.com/scheduled_events/ada-0";
    const calendly = new FakeCalendly(
      new Map([
        ["ada@example.test", [eventUri, `${eventUri}b`, `${eventUri}c`]],
      ]),
      new Map([
        [
          eventUri,
          [1, 2, 3].map((n) => ({
            uri: `${eventUri}/invitees/${n}`,
            email: "ada@example.test",
            eventUri,
          })),
        ],
      ]),
      { eventPageSize: 2, inviteePageSize: 2, limit: null },
    );

    const page = okPage(await list(calendly, query(["ada@example.test"])));

    expect(uids(page)).toEqual([
      `${eventUri}/invitees/1`,
      `${eventUri}/invitees/2`,
      `${eventUri}/invitees/3`,
    ]);
    expect(
      calendly.calls.map((call) => [call.kind, call.pageToken] as const),
    ).toEqual([
      ["events", null],
      ["invitees", null],
      ["invitees", "p2"],
      ["invitees", null],
      ["events", "p2"],
      ["invitees", null],
    ]);
  });

  it("makes at most forty requests a run by default", async () => {
    const shape: Record<string, number> = {};
    for (let index = 0; index < 30; index += 1)
      shape[`c${String(index).padStart(2, "0")}@example.test`] = 1;
    const calendly = account(shape);

    const page = okPage(await list(calendly, query(Object.keys(shape))));

    expect(calendly.calls).toHaveLength(40);
    expect(page.changes).toHaveLength(20);
    expect(page.nextCursor).toBe("calendly.v1.20.0");
  });

  it("stops at the request cap and returns its position, never a page token", async () => {
    const calendly = account({ "ada@example.test": 5 });

    const page = okPage(
      await list(calendly, query(["ada@example.test"]), {
        maxRequests: 4,
        reserve: 5,
        assumedAllowance: 50,
        maxWaitSeconds: 15,
      }),
    );

    expect(page.changes).toHaveLength(3);
    expect(page.nextPageToken).toBeNull();
    expect(page.nextCursor).toBe("calendly.v1.0.3");
    expectNoEmail(page.nextCursor);
    expect(calendly.calls).toHaveLength(4);
  });

  it("resumes mid-candidate and mid-page from the stored position, then wraps to the start", async () => {
    const calendly = account(
      { "ada@example.test": 5, "bo@example.test": 1 },
      { eventPageSize: 2, inviteePageSize: 100, limit: null },
    );

    const page = okPage(
      await list(
        calendly,
        query(["ada@example.test", "bo@example.test"], "calendly.v1.0.3"),
      ),
    );

    expect(uids(page)).toEqual([
      "https://api.calendly.com/scheduled_events/ada-3/invitees/1",
      "https://api.calendly.com/scheduled_events/ada-4/invitees/1",
      "https://api.calendly.com/scheduled_events/bo-0/invitees/1",
    ]);
    expect(
      calendly.calls.map((call) => [
        call.kind,
        call.eventUri ?? call.pageToken,
      ]),
    ).toEqual([
      ["events", null],
      ["events", "p2"],
      ["invitees", "https://api.calendly.com/scheduled_events/ada-3"],
      ["events", "p4"],
      ["invitees", "https://api.calendly.com/scheduled_events/ada-4"],
      ["events", null],
      ["invitees", "https://api.calendly.com/scheduled_events/bo-0"],
    ]);
    expect(page.nextCursor).toBe(startToken);
  });

  it("resumes at a later candidate and carries on past the end of the list to the start", async () => {
    const calendly = account({ "ada@example.test": 2, "bo@example.test": 1 });
    const resumedAt = "calendly.v1.1.0";
    const page = okPage(
      await list(
        calendly,
        query(["ada@example.test", "bo@example.test"], resumedAt),
      ),
    );
    expect(uids(page)).toEqual([
      "https://api.calendly.com/scheduled_events/bo-0/invitees/1",
      "https://api.calendly.com/scheduled_events/ada-0/invitees/1",
      "https://api.calendly.com/scheduled_events/ada-1/invitees/1",
    ]);
    expect(page.nextCursor).toBe(resumedAt);
    expect(
      calendly.calls.filter((call) => call.kind === "events"),
    ).toHaveLength(2);
  });

  it("starts the list over when it shrank below the stored position", async () => {
    const calendly = account({ "ada@example.test": 2 });
    const page = okPage(
      await list(calendly, query(["ada@example.test"], "calendly.v1.4.0")),
    );
    expect(page.changes).toHaveLength(2);
    expect(page.nextCursor).toBe(startToken);
  });

  it("drops an event cut short by the allowance and reads it again next run", async () => {
    const eventUri = "https://api.calendly.com/scheduled_events/ada-0";
    const calendly = new FakeCalendly(
      new Map([["ada@example.test", [eventUri]]]),
      new Map([
        [
          eventUri,
          [1, 2, 3].map((n) => ({
            uri: `${eventUri}/invitees/${n}`,
            email: "ada@example.test",
            eventUri,
          })),
        ],
      ]),
      { eventPageSize: 100, inviteePageSize: 1, limit: 8 },
    );

    const first = okPage(
      await list(calendly, query(["ada@example.test"], "calendly.v1.0.0")),
    );
    expect(calendly.calls).toHaveLength(3);
    expect(first.changes).toEqual([]);
    expect(first.nextCursor).toBe("calendly.v1.0.0");
    expect(first.rateLimit).toEqual({ remaining: 5, resetAt });

    calendly.remaining = 50;
    const second = okPage(
      await list(calendly, query(["ada@example.test"], first.nextCursor)),
    );
    expect(uids(second)).toEqual([
      `${eventUri}/invitees/1`,
      `${eventUri}/invitees/2`,
      `${eventUri}/invitees/3`,
    ]);
    expect(second.nextCursor).toBe(startToken);
  });

  it("reads past the cap until it has moved, so a deep resume always progresses", async () => {
    const calendly = account(
      { "ada@example.test": 6 },
      { eventPageSize: 1, inviteePageSize: 100, limit: null },
    );

    const page = okPage(
      await list(calendly, query(["ada@example.test"], "calendly.v1.0.4"), {
        maxRequests: 2,
        reserve: 5,
        assumedAllowance: 50,
        maxWaitSeconds: 15,
      }),
    );

    expect(uids(page)).toEqual([
      "https://api.calendly.com/scheduled_events/ada-4/invitees/1",
    ]);
    expect(page.nextCursor).toBe("calendly.v1.0.5");
    expect(calendly.calls.map((call) => call.kind)).toEqual([
      "events",
      "events",
      "events",
      "events",
      "events",
      "invitees",
    ]);
  });

  it("counts its own requests against the assumed allowance when Calendly sends no headers", async () => {
    const calendly = account(
      { "ada@example.test": 60 },
      { eventPageSize: 1, inviteePageSize: 100, limit: null },
    );

    const page = okPage(
      await list(calendly, query(["ada@example.test"], "calendly.v1.0.50")),
    );

    expect(calendly.calls).toHaveLength(45);
    expect(page.changes).toEqual([]);
    expect(page.nextCursor).toBe("calendly.v1.0.50");
  });

  it("stops without waiting when Calendly's allowance reaches the reserve", async () => {
    const calendly = account(
      { "ada@example.test": 10 },
      { eventPageSize: 100, inviteePageSize: 100, limit: 9 },
    );
    const sleeps: number[] = [];

    const page = okPage(
      await list(calendly, query(["ada@example.test"]), undefined, sleeps),
    );

    expect(calendly.calls).toHaveLength(4);
    expect(page.changes).toHaveLength(3);
    expect(page.nextCursor).toBe("calendly.v1.0.3");
    expect(page.rateLimit).toEqual({ remaining: 5, resetAt });
    expect(sleeps).toEqual([]);
  });

  it("always makes the first request of a run, whatever the last run saw", async () => {
    const calendly = account(
      { "ada@example.test": 1 },
      { eventPageSize: 100, inviteePageSize: 100, limit: 6 },
    );

    const page = okPage(await list(calendly, query(["ada@example.test"])));

    expect(calendly.calls).toHaveLength(1);
    expect(page.changes).toEqual([]);
    expect(page.nextCursor).toBe("calendly.v1.0.0");
    expect(page.rateLimit).toEqual({ remaining: 5, resetAt });
  });

  it("keeps its position on a 429 before any progress, without failing, when the reset is far off", async () => {
    const calendly = account({ "ada@example.test": 2 });
    calendly.interrupts.set(1, {
      outcome: "rate_limited",
      rateLimit: { remaining: 0, resetAt },
    });
    const sleeps: number[] = [];

    await expect(
      list(
        calendly,
        query(["ada@example.test"], "calendly.v1.0.1"),
        undefined,
        sleeps,
      ),
    ).resolves.toEqual({
      outcome: "ok",
      value: {
        changes: [],
        nextPageToken: null,
        nextCursor: "calendly.v1.0.1",
        rateLimit: { remaining: 0, resetAt },
        skippedCandidates: 0,
        answered: false,
        failure: null,
      },
    });
    expect(sleeps).toEqual([]);
    expect(calendly.calls).toHaveLength(1);
  });

  it("stops at once on a 429 that gives no reset time", async () => {
    const calendly = account({ "ada@example.test": 2 });
    calendly.interrupts.set(1, { outcome: "rate_limited", rateLimit: null });
    const sleeps: number[] = [];

    const page = okPage(
      await list(calendly, query(["ada@example.test"]), undefined, sleeps),
    );

    expect(page).toEqual({
      changes: [],
      nextPageToken: null,
      nextCursor: "calendly.v1.0.0",
      rateLimit: { remaining: 0, resetAt: null },
      skippedCandidates: 0,
      answered: false,
      failure: null,
    });
    expect(sleeps).toEqual([]);
  });

  it("waits once for a reset a few seconds away and sends the request again", async () => {
    const calendly = account({ "ada@example.test": 2 });
    calendly.interrupts.set(2, {
      outcome: "rate_limited",
      rateLimit: { remaining: 0, resetAt: shortResetAt },
    });
    const sleeps: number[] = [];

    const page = okPage(
      await list(calendly, query(["ada@example.test"]), undefined, sleeps),
    );

    expect(sleeps).toEqual([10_000]);
    expect(uids(page)).toEqual([
      "https://api.calendly.com/scheduled_events/ada-0/invitees/1",
      "https://api.calendly.com/scheduled_events/ada-1/invitees/1",
    ]);
    expect(calendly.calls.map((call) => call.eventUri ?? null)).toEqual([
      null,
      "https://api.calendly.com/scheduled_events/ada-0",
      "https://api.calendly.com/scheduled_events/ada-0",
      "https://api.calendly.com/scheduled_events/ada-1",
    ]);
    expect(page.nextCursor).toBe(startToken);
  });

  it("waits only once a run and keeps its progress on a second 429", async () => {
    const calendly = account({ "ada@example.test": 3 });
    const shortLimit = {
      outcome: "rate_limited",
      rateLimit: { remaining: 0, resetAt: shortResetAt },
    } as const;
    calendly.interrupts.set(2, shortLimit);
    calendly.interrupts.set(4, shortLimit);
    const sleeps: number[] = [];

    const page = okPage(
      await list(calendly, query(["ada@example.test"]), undefined, sleeps),
    );

    expect(sleeps).toEqual([10_000]);
    expect(uids(page)).toEqual([
      "https://api.calendly.com/scheduled_events/ada-0/invitees/1",
    ]);
    expect(page.nextCursor).toBe("calendly.v1.0.1");
    expect(page.rateLimit).toEqual({ remaining: 0, resetAt: shortResetAt });
  });

  it("returns the progress made before a 429 with an exhausted allowance", async () => {
    const calendly = account({ "ada@example.test": 3 });
    calendly.interrupts.set(4, {
      outcome: "rate_limited",
      rateLimit: { remaining: 0, resetAt },
    });

    const page = okPage(await list(calendly, query(["ada@example.test"])));

    expect(page.changes).toHaveLength(2);
    expect(page.nextCursor).toBe("calendly.v1.0.2");
    expect(page.rateLimit).toEqual({ remaining: 0, resetAt });
  });

  it.each([
    [1, "list_scheduled_events"],
    [2, "list_event_invitees"],
  ] as const)(
    "surfaces an unauthorized response on call %i as a refusal naming the step",
    async (call, step) => {
      const calendly = account({ "ada@example.test": 1 });
      calendly.interrupts.set(call, { outcome: "unauthorized", status: 401 });

      await expect(
        list(calendly, query(["ada@example.test"])),
      ).resolves.toEqual({ outcome: "unauthorized", status: 401, step });
    },
  );

  it("skips a candidate whose events Calendly will never list and carries on", async () => {
    const calendly = account({
      "ada@example.test": 1,
      "bo@example.test": 1,
      "cy@example.test": 1,
    });
    calendly.interrupts.set(3, {
      outcome: "failed",
      errorCode: "calendly_http_400",
      retryable: false,
    });

    const page = okPage(
      await list(
        calendly,
        query(["ada@example.test", "bo@example.test", "cy@example.test"]),
      ),
    );

    expect(uids(page)).toEqual([
      "https://api.calendly.com/scheduled_events/ada-0/invitees/1",
      "https://api.calendly.com/scheduled_events/cy-0/invitees/1",
    ]);
    expect(page.nextCursor).toBe(startToken);
    expect(
      calendly.calls.map((call) => [call.kind, call.inviteeEmail] as const),
    ).toEqual([
      ["events", "ada@example.test"],
      ["invitees", "ada@example.test"],
      ["events", "bo@example.test"],
      ["events", "cy@example.test"],
      ["invitees", "cy@example.test"],
    ]);
  });

  it("drops the event an invitee fault cut short and skips the rest of that candidate", async () => {
    const calendly = account({ "ada@example.test": 2, "bo@example.test": 1 });
    calendly.interrupts.set(2, {
      outcome: "failed",
      errorCode: "calendly_response_invalid",
      retryable: false,
    });

    const page = okPage(
      await list(calendly, query(["ada@example.test", "bo@example.test"])),
    );

    expect(uids(page)).toEqual([
      "https://api.calendly.com/scheduled_events/bo-0/invitees/1",
    ]);
    expect(calendly.calls).toHaveLength(4);
  });

  it("keeps the position past a skipped candidate when the run then stops", async () => {
    const calendly = account({ "ada@example.test": 1, "bo@example.test": 3 });
    calendly.interrupts.set(1, {
      outcome: "failed",
      errorCode: "calendly_http_400",
      retryable: false,
    });

    const page = okPage(
      await list(calendly, query(["ada@example.test", "bo@example.test"]), {
        maxRequests: 3,
        reserve: 5,
        assumedAllowance: 50,
        maxWaitSeconds: 15,
      }),
    );

    expect(page.changes).toHaveLength(1);
    expect(page.nextCursor).toBe("calendly.v1.1.1");
    expectNoEmail(page.nextCursor);
  });

  it("fails the run when Calendly refuses the connection itself", async () => {
    const calendly = account({ "ada@example.test": 1, "bo@example.test": 1 });
    calendly.interrupts.set(1, {
      outcome: "refused",
      errorCode: "calendly_scope_missing",
    });

    await expect(
      list(calendly, query(["ada@example.test", "bo@example.test"])),
    ).resolves.toEqual({
      outcome: "failed",
      errorCode: "calendly_scope_missing",
      retryable: false,
    });
    expect(calendly.calls).toHaveLength(1);
  });

  it("skips a candidate whose request fails retryably once and carries on, staying healthy", async () => {
    const calendly = account({
      "ada@example.test": 1,
      "bo@example.test": 2,
      "cy@example.test": 1,
    });
    calendly.interrupts.set(5, {
      outcome: "failed",
      errorCode: "calendly_unavailable",
      retryable: true,
    });

    const page = okPage(
      await list(
        calendly,
        query(["ada@example.test", "bo@example.test", "cy@example.test"]),
      ),
    );

    expect(uids(page)).toEqual([
      "https://api.calendly.com/scheduled_events/ada-0/invitees/1",
      "https://api.calendly.com/scheduled_events/bo-0/invitees/1",
      "https://api.calendly.com/scheduled_events/cy-0/invitees/1",
    ]);
    expect(page.failure).toBeNull();
    expect(page.skippedCandidates).toBe(1);
    expect(page.nextCursor).toBe(startToken);
  });

  it("degrades through the streak when Calendly fails every request, as in an outage", async () => {
    const calendly = account({
      "a@example.test": 1,
      "b@example.test": 1,
      "c@example.test": 1,
      "d@example.test": 1,
    });
    calendly.listScheduledEvents = async () => ({
      outcome: "failed",
      errorCode: "calendly_unavailable",
      retryable: true,
    });

    const page = okPage(
      await list(
        calendly,
        query([
          "a@example.test",
          "b@example.test",
          "c@example.test",
          "d@example.test",
        ]),
      ),
    );

    expect(page.failure).toEqual({ errorCode: "calendly_unavailable" });
    expect(page.skippedCandidates).toBe(3);
    const pastStreak = "calendly.v1.3.0";
    expect(page.nextCursor).toBe(pastStreak);
  });

  it("keeps the connection healthy every hour when one candidate times out every hour", async () => {
    const calendly = account({
      "ada@example.test": 1,
      "bo@example.test": 1,
      "cy@example.test": 1,
    });
    const listEvents = calendly.listScheduledEvents.bind(calendly);
    calendly.listScheduledEvents = async (request) =>
      request.inviteeEmail === "ada@example.test"
        ? { outcome: "failed", errorCode: "calendly_timeout", retryable: true }
        : listEvents(request);
    const emails = ["ada@example.test", "bo@example.test", "cy@example.test"];

    let cursor: string | null = null;
    for (let hour = 0; hour < 2; hour += 1) {
      const page = okPage(await list(calendly, query(emails, cursor)));
      expect(page.failure).toBeNull();
      expect(page.skippedCandidates).toBe(1);
      expect(uids(page)).toEqual([
        "https://api.calendly.com/scheduled_events/bo-0/invitees/1",
        "https://api.calendly.com/scheduled_events/cy-0/invitees/1",
      ]);
      expect(page.nextCursor).toBe(startToken);
      cursor = page.nextCursor;
    }
  });

  it.each([
    ["every candidate", 3, 3, "calendly.v1.0.0"],
    ["three candidates in a row", 5, 3, "calendly.v1.3.0"],
  ] as const)(
    "stops as a fault of the connection, past the streak, when the same code fails %s",
    async (_case, candidates, attempted, after) => {
      const shape: Record<string, number> = {};
      for (let index = 0; index < candidates; index += 1)
        shape[`c${index}@example.test`] = 1;
      const calendly = account(shape);
      for (let call = 1; call <= candidates; call += 1)
        calendly.interrupts.set(call, {
          outcome: "failed",
          errorCode: "calendly_response_invalid",
          retryable: false,
        });

      const page = okPage(
        await list(calendly, query(Object.keys(shape), "calendly.v1.0.0")),
      );

      expect(page.failure).toEqual({ errorCode: "calendly_response_invalid" });
      expect(page.changes).toEqual([]);
      expect(page.skippedCandidates).toBe(attempted);
      expect(page.nextCursor).toBe(after);
      expect(calendly.calls).toHaveLength(attempted);
    },
  );

  it("moves on after a streak of bad candidates, so the next run reads the candidates beyond it", async () => {
    const shape = {
      "a@example.test": 1,
      "b@example.test": 1,
      "c@example.test": 1,
      "d@example.test": 1,
      "e@example.test": 1,
    };
    const calendly = account(shape);
    const unlistable = new Set([
      "a@example.test",
      "b@example.test",
      "c@example.test",
    ]);
    const listEvents = calendly.listScheduledEvents.bind(calendly);
    calendly.listScheduledEvents = async (request) =>
      unlistable.has(request.inviteeEmail)
        ? {
            outcome: "failed",
            errorCode: "calendly_http_400",
            retryable: false,
          }
        : listEvents(request);

    const first = okPage(await list(calendly, query(Object.keys(shape))));
    expect(first.failure).toEqual({ errorCode: "calendly_http_400" });
    expect(first.changes).toEqual([]);
    expect(first.nextCursor).toBe("calendly.v1.3.0");

    // The next run reads the candidates beyond the streak; three bad
    // addresses side by side are still three alike in a row, so it then ends
    // degraded past them again.
    const second = okPage(
      await list(calendly, query(Object.keys(shape), first.nextCursor)),
    );
    expect(uids(second)).toEqual([
      "https://api.calendly.com/scheduled_events/d-0/invitees/1",
      "https://api.calendly.com/scheduled_events/e-0/invitees/1",
    ]);
    expect(second.failure).toEqual({ errorCode: "calendly_http_400" });
    expect(second.nextCursor).toBe("calendly.v1.3.0");
  });

  it("skips a later candidate that fails retryably on a resumed run and carries on past the end of the list", async () => {
    const calendly = account({
      "ada@example.test": 1,
      "bo@example.test": 1,
      "cy@example.test": 1,
    });
    calendly.interrupts.set(3, {
      outcome: "failed",
      errorCode: "calendly_timeout",
      retryable: true,
    });
    const resumedAt = "calendly.v1.1.0";

    const page = okPage(
      await list(
        calendly,
        query(
          ["ada@example.test", "bo@example.test", "cy@example.test"],
          resumedAt,
        ),
      ),
    );

    expect(page.failure).toBeNull();
    expect(page.skippedCandidates).toBe(1);
    expect(uids(page)).toEqual([
      "https://api.calendly.com/scheduled_events/bo-0/invitees/1",
      "https://api.calendly.com/scheduled_events/ada-0/invitees/1",
    ]);
    expect(page.nextCursor).toBe(resumedAt);
  });

  it("keeps a Company whose one candidate Calendly will not list healthy every hour", async () => {
    const calendly = account({ "ada@example.test": 1 });
    calendly.listScheduledEvents = async () => ({
      outcome: "failed",
      errorCode: "calendly_http_400",
      retryable: false,
    });
    let cursor: string | null = null;
    for (let hour = 0; hour < 2; hour += 1) {
      const page = okPage(
        await list(calendly, query(["ada@example.test"], cursor)),
      );
      expect(page.failure).toBeNull();
      expect(page.skippedCandidates).toBe(1);
      expect(page.nextCursor).toBe(startToken);
      cursor = page.nextCursor;
    }
  });

  it("keeps two bad candidates from degrading, whichever one a run starts at", async () => {
    const calendly = account({
      "ada@example.test": 1,
      "bo@example.test": 1,
      "cy@example.test": 1,
    });
    const unlistable = new Set(["bo@example.test", "cy@example.test"]);
    const listEvents = calendly.listScheduledEvents.bind(calendly);
    calendly.listScheduledEvents = async (request) =>
      unlistable.has(request.inviteeEmail)
        ? {
            outcome: "failed",
            errorCode: "calendly_http_400",
            retryable: false,
          }
        : listEvents(request);
    const emails = ["ada@example.test", "bo@example.test", "cy@example.test"];

    // A run resumed at the bad last candidate wraps and reads the others.
    for (const resumedAt of ["calendly.v1.2.0", "calendly.v1.0.0", null]) {
      const page = okPage(await list(calendly, query(emails, resumedAt)));
      expect(page.failure).toBeNull();
      expect(page.skippedCandidates).toBe(2);
      expect(uids(page)).toEqual([
        "https://api.calendly.com/scheduled_events/ada-0/invitees/1",
      ]);
    }
  });

  it("degrades through the streak when every one of four candidates fails alike, from a mid-cycle start", async () => {
    const calendly = account({
      "a@example.test": 1,
      "b@example.test": 1,
      "c@example.test": 1,
      "d@example.test": 1,
    });
    calendly.listScheduledEvents = async () => ({
      outcome: "failed",
      errorCode: "calendly_response_invalid",
      retryable: false,
    });
    const emails = [
      "a@example.test",
      "b@example.test",
      "c@example.test",
      "d@example.test",
    ];

    const first = okPage(
      await list(calendly, query(emails, "calendly.v1.2.0")),
    );
    expect(first.failure).toEqual({ errorCode: "calendly_response_invalid" });
    expect(first.skippedCandidates).toBe(3);
    const pastStreak = "calendly.v1.1.0";
    expect(first.nextCursor).toBe(pastStreak);

    const second = okPage(
      await list(calendly, query(emails, first.nextCursor)),
    );
    expect(second.failure).toEqual({ errorCode: "calendly_response_invalid" });
    expect(second.nextCursor).toBe("calendly.v1.0.0");
  });

  it("reports whether Calendly answered any request of the run", async () => {
    const failing = account({ "ada@example.test": 1, "bo@example.test": 1 });
    failing.interrupts.set(1, {
      outcome: "failed",
      errorCode: "calendly_http_400",
      retryable: false,
    });
    failing.interrupts.set(2, {
      outcome: "failed",
      errorCode: "calendly_unavailable",
      retryable: true,
    });
    const none = okPage(
      await list(failing, query(["ada@example.test", "bo@example.test"])),
    );
    expect(none.failure).toBeNull();
    expect(none.skippedCandidates).toBe(2);
    expect(none.answered).toBe(false);

    const reading = account({ "ada@example.test": 1 });
    const some = okPage(await list(reading, query(["ada@example.test"])));
    expect(some.answered).toBe(true);
  });

  it("keeps a streak broken by a candidate read to the end from stopping the run", async () => {
    const calendly = account({
      "a@example.test": 1,
      "b@example.test": 1,
      "c@example.test": 1,
      "d@example.test": 1,
      "e@example.test": 1,
    });
    const fault = {
      outcome: "failed",
      errorCode: "calendly_http_400",
      retryable: false,
    } as const;
    calendly.interrupts.set(1, fault);
    calendly.interrupts.set(2, fault);
    calendly.interrupts.set(5, fault);
    calendly.interrupts.set(6, fault);

    const page = okPage(
      await list(
        calendly,
        query([
          "a@example.test",
          "b@example.test",
          "c@example.test",
          "d@example.test",
          "e@example.test",
        ]),
      ),
    );

    expect(page.failure).toBeNull();
    expect(page.skippedCandidates).toBe(4);
    expect(uids(page)).toEqual([
      "https://api.calendly.com/scheduled_events/c-0/invitees/1",
    ]);
    expect(page.nextCursor).toBe(startToken);
  });

  it("answers cursor_invalid for a malformed stored position and fails without a user, calling nobody", async () => {
    const calendly = account({ "ada@example.test": 1 });

    await expect(
      list(calendly, query(["ada@example.test"], "ada@example.test")),
    ).resolves.toEqual({ outcome: "cursor_invalid" });
    await expect(
      list(calendly, { ...query(["ada@example.test"]), providerUserId: null }),
    ).resolves.toEqual({
      outcome: "failed",
      errorCode: "calendly_user_missing",
      retryable: false,
    });
    expect(calendly.calls).toEqual([]);
  });

  it("completes a Company with many candidates over several hourly runs inside a Free-plan allowance", async () => {
    const shape: Record<string, number> = {};
    const emails: string[] = [];
    for (let index = 0; index < 60; index += 1) {
      const email = `candidate${String(index).padStart(2, "0")}@example.test`;
      shape[email] = index % 3;
      emails.push(email);
    }
    const expected = Object.values(shape).reduce((sum, n) => sum + n, 0);
    const calendly = account(shape, {
      eventPageSize: 100,
      inviteePageSize: 100,
      limit: 50,
    });

    const replayed = new Set<string>();
    const cursors: string[] = [];
    let cursor: string | null = null;
    let runs = 0;
    // Each hourly run is one call that resumes from the stored position, in
    // a fresh Calendly window, until every booking has been replayed.
    do {
      runs += 1;
      calendly.resetWindow();
      const before = calendly.calls.length;
      const page: BookingChangePage = okPage(
        await list(calendly, query(emails, cursor)),
      );
      expect(calendly.calls.length - before).toBeLessThanOrEqual(45);
      for (const change of page.changes) replayed.add(change.uid);
      cursor = page.nextCursor;
      cursors.push(cursor!);
    } while (replayed.size < expected && runs < 20);

    expect(runs).toBeGreaterThan(1);
    expect(replayed.size).toBe(expected);
    expectNoEmail(cursors);
    expect(
      calendly.calls.every(
        (call) => call.kind === "invitees" || call.userUri === userUri,
      ),
    ).toBe(true);
  });

  it("never puts an email address in anything it returns", async () => {
    const calendly = account(
      { "ada@example.test": 4, "bo@example.test": 2 },
      { eventPageSize: 1, inviteePageSize: 1, limit: 8 },
    );
    const results: unknown[] = [];
    let cursor: string | null = null;
    for (let index = 0; index < 10; index += 1) {
      calendly.resetWindow();
      const result: Run = await list(
        calendly,
        query(["ada@example.test", "bo@example.test"], cursor),
        {
          maxRequests: 3,
          reserve: 1,
          assumedAllowance: 50,
          maxWaitSeconds: 15,
        },
      );
      if (result.outcome !== "ok") throw new Error(result.outcome);
      const { nextPageToken, nextCursor, rateLimit } = result.value;
      results.push({ nextPageToken, nextCursor, rateLimit });
      cursor = nextCursor;
      if (cursor === startToken) break;
    }
    expect(cursor).toBe(startToken);
    expectNoEmail(results);
  });
});
