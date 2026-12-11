import { describe, expect, it } from "vitest";

import type { MeetingBookingChange } from "@provena/contracts";

import {
  calendlyCatchUpEmails,
  decodeCalendlyCatchUpToken,
  encodeCalendlyCatchUpToken,
  hasCalendlyRequestRoom,
  listCalendlyChanges,
  type CalendlyCallResult,
  type CalendlyCatchUpClient,
  type CalendlyPage,
} from "../src/booking-sync/calendly-catch-up.ts";
import type {
  BookingChangePage,
  BookingChangeQuery,
  BookingProviderResult,
  BookingRateLimit,
} from "../src/booking-sync/ports.ts";
import { bookingSyncPageLimit } from "../src/booking-sync/sync.ts";

const userUri = "https://api.calendly.com/users/host-1";
const windowStart = "2026-12-03T12:00:00.000Z";
const resetAt = "2026-12-10T12:00:30.000Z";

type FakeEvent = Readonly<{ uri: string }>;
type FakeInvitee = Readonly<{ uri: string; email: string; eventUri: string }>;

type Interrupt =
  | Readonly<{ outcome: "rate_limited"; rateLimit: BookingRateLimit | null }>
  | Readonly<{ outcome: "unauthorized"; status: 401 | 403 }>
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
  pageToken: string | null = null,
): BookingChangeQuery {
  return {
    cursor: null,
    windowStart,
    pageToken,
    providerUserId: userUri,
    candidateEmails,
  };
}

function okPage(
  result: BookingProviderResult<BookingChangePage>,
): BookingChangePage {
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

describe("Calendly catch-up page token", () => {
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
  });

  it.each([
    "",
    "calendly.v1.1",
    "calendly.v1.-1.0",
    "calendly.v1.1.2.3",
    "calendly.v2.1.2",
    "calendly.v1.ada@example.test.0",
    "calendly.v1.1234567.0",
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

describe("Calendly rate-limit pacing", () => {
  it("has room while the allowance is unknown or above the reserve", () => {
    expect(hasCalendlyRequestRoom(null, 5)).toBe(true);
    expect(hasCalendlyRequestRoom({ remaining: null, resetAt }, 5)).toBe(true);
    expect(hasCalendlyRequestRoom({ remaining: 6, resetAt }, 5)).toBe(true);
    expect(hasCalendlyRequestRoom({ remaining: 5, resetAt }, 5)).toBe(false);
    expect(hasCalendlyRequestRoom({ remaining: 0, resetAt }, 5)).toBe(false);
  });
});

describe("listCalendlyChanges", () => {
  it("queries the connected user per candidate email from the window start, then that invitee per event", async () => {
    const calendly = account({ "ada@example.test": 2, "bo@example.test": 1 });

    const page = okPage(
      await listCalendlyChanges(
        calendly,
        query(["Bo@example.test", "ada@example.test"]),
      ),
    );

    expect(uids(page)).toEqual([
      "https://api.calendly.com/scheduled_events/ada-0/invitees/1",
      "https://api.calendly.com/scheduled_events/ada-1/invitees/1",
      "https://api.calendly.com/scheduled_events/bo-0/invitees/1",
    ]);
    expect(page.nextPageToken).toBeNull();
    expect(page.nextCursor).toBeNull();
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

  it("finishes at once with no candidates", async () => {
    const calendly = account({});
    const page = okPage(await listCalendlyChanges(calendly, query([])));
    expect(page).toEqual({
      changes: [],
      nextPageToken: null,
      nextCursor: null,
      rateLimit: null,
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
      await listCalendlyChanges(
        calendly,
        query(["ada@example.test", "nobody@example.test"]),
      ),
    );

    expect(uids(page)).toEqual([
      "https://api.calendly.com/scheduled_events/ada-1/invitees/1",
    ]);
    expect(page.nextPageToken).toBeNull();
  });

  it("follows Calendly's own pages for events and invitees within one call", async () => {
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

    const page = okPage(
      await listCalendlyChanges(calendly, query(["ada@example.test"])),
    );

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

  it("stops at the request cap with a token holding only its position", async () => {
    const calendly = account({ "ada@example.test": 5 });

    const page = okPage(
      await listCalendlyChanges(calendly, query(["ada@example.test"]), {
        maxRequests: 4,
        reserve: 5,
      }),
    );

    expect(page.changes).toHaveLength(3);
    expect(page.nextPageToken).toBe("calendly.v1.0.3");
    expectNoEmail(page.nextPageToken);
    expect(calendly.calls).toHaveLength(4);
  });

  it("resumes mid-candidate and mid-page by skipping the events already read", async () => {
    const calendly = account(
      { "ada@example.test": 5, "bo@example.test": 1 },
      { eventPageSize: 2, inviteePageSize: 100, limit: null },
    );

    const page = okPage(
      await listCalendlyChanges(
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
    expect(page.nextPageToken).toBeNull();
  });

  it("resumes at a later candidate", async () => {
    const calendly = account({ "ada@example.test": 2, "bo@example.test": 1 });
    const page = okPage(
      await listCalendlyChanges(
        calendly,
        query(["ada@example.test", "bo@example.test"], "calendly.v1.1.0"),
      ),
    );
    expect(uids(page)).toEqual([
      "https://api.calendly.com/scheduled_events/bo-0/invitees/1",
    ]);
  });

  it("finishes when the candidate list shrank below the token's position", async () => {
    const calendly = account({ "ada@example.test": 2 });
    const page = okPage(
      await listCalendlyChanges(
        calendly,
        query(["ada@example.test"], "calendly.v1.4.0"),
      ),
    );
    expect(page).toMatchObject({ changes: [], nextPageToken: null });
    expect(calendly.calls).toEqual([]);
  });

  it("drops an event cut short by the request cap and reads it again from the token", async () => {
    const calendly = new FakeCalendly(
      new Map([
        [
          "ada@example.test",
          [
            "https://api.calendly.com/scheduled_events/ada-0",
            "https://api.calendly.com/scheduled_events/ada-1",
          ],
        ],
      ]),
      new Map([
        [
          "https://api.calendly.com/scheduled_events/ada-0",
          [
            {
              uri: "https://api.calendly.com/scheduled_events/ada-0/invitees/1",
              email: "ada@example.test",
              eventUri: "https://api.calendly.com/scheduled_events/ada-0",
            },
          ],
        ],
        [
          "https://api.calendly.com/scheduled_events/ada-1",
          [1, 2, 3].map((n) => ({
            uri: `https://api.calendly.com/scheduled_events/ada-1/invitees/${n}`,
            email: "ada@example.test",
            eventUri: "https://api.calendly.com/scheduled_events/ada-1",
          })),
        ],
      ]),
      { eventPageSize: 100, inviteePageSize: 1, limit: null },
    );
    const limits = { maxRequests: 3, reserve: 5 };

    const first = okPage(
      await listCalendlyChanges(calendly, query(["ada@example.test"]), limits),
    );
    expect(calendly.calls).toHaveLength(3);
    expect(uids(first)).toEqual([
      "https://api.calendly.com/scheduled_events/ada-0/invitees/1",
    ]);
    expect(first.nextPageToken).toBe("calendly.v1.0.1");

    const second = okPage(
      await listCalendlyChanges(
        calendly,
        query(["ada@example.test"], first.nextPageToken),
        limits,
      ),
    );
    expect(uids(second)).toEqual(
      [1, 2, 3].map(
        (n) => `https://api.calendly.com/scheduled_events/ada-1/invitees/${n}`,
      ),
    );
    expect(second.nextPageToken).toBeNull();
  });

  it("drops an event cut short by the allowance and ends the run, so the next run reads it from the first email", async () => {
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
      await listCalendlyChanges(calendly, query(["ada@example.test"])),
    );
    expect(calendly.calls).toHaveLength(3);
    expect(first.changes).toEqual([]);
    expect(first.nextPageToken).toBeNull();
    expect(first.rateLimit).toEqual({ remaining: 5, resetAt });

    calendly.remaining = 50;
    const second = okPage(
      await listCalendlyChanges(calendly, query(["ada@example.test"])),
    );
    expect(uids(second)).toEqual([
      `${eventUri}/invitees/1`,
      `${eventUri}/invitees/2`,
      `${eventUri}/invitees/3`,
    ]);
    expect(second.nextPageToken).toBeNull();
  });

  it("reads past the cap until it has moved, so a deep resume always progresses", async () => {
    const calendly = account(
      { "ada@example.test": 6 },
      { eventPageSize: 1, inviteePageSize: 100, limit: null },
    );

    const page = okPage(
      await listCalendlyChanges(
        calendly,
        query(["ada@example.test"], "calendly.v1.0.4"),
        { maxRequests: 2, reserve: 5 },
      ),
    );

    expect(uids(page)).toEqual([
      "https://api.calendly.com/scheduled_events/ada-4/invitees/1",
    ]);
    expect(page.nextPageToken).toBe("calendly.v1.0.5");
    expect(calendly.calls.map((call) => call.kind)).toEqual([
      "events",
      "events",
      "events",
      "events",
      "events",
      "invitees",
    ]);
  });

  it("ends the run with no token when Calendly's allowance reaches the reserve, and reports it", async () => {
    const calendly = account(
      { "ada@example.test": 10 },
      { eventPageSize: 100, inviteePageSize: 100, limit: 9 },
    );

    const page = okPage(
      await listCalendlyChanges(calendly, query(["ada@example.test"])),
    );

    expect(calendly.calls).toHaveLength(4);
    expect(page.changes).toHaveLength(3);
    expect(page.nextPageToken).toBeNull();
    expect(page.rateLimit).toEqual({ remaining: 5, resetAt });
    expect(calendly.remaining).toBe(5);
  });

  it("always makes the first request of a call, whatever the last call saw", async () => {
    const calendly = account(
      { "ada@example.test": 1 },
      { eventPageSize: 100, inviteePageSize: 100, limit: 6 },
    );

    const page = okPage(
      await listCalendlyChanges(calendly, query(["ada@example.test"])),
    );

    expect(calendly.calls).toHaveLength(1);
    expect(page.changes).toEqual([]);
    expect(page.nextPageToken).toBeNull();
    expect(page.rateLimit).toEqual({ remaining: 5, resetAt });

    const again = okPage(
      await listCalendlyChanges(calendly, query(["ada@example.test"])),
    );
    expect(calendly.calls).toHaveLength(2);
    expect(again.nextPageToken).toBeNull();
    expect(again.rateLimit).toEqual({ remaining: 4, resetAt });
  });

  it("ends the run with an empty last page and the reset time on a 429 before any progress", async () => {
    const calendly = account({ "ada@example.test": 2 });
    calendly.interrupts.set(1, {
      outcome: "rate_limited",
      rateLimit: { remaining: 0, resetAt },
    });

    const result = await listCalendlyChanges(
      calendly,
      query(["ada@example.test"], "calendly.v1.0.1"),
    );

    expect(result).toEqual({
      outcome: "ok",
      value: {
        changes: [],
        nextPageToken: null,
        nextCursor: null,
        rateLimit: { remaining: 0, resetAt },
      },
    });
    expect(calendly.calls).toHaveLength(1);
  });

  it("treats a 429 without a reset header as an exhausted window of unknown end", async () => {
    const calendly = account({ "ada@example.test": 2 });
    calendly.interrupts.set(1, { outcome: "rate_limited", rateLimit: null });

    const result = await listCalendlyChanges(
      calendly,
      query(["ada@example.test"]),
    );

    expect(result).toEqual({
      outcome: "ok",
      value: {
        changes: [],
        nextPageToken: null,
        nextCursor: null,
        rateLimit: { remaining: 0, resetAt: null },
      },
    });
  });

  it("returns the progress made before a 429 with an exhausted allowance and no token", async () => {
    const calendly = account({ "ada@example.test": 3 });
    calendly.interrupts.set(4, {
      outcome: "rate_limited",
      rateLimit: { remaining: 0, resetAt },
    });

    const page = okPage(
      await listCalendlyChanges(calendly, query(["ada@example.test"])),
    );

    expect(page.changes).toHaveLength(2);
    expect(page.nextPageToken).toBeNull();
    expect(page.rateLimit).toEqual({ remaining: 0, resetAt });
    expect(calendly.calls).toHaveLength(4);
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
        listCalendlyChanges(calendly, query(["ada@example.test"])),
      ).resolves.toEqual({ outcome: "unauthorized", status: 401, step });
    },
  );

  it("passes another failure through for the caller to degrade", async () => {
    const calendly = account({ "ada@example.test": 2 });
    calendly.interrupts.set(2, {
      outcome: "failed",
      errorCode: "calendly_unavailable",
      retryable: true,
    });

    await expect(
      listCalendlyChanges(calendly, query(["ada@example.test"])),
    ).resolves.toEqual({
      outcome: "failed",
      errorCode: "calendly_unavailable",
      retryable: true,
    });
  });

  it("refuses a malformed page token and a missing user without calling Calendly", async () => {
    const calendly = account({ "ada@example.test": 1 });

    await expect(
      listCalendlyChanges(
        calendly,
        query(["ada@example.test"], "ada@example.test"),
      ),
    ).resolves.toEqual({
      outcome: "failed",
      errorCode: "calendly_page_token_invalid",
      retryable: false,
    });
    await expect(
      listCalendlyChanges(calendly, {
        ...query(["ada@example.test"]),
        providerUserId: null,
      }),
    ).resolves.toEqual({
      outcome: "failed",
      errorCode: "calendly_user_missing",
      retryable: false,
    });
    expect(calendly.calls).toEqual([]);
  });

  describe("a Company with many candidates", () => {
    const emails: string[] = [];
    const shape: Record<string, number> = {};
    for (let index = 0; index < 40; index += 1) {
      const email = `candidate${String(index).padStart(2, "0")}@example.test`;
      shape[email] = index % 3;
      emails.push(email);
    }
    const expected = Object.values(shape).reduce((sum, n) => sum + n, 0);

    // One hourly run as the sync loop drives it: at most
    // `bookingSyncPageLimit` pages, from no token, following each page token.
    async function hourlyRun(calendly: FakeCalendly) {
      const replayed = new Set<string>();
      const pages: BookingChangePage[] = [];
      let pageToken: string | null = null;
      for (let page = 0; page < bookingSyncPageLimit; page += 1) {
        const listed = okPage(
          await listCalendlyChanges(calendly, query(emails, pageToken)),
        );
        pages.push(listed);
        for (const change of listed.changes) replayed.add(change.uid);
        pageToken = listed.nextPageToken;
        if (pageToken === null) break;
      }
      return { replayed, pages, finished: pageToken === null };
    }

    it("reads every candidate in one run over capped pages when the allowance covers it", async () => {
      const calendly = account(shape, {
        eventPageSize: 100,
        inviteePageSize: 100,
        limit: 100,
      });

      const run = await hourlyRun(calendly);

      expect(run.finished).toBe(true);
      expect(run.pages.length).toBeGreaterThan(1);
      expect(run.replayed.size).toBe(expected);
      expect(run.pages.at(-1)!.nextPageToken).toBeNull();
      expectNoEmail(run.pages.map((page) => page.nextPageToken));
      expect(
        calendly.calls.every(
          (call) => call.kind === "invitees" || call.userUri === userUri,
        ),
      ).toBe(true);
    });

    it("keeps the reserve when a Free-plan allowance runs out, and starts the next run from the first email", async () => {
      const calendly = account(shape, {
        eventPageSize: 100,
        inviteePageSize: 100,
        limit: 50,
      });

      const first = await hourlyRun(calendly);

      expect(first.finished).toBe(true);
      expect(first.replayed.size).toBeGreaterThan(0);
      expect(first.replayed.size).toBeLessThan(expected);
      expect(first.pages.at(-1)).toMatchObject({
        nextPageToken: null,
        rateLimit: { remaining: 5, resetAt },
      });
      expect(calendly.remaining).toBe(5);
      const firstRunCalls = calendly.calls.length;
      expect(firstRunCalls).toBe(45);

      calendly.resetWindow();
      const second = await hourlyRun(calendly);

      expect(calendly.calls[firstRunCalls]).toMatchObject({
        kind: "events",
        inviteeEmail: emails[0],
      });
      expect([...second.replayed]).toEqual([...first.replayed]);
    });
  });

  it("never puts an email address in anything it returns", async () => {
    const calendly = account(
      { "ada@example.test": 4, "bo@example.test": 2 },
      { eventPageSize: 1, inviteePageSize: 1, limit: 8 },
    );
    const results: unknown[] = [];
    let pageToken: string | null = null;
    for (let index = 0; index < 10; index += 1) {
      calendly.resetWindow();
      const result: BookingProviderResult<BookingChangePage> =
        await listCalendlyChanges(
          calendly,
          query(["ada@example.test", "bo@example.test"], pageToken),
          { maxRequests: 3, reserve: 1 },
        );
      if (result.outcome !== "ok") throw new Error(result.outcome);
      const { nextPageToken, nextCursor, rateLimit } = result.value;
      results.push({ nextPageToken, nextCursor, rateLimit });
      pageToken = result.value.nextPageToken;
      if (pageToken === null) break;
    }
    expect(pageToken).toBeNull();
    expectNoEmail(results);
  });
});
