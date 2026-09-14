// @vitest-environment node
import { describe, expect, it } from "vitest";

import { describeOutreachRscRequest } from "../e2e/outreach-request";

const pathname = "/roles/synthetic-role/outreach";
const request = {
  headers: { rsc: "1", "next-router-state-tree": "private-router-state" },
  method: "GET",
  url: `http://127.0.0.1:3100${pathname}?context=private-query&_rsc=cache-value`,
};

describe("Outreach browser refresh observation", () => {
  it("counts genuine RSC refreshes with or without the current query", () => {
    expect(describeOutreachRscRequest(request, pathname)?.kind).toBe("refresh");
    expect(
      describeOutreachRscRequest(
        { ...request, url: `http://127.0.0.1:3100${pathname}` },
        pathname,
      )?.kind,
    ).toBe("refresh");
  });

  it.each(["1", "2", "3"])(
    "separates pinned Next prefetch marker %s on the same pathname",
    (marker) => {
      expect(
        describeOutreachRscRequest(
          {
            ...request,
            headers: { ...request.headers, "next-router-prefetch": marker },
          },
          pathname,
        ),
      ).toMatchObject({ kind: "prefetch", routerPrefetch: marker });
    },
  );

  it("separates explicitly marked segment prefetches", () => {
    expect(
      describeOutreachRscRequest(
        {
          ...request,
          headers: {
            ...request.headers,
            "next-router-segment-prefetch": "/_tree",
          },
        },
        pathname,
      ),
    ).toMatchObject({ kind: "prefetch", segmentPrefetch: true });
  });

  it("does not hide unknown prefetch values, ordinary purpose headers or an empty segment marker", () => {
    for (const headers of [
      { "next-router-prefetch": "future-marker" },
      { purpose: "prefetch" },
      { "next-router-segment-prefetch": "" },
    ]) {
      expect(
        describeOutreachRscRequest(
          { ...request, headers: { ...request.headers, ...headers } },
          pathname,
        )?.kind,
      ).toBe("refresh");
    }
  });

  it("ignores non-RSC and other routes without weakening same-route observation", () => {
    expect(
      describeOutreachRscRequest({ ...request, headers: {} }, pathname),
    ).toBeNull();
    expect(
      describeOutreachRscRequest(request, "/roles/other/outreach"),
    ).toBeNull();
  });

  it("emits only redacted metadata, never raw request headers or URL values", () => {
    const evidence = describeOutreachRscRequest(
      {
        ...request,
        headers: {
          ...request.headers,
          cookie: "private-cookie",
          authorization: "private-token",
        },
      },
      pathname,
    );
    expect(evidence).toEqual({
      kind: "refresh",
      method: "GET",
      routerPrefetch: null,
      segmentPrefetch: false,
      hasContextQuery: true,
      hasRscCacheKey: true,
    });
    expect(JSON.stringify(evidence)).not.toContain("private-");
    expect(JSON.stringify(evidence)).not.toContain("cache-value");
    expect(JSON.stringify(evidence)).not.toContain("synthetic-role");
  });
});
