import { describe, expect, it } from "vitest";

import { sampleCandidates } from "./candidates";
import { jobProgressFailedSample } from "./chat/job-progress";
import { sampleDatabase } from "./database";
import {
  sampleHomeDashboard,
  sampleHomeEmptyDashboard,
  type HomeAlert,
} from "./home";
import { sampleMcpRecords } from "./mcp";
import { sampleOutreachTemplates } from "./outreach";
import { sampleCompanies, sampleRoles } from "./shared";
import { sampleSourcingByRole } from "./sourcing";

function alertOfKind<Kind extends HomeAlert["kind"]>(
  kind: Kind,
): Extract<HomeAlert, { kind: Kind }> {
  const alert = sampleHomeDashboard.needsAttention.find(
    (candidate): candidate is Extract<HomeAlert, { kind: Kind }> =>
      candidate.kind === kind,
  );

  if (alert === undefined) throw new Error(`No ${kind} alert`);

  return alert;
}

describe("the /v2 Home sample data", () => {
  const roleIds: readonly string[] = sampleRoles.map((role) => role.id);
  const companyIds: readonly string[] = sampleCompanies.map(({ id }) => id);
  const rows = [
    ...sampleHomeDashboard.dueToday,
    ...sampleHomeDashboard.needsAttention,
  ];

  it("gives every task and alert its own id", () => {
    const ids = rows.map((row) => row.id);

    expect(new Set(ids).size).toBe(ids.length);
  });

  it("points every task and alert at a role and company that exist", () => {
    for (const row of rows) {
      if ("roleId" in row) expect(roleIds).toContain(row.roleId);
      if ("companyId" in row) expect(companyIds).toContain(row.companyId);
    }
  });

  it("counts the candidates to review from the Sourcing queues", () => {
    const results = Object.values(sampleSourcingByRole).flatMap(
      ({ queue }) => queue,
    );
    const tally = (verdict: string) =>
      results.filter((result) => result.verdict === verdict).length;

    expect(sampleHomeDashboard.candidatesToReview).toEqual({
      strong: tally("strong"),
      maybe: tally("maybe"),
      secondLooks: tally("secondLook"),
    });
    expect(sampleHomeDashboard.candidatesToReview).toEqual({
      strong: 3,
      maybe: 2,
      secondLooks: 2,
    });
  });

  it("counts the held outreach emails from the Outreach templates", () => {
    const held = sampleOutreachTemplates.flatMap((template) => template.held);

    expect(sampleHomeDashboard.heldOutreachEmails).toBe(held.length);
    expect(sampleHomeDashboard.heldOutreachEmails).toBe(1);
  });

  it("has an overdue chase and a template that is awaiting approval", () => {
    const overdue = sampleHomeDashboard.dueToday.filter(
      (task) => task.due === "overdue",
    );
    const template = sampleOutreachTemplates.find(({ id }) => id === "ae");

    expect(overdue.map((task) => task.kind)).toEqual(["chaseDecision"]);
    expect(template?.status).toBe("awaiting");
    expect(sampleHomeDashboard.dueToday).toContainEqual(
      expect.objectContaining({ kind: "approveTemplate", roleId: "ae" }),
    );
  });

  it("backs the brief review with a suggestion on Founding Engineer", () => {
    expect(sampleSourcingByRole.fe.suggestion).not.toBeNull();
    expect(sampleHomeDashboard.dueToday).toContainEqual(
      expect.objectContaining({ kind: "reviewBrief", roleId: "fe" }),
    );
  });

  it("says Lumen's connector was removed on the day the MCP sample records", () => {
    const { connector } = sampleMcpRecords.lumen;
    const alert = alertOfKind("connectorDisconnected");

    expect(alert.companyId).toBe("lumen");
    expect(connector.status).toBe("inactive");
    expect(connector.assistant).toBe("claude");
    expect(alert.removedOn).toBe(
      connector.status === "inactive" ? connector.removedOn : null,
    );
  });

  it("names the candidate whose enrichment fails on Founding Engineer", () => {
    const alert = alertOfKind("enrichmentFailed");
    const candidate = sampleCandidates.find(
      ({ name }) => name === alert.candidateName,
    );

    expect(candidate?.roleId).toBe(alert.roleId);
    expect(jobProgressFailedSample).toMatchObject({
      job: "enrichment",
      status: "failed",
      chargedCents: 0,
    });
    expect(jobProgressFailedSample.title).toContain(alert.candidateName);
  });

  it("pauses Product Engineer for low approvals after its recorded rounds", () => {
    const alert = alertOfKind("sourcingPaused");
    const { cycles, pause } = sampleSourcingByRole[alert.roleId];

    expect(alert.roleId).toBe("pe");
    expect(pause).toEqual({ reason: "low_approval" });
    expect(alert.rounds).toBe(cycles.length);
    expect(alert.rounds).toBe(2);
  });

  it("reports Quillpay's openness move from the Database history", () => {
    const alert = alertOfKind("talentSignal");
    const company = sampleDatabase.companies.find(
      ({ name }) => name === alert.company,
    );

    expect(company?.history).toContainEqual(
      expect.objectContaining({
        type: "openness",
        detail: `${alert.opennessFrom} → ${alert.opennessTo}`,
      }),
    );
    expect(
      sampleSourcingByRole[alert.roleId].targets.some(
        ({ company: target }) => target === alert.company,
      ),
    ).toBe(true);
  });

  it("holds only whole counts", () => {
    const counts = [
      ...Object.values(sampleHomeDashboard.candidatesToReview),
      sampleHomeDashboard.heldOutreachEmails,
    ];

    for (const count of counts) {
      expect(Number.isInteger(count)).toBe(true);
      expect(count).toBeGreaterThanOrEqual(0);
    }
  });

  it("has an empty dashboard with every count zero and no rows", () => {
    expect(
      Object.values(sampleHomeEmptyDashboard.candidatesToReview).every(
        (count) => count === 0,
      ),
    ).toBe(true);
    expect(sampleHomeEmptyDashboard.heldOutreachEmails).toBe(0);
    expect(sampleHomeEmptyDashboard.dueToday).toEqual([]);
    expect(sampleHomeEmptyDashboard.needsAttention).toEqual([]);
  });
});
