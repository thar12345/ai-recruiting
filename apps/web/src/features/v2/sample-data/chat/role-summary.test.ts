// @vitest-environment node

import { describe, expect, it } from "vitest";

import { matchV2ChatTurn } from "@/features/v2/chat/screen/chat-matcher";
import { roleSummarySchema } from "@/features/v2/chat/parts/role-summary/schema";
import { resolveV2ChatPart } from "@/features/v2/chat/parts/validate";

import { sampleActiveRoles, sampleDraftRoles } from "../roles";
import { sampleSourcingByRole } from "../sourcing";
import { v2ChatScriptedTurns } from "./index";
import {
  roleSummaryOf,
  roleSummaryOfDraft,
  roleSummarySample,
  roleSummaryTurns,
} from "./role-summary";

const roleIds = ["fe", "pe", "ae", "hod"] as const;

describe("the role summary sample data", () => {
  it.each(roleIds)(
    "matches the Roles and Sourcing samples for %s",
    (roleId) => {
      const summary = roleSummaryOf(roleId);
      const role = sampleActiveRoles.find((row) => row.roleId === roleId);
      const sourcing = sampleSourcingByRole[roleId];

      expect(roleSummarySchema.safeParse(summary).success).toBe(true);
      expect(summary.title).toBe(role?.title);
      expect(summary.companyId).toBe(role?.companyId);
      expect(summary.counts.withClient).toBe(role?.withClient.pending);
      expect(summary.counts.awaitingReview).toBe(sourcing.queue.length);
      expect(summary.approvedThisWeek).toBe(sourcing.approvedThisWeek);
      expect(summary.weeklyTarget).toBe(sourcing.weeklyApprovalTarget);
      expect(summary.cycle.number).toBe(
        Math.max(...sourcing.cycles.map(({ number }) => number)),
      );
      if (role?.outreach.kind === "sending") {
        expect(summary.counts.contacted).toBe(role.outreach.contacted);
        expect(summary.counts.replied).toBe(role.outreach.replied);
      }
      expect(summary.sourcing.state).toBe(
        sourcing.pause === null ? "running" : "paused",
      );
      expect(summary.status).toBe(
        role?.stage.kind === "paused" ? "paused" : "active",
      );
    },
  );

  it("reads the Draft role from the Roles sample", () => {
    const [growth] = sampleDraftRoles;
    const summary = roleSummaryOfDraft("draft-growth-marketer");

    expect(summary.title).toBe(growth?.title);
    expect(summary.missing).toEqual(growth?.missing);
    expect(summary.setup).toBe(growth?.setup);
    expect(roleSummarySchema.safeParse(summary).success).toBe(true);
  });

  it("uses the Founding Engineer as the sample", () => {
    expect(roleSummarySample).toEqual(roleSummaryOf("fe"));
  });

  it("counts the completed cycles in a low-approval pause", () => {
    const summary = roleSummaryOf("pe");

    expect(
      summary.sourcing.state === "paused" ? summary.sourcing.pause : null,
    ).toEqual({ reason: "low_approval", cycles: 2 });
  });
});

describe("the role summary turns", () => {
  it("prefixes every id with the kind and keeps the shipped example", () => {
    for (const { id } of roleSummaryTurns) {
      expect(id.startsWith("role-summary.")).toBe(true);
    }
    expect(roleSummaryTurns[0]?.id).toBe("role-summary.fe");
    expect(roleSummaryTurns[0]?.examples[0]).toBe(
      "Give me a summary of this role",
    );
  });

  it("shows one valid role summary part per turn", () => {
    for (const { id, reply } of roleSummaryTurns) {
      expect(reply.parts, id).toHaveLength(1);
      for (const part of reply.parts) {
        expect(part.kind).toBe("role-summary");
        expect(resolveV2ChatPart(part).status, id).toBe("ok");
      }
    }
  });

  it("focuses the pickers on the role each turn summarises", () => {
    for (const { focus, id, reply } of roleSummaryTurns) {
      const part = reply.parts[0];
      const parsed = roleSummarySchema.safeParse(part?.data);

      expect(parsed.success, id).toBe(true);
      if (!parsed.success) continue;
      if (parsed.data.status === "draft") {
        expect(focus, id).toBeUndefined();
      } else {
        expect(focus, id).toEqual({
          company: parsed.data.companyId,
          role: parsed.data.roleId,
        });
      }
    }
  });

  it("routes every example to its own turn", () => {
    for (const { examples, id } of roleSummaryTurns) {
      for (const example of examples) {
        expect(matchV2ChatTurn(example)?.id, example).toBe(id);
      }
    }
  });

  it("answers 'this role' for the focused role", () => {
    expect(
      matchV2ChatTurn("Summarise this role", {
        companyId: "string",
        roleId: "pe",
      })?.id,
    ).toBe("role-summary.pe");
    expect(
      matchV2ChatTurn("What is the status of this role?", {
        companyId: "lumen",
        roleId: "hod",
      })?.id,
    ).toBe("role-summary.hod");
    expect(
      matchV2ChatTurn("Where does the role stand", {
        companyId: "northwind",
        roleId: "ae",
      })?.id,
    ).toBe("role-summary.ae");
    expect(matchV2ChatTurn("Summarise this role")?.id).toBe("role-summary.fe");
  });

  it("answers a named role whatever the focus", () => {
    expect(
      matchV2ChatTurn("Summary of the Growth Marketer role", {
        companyId: "string",
        roleId: "fe",
      })?.id,
    ).toBe("role-summary.growth-marketer");
    expect(
      matchV2ChatTurn("status of the product engineer role please", {
        companyId: "lumen",
        roleId: "hod",
      })?.id,
    ).toBe("role-summary.pe");
  });

  it("claims no phrase another kind answers", () => {
    const own = new Set(roleSummaryTurns.map(({ id }) => id));
    const others = v2ChatScriptedTurns.filter(({ id }) => !own.has(id));

    expect(others.length).toBeGreaterThan(0);
    for (const { examples, id } of others) {
      for (const example of examples) {
        expect(matchV2ChatTurn(example)?.id, `${id}: ${example}`).toBe(id);
      }
    }
    expect(matchV2ChatTurn("How is this role doing?")?.id).toBe(
      "metric-tiles.role-health",
    );
    expect(matchV2ChatTurn("Summarise the role brain")?.id ?? "").not.toMatch(
      /^role-summary\./u,
    );
  });

  it("offers follow-ups that route to a turn, apart from the pipeline's", () => {
    const crossKind = new Set(["Show the pipeline"]);

    for (const { id, reply } of roleSummaryTurns) {
      for (const prompt of reply.followUps) {
        if (crossKind.has(prompt)) continue;
        expect(matchV2ChatTurn(prompt), `${id}: ${prompt}`).not.toBeNull();
      }
    }
  });
});
