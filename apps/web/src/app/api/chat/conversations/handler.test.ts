// @vitest-environment node

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/observability", () => ({ webLogger: { info: vi.fn() } }));
vi.mock("@/lib/auth/require-member", () => ({ readActiveMember: vi.fn() }));
vi.mock("@provena/config/web-server", () => ({ loadWebServerConfig: vi.fn() }));
vi.mock("@provena/database", () => ({ createDatabase: vi.fn() }));

import type { ListAgentConversationsResult } from "@provena/application";
import type { ActiveMember } from "@provena/domain";
import { assertNoPersonalData, syntheticPersonalData } from "@provena/testkit";

import {
  createChatConversationsHandler,
  type ChatConversationsHandlerDependencies,
  type ChatConversationsLogFields,
} from "./handler";

const origin = "https://app.example.test";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const member = { authUserId: id(2), id: id(1) } as unknown as ActiveMember;

const listed: ListAgentConversationsResult = {
  hasMore: true,
  items: [
    {
      archivedAt: null,
      companyId: null,
      createdAt: new Date("2026-11-13T09:00:00Z"),
      hasRunningTurn: true,
      id: id(10),
      lastActivityAt: new Date("2026-11-13T10:00:00Z"),
      lockVersion: "3",
      roleId: null,
      title: "Acme search",
      titleSource: "member",
      unread: true,
      visibility: "private",
    },
  ],
  nextCursor: {
    id: id(10),
    lastActivityAt: "2026-11-13T10:00:00.123456+00:00",
  },
  outcome: "loaded",
};

function setup(
  overrides: Partial<ChatConversationsHandlerDependencies> = {},
  result: ListAgentConversationsResult | Error = listed,
) {
  const logs: ChatConversationsLogFields[] = [];
  const list = vi.fn(async () => {
    if (result instanceof Error) throw result;
    return result;
  });
  const opened: string[] = [];
  let closed = 0;
  const handle = createChatConversationsHandler({
    clock: { nowMs: () => 1_000 },
    loadConfig: () => ({ appOrigin: origin, databaseUrl: "postgresql://x" }),
    log: (fields) => logs.push(fields),
    openDatabase: (url) => {
      opened.push(url);
      return {
        close: async () => {
          closed += 1;
        },
        listAgentConversations: list,
      };
    },
    readMember: async () => ({ member, status: "active" }),
    readPilot: async () => "enrolled",
    ...overrides,
  });
  return { closed: () => closed, handle, list, logs, opened };
}

const body = (overrides: Record<string, unknown> = {}) => ({
  before: null,
  query: null,
  view: "recent",
  ...overrides,
});

function post(
  payload: unknown = body(),
  headers: Record<string, string> = {},
): Request {
  return new Request(`${origin}/api/chat/conversations`, {
    body: typeof payload === "string" ? payload : JSON.stringify(payload),
    headers: { "content-type": "application/json", origin, ...headers },
    method: "POST",
  });
}

async function refusal(response: Response) {
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  return (await response.json()) as Record<string, unknown>;
}

describe("listing", () => {
  it("lists the Member's own chats and returns only what the sidebar draws", async () => {
    const { closed, handle, list, logs, opened } = setup();

    const response = await handle(
      post(body({ query: "zebra", view: "archived" })),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toEqual({
      hasMore: true,
      items: [
        {
          hasRunningTurn: true,
          id: id(10),
          title: "Acme search",
          unread: true,
        },
      ],
      nextCursor: {
        id: id(10),
        lastActivityAt: "2026-11-13T10:00:00.123456+00:00",
      },
      status: "ok",
    });
    expect(list).toHaveBeenCalledExactlyOnceWith({
      actorAuthUserId: id(2),
      actorMemberId: id(1),
      before: null,
      limit: 50,
      query: "zebra",
      view: "archived",
    });
    expect(opened).toEqual(["postgresql://x"]);
    expect(closed()).toBe(1);
    expect(logs).toEqual([
      {
        code: null,
        count: 1,
        elapsed_ms: 0,
        has_query: true,
        outcome: "listed",
        view: "archived",
      },
    ]);
  });

  it("sends the cursor on and treats a blank query as no search", async () => {
    const { handle, list, logs } = setup();
    const before = { id: id(9), lastActivityAt: "2026-11-13T10:00:00Z" };

    await handle(post(body({ before, query: "   " })));

    expect(list).toHaveBeenCalledWith(
      expect.objectContaining({ before, query: null }),
    );
    expect(logs[0]?.has_query).toBe(false);
  });

  it("never lets the query reach a log", async () => {
    const { handle, logs } = setup();
    await handle(post(body({ query: syntheticPersonalData.messageBody })));
    await handle(post("not json"));
    assertNoPersonalData("conversation list log records", logs);
    expect(JSON.stringify(logs)).not.toContain(
      syntheticPersonalData.messageBody,
    );
  });
});

describe("refusals", () => {
  it("answers 401 for no session and 403 for a revoked Member before anything else", async () => {
    for (const [status, code, expected] of [
      ["unauthenticated", "unauthenticated", 401],
      ["forbidden", "actor_forbidden", 403],
    ] as const) {
      const readPilot = vi.fn(async () => "enrolled" as const);
      const { handle, opened } = setup({
        readMember: async () => ({ status }),
        readPilot,
      });
      const response = await handle(post("not even json"));
      expect(response.status).toBe(expected);
      expect(await refusal(response)).toEqual({ code, status: "refused" });
      expect(readPilot).not.toHaveBeenCalled();
      expect(opened).toEqual([]);
    }
  });

  it("answers 404 for a Member who is not enrolled, before the body or a database", async () => {
    const { handle, list, logs, opened } = setup({
      readPilot: async () => "not_enrolled",
    });
    const response = await handle(post("not even json"));
    expect(response.status).toBe(404);
    expect(await refusal(response)).toEqual({
      code: "not_found",
      status: "refused",
    });
    expect(opened).toEqual([]);
    expect(list).not.toHaveBeenCalled();
    expect(logs).toMatchObject([{ code: "not_found", outcome: "refused" }]);
  });

  it("answers 503 when the Member check, the pilot or the configuration cannot run", async () => {
    for (const overrides of [
      {
        readMember: async () => ({
          error: new Error("down"),
          status: "unavailable" as const,
        }),
      },
      { readPilot: async () => "unavailable" as const },
      {
        loadConfig: () => {
          throw new Error("missing");
        },
      },
    ]) {
      const { handle, opened } = setup(overrides);
      const response = await handle(post());
      expect(response.status).toBe(503);
      expect((await refusal(response)).code).toBe("unavailable");
      expect(opened).toEqual([]);
    }
  });

  it("answers 403 for another origin and 415 for another content type, before the body", async () => {
    const { handle, opened } = setup();
    const crossOrigin = await handle(
      post("not even json", { origin: "https://evil.example.test" }),
    );
    expect(crossOrigin.status).toBe(403);
    expect((await refusal(crossOrigin)).code).toBe("cross_origin");

    const noOrigin = new Request(`${origin}/api/chat/conversations`, {
      body: JSON.stringify(body()),
      headers: { "content-type": "application/json" },
      method: "POST",
    });
    expect((await handle(noOrigin)).status).toBe(403);

    const text = await handle(post(body(), { "content-type": "text/plain" }));
    expect(text.status).toBe(415);
    expect((await refusal(text)).code).toBe("unsupported_media_type");
    expect(opened).toEqual([]);
  });

  it("answers 413 for an oversized body and 400 for a malformed or unknown one", async () => {
    const { handle, list } = setup();
    const large = await handle(post(body({ query: "x".repeat(8_000) })));
    expect(large.status).toBe(413);
    expect((await refusal(large)).code).toBe("payload_too_large");

    for (const payload of [
      "not json",
      "[]",
      body({ view: "deleted" }),
      body({ extra: true }),
      body({ query: "x".repeat(201) }),
      body({ query: 5 }),
      body({ before: { id: "nope", lastActivityAt: "2026-11-13T10:00:00Z" } }),
      body({ before: { id: id(1) } }),
      { view: "recent" },
    ]) {
      const response = await handle(post(payload));
      expect(response.status, JSON.stringify(payload)).toBe(400);
      expect((await refusal(response)).code).toBe("invalid_request");
    }
    expect(list).not.toHaveBeenCalled();
  });

  it("maps the door's refusals and a failure, and closes the database", async () => {
    for (const [result, status, code] of [
      [{ outcome: "actor_forbidden" }, 403, "actor_forbidden"],
      [{ outcome: "invalid_request" }, 400, "invalid_request"],
      [new Error("down"), 503, "unavailable"],
    ] as const) {
      const { closed, handle } = setup({}, result as never);
      const response = await handle(post());
      expect(response.status).toBe(status);
      expect((await refusal(response)).code).toBe(code);
      expect(closed()).toBe(1);
    }
  });

  it("answers 503 with no detail for an unexpected throw", async () => {
    const { handle } = setup({
      readMember: async () => {
        throw new Error("secret detail");
      },
    });
    const response = await handle(post());
    expect(response.status).toBe(503);
    expect(JSON.stringify(await refusal(response))).not.toContain("secret");
  });
});
