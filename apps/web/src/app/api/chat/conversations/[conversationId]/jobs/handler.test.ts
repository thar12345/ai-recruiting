// @vitest-environment node

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/observability", () => ({ webLogger: { info: vi.fn() } }));
vi.mock("@/lib/auth/require-member", () => ({ readActiveMember: vi.fn() }));
vi.mock("@provena/config/web-server", () => ({ loadWebServerConfig: vi.fn() }));
vi.mock("@provena/database", () => ({ createDatabase: vi.fn() }));

import type {
  AgentJobWatch,
  LoadAgentJobWatchesResult,
} from "@provena/application";
import { agentJobWatchStates } from "@provena/application";
import type { ActiveMember } from "@provena/domain";
import { findPersonalDataLeaks, syntheticPersonalData } from "@provena/testkit";

import { jobWatchStates } from "@/features/chat/job-watch-contract";

import {
  createChatJobsHandler,
  type ChatJobsHandlerDependencies,
  type ChatJobsLogFields,
} from "./handler";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const member = { authUserId: id(2), id: id(1) } as unknown as ActiveMember;
const settledAt = new Date("2026-11-13T10:05:00.123Z");

const watch: AgentJobWatch = {
  costCapMicroUsd: 500_000,
  costMicroUsd: 21_000,
  failureCode: null,
  matchCount: 7,
  nearMissCount: 3,
  roleId: id(8),
  runId: id(9),
  runNumber: 2,
  scannedCount: 40,
  settledAt,
  state: "done",
  toolCallId: id(5),
  watchId: id(4),
};
const running: AgentJobWatch = {
  ...watch,
  matchCount: null,
  nearMissCount: null,
  runId: id(10),
  settledAt: null,
  state: "searching",
  watchId: id(11),
};

const loaded: LoadAgentJobWatchesResult = {
  outcome: "loaded",
  watches: [watch, running],
};

function setup(
  overrides: Partial<ChatJobsHandlerDependencies> = {},
  result: LoadAgentJobWatchesResult | Error = loaded,
) {
  const logs: ChatJobsLogFields[] = [];
  const load = vi.fn(async () => {
    if (result instanceof Error) throw result;
    return result;
  });
  const opened: string[] = [];
  let closed = 0;
  const handle = createChatJobsHandler({
    clock: { nowMs: () => 1_000 },
    loadConfig: () => ({ databaseUrl: "postgresql://x" }),
    log: (fields) => logs.push(fields),
    openDatabase: (url) => {
      opened.push(url);
      return {
        close: async () => {
          closed += 1;
        },
        loadAgentJobWatches: load,
      };
    },
    readMember: async () => ({ member, status: "active" }),
    readPilot: async () => "enrolled",
    ...overrides,
  });
  return { closed: () => closed, handle, load, logs, opened };
}

const request = () =>
  new Request(`https://app.example.test/api/chat/conversations/${id(3)}/jobs`);

async function refusal(response: Response) {
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  return (await response.json()) as Record<string, unknown>;
}

describe("the contract", () => {
  it("names the same states as the application", () => {
    expect([...jobWatchStates]).toEqual([...agentJobWatchStates]);
  });
});

describe("reading the watches", () => {
  it("answers the chat's watches, newest first as the door ordered them, as ids, tokens, counts and times", async () => {
    const { closed, handle, load, logs, opened } = setup();

    const response = await handle(request(), id(3));

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toEqual({
      status: "ok",
      watches: [
        {
          costCapMicroUsd: 500_000,
          costMicroUsd: 21_000,
          failureCode: null,
          matchCount: 7,
          nearMissCount: 3,
          roleId: id(8),
          runId: id(9),
          runNumber: 2,
          scannedCount: 40,
          settledAt: "2026-11-13T10:05:00.123Z",
          state: "done",
          toolCallId: id(5),
          watchId: id(4),
        },
        expect.objectContaining({
          runId: id(10),
          settledAt: null,
          state: "searching",
        }),
      ],
    });
    expect(load).toHaveBeenCalledExactlyOnceWith({
      actorAuthUserId: id(2),
      actorMemberId: id(1),
      conversationId: id(3),
    });
    expect(opened).toEqual(["postgresql://x"]);
    expect(closed()).toBe(1);
    expect(logs).toEqual([
      {
        code: null,
        count: 2,
        elapsed_ms: 0,
        outcome: "loaded",
        settled_count: 1,
      },
    ]);
  });

  it("answers an empty list for a chat with no watch", async () => {
    const { handle } = setup({}, { outcome: "loaded", watches: [] });
    const response = await handle(request(), id(3));
    expect(await response.json()).toEqual({ status: "ok", watches: [] });
  });

  it("carries a failure code through", async () => {
    const { handle } = setup(
      {},
      {
        outcome: "loaded",
        watches: [
          {
            ...watch,
            failureCode: "requester_inactive",
            state: "failed",
          },
        ],
      },
    );
    const body = (await (await handle(request(), id(3))).json()) as {
      watches: { failureCode: string; state: string }[];
    };
    expect(body.watches[0]).toMatchObject({
      failureCode: "requester_inactive",
      state: "failed",
    });
  });

  it("carries no personal data in the body or a log record", async () => {
    const { handle, logs } = setup();
    const response = await handle(request(), id(3));
    const body = await response.text();
    expect(findPersonalDataLeaks(JSON.parse(body))).toEqual([]);
    expect(findPersonalDataLeaks(logs)).toEqual([]);
    for (const value of Object.values(syntheticPersonalData)) {
      expect(body).not.toContain(value);
      expect(JSON.stringify(logs)).not.toContain(value);
    }
    await handle(request(), "not-a-uuid");
    expect(findPersonalDataLeaks(logs)).toEqual([]);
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
      const response = await handle(request(), id(3));
      expect(response.status).toBe(expected);
      expect(await refusal(response)).toEqual({ code, status: "refused" });
      expect(readPilot).not.toHaveBeenCalled();
      expect(opened).toEqual([]);
    }
  });

  it("answers 404 for a Member who is not enrolled, before the id is read or a database opened", async () => {
    const { handle, load, logs, opened } = setup({
      readPilot: async () => "not_enrolled",
    });
    const response = await handle(request(), "not-a-uuid");
    expect(response.status).toBe(404);
    expect(await refusal(response)).toEqual({
      code: "not_found",
      status: "refused",
    });
    expect(opened).toEqual([]);
    expect(load).not.toHaveBeenCalled();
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
      const response = await handle(request(), id(3));
      expect(response.status).toBe(503);
      expect((await refusal(response)).code).toBe("unavailable");
      expect(opened).toEqual([]);
    }
  });

  it("answers 404 for an id that is not a uuid, without opening a database", async () => {
    const { handle, opened } = setup();
    for (const bad of ["x", "", "1234", `${id(3)}/jobs`]) {
      const response = await handle(request(), bad);
      expect(response.status, bad).toBe(404);
      expect((await refusal(response)).code).toBe("not_found");
    }
    expect(opened).toEqual([]);
  });

  it("maps the door's refusals and a failure, and closes the database", async () => {
    for (const [result, status, code] of [
      [{ outcome: "actor_forbidden" }, 403, "actor_forbidden"],
      [{ outcome: "not_found" }, 404, "not_found"],
      [{ outcome: "invalid_request" }, 400, "invalid_request"],
      [new Error("down"), 503, "unavailable"],
    ] as const) {
      const { closed, handle } = setup({}, result as never);
      const response = await handle(request(), id(3));
      expect(response.status).toBe(status);
      expect((await refusal(response)).code).toBe(code);
      expect(closed()).toBe(1);
    }
  });

  it("answers 503 for a body that is not the contract, instead of passing it on", async () => {
    const { handle } = setup(
      {},
      { outcome: "loaded", watches: [{ ...watch, runNumber: 0 }] },
    );
    const response = await handle(request(), id(3));
    expect(response.status).toBe(503);
    expect((await refusal(response)).code).toBe("unavailable");
  });

  it("answers 503 with no detail for an unexpected throw, and a throwing log changes nothing", async () => {
    const throwing = setup({
      readMember: async () => {
        throw new Error("secret detail");
      },
    });
    const response = await throwing.handle(request(), id(3));
    expect(response.status).toBe(503);
    expect(JSON.stringify(await refusal(response))).not.toContain("secret");

    const loud = setup({
      log: () => {
        throw new Error("log down");
      },
    });
    expect((await loud.handle(request(), id(3))).status).toBe(200);
  });
});
