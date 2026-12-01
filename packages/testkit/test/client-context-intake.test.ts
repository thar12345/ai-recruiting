import {
  acceptClientContextItemPart,
  type ClientContextIntakePort,
  type ContextItemPartResult,
} from "@provena/application";
import { describe, expect, it } from "vitest";

import {
  assertNoPersonalData,
  findPersonalDataLeaks,
  syntheticPersonalData,
  syntheticPersonalDataValues,
} from "../src/index.js";

const now = new Date("2026-11-29T12:00:00.000Z");
const itemId = "66666666-6666-4666-8666-666666666666";
const submitted = `${syntheticPersonalData.messageBody} Reach me at ${syntheticPersonalData.emailAddress}.`;

function input(content: string) {
  return {
    scope: {
      connectionId: "11111111-1111-4111-8111-111111111111",
      companyId: "22222222-2222-4222-8222-222222222222",
    },
    askId: null,
    roleReference: null,
    correlationId: "33333333-3333-4333-8333-333333333333",
    part: {
      kind: "email_thread",
      sourceGroup: "gmail",
      originLabel: "Gmail · Hiring",
      title: "Hiring thread",
      partIndex: 1,
      partCount: 1,
      content,
      idempotencyKey: "call-1",
    },
  };
}

const outcomes: readonly ContextItemPartResult[] = [
  { outcome: "accepted", itemId, outboxEventId: itemId, askStatus: "linked" },
  { outcome: "accepted", itemId, outboxEventId: null, askStatus: "none" },
  {
    outcome: "received",
    itemId,
    receivedPartCount: 1,
    partCount: 2,
    askStatus: "closed",
  },
  { outcome: "duplicate", itemId, askStatus: "none" },
  { outcome: "source_not_allowed" },
  { outcome: "too_large" },
  { outcome: "limit_reached" },
  { outcome: "not_found" },
  { outcome: "part_conflict" },
  { outcome: "idempotency_conflict" },
  { outcome: "invalid_request" },
];

describe("a context item's text never comes back out of the intake command", () => {
  it("fires on the canary text, so the checks below can fail", () => {
    expect(findPersonalDataLeaks({ echoed: submitted })).not.toEqual([]);
  });

  it.each(outcomes)(
    "returns no personal data for the port answer %j",
    async (answer) => {
      const port: ClientContextIntakePort = {
        acceptContextItemPart: () => Promise.resolve(answer),
      };
      const result = await acceptClientContextItemPart(
        port,
        input(submitted),
        now,
      );
      expect(findPersonalDataLeaks(result)).toEqual([]);
      expect(JSON.stringify(result)).not.toContain("Northwind");
    },
  );

  it("returns no personal data when the command refuses the part itself", async () => {
    const port: ClientContextIntakePort = {
      acceptContextItemPart: () => Promise.reject(new Error("unreachable")),
    };
    for (const content of [
      `${submitted}\u0007`,
      `${submitted}${"a".repeat(100_000)}`,
    ]) {
      const result = await acceptClientContextItemPart(
        port,
        input(content),
        now,
      );
      assertNoPersonalData("refused part", result);
    }
  });

  it("adds no text to a port failure", async () => {
    const failure = new Error("The database request failed.");
    const port: ClientContextIntakePort = {
      acceptContextItemPart: () => Promise.reject(failure),
    };
    const caught = await acceptClientContextItemPart(
      port,
      input(submitted),
      now,
    ).catch((error: unknown) => error);
    expect(caught).toBe(failure);
    for (const value of syntheticPersonalDataValues) {
      expect((caught as Error).message).not.toContain(value);
    }
  });
});
