import { Writable } from "node:stream";

import { describe, expect, it } from "vitest";

import {
  contextFromHeaders,
  createLogger,
  currentObservabilityContext,
  runWithObservabilityContext,
} from "../src/index.js";
import {
  privateDataCollection,
  scrubSentryEvent,
  scrubSentrySpan,
  scrubSentryTransaction,
} from "../src/sentry.js";
import { scrubUrl } from "../src/url-scrub.js";

function captureDestination(lines: string[]): Writable {
  return new Writable({
    write(chunk, _encoding, callback) {
      lines.push(String(chunk));
      callback();
    },
  });
}

describe("observability context", () => {
  it("carries request and correlation IDs through asynchronous work", async () => {
    const context = contextFromHeaders(
      new Headers({
        "x-correlation-id": "correlation-fixture",
        "x-request-id": "request-fixture",
      }),
    );

    await runWithObservabilityContext(context, async () => {
      await Promise.resolve();
      expect(currentObservabilityContext()).toEqual({
        correlation_id: "correlation-fixture",
        request_id: "request-fixture",
      });
    });

    expect(currentObservabilityContext()).toBeUndefined();
  });

  it("replaces malformed external IDs with one generated correlation ID", () => {
    const context = contextFromHeaders({
      get: (name) =>
        name === "x-correlation-id" ? "line one\nline two" : "x".repeat(129),
    });

    expect(context.request_id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
    );
    expect(context.correlation_id).toBe(context.request_id);
  });
});

describe("structured logger", () => {
  it("emits stable service, release, level, event, and active context fields", () => {
    const lines: string[] = [];
    const logger = createLogger(
      {
        appVersion: "0123456789abcdef0123456789abcdef01234567",
        environment: "staging",
        level: "info",
        service: "provena-web",
      },
      captureDestination(lines),
    );

    runWithObservabilityContext(
      {
        correlation_id: "correlation-fixture",
        request_id: "request-fixture",
      },
      () => logger.info({ reason: "fixture" }, "readiness_checked"),
    );

    expect(lines).toHaveLength(1);
    const entry = JSON.parse(lines[0] ?? "{}") as Record<string, unknown>;
    expect(entry).toMatchObject({
      app_version: "0123456789abcdef0123456789abcdef01234567",
      correlation_id: "correlation-fixture",
      environment: "staging",
      event: "readiness_checked",
      level: "info",
      reason: "fixture",
      request_id: "request-fixture",
      service: "provena-web",
    });
    expect(entry.time).toEqual(expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/u));
  });

  it("redacts credential-bearing fields before writing externally visible logs", () => {
    const lines: string[] = [];
    const logger = createLogger(
      {
        appVersion: "test",
        environment: "test",
        level: "debug",
        service: "provena-workflows",
      },
      captureDestination(lines),
    );

    logger.warn(
      {
        authorization: "Bearer secret-authorization",
        cookie: "secret-cookie",
        database_url: "postgresql://secret-database",
        provider: { token: "secret-provider-token" },
        safe: "visible",
      },
      "redaction_checked",
    );

    const output = lines.join("");
    expect(output).toContain("visible");
    expect(output).not.toContain("secret-authorization");
    expect(output).not.toContain("secret-cookie");
    expect(output).not.toContain("secret-database");
    expect(output).not.toContain("secret-provider-token");
  });
});

describe("Sentry export boundary", () => {
  it("removes request bodies, credentials, and direct user identifiers", () => {
    const event = scrubSentryEvent({
      message: "safe event",
      request: {
        cookies: { session: "secret-cookie" },
        data: "secret-body",
        headers: {
          Authorization: "Bearer secret-authorization",
          Cookie: "secret-cookie-header",
          "User-Agent": "fixture-agent",
        },
        method: "GET",
        query_string: "token=secret-query",
        url: "https://provena.example/path?token=secret-query#fragment",
      },
      user: {
        email: "person@example.com",
        id: "opaque-user-id",
        ip_address: "192.0.2.1",
        username: "person-name",
      },
    });

    expect(event).toMatchObject({
      message: "safe event",
      request: {
        headers: { "User-Agent": "fixture-agent" },
        method: "GET",
        url: "https://provena.example/path",
      },
      user: { id: "opaque-user-id" },
    });
    expect(JSON.stringify(event)).not.toContain("secret");
    expect(JSON.stringify(event)).not.toContain("person@example.com");
    expect(JSON.stringify(event)).not.toContain("192.0.2.1");
    expect(JSON.stringify(event)).not.toContain("person-name");
  });

  it("keeps only allowlisted request headers", () => {
    const event = scrubSentryEvent({
      request: {
        headers: {
          Accept: "text/html",
          "Accept-Language": "en",
          Referer: "https://provena.example/triage?q=synthetic-sender",
          "User-Agent": "fixture-agent",
          "x-vercel-ip-city": "Syntheticville",
          "x-vercel-ip-latitude": "0.0000",
          "x-vercel-ip-longitude": "0.0000",
          "x-vercel-ip-postal-code": "00000",
          "x-vercel-ip-country-region": "SY",
          "x-vercel-oidc-token": "synthetic-oidc-token",
        },
      },
    });

    expect(event.request.headers).toEqual({
      Accept: "text/html",
      "Accept-Language": "en",
      "User-Agent": "fixture-agent",
    });
  });

  it("scrubs URL-like strings in contexts, such as the failed request path", () => {
    const event = scrubSentryEvent({
      contexts: {
        nextjs: {
          request_path:
            "/auth/callback?code=synthetic-code&candidate=123e4567-e89b-42d3-a456-426614174000",
          router_kind: "App Router",
          router_path: "/roles/[roleId]",
        },
        runtime: { name: "node" },
      },
    });

    expect(event.contexts).toEqual({
      nextjs: {
        request_path: "/auth/callback",
        router_kind: "App Router",
        router_path: "/roles/[roleId]",
      },
      runtime: { name: "node" },
    });
  });

  it("keeps a request breadcrumb's credential path out of an error event", () => {
    const eventKey = "SYNTHETICeventKEY0123456789abcdefSYNTH";
    const event = scrubSentryEvent({
      breadcrumbs: [
        {
          category: "http",
          data: {
            method: "POST",
            status_code: 200,
            url: `https://inn.example.invalid/e/${eventKey}`,
          },
          type: "http",
        },
        {
          category: "fetch",
          data: { url: `/api/records/${eventKey}?token=synthetic` },
        },
      ],
      exception: { values: [{ type: "Error", value: "synthetic failure" }] },
    });

    expect(event.breadcrumbs).toEqual([
      {
        category: "http",
        data: {
          method: "POST",
          status_code: 200,
          url: "https://inn.example.invalid",
        },
        type: "http",
      },
      { category: "fetch", data: { url: "/api/records/[id]" } },
    ]);
    expect(JSON.stringify(event)).not.toContain(eventKey);
  });

  it("scrubs the active transaction name an error event carries", () => {
    const event = scrubSentryEvent({
      transaction: "/roles/123e4567-e89b-42d3-a456-426614174000?tab=synthetic",
    });

    expect(event.transaction).toBe("/roles/[id]");
  });

  it("cuts a query at the end of the string, past whitespace", () => {
    const event = scrubSentryEvent({
      request: { url: "https://provena.example/a?q=Synthetic Person#frag" },
    });

    expect(event.request.url).toBe("https://provena.example/a");
  });

  it("reduces breadcrumbs to path-only navigation and request metadata", () => {
    const event = scrubSentryEvent({
      breadcrumbs: [
        {
          category: "navigation",
          data: {
            from: "/triage?q=synthetic-sender#top",
            to: "/roles/123e4567-e89b-42d3-a456-426614174000?tab=synthetic-tab",
          },
          timestamp: 1,
          type: "navigation",
        },
        {
          category: "ui.click",
          message: 'button[aria-label="LinkedIn profile for Synthetic Person"]',
          timestamp: 2,
        },
        {
          category: "fetch",
          data: {
            method: "POST",
            status_code: 200,
            url: "https://provena.example/api/x?token=synthetic-token",
          },
          type: "http",
        },
        { category: "console", level: "log", message: "synthetic-console" },
      ],
    });

    expect(event.breadcrumbs).toEqual([
      {
        category: "navigation",
        data: { from: "/triage", to: "/roles/[id]" },
        timestamp: 1,
        type: "navigation",
      },
      { category: "ui.click", timestamp: 2 },
      {
        category: "fetch",
        data: {
          method: "POST",
          status_code: 200,
          url: "https://provena.example",
        },
        type: "http",
      },
      { category: "console", level: "log" },
    ]);
  });
});

describe("Sentry data collection", () => {
  it("collects no category that would identify a visitor", () => {
    expect(privateDataCollection).toEqual({
      cookies: false,
      databaseQueryData: false,
      genAI: { inputs: false, outputs: false },
      graphQL: { document: false, variables: false },
      httpBodies: [],
      httpHeaders: false,
      stackFrameVariables: false,
      urlQueryParams: false,
      userInfo: false,
    });
  });
});

describe("Sentry span scrubbing", () => {
  const selector =
    'main > button#save.primary[aria-label="Approve Synthetic Person"][title="Synthetic title"]';

  it("neutralises the selector a standalone web-vital span is named after", () => {
    const scrubbed = scrubSentrySpan({
      data: {
        "browser.web_vital.lcp.element": selector,
        "browser.web_vital.lcp.url":
          "https://provena.example/avatar.png?sig=synthetic-signature",
        "cls.source.1": selector,
        "lcp.element": selector,
        "lcp.url": "https://provena.example/hero.png?sig=synthetic-signature",
        "sentry.op": "ui.interaction.click",
      },
      description: selector,
    });

    expect(scrubbed).toEqual({
      data: {
        "browser.web_vital.lcp.element": "main > button#save.primary",
        "browser.web_vital.lcp.url": "https://provena.example",
        "cls.source.1": "main > button#save.primary",
        "lcp.element": "main > button#save.primary",
        "lcp.url": "https://provena.example",
        "sentry.op": "ui.interaction.click",
      },
      description: "main > button#save.primary",
    });
    expect(JSON.stringify(scrubbed)).not.toContain("Synthetic");
    expect(JSON.stringify(scrubbed)).not.toContain("synthetic");
  });

  it("drops a long-animation-frame script invoker and scrubs its source URL", () => {
    const scrubbed = scrubSentrySpan({
      data: {
        "browser.script.invoker":
          'IMG[src="https://x.example.invalid/p.png?s=synthetic"].onload',
        "browser.script.invoker_type": "event-listener",
        "code.filepath":
          "https://app.example.com/_next/static/a.js?v=synthetic",
        "code.function": "handler",
      },
      description: "Main UI thread blocked",
      op: "ui.long-animation-frame",
    });

    expect(scrubbed.data).toEqual({
      "browser.script.invoker_type": "event-listener",
      "code.filepath": "https://app.example.com/_next/static/a.js",
      "code.function": "handler",
    });
  });

  it("scrubs a referer header attribute like any other URL", () => {
    expect(
      scrubSentrySpan({
        data: {
          "http.request.header.referer":
            "https://app.example.com/a?q=synthetic",
        },
      }).data,
    ).toEqual({ "http.request.header.referer": "https://app.example.com/a" });
  });

  it("keeps nothing of an attribute value that contains a closing bracket", () => {
    const scrubbed = scrubSentrySpan({
      data: { "lcp.element": 'li > button[aria-label="Remove "x"] Jane Doe"]' },
      description: 'button[aria-label="Remove "x"] Jane Doe"]',
    });

    expect(scrubbed.description).toBe("button");
    expect(scrubbed.data["lcp.element"]).toBe("li > button");
  });

  it("reduces a cross-origin resource span and an LCP image URL to the origin", () => {
    const avatar =
      "https://lh3.example.invalid/a/SYNTHETICavatarTOKEN0123456789";
    const options = { ownOrigin: "https://app.example.com" };

    expect(
      scrubSentrySpan(
        {
          data: { "server.address": "lh3.example.invalid", "url.full": avatar },
          description: avatar,
          op: "resource.img",
        },
        options,
      ),
    ).toEqual({
      data: {
        "server.address": "lh3.example.invalid",
        "url.full": "https://lh3.example.invalid",
      },
      description: "https://lh3.example.invalid",
      op: "resource.img",
    });
    expect(
      scrubSentrySpan(
        { data: { "lcp.url": avatar, "browser.web_vital.lcp.url": avatar } },
        options,
      ).data,
    ).toEqual({
      "browser.web_vital.lcp.url": "https://lh3.example.invalid",
      "lcp.url": "https://lh3.example.invalid",
    });
  });

  it("keeps the templated path of the page's own resources", () => {
    expect(
      scrubSentrySpan(
        {
          data: {},
          description:
            "https://app.example.com/_next/static/chunks/main.js?v=1",
          op: "resource.script",
        },
        { ownOrigin: "https://app.example.com" },
      ).description,
    ).toBe("https://app.example.com/_next/static/chunks/main.js");
  });

  it("drops an unterminated selector attribute and keeps HTTP descriptions", () => {
    expect(
      scrubSentrySpan({ data: {}, description: 'a[title="Synthetic cut off' })
        .description,
    ).toBe("a");
    expect(
      scrubSentrySpan({
        data: {},
        description: "GET https://provena.example/api/x?token=synthetic",
      }).description,
    ).toBe("GET https://provena.example/api/x");
  });
});

describe("Sentry transaction scrubbing", () => {
  const roleId = "123e4567-e89b-42d3-a456-426614174000";

  it("strips queries and fragments and collapses UUID path segments", () => {
    const scrubbed = scrubSentryTransaction({
      contexts: {
        trace: {
          data: {
            "http.fragment": "#private",
            "http.query": "?email=private",
            "lcp.element": 'img[alt="Synthetic Person"]',
            "lcp.url": "https://app.example.com/a.png?sig=synthetic",
            "url.full": `https://app.example.com/roles/${roleId}?email=private`,
          },
          op: "pageload",
        },
      },
      breadcrumbs: [
        {
          category: "navigation",
          data: { to: `/roles/${roleId}?q=private` },
        },
      ],
      request: { url: `https://app.example.com/roles/${roleId}?q=private` },
      spans: [
        {
          data: {
            "http.query": "?token=private",
            url: `https://app.example.com/api/roles/${roleId}/export#private`,
          },
          description: `GET https://app.example.com/api/roles/${roleId}?token=private`,
          op: "http.client",
        },
        { description: "resource.script", op: "resource.script" },
      ],
      transaction: `/roles/${roleId}?tab=private`,
      user: { email: "person@example.com" },
    });

    expect(scrubbed).toEqual({
      breadcrumbs: [{ category: "navigation", data: { to: "/roles/[id]" } }],
      contexts: {
        trace: {
          data: {
            "lcp.element": "img",
            "lcp.url": "https://app.example.com",
            "url.full": "https://app.example.com/roles/[id]",
          },
          op: "pageload",
        },
      },
      request: {
        cookies: undefined,
        data: undefined,
        headers: undefined,
        query_string: undefined,
        url: "https://app.example.com/roles/[id]",
      },
      spans: [
        {
          data: { url: "https://app.example.com/api/roles/[id]/export" },
          description: "GET https://app.example.com/api/roles/[id]",
          op: "http.client",
        },
        { description: "resource.script", op: "resource.script" },
      ],
      transaction: "/roles/[id]",
      user: { email: undefined, ip_address: undefined, username: undefined },
    });
  });

  it("leaves a transaction without URLs or spans alone", () => {
    expect(scrubSentryTransaction({ transaction: "/roles/[roleId]" })).toEqual({
      transaction: "/roles/[roleId]",
    });
  });
});

describe("connection capability URL redaction", () => {
  it.each([
    "x",
    "lowercase",
    "synthetic-session",
    "lower-case-session-with-only-letters",
  ])(
    "removes OAuth status session identity %s from provider URLs",
    (sessionId) => {
      const path = `/api/v2/oauth/session/status/${sessionId}`;
      const url = `https://api.instantly.ai${path}`;
      const expectedPath = "/api/v2/oauth/session/status/[id]";
      const expectedUrl = `https://api.instantly.ai${expectedPath}`;
      const event = scrubSentryEvent({
        request: { url },
        breadcrumbs: [{ category: "fetch", data: { url } }],
      });
      expect(event.request.url).toBe(expectedUrl);
      expect(event.breadcrumbs[0]?.data.url).toBe("https://api.instantly.ai");
      const span = scrubSentrySpan({
        description: `GET ${url}`,
        data: { "http.target": path, "url.full": `${url}?private=value` },
      });
      expect(span.description).toBe(`GET ${expectedUrl}`);
      expect(span.data["http.target"]).toBe(expectedPath);
      expect(span.data["url.full"]).toBe(expectedUrl);
    },
  );

  it.each([
    "connect/email",
    "connect/email/admin",
    "connect/calcom",
    "connect/calendly",
    "connect/calendar",
    "connect/linkedin",
    "connect/mcp",
    "connect/mcp/authorize",
  ])("removes every token form from %s error and trace URLs", (route) => {
    for (const token of [
      `${"Ab-".repeat(14)}A`,
      `${"ab-".repeat(14)}a`,
      "_".repeat(43),
    ]) {
      const path = `/${route}/${token}`;
      const url = `https://provena.example${path}`;
      const expected = `/${route}/[id]`;
      const event = scrubSentryEvent({
        request: { url },
        transaction: `GET ${path}`,
        contexts: { nextjs: { request_path: path } },
        breadcrumbs: [
          { category: "navigation", data: { from: path, to: url } },
        ],
      });
      expect(event.request.url).toBe(`https://provena.example${expected}`);
      expect(event.transaction).toBe(`GET ${expected}`);
      expect(event.contexts.nextjs.request_path).toBe(expected);
      expect(event.breadcrumbs[0]?.data).toEqual({
        from: expected,
        to: `https://provena.example${expected}`,
      });
      const span = scrubSentrySpan({
        description: `GET ${url}`,
        data: { "http.target": path, "url.full": url },
      });
      expect(span.description).toBe(`GET https://provena.example${expected}`);
      expect(span.data["http.target"]).toBe(expected);
      expect(JSON.stringify({ event, span })).not.toContain(token);
    }
  });

  it("templates the calendar link token and keeps the provider callbacks readable", () => {
    const token = `${"ab-".repeat(14)}a`;
    expect(scrubUrl(`https://provena.example/connect/calendar/${token}`)).toBe(
      "https://provena.example/connect/calendar/[id]",
    );
    expect(scrubUrl(`/connect/calendar/${token}?setup=other_provider`)).toBe(
      "/connect/calendar/[id]",
    );
    expect(scrubUrl(`/connect/calendar/${token}/extra`)).toBe(
      "/connect/calendar/[id]/extra",
    );
    expect(scrubUrl("/connect/calcom/callback?code=secret&state=x")).toBe(
      "/connect/calcom/callback",
    );
    const state = `${"St-".repeat(14)}S`;
    for (const url of [
      `/connect/calendly/callback?code=secret-code&state=${state}`,
      `https://provena.example/connect/calendly/callback?error=access_denied&state=${state}#x`,
    ]) {
      const scrubbed = scrubUrl(url);
      expect(scrubbed).toMatch(/\/connect\/calendly\/callback$/u);
      expect(scrubbed).not.toContain("secret-code");
      expect(scrubbed).not.toContain(state);
    }
    expect(scrubUrl("/connect/calendly/callbacks")).toBe(
      "/connect/calendly/[id]",
    );
    expect(
      scrubUrl(
        "https://provena.example/connect/google-calendar/callback?code=4/secret&state=x&scope=email",
      ),
    ).toBe("https://provena.example/connect/google-calendar/callback");
    expect(scrubUrl(`/connect/calendar/${token}?setup=admin_blocked`)).toBe(
      "/connect/calendar/[id]",
    );
  });

  it("keeps the authorize segment readable and never lets the handle through", () => {
    const handle = "Zz-".repeat(14) + "Z";
    for (const path of [
      `/connect/mcp/authorize/${handle}`,
      `/connect/mcp/authorize/${handle}?state=x`,
    ]) {
      const event = scrubSentryEvent({
        request: { url: `https://provena.example${path}` },
        transaction: `GET ${path.split("?")[0]}`,
      });
      expect(event.request.url).toBe(
        "https://provena.example/connect/mcp/authorize/[id]",
      );
      expect(event.transaction).toBe("GET /connect/mcp/authorize/[id]");
      expect(JSON.stringify(event)).not.toContain(handle);
    }
    // A client link token is still one opaque segment under /connect/mcp.
    expect(
      scrubSentryEvent({
        request: { url: `https://provena.example/connect/mcp/${handle}` },
      }).request.url,
    ).toBe("https://provena.example/connect/mcp/[id]");
    // The bare authorize path carries no secret and stays as it is.
    expect(
      scrubSentryEvent({
        request: { url: "https://provena.example/connect/mcp/authorize" },
      }).request.url,
    ).toBe("https://provena.example/connect/mcp/authorize");
  });
});

describe("booking webhook URL redaction", () => {
  it.each(["calcom", "google-calendar"])(
    "removes the connection public id from %s webhook error and trace URLs",
    (provider) => {
      const publicId = "5e0f1a2b-3c4d-4e5f-8a9b-0c1d2e3f4a5b";
      const path = `/api/webhooks/${provider}/${publicId}`;
      const url = `https://workflows.provena.example${path}`;
      const expected = `/api/webhooks/${provider}/[id]`;
      const event = scrubSentryEvent({
        request: { url },
        transaction: `POST ${path}`,
        contexts: { nextjs: { request_path: path } },
      });
      expect(event.request.url).toBe(
        `https://workflows.provena.example${expected}`,
      );
      expect(event.transaction).toBe(`POST ${expected}`);
      expect(event.contexts.nextjs.request_path).toBe(expected);
      const span = scrubSentrySpan({
        description: `POST ${url}`,
        data: { "http.target": path, "url.full": url },
      });
      expect(span.description).toBe(
        `POST https://workflows.provena.example${expected}`,
      );
      expect(span.data["http.target"]).toBe(expected);
      expect(JSON.stringify({ event, span })).not.toContain(publicId);
    },
  );
});
