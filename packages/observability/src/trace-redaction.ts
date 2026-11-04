import type { AttributeValue, Attributes } from "@opentelemetry/api";

import { scrubUrl, urlHost } from "./url-scrub.js";

type EndedSpan = Readonly<{
  attributes: Attributes;
  events?: readonly { attributes?: Attributes }[];
  status?: { message?: string };
}>;

interface StartedSpan {
  readonly attributes: Attributes;
  readonly name?: string;
  setAttribute(key: string, value: AttributeValue): unknown;
  updateName(name: string): unknown;
}

export interface TraceRedactionConfiguration {
  readonly environment?: string | undefined;
  readonly release?: string | undefined;
}

export interface TraceRedactionProcessor {
  forceFlush(): Promise<void>;
  onEnd(span: EndedSpan): void;
  onStart(span: StartedSpan): void;
  shutdown(): Promise<void>;
}

const traceUrlAttributeNames = [
  "http.referer",
  "http.request.header.referer",
  "http.target",
  "http.url",
  "url.full",
];

const keptDatabaseAttributeNames = new Set([
  "db.system",
  "db.system.name",
  "db.operation",
  "db.operation.name",
]);

// Only a schema-qualified function call after select, from or call is named,
// so `insert into app.table (...)` keeps its name, and the identifier alphabet
// excludes everything a statement could carry besides the function itself.
const calledFunction =
  /\b(?:select|from|call)\s+"?(private|app|public)"?\."?([a-z_][a-z0-9_]{0,62})"?\s*\(/iu;

function calledFunctionName(
  statement: AttributeValue | undefined,
): string | undefined {
  if (typeof statement !== "string") return undefined;
  const match = calledFunction.exec(statement);
  return match === null
    ? undefined
    : `${match[1]?.toLowerCase()}.${match[2]?.toLowerCase()}`;
}

function scrubResourceName(value: string): string {
  return value
    .split(" ")
    .map((word) => (word.includes("/") ? scrubUrl(word) : word))
    .join(" ");
}

/**
 * An outbound HTTP span is named `<client> <METHOD> <full url>` and carries the
 * URL in several attributes. Keep only the client, method and host, and a
 * query-free, templated URL.
 */
function nameHttpClientSpan(span: StartedSpan): void {
  const url = [span.attributes["http.url"], span.attributes["url.full"]].find(
    (value): value is string => typeof value === "string",
  );
  const host = url === undefined ? undefined : urlHost(url);
  if (url === undefined || host === undefined) return;

  const method = span.attributes["http.method"];
  const client = span.attributes["http.client.name"];
  const parts = [client, method].filter(
    (part): part is string => typeof part === "string",
  );
  const scrubbed = scrubUrl(url);
  span.updateName([...parts, host].join(" "));
  for (const key of ["http.url", "url.full"]) {
    if (typeof span.attributes[key] === "string")
      span.setAttribute(key, scrubbed);
  }
  if (typeof span.attributes["resource.name"] === "string") {
    span.setAttribute(
      "resource.name",
      [
        typeof method === "string" ? method : undefined,
        scrubbed.replace(/^[a-z][a-z0-9+.-]*:\/\//iu, ""),
      ]
        .filter((part) => part !== undefined)
        .join(" "),
    );
  }
}

function redactTraceQueryAttributes(span: EndedSpan): void {
  if (span.status !== undefined) delete span.status.message;
  for (const key of Object.keys(span.attributes)) {
    if (key.startsWith("db.") && !keptDatabaseAttributeNames.has(key))
      delete span.attributes[key];
    if (key === "exception.message" || key === "exception.stacktrace")
      delete span.attributes[key];
  }
  for (const event of span.events ?? []) {
    if (event.attributes !== undefined) {
      delete event.attributes["exception.message"];
      delete event.attributes["exception.stacktrace"];
    }
  }
  for (const attributeName of traceUrlAttributeNames) {
    const value = span.attributes[attributeName];
    if (typeof value === "string") {
      span.attributes[attributeName] = scrubUrl(value);
    }
  }
  const resourceName = span.attributes["resource.name"];
  if (typeof resourceName === "string") {
    span.attributes["resource.name"] = scrubResourceName(resourceName);
  }

  if (span.attributes["url.query"] !== undefined) {
    span.attributes["url.query"] = "";
  }
}

/**
 * Span processor that must run before the exporter. `onStart` stamps the
 * release and environment Sentry groups traces by, reduces an outbound HTTP
 * span's name and URL attributes to client, method and host plus a templated
 * path, and, for a database span calling a `private.`, `app.` or `public.`
 * function, replaces the span name with `<schema>.<function>`. `onEnd` strips
 * everything else a statement, exception or URL could carry.
 */
export function createTraceRedactionProcessor(
  configuration: TraceRedactionConfiguration,
): TraceRedactionProcessor {
  const { environment, release } = configuration;

  return {
    forceFlush: () => Promise.resolve(),
    onEnd: redactTraceQueryAttributes,
    onStart: (span) => {
      if (release) span.setAttribute("sentry.release", release);
      if (environment) span.setAttribute("sentry.environment", environment);

      nameHttpClientSpan(span);

      const name = calledFunctionName(span.attributes["db.query.text"]);
      if (name === undefined) return;
      span.setAttribute("db.operation.name", name);
      span.updateName(name);
    },
    shutdown: () => Promise.resolve(),
  };
}
