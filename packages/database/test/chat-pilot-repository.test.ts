import { describe, expect, it, vi } from "vitest";

import { createChatPilotRepository } from "../src/chat-pilot-repository.ts";
import type { ChatPilotQueryExecutor } from "../src/chat-pilot-repository.ts";

const actor = {
  actorAuthUserId: "00000000-0000-4000-8000-000000000002",
  actorMemberId: "00000000-0000-4000-8000-000000000001",
};

function setup(result: unknown | Error) {
  const statements: string[] = [];
  const values: unknown[][] = [];
  const execute: ChatPilotQueryExecutor = vi.fn(async (sql, ...parameters) => {
    statements.push(sql.join("?"));
    values.push(parameters);
    if (result instanceof Error) throw result;
    return result;
  });
  return {
    port: createChatPilotRepository(
      execute,
      () => new Error("runtime database error"),
    ),
    statements,
    values,
  };
}

describe("chat pilot repository", () => {
  it.each([true, false])("reads enrolled %s", async (enrolled) => {
    const fixture = setup([{ enrolled, outcome: "loaded" }]);
    await expect(fixture.port.loadChatPilotEnrollment(actor)).resolves.toEqual({
      enrolled,
      outcome: "loaded",
    });
    expect(fixture.statements[0]).toContain(
      "private.load_chat_pilot_enrollment(",
    );
    expect(fixture.values[0]).toEqual([
      actor.actorMemberId,
      actor.actorAuthUserId,
    ]);
  });

  it("reads a forbidden actor", async () => {
    const fixture = setup([{ enrolled: null, outcome: "actor_forbidden" }]);
    await expect(fixture.port.loadChatPilotEnrollment(actor)).resolves.toEqual({
      outcome: "actor_forbidden",
    });
  });

  it.each([
    ["no rows", []],
    ["two rows", [{ enrolled: true, outcome: "loaded" }, {}]],
    ["not an array", { enrolled: true, outcome: "loaded" }],
    ["an extra key", [{ enrolled: true, outcome: "loaded", member: "x" }]],
    ["a missing key", [{ outcome: "loaded" }]],
    ["a text flag", [{ enrolled: "true", outcome: "loaded" }]],
    ["a null flag when loaded", [{ enrolled: null, outcome: "loaded" }]],
    ["a flag on a refusal", [{ enrolled: true, outcome: "actor_forbidden" }]],
    ["an unknown outcome", [{ enrolled: true, outcome: "enrolled" }]],
  ])("refuses %s", async (_name, rows) => {
    await expect(
      setup(rows).port.loadChatPilotEnrollment(actor),
    ).rejects.toThrow("runtime database error");
  });

  it("turns a query failure into the runtime error without echoing it", async () => {
    await expect(
      setup(new Error("secret detail")).port.loadChatPilotEnrollment(actor),
    ).rejects.toThrow("runtime database error");
  });
});
