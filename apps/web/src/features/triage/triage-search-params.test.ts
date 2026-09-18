// @vitest-environment node

import { describe, expect, it } from "vitest";

import {
  emptyTriageSearchQuery,
  parseTriageInboxCursor,
  parseTriageSearchParams,
  triageHref,
  triageSearchMaxLength,
} from "./triage-search-params";

const companyId = "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed";
const roleId = "6ec0bd7f-11c0-43da-975e-2a8ad9ebae0b";
const threadId = "9f8e7d6c-5b4a-4321-8fed-cba987654321";

describe("parseTriageSearchParams", () => {
  it("reads no parameters as every default", () => {
    expect(parseTriageSearchParams({})).toEqual(emptyTriageSearchQuery);
  });

  it("reads every parameter", () => {
    expect(
      parseTriageSearchParams({
        closed: "1",
        company: companyId.toUpperCase(),
        q: "  dana  ",
        role: roleId,
        scope: "all_roles",
        tab: "not_interested",
        thread: threadId,
      }),
    ).toEqual({
      companyId,
      roleId,
      scope: "all_roles",
      search: "dana",
      showClosed: true,
      tab: "not_interested",
      threadId,
    });
  });

  it("drops values it cannot read", () => {
    expect(
      parseTriageSearchParams({
        closed: "true",
        company: "warp",
        q: "   ",
        role: "1",
        scope: "mine",
        tab: "auto_reply",
      }),
    ).toEqual(emptyTriageSearchQuery);
  });

  it("treats a repeated parameter as absent", () => {
    expect(
      parseTriageSearchParams({ tab: ["interested", "other"] }).tab,
    ).toBeNull();
  });

  it("keeps a malformed thread id so the page can say it is not available", () => {
    expect(parseTriageSearchParams({ thread: "not-a-thread" }).threadId).toBe(
      "not-a-thread",
    );
    expect(
      parseTriageSearchParams({ thread: "x".repeat(500) }).threadId,
    ).toHaveLength(64);
  });

  it("bounds the search as the read bounds it", () => {
    const search = parseTriageSearchParams({ q: "é".repeat(300) }).search;

    expect([...(search ?? "")]).toHaveLength(triageSearchMaxLength);
  });
});

describe("triageHref", () => {
  it("is the plain route when nothing is set", () => {
    expect(triageHref()).toBe("/triage");
    expect(triageHref(emptyTriageSearchQuery)).toBe("/triage");
  });

  it("writes only what is set, and round-trips through the parser", () => {
    const query = {
      companyId,
      roleId,
      scope: "my_roles",
      search: "dana fox",
      showClosed: true,
      tab: "other",
      threadId,
    } as const;
    const href = triageHref(query);

    expect(href).toBe(
      `/triage?tab=other&scope=my_roles&company=${companyId}&role=${roleId}&q=dana+fox&closed=1&thread=${threadId}`,
    );
    const params = Object.fromEntries(
      new URL(href, "http://localhost").searchParams,
    );
    expect(parseTriageSearchParams(params)).toEqual(query);
  });

  it("drops the thread for the list's own address", () => {
    expect(triageHref({ tab: "unmatched", threadId: null })).toBe(
      "/triage?tab=unmatched",
    );
  });
});

describe("parseTriageInboxCursor", () => {
  const cursor = {
    companyId,
    conversationId: threadId,
    groupLastActivityAt: "2026-09-04T11:02:00.123456+00:00",
    lastInboundAt: "2026-09-04T11:02:00.123456+00:00",
    roleId: null,
    unread: true,
  };

  it("accepts the shape the read issues", () => {
    expect(parseTriageInboxCursor(cursor)).toEqual(cursor);
  });

  it.each([
    ["an extra key", { ...cursor, page: 2 }],
    ["a missing key", { ...cursor, unread: undefined }],
    ["a bad id", { ...cursor, conversationId: "x" }],
    ["a bad timestamp", { ...cursor, lastInboundAt: "yesterday" }],
    ["a string", JSON.stringify(cursor)],
    ["null", null],
  ])("refuses %s", (_name, value) => {
    expect(parseTriageInboxCursor(value)).toBeNull();
  });
});
