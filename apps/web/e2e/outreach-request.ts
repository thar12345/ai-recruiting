type RequestInput = Readonly<{
  headers: Readonly<Record<string, string>>;
  method: string;
  url: string;
}>;

/** Safe failure evidence: never retain cookies, URL values, or the router tree. */
export type OutreachRscRequest = Readonly<{
  kind: "prefetch" | "refresh";
  method: "GET" | "POST" | "other";
  routerPrefetch: "1" | "2" | "3" | "unrecognized" | null;
  segmentPrefetch: boolean;
  hasContextQuery: boolean;
  hasRscCacheKey: boolean;
}>;

/**
 * Next 16.3's segment-cache/cache.js explicitly marks loading-boundary and
 * runtime prefetches with next-router-prefetch=1/2/3, and segment prefetches
 * with next-router-segment-prefetch. fetch-server-response.js's ordinary
 * router.refresh request has neither. A production Link can prefetch this
 * same pathname without the page's query string; that is not a refresh.
 * Unmarked or unknown-header RSC traffic remains a refresh candidate, so the
 * oracle never excludes a genuine refresh just because its URL differs.
 */
export function describeOutreachRscRequest(
  request: RequestInput,
  targetPathname: string,
): OutreachRscRequest | null {
  const url = new URL(request.url);
  if (request.headers.rsc !== "1" || url.pathname !== targetPathname)
    return null;
  const marker = request.headers["next-router-prefetch"];
  const knownPrefetch = marker === "1" || marker === "2" || marker === "3";
  const segmentPrefetch = Boolean(
    request.headers["next-router-segment-prefetch"],
  );
  return {
    kind: knownPrefetch || segmentPrefetch ? "prefetch" : "refresh",
    method:
      request.method === "GET" || request.method === "POST"
        ? request.method
        : "other",
    routerPrefetch: knownPrefetch
      ? marker
      : marker === undefined
        ? null
        : "unrecognized",
    segmentPrefetch,
    hasContextQuery: url.searchParams.has("context"),
    hasRscCacheKey: url.searchParams.has("_rsc"),
  };
}
