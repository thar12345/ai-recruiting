import { sampleMcpRecords } from "./mcp";
import { sampleOutreachTemplates } from "./outreach";
import type { SampleCompanyId, SampleRoleId } from "./shared";
import { sampleSourcingByRole, type SourcingVerdict } from "./sourcing";

type HomeTaskKind =
  | { kind: "chaseDecision"; businessDays: number }
  | { kind: "approveTemplate"; draftedDaysAgo: number }
  | { kind: "chaseBooking"; daysSinceIntro: number }
  | { kind: "reviewBrief"; decisionCount: number };

/** A task with a deadline. It is overdue or due today, never an alert. */
export type HomeDueTask = {
  id: string;
  due: "overdue" | "today";
  roleId: SampleRoleId;
} & HomeTaskKind;

export type HomeAlertSeverity = "error" | "warning" | "info";

type HomeAlertKind =
  | {
      kind: "connectorDisconnected";
      companyId: SampleCompanyId;
      removedOn: string;
    }
  | { kind: "enrichmentFailed"; roleId: SampleRoleId; candidateName: string }
  | { kind: "sourcingPaused"; roleId: SampleRoleId; rounds: number }
  | { kind: "bounceRising"; companyId: SampleCompanyId }
  | {
      kind: "talentSignal";
      roleId: SampleRoleId;
      company: string;
      opennessFrom: number;
      opennessTo: number;
    };

/** Something that went wrong or changed, with no deadline of its own. */
export type HomeAlert = {
  id: string;
  severity: HomeAlertSeverity;
} & HomeAlertKind;

export type HomeDashboard = {
  candidatesToReview: { strong: number; maybe: number; secondLooks: number };
  heldOutreachEmails: number;
  dueToday: readonly HomeDueTask[];
  needsAttention: readonly HomeAlert[];
};

const queues = Object.values(sampleSourcingByRole).map(({ queue }) => queue);

function queued(verdict: SourcingVerdict): number {
  return queues.reduce(
    (total, queue) =>
      total + queue.filter((result) => result.verdict === verdict).length,
    0,
  );
}

function lumenRemovedOn(): string {
  const { connector } = sampleMcpRecords.lumen;

  if (connector.status !== "inactive" || connector.removedOn === null) {
    throw new Error("The Lumen sample connector is not removed");
  }

  return connector.removedOn;
}

/**
 * What the sample Home dashboard shows. The candidate and held-outreach counts
 * are tallied from the Sourcing and Outreach samples so Home agrees with the
 * screens its cards open; the held-reply count lives in the shell.
 */
export const sampleHomeDashboard: HomeDashboard = {
  candidatesToReview: {
    strong: queued("strong"),
    maybe: queued("maybe"),
    secondLooks: queued("secondLook"),
  },
  heldOutreachEmails: sampleOutreachTemplates.reduce(
    (total, template) => total + template.held.length,
    0,
  ),
  dueToday: [
    {
      id: "d1",
      kind: "chaseDecision",
      due: "overdue",
      roleId: "fe",
      businessDays: 4,
    },
    {
      id: "d2",
      kind: "approveTemplate",
      due: "today",
      roleId: "ae",
      draftedDaysAgo: 1,
    },
    {
      id: "d3",
      kind: "chaseBooking",
      due: "today",
      roleId: "hod",
      daysSinceIntro: 3,
    },
    {
      id: "d4",
      kind: "reviewBrief",
      due: "today",
      roleId: "fe",
      decisionCount: 6,
    },
  ],
  needsAttention: [
    {
      id: "a1",
      kind: "connectorDisconnected",
      severity: "error",
      companyId: "lumen",
      removedOn: lumenRemovedOn(),
    },
    {
      id: "a2",
      kind: "enrichmentFailed",
      severity: "error",
      roleId: "fe",
      candidateName: "Oliver Grant",
    },
    {
      id: "a3",
      kind: "sourcingPaused",
      severity: "warning",
      roleId: "pe",
      rounds: sampleSourcingByRole.pe.cycles.length,
    },
    {
      id: "a4",
      kind: "bounceRising",
      severity: "warning",
      companyId: "northwind",
    },
    {
      id: "a5",
      kind: "talentSignal",
      severity: "info",
      roleId: "fe",
      company: "Quillpay",
      opennessFrom: 30,
      opennessTo: 60,
    },
  ],
};

/** The same dashboard with nothing waiting, for the `?state=empty` preview. */
export const sampleHomeEmptyDashboard: HomeDashboard = {
  candidatesToReview: { strong: 0, maybe: 0, secondLooks: 0 },
  heldOutreachEmails: 0,
  dueToday: [],
  needsAttention: [],
};
