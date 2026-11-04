import {
  collapseUuids,
  scrubUrl,
  scrubUrlLabel,
  scrubUrlToOrigin,
  urlOrigin,
} from "./url-scrub.ts";

interface SentryRequest {
  cookies?: unknown;
  data?: unknown;
  headers?: Record<string, string>;
  query_string?: unknown;
  url?: string;
}

interface SentryUser {
  email?: string;
  ip_address?: string;
  username?: string;
}

interface SentryBreadcrumb {
  category?: string;
  data?: Record<string, unknown>;
  level?: string;
  message?: string;
  timestamp?: number;
  type?: string;
}

interface SentryEventShape {
  breadcrumbs?: SentryBreadcrumb[];
  contexts?: Record<string, unknown>;
  request?: SentryRequest;
  transaction?: string;
  user?: SentryUser;
}

/**
 * Every data category set explicitly to its private value. The SDK resolves
 * categories left unset from permissive defaults as soon as `dataCollection`
 * is given at all, and a collected `userInfo` makes Sentry infer client IPs.
 */
export const privateDataCollection = {
  cookies: false,
  databaseQueryData: false,
  genAI: { inputs: false, outputs: false },
  graphQL: { document: false, variables: false },
  httpBodies: [] as never[],
  httpHeaders: false,
  stackFrameVariables: false,
  urlQueryParams: false,
  userInfo: false,
} as const;

// Everything else, such as cookies, credentials, the referrer and Vercel's
// location and OIDC headers, is dropped.
const allowedHeaders = new Set([
  "accept",
  "accept-language",
  "content-type",
  "user-agent",
]);

function safeHeaders(
  headers: Record<string, string> | undefined,
): Record<string, string> | undefined {
  if (headers === undefined) return undefined;

  return Object.fromEntries(
    Object.entries(headers).filter(([name]) =>
      allowedHeaders.has(name.toLowerCase()),
    ),
  );
}

// The attributes htmlTreeAsString appends to an element, unescaped.
const selectorAttributeStart = /\[(?:aria-label|type|name|title|alt)=/u;
const elementDataKey = /(?:^|\.)(?:element|source\.\d+)$/u;
const urlDataKey = /(?:^|[._])(?:full|href|path|referer|referrer|target|url)$/u;
const urlDataKeys = [
  "code.filepath",
  "http.target",
  "http.url",
  "url",
  "url.full",
  "url.path",
];
const lcpUrlKeys = ["lcp.url", "browser.web_vital.lcp.url"];
// A long-animation-frame script's invoker is an element description that can
// include a `[src=...]` URL.
const droppedDataKeys = [
  "browser.script.invoker",
  "http.fragment",
  "http.query",
  "url.query",
];
const breadcrumbSafeKeys = ["method", "status_code"];

/** Where the page runs, so its own resources keep a path and others do not. */
export interface SentryScrubOptions {
  readonly ownOrigin?: string | undefined;
}

/**
 * Neutralise the attribute values a DOM selector description carries
 * (aria-label, title, alt, name, type), which hold record and person names.
 * Values are not escaped, so nothing after the first attribute is trusted.
 */
function scrubSelectorText(value: string): string {
  const attribute = selectorAttributeStart.exec(value);
  return collapseUuids(
    attribute === null ? value : value.slice(0, attribute.index),
  );
}

/** Scrub a span name, description or transaction name of either kind. */
function scrubLabel(value: string): string {
  return scrubUrlLabel(value) ?? scrubSelectorText(value);
}

/**
 * A resource URL on another origin (an avatar, a candidate photo) can carry a
 * token or a name in its path, so only its origin is kept.
 */
function scrubResourceUrl(
  value: string,
  ownOrigin: string | undefined,
): string {
  const origin = urlOrigin(value);
  return origin === undefined || origin === ownOrigin
    ? scrubUrl(value)
    : origin;
}

function scrubDataValue(
  key: string,
  value: unknown,
  resource: boolean,
  ownOrigin: string | undefined,
): unknown {
  if (typeof value !== "string") return value;
  if (elementDataKey.test(key)) return scrubSelectorText(value);
  if (lcpUrlKeys.includes(key) || (resource && urlDataKey.test(key)))
    return scrubResourceUrl(value, ownOrigin);
  if (urlDataKeys.includes(key) || urlDataKey.test(key)) return scrubUrl(value);
  return collapseUuids(value);
}

function scrubTraceData(
  data: Record<string, unknown> | undefined,
  resource: boolean,
  ownOrigin: string | undefined,
): Record<string, unknown> | undefined {
  if (data === undefined) return undefined;

  const scrubbed: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    if (!droppedDataKeys.includes(key))
      scrubbed[key] = scrubDataValue(key, value, resource, ownOrigin);
  }
  return scrubbed;
}

/**
 * Context objects hold URL-like strings the SDK copied from the request, such
 * as `contexts.nextjs.request_path`, the raw `req.url` of a failed request.
 */
function scrubContexts(
  contexts: Record<string, unknown>,
): Record<string, unknown> {
  const scrubbed: Record<string, unknown> = {};
  for (const [name, context] of Object.entries(contexts)) {
    if (typeof context !== "object" || context === null) {
      scrubbed[name] = context;
      continue;
    }
    const values: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(context)) {
      values[key] =
        typeof value === "string" && urlDataKey.test(key)
          ? scrubUrl(value)
          : value;
    }
    scrubbed[name] = values;
  }
  return scrubbed;
}

function scrubBreadcrumb(breadcrumb: SentryBreadcrumb): SentryBreadcrumb {
  const data: Record<string, unknown> = {};
  for (const key of ["from", "to"]) {
    const value = breadcrumb.data?.[key];
    if (typeof value === "string") data[key] = scrubUrl(value);
  }
  // A request breadcrumb's URL can embed a credential in its path, such as
  // the event key on the Inngest ingest URL, so only the origin is kept.
  const url = breadcrumb.data?.["url"];
  if (typeof url === "string") data["url"] = scrubUrlToOrigin(url);
  for (const key of breadcrumbSafeKeys) {
    const value = breadcrumb.data?.[key];
    if (typeof value === "string" || typeof value === "number")
      data[key] = value;
  }

  // The message of a click or console breadcrumb names the element or prints
  // arbitrary values, so only the category, level and timing survive.
  return {
    ...(breadcrumb.category === undefined
      ? {}
      : { category: breadcrumb.category }),
    ...(Object.keys(data).length === 0 ? {} : { data }),
    ...(breadcrumb.level === undefined ? {} : { level: breadcrumb.level }),
    ...(breadcrumb.timestamp === undefined
      ? {}
      : { timestamp: breadcrumb.timestamp }),
    ...(breadcrumb.type === undefined ? {} : { type: breadcrumb.type }),
  };
}

/**
 * Remove transport bodies, credentials, referrers, direct user identifiers,
 * breadcrumb content (URL queries and credentials, element selectors,
 * messages) and identifiers in the transaction name before export.
 */
export function scrubSentryEvent<T extends object>(event: T): T {
  const source = event as T & SentryEventShape;
  const request =
    source.request === undefined
      ? undefined
      : {
          ...source.request,
          cookies: undefined,
          data: undefined,
          headers: safeHeaders(source.request.headers),
          query_string: undefined,
          url:
            source.request.url === undefined
              ? undefined
              : scrubUrl(source.request.url),
        };
  const user =
    source.user === undefined
      ? undefined
      : {
          ...source.user,
          email: undefined,
          ip_address: undefined,
          username: undefined,
        };

  return {
    ...source,
    ...(source.breadcrumbs === undefined
      ? {}
      : { breadcrumbs: source.breadcrumbs.map(scrubBreadcrumb) }),
    ...(source.contexts === undefined
      ? {}
      : { contexts: scrubContexts(source.contexts) }),
    ...(request === undefined ? {} : { request }),
    ...(source.transaction === undefined
      ? {}
      : { transaction: scrubLabel(source.transaction) }),
    ...(user === undefined ? {} : { user }),
  } as T;
}

interface SentryTraceSpanShape {
  data?: Record<string, unknown>;
  description?: string;
  op?: string;
}

interface SentryTransactionShape extends SentryEventShape {
  contexts?: { trace?: SentryTraceSpanShape } & Record<string, unknown>;
  spans?: SentryTraceSpanShape[];
}

/**
 * Scrub a span before export: the name or description (a standalone INP, LCP
 * or layout-shift span is named after its element's selector, a resource span
 * after its URL), URL data and the element and URL attributes web vitals
 * record (`lcp.element`, `lcp.url`, `cls.source.N`). Use it as
 * `beforeSendSpan`, which also reaches standalone spans that never pass
 * through `beforeSendTransaction`.
 */
export function scrubSentrySpan<T extends SentryTraceSpanShape>(
  span: T,
  options: SentryScrubOptions = {},
): T {
  const resource = span.op?.startsWith("resource.") === true;
  const data = scrubTraceData(span.data, resource, options.ownOrigin);
  const description =
    span.description === undefined
      ? undefined
      : resource
        ? scrubResourceUrl(span.description, options.ownOrigin)
        : scrubLabel(span.description);

  return {
    ...span,
    ...(description === undefined ? {} : { description }),
    ...(data === undefined ? {} : { data }),
  };
}

/**
 * Scrub a browser or server transaction before export: everything
 * `scrubSentryEvent` and `scrubSentrySpan` remove, so a route groups as one
 * transaction.
 */
export function scrubSentryTransaction<T extends object>(
  event: T,
  options: SentryScrubOptions = {},
): T {
  const source = scrubSentryEvent(event) as T & SentryTransactionShape;
  const trace = source.contexts?.trace;

  return {
    ...source,
    ...(source.contexts === undefined || trace === undefined
      ? {}
      : {
          contexts: {
            ...source.contexts,
            trace: scrubSentrySpan(trace, options),
          },
        }),
    ...(source.spans === undefined
      ? {}
      : { spans: source.spans.map((span) => scrubSentrySpan(span, options)) }),
  } as T;
}
