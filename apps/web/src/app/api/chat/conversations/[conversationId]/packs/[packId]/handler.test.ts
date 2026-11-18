// @vitest-environment node

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/observability", () => ({ webLogger: { info: vi.fn() } }));
vi.mock("@/lib/auth/require-member", () => ({ readActiveMember: vi.fn() }));
vi.mock("@provena/config/web-server", () => ({ loadWebServerConfig: vi.fn() }));
vi.mock("@provena/database", () => ({ createDatabase: vi.fn() }));
vi.mock("@/features/chat/pack-panel-data", () => ({
  readPackPanel: vi.fn(),
  readPackPreview: vi.fn(),
}));

import type {
  LoadAgentConversationHeadResult,
  VerifyAgentPackProvenanceResult,
} from "@provena/application";
import type { ActiveMember } from "@provena/domain";
import { findPersonalDataLeaks, syntheticPersonalData } from "@provena/testkit";

import {
  packPanelFixture,
  packPanelIds,
} from "@/features/chat/pack-panel-fixtures";
import {
  packPanelDataSchema,
  packPanelResponseSchema,
  type PackPreviewResponse,
} from "@/features/chat/pack-panel-contract";
import type { PackPanelRead } from "@/features/chat/pack-panel-data";

import {
  createChatPackPanelHandler,
  type ChatPackPanelHandlerDependencies,
  type ChatPackPanelLogFields,
} from "./handler";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const member = { authUserId: id(2), id: id(1) } as unknown as ActiveMember;
const conversationId = packPanelIds.conversation;
const packId = packPanelIds.pack;

const head = (archivedAt: Date | null): LoadAgentConversationHeadResult => ({
  head: {
    archivedAt,
    companyId: null,
    focusSource: null,
    id: conversationId,
    lockVersion: "1",
    roleId: null,
    title: null,
    titleSource: null,
    visibility: "private",
  },
  outcome: "loaded",
});

const fixtureData: Record<string, unknown> = { ...packPanelFixture() };
// A read knows neither the answer's status, nor whether the chat is archived,
// nor whether the tool call shows the pack.
delete fixtureData.bound;
delete fixtureData.readOnly;
delete fixtureData.status;
const loaded: PackPanelRead = {
  data: packPanelDataSchema.parse(fixtureData),
  ok: true,
};

const photoUrl = "https://images.example.test/ada.jpg";
const previewData: PackPreviewResponse = {
  faces: [
    { initials: "AS", photoUrl },
    { initials: "BS", photoUrl: null },
  ],
  matches: 2,
  nearMisses: 1,
};

function setup(
  options: Readonly<{
    head?: LoadAgentConversationHeadResult | Error;
    overrides?: Partial<ChatPackPanelHandlerDependencies>;
    pack?: PackPanelRead | Error;
    preview?: unknown;
    provenance?: VerifyAgentPackProvenanceResult | Error;
  }> = {},
) {
  const logs: ChatPackPanelLogFields[] = [];
  const loadHead = vi.fn(async () => {
    const result = options.head ?? head(null);
    if (result instanceof Error) throw result;
    return result;
  });
  const readPack = vi.fn(async () => {
    const result = options.pack ?? loaded;
    if (result instanceof Error) throw result;
    return result;
  });
  const readPreview = vi.fn(async () => ({
    data: (options.preview ?? previewData) as PackPreviewResponse,
    ok: true as const,
  }));
  const readProvenance = vi.fn(async () => {
    const result = options.provenance ?? { outcome: "bound" as const };
    if (result instanceof Error) throw result;
    return result;
  });
  const opened: string[] = [];
  let closed = 0;
  const handle = createChatPackPanelHandler({
    clock: { nowMs: () => 1_000 },
    loadConfig: () => ({ databaseUrl: "postgresql://x" }),
    log: (fields) => logs.push(fields),
    openDatabase: (url) => {
      opened.push(url);
      return {
        close: async () => {
          closed += 1;
        },
        loadAgentConversation: vi.fn(),
        loadAgentConversationHead: loadHead,
        loadAgentJobWatches: vi.fn(),
      };
    },
    readMember: async () => ({ member, status: "active" }),
    readPack,
    readPreview,
    readProvenance,
    ...options.overrides,
  });
  return {
    closed: () => closed,
    handle,
    loadHead,
    logs,
    opened,
    readPack,
    readPreview,
    readProvenance,
  };
}

const call = `call=${packPanelIds.toolCall}`;
const url = (query = `${call}&role=${packPanelIds.role}&tab=matches&page=1`) =>
  `https://app.example.test/api/chat/conversations/${conversationId}/packs/${packId}?${query}`;
const request = (query?: string) => new Request(url(query));
const ids = { conversationId, packId };

async function refusal(response: Response) {
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  return (await response.json()) as Record<string, unknown>;
}

describe("reading a pack preview", () => {
  const previewQuery = `${call}&role=${packPanelIds.role}&tab=matches&page=1&preview=1`;

  it("returns counts and faces without reading or returning panel rows", async () => {
    const { closed, handle, logs, readPack, readPreview } = setup();
    const response = await handle(request(previewQuery), ids);

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toEqual(previewData);
    expect(readPreview).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      member,
      { packId, roleId: packPanelIds.role },
    );
    expect(readPack).not.toHaveBeenCalled();
    expect(closed()).toBe(1);
    expect(logs).toEqual([
      {
        code: null,
        elapsed_ms: 0,
        outcome: "preview_loaded",
        row_count: 2,
        tab: "matches",
      },
    ]);
  });

  it("refuses a preview whose photo is not an https address", async () => {
    const { handle } = setup({
      preview: {
        ...previewData,
        faces: [
          { initials: "AS", photoUrl: "http://images.example.test/a.jpg" },
        ],
      },
    });
    const response = await handle(request(previewQuery), ids);
    expect(response.status).toBe(503);
    expect(await refusal(response)).toEqual({
      code: "unavailable",
      status: "refused",
    });
  });

  it("refuses an unbound pack without looking up its candidates", async () => {
    const { handle, readPack, readPreview } = setup({
      provenance: { outcome: "unbound" },
    });
    const response = await handle(request(previewQuery), ids);
    expect(response.status).toBe(404);
    expect(await refusal(response)).toEqual({
      code: "not_found",
      status: "refused",
    });
    expect(readPreview).not.toHaveBeenCalled();
    expect(readPack).not.toHaveBeenCalled();
  });
});

describe("reading a pack tab", () => {
  it("answers the tab's rows, counts and suppression through the schema the browser parses with", async () => {
    const { closed, handle, loadHead, logs, opened, readPack } = setup();

    const response = await handle(request(), ids);

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    const body: unknown = await response.json();
    expect(packPanelResponseSchema.parse(body)).toMatchObject({
      counts: { decided: 2, matches: 3, nearMisses: 2, previouslySeen: 0 },
      packId,
      readOnly: false,
      status: "ok",
      tab: "matches",
    });
    expect(opened).toEqual(["postgresql://x"]);
    expect(closed()).toBe(1);
    expect(loadHead).toHaveBeenCalledExactlyOnceWith({
      actorAuthUserId: member.authUserId,
      actorMemberId: member.id,
      conversationId,
    });
    expect(readPack).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      member,
      { packId, page: 1, roleId: packPanelIds.role, tab: "matches" },
    );
    expect(logs).toEqual([
      {
        code: null,
        elapsed_ms: 0,
        outcome: "loaded",
        row_count: 3,
        tab: "matches",
      },
    ]);
  });

  it.each(["matches", "near_misses", "previously_seen", "decided"] as const)(
    "reads the %s tab",
    async (tab) => {
      const { handle, readPack } = setup();
      const response = await handle(
        request(`${call}&role=${packPanelIds.role}&tab=${tab}&page=2`),
        ids,
      );
      expect(response.status).toBe(200);
      expect(readPack).toHaveBeenCalledWith(
        expect.anything(),
        member,
        expect.objectContaining({ page: 2, tab }),
      );
    },
  );

  it("asks whether the chat's record shows the pack at the tool call the URL names, and says so", async () => {
    const { handle, readProvenance } = setup();
    const body = packPanelResponseSchema.parse(
      await (await handle(request(), ids)).json(),
    );
    expect(body.bound).toBe(true);
    expect(readProvenance).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      member,
      {
        conversationId,
        packId,
        roleId: packPanelIds.role,
        toolCallId: packPanelIds.toolCall,
      },
    );
  });

  it("opens a pack the tool call never showed to read, still answering its rows", async () => {
    const { handle } = setup({ provenance: { outcome: "unbound" } });
    const response = await handle(request(), ids);
    expect(response.status).toBe(200);
    const body = packPanelResponseSchema.parse(await response.json());
    expect(body).toMatchObject({ bound: false, readOnly: false });
    expect(body.rows).not.toHaveLength(0);
  });

  it("opens an archived chat's pack read-only", async () => {
    const { handle } = setup({ head: head(new Date("2026-11-01T00:00:00Z")) });
    const body = packPanelResponseSchema.parse(
      await (await handle(request(), ids)).json(),
    );
    expect(body.readOnly).toBe(true);
  });

  it("logs closed codes and a count, and no personal data or name", async () => {
    const { handle, logs } = setup();
    await handle(request(), ids);
    expect(findPersonalDataLeaks(logs)).toEqual([]);
    const text = JSON.stringify(logs);
    for (const name of ["Ada", "Lovelace", "linkedin", packPanelIds.role]) {
      expect(text).not.toContain(name);
    }
    for (const value of Object.values(syntheticPersonalData)) {
      expect(text).not.toContain(value);
    }
  });
});

describe("refusing a read", () => {
  it.each([
    ["unauthenticated", { status: "unauthenticated" as const }, 401],
    ["actor_forbidden", { status: "forbidden" as const }, 403],
    [
      "unavailable",
      { error: new Error("auth down"), status: "unavailable" as const },
      503,
    ],
  ])(
    "answers %s for a Member the guard did not admit",
    async (code, read, status) => {
      const { handle, loadHead, readPack } = setup({
        overrides: { readMember: async () => read },
      });
      const response = await handle(request(), ids);
      expect(response.status).toBe(status);
      expect(await refusal(response)).toEqual({ code, status: "refused" });
      expect(loadHead).not.toHaveBeenCalled();
      expect(readPack).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["a conversation that is not an id", { conversationId: "chat", packId }],
    ["a pack that is not an id", { conversationId, packId: "pack" }],
  ])("answers not found for %s", async (_label, bad) => {
    const { handle, opened } = setup();
    const response = await handle(request(), bad);
    expect(response.status).toBe(404);
    expect(opened).toEqual([]);
  });

  it.each([
    ["no tool call", `role=${packPanelIds.role}&tab=matches&page=1`],
    [
      "a tool call that is not an id",
      `call=call&role=${packPanelIds.role}&tab=matches&page=1`,
    ],
    ["no Role", `${call}&tab=matches&page=1`],
    ["a Role that is not an id", `${call}&role=role&tab=matches&page=1`],
    ["no tab", `${call}&role=${packPanelIds.role}&page=1`],
    [
      "a tab outside the vocabulary",
      `${call}&role=${packPanelIds.role}&tab=all&page=1`,
    ],
    ["no page", `${call}&role=${packPanelIds.role}&tab=matches`],
    ["page zero", `${call}&role=${packPanelIds.role}&tab=matches&page=0`],
    [
      "a page that is not a number",
      `${call}&role=${packPanelIds.role}&tab=matches&page=x`,
    ],
    [
      "a repeated key",
      `${call}&role=${packPanelIds.role}&role=${packPanelIds.role}&tab=matches&page=1`,
    ],
    [
      "a key the route does not read",
      `${call}&role=${packPanelIds.role}&tab=matches&page=1&band=all`,
    ],
  ])("answers invalid request for %s", async (_label, query) => {
    const { handle, opened } = setup();
    const response = await handle(request(query), ids);
    expect(response.status).toBe(400);
    expect(await refusal(response)).toEqual({
      code: "invalid_request",
      status: "refused",
    });
    expect(opened).toEqual([]);
  });

  it("answers not found when the chat is not the Member's own, and reads no pack", async () => {
    const { closed, handle, readPack } = setup({
      head: { outcome: "not_found" },
    });
    const response = await handle(request(), ids);
    expect(response.status).toBe(404);
    expect(await refusal(response)).toEqual({
      code: "not_found",
      status: "refused",
    });
    expect(readPack).not.toHaveBeenCalled();
    expect(closed()).toBe(1);
  });

  it("answers forbidden when the head door says the Member may not read", async () => {
    const { handle, readPack } = setup({
      head: { outcome: "actor_forbidden" },
    });
    expect((await handle(request(), ids)).status).toBe(403);
    expect(readPack).not.toHaveBeenCalled();
  });

  it.each([
    ["forbidden", "actor_forbidden", 403],
    ["not_found", "not_found", 404],
    ["not_ready", "not_ready", 409],
    ["unavailable", "unavailable", 503],
  ] as const)(
    "maps a pack read refused as %s to %s",
    async (refusalCode, code, status) => {
      const { handle } = setup({ pack: { ok: false, refusal: refusalCode } });
      const response = await handle(request(), ids);
      expect(response.status).toBe(status);
      expect(await refusal(response)).toEqual({ code, status: "refused" });
    },
  );

  it.each([
    ["actor_forbidden", 403, "actor_forbidden"],
    ["invalid_request", 400, "invalid_request"],
  ] as const)(
    "answers %s when the provenance read refuses so",
    async (outcome, status, code) => {
      const { handle } = setup({ provenance: { outcome } });
      const response = await handle(request(), ids);
      expect(response.status).toBe(status);
      expect(await refusal(response)).toEqual({ code, status: "refused" });
    },
  );

  it("answers unavailable, and closes the database, when a read throws", async () => {
    for (const options of [
      { head: new Error("db down") },
      { pack: new Error("db down") },
      { provenance: new Error("db down") },
    ]) {
      const { closed, handle } = setup(options);
      const response = await handle(request(), ids);
      expect(response.status).toBe(503);
      expect(closed()).toBe(1);
    }
  });

  it("answers unavailable when the database cannot be configured", async () => {
    const { handle, opened } = setup({
      overrides: {
        loadConfig: () => {
          throw new Error("no config");
        },
      },
    });
    expect((await handle(request(), ids)).status).toBe(503);
    expect(opened).toEqual([]);
  });

  it("refuses an answer the browser's schema would not accept instead of sending it", async () => {
    const broken: PackPanelRead = {
      data: {
        ...(loaded.ok ? loaded.data : packPanelDataSchema.parse({})),
        asOfUtc: "today",
      },
      ok: true,
    };
    const { handle } = setup({ pack: broken });
    expect((await handle(request(), ids)).status).toBe(503);
  });

  it("never lets a failing log change the answer", async () => {
    const { handle } = setup({
      overrides: {
        log: () => {
          throw new Error("log down");
        },
      },
    });
    expect((await handle(request(), ids)).status).toBe(200);
  });

  it("logs a refusal's closed code and no row count", async () => {
    const { handle, logs } = setup({ head: { outcome: "not_found" } });
    await handle(request(), ids);
    expect(logs).toEqual([
      {
        code: "not_found",
        elapsed_ms: 0,
        outcome: "refused",
        row_count: null,
        tab: "matches",
      },
    ]);
  });
});
