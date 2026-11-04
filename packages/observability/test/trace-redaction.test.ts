import { describe, expect, it } from "vitest";

import { createTraceRedactionProcessor } from "../src/trace-redaction.js";

const sentinel = "PRIVATE_PROFILE_CONTACT_STRATEGY_CREDENTIAL_SQL_SENTINEL";

function startedSpan(
  attributes: Record<string, string>,
  name = "prisma:client:db_query",
) {
  const span = {
    attributes: { ...attributes } as Record<string, string>,
    name,
    setAttribute(key: string, value: string) {
      span.attributes[key] = value;
    },
    updateName(name: string) {
      span.name = name;
    },
  };
  return span;
}

describe("trace redaction processor on start", () => {
  const processor = createTraceRedactionProcessor({
    environment: "production",
    release: "0123abc",
  });

  it("stamps the release and environment Sentry groups traces by", () => {
    const span = startedSpan({});

    processor.onStart(span);

    expect(span.attributes).toEqual({
      "sentry.environment": "production",
      "sentry.release": "0123abc",
    });
    expect(span.name).toBe("prisma:client:db_query");
  });

  it("omits release and environment that are not configured", () => {
    const span = startedSpan({});

    createTraceRedactionProcessor({ release: "" }).onStart(span);

    expect(span.attributes).toEqual({});
  });

  it.each([
    [
      "select private.search_candidates($1, $2, $3)",
      "private.search_candidates",
    ],
    ["SELECT * FROM app.List_Roles(  $1 )", "app.list_roles"],
    ['select "public"."touch_row"($1)', "public.touch_row"],
  ])("names the called function in %s", (statement, expected) => {
    const span = startedSpan({ "db.query.text": statement });

    processor.onStart(span);

    expect(span.name).toBe(expected);
    expect(span.attributes["db.operation.name"]).toBe(expected);
  });

  it.each([
    'insert into "app"."candidate_notes" (id, body) values ($1, $2)',
    "update app.roles set name = $1 where id = $2",
    'delete from "public"."drafts" where id = $1',
  ])("does not rename a table statement: %s", (statement) => {
    const span = startedSpan({ "db.query.text": statement });

    processor.onStart(span);

    expect(span.name).toBe("prisma:client:db_query");
    expect(span.attributes["db.operation.name"]).toBeUndefined();
  });

  it("keeps the span name when the statement calls no schema function", () => {
    const span = startedSpan({
      "db.query.text": `select name from app.roles where owner = '${sentinel}'`,
    });

    processor.onStart(span);

    expect(span.name).toBe("prisma:client:db_query");
    expect(span.attributes["db.operation.name"]).toBeUndefined();
  });

  it("takes nothing but the function identifier from the statement", () => {
    const span = startedSpan({
      "db.query.text": `select private.find_member('${sentinel}', $1)`,
    });

    processor.onStart(span);

    expect(span.name).toBe("private.find_member");
    expect(span.attributes["db.operation.name"]).toBe("private.find_member");
    processor.onEnd(span);
    expect(JSON.stringify(span)).not.toContain(sentinel);
  });
});

describe("trace redaction processor on outbound HTTP spans", () => {
  const processor = createTraceRedactionProcessor({ release: "0123abc" });
  const eventKey = "SYNTHETICeventKEY0123456789abcdefSYNTH";
  const url = `https://inn.example.invalid/e/${eventKey}?token=synthetic-query`;

  function fetchSpan() {
    return startedSpan(
      {
        "http.client.name": "fetch",
        "http.method": "POST",
        "http.url": url,
        "resource.name": `POST inn.example.invalid/e/${eventKey}`,
        "url.full": url,
      },
      `fetch POST ${url}`,
    );
  }

  it("names the span after client, method and host only", () => {
    const span = fetchSpan();

    processor.onStart(span);

    expect(span.name).toBe("fetch POST inn.example.invalid");
  });

  it("keeps the event key out of the name, URL and resource attributes", () => {
    const span = fetchSpan();

    processor.onStart(span);
    processor.onEnd(span);

    expect(span.attributes["http.url"]).toBe(
      "https://inn.example.invalid/e/[id]",
    );
    expect(span.attributes["url.full"]).toBe(
      "https://inn.example.invalid/e/[id]",
    );
    expect(span.attributes["resource.name"]).toBe(
      "POST inn.example.invalid/e/[id]",
    );
    expect(JSON.stringify(span)).not.toContain(eventKey);
    expect(JSON.stringify(span)).not.toContain("synthetic-query");
  });

  it("scrubs a key on a span that was already running when it ended", () => {
    const attributes = {
      "http.url": url,
      "resource.name": `POST inn.example.invalid/e/${eventKey}`,
    };

    processor.onEnd({ attributes });

    expect(JSON.stringify(attributes)).not.toContain(eventKey);
  });

  it("templates an Instantly account path addressed by encoded email", () => {
    const encoded = "synthetic.person%40example.invalid";
    const attributes = {
      "http.url": `https://api.example.invalid/api/v2/accounts/${encoded}?limit=1`,
      "resource.name": `GET api.example.invalid/api/v2/accounts/${encoded}`,
      "url.full":
        "https://api.example.invalid/api/v2/accounts/synthetic.person@example.invalid",
    };

    processor.onEnd({ attributes });

    expect(attributes).toEqual({
      "http.url": "https://api.example.invalid/api/v2/accounts/[id]",
      "resource.name": "GET api.example.invalid/api/v2/accounts/[id]",
      "url.full": "https://api.example.invalid/api/v2/accounts/[id]",
    });
  });

  it("templates padded and dotted token segments but not file names", () => {
    const attributes = {
      "http.target": "/auth/SYNTHETICpaddedtoken0123==",
      "http.url":
        "https://app.example.com/v1/syntheticheader.syntheticpayload.syntheticsign/_next/static/chunks/main-app.js",
    };

    processor.onEnd({ attributes });

    expect(attributes).toEqual({
      "http.target": "/auth/[id]",
      "http.url":
        "https://app.example.com/v1/[id]/_next/static/chunks/main-app.js",
    });
  });

  it("templates a long all-lowercase key too", () => {
    const attributes = {
      "http.url":
        "https://inn.example.invalid/e/syntheticlowercasekeyabcdefghijklmnop",
    };

    processor.onEnd({ attributes });

    expect(attributes["http.url"]).toBe("https://inn.example.invalid/e/[id]");
  });

  it("keeps readable route segments", () => {
    const attributes = {
      "http.target": "/roles/outreach-campaign-status?x=1",
      "http.url": "https://app.example.com/api/internal/ready-for-launch",
    };

    processor.onEnd({ attributes });

    expect(attributes).toEqual({
      "http.target": "/roles/outreach-campaign-status",
      "http.url": "https://app.example.com/api/internal/ready-for-launch",
    });
  });
});

describe("trace redaction processor on end", () => {
  const processor = createTraceRedactionProcessor({});

  it("removes SQL parameters and raw exception evidence before trace export", () => {
    const span = {
      attributes: {
        "db.operation.name": "private.find_member",
        "db.query.parameters": sentinel,
        "db.query.text": sentinel,
        "db.statement": sentinel,
        "db.system": "postgresql",
        "exception.message": sentinel,
        "exception.stacktrace": sentinel,
      } as Record<string, string>,
      events: [
        {
          attributes: {
            "exception.message": sentinel,
            "exception.stacktrace": sentinel,
            "exception.type": "RuntimeDatabaseError",
          } as Record<string, string>,
        },
      ],
      status: { code: 2, message: sentinel },
    };

    processor.onEnd(span);

    expect(JSON.stringify(span)).not.toContain(sentinel);
    expect(span.attributes["db.system"]).toBe("postgresql");
    expect(span.attributes["db.operation.name"]).toBe("private.find_member");
    expect(span.events[0]?.attributes["exception.type"]).toBe(
      "RuntimeDatabaseError",
    );
  });

  it("removes every query and fragment from exported URL attributes", () => {
    const attributes = {
      "http.referer": "https://accounts.google.com/authorize?code=secret",
      "http.target": "/auth/callback?code=secret&sb_flow_id=secret#fragment",
      "http.url": "https://app.example.com/roles?filter=secret",
      "url.full": "https://app.example.com/settings#private",
      "url.query": "code=secret",
    };

    processor.onEnd({ attributes });

    expect(attributes).toEqual({
      "http.referer": "https://accounts.google.com/authorize",
      "http.target": "/auth/callback",
      "http.url": "https://app.example.com/roles",
      "url.full": "https://app.example.com/settings",
      "url.query": "",
    });
  });
});
