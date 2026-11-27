import { describe, expect, it } from "vitest";

import { sampleRoles } from "./shared";
import {
  sampleAnsweredReplies,
  sampleHeldReplies,
  sampleHeldReplyIds,
} from "./triage";

const everyReply = [...sampleHeldReplies, ...sampleAnsweredReplies];

describe("the /v2 Triage sample data", () => {
  it("lists the held replies by the ids the shell badge counts", () => {
    expect(sampleHeldReplies.map((reply) => reply.id)).toEqual([
      ...sampleHeldReplyIds,
    ]);
  });

  it("gives every reply its own id", () => {
    const ids = everyReply.map((reply) => reply.id);

    expect(new Set(ids).size).toBe(ids.length);
  });

  it("points every reply at a role that exists", () => {
    const roleIds = new Set<string>(sampleRoles.map((role) => role.id));

    for (const reply of everyReply) {
      expect(roleIds.has(reply.roleId), reply.id).toBe(true);
    }
  });

  it("names what each held reply is missing", () => {
    for (const reply of sampleHeldReplies) {
      expect(reply.missingFacts.length, reply.id).toBeGreaterThan(0);
    }
  });

  it("starts each candidate's name with their first name", () => {
    for (const { candidate, id } of everyReply) {
      expect(candidate.name.startsWith(candidate.firstName), id).toBe(true);
    }
  });
});
