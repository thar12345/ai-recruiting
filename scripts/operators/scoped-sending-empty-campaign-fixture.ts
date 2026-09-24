/** Synthetic inputs only; shared by provider-free operator tests. */
import { createHash } from "node:crypto";
import type { SendingLaunchSource } from "@provena/application";
export const id = (n: number) =>
  `85000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const apiKey = "synthetic-adoption-key";
export const source: SendingLaunchSource = {
  mailboxEmail: "sender@example.test",
  day: {
    policyDay: "2026-09-14",
    timezone: "America/Chicago",
    from: "08:00",
    to: "16:00",
    totalDailyLimit: 10,
  },
  copy: {
    versionId: id(10),
    roleTitle: "Engineer",
    sender: {
      inboxId: id(2),
      firstName: "Synthetic",
      lastName: "Sender",
      title: "Recruiter",
      companyName: "Example",
    },
    steps: [
      {
        id: id(11),
        position: 1,
        dayOffset: 0,
        subject: "Hello {first_name}",
        body: "<p>Hello {first_name}.</p>",
      },
      {
        id: id(12),
        position: 2,
        dayOffset: 3,
        subject: null,
        body: "<p>Following up.</p>",
      },
    ],
  },
};
export const request = {
  operation: "approve",
  actorMemberId: id(4),
  actorAuthUserId: id(5),
  idempotencyKey: id(6),
  correlationId: id(7),
  scope: {
    campaignId: id(1),
    sendingInboxId: id(2),
    providerConnectionId: id(3),
    sourceVersionId: id(20),
    providerWorkspaceKey: id(80),
    providerCredentialSha256: `sha256:${createHash("sha256").update(apiKey).digest("hex")}`,
    payloadSha256: "b".repeat(64),
    memberIds: [id(30)],
    members: [
      {
        campaignMembershipId: id(30),
        contactMethodId: id(31),
        contactValue: "candidate@example.test",
      },
    ],
    days: [21, 22, 23].map((day) => ({
      policyDay: `2026-09-${day}`,
      opensAt: `2026-09-${day}T13:00:00.000Z`,
      closesAt: `2026-09-${day}T21:00:00.000Z`,
      dailyAllowanceCeiling: 3,
    })),
    validFrom: "2026-09-21T13:00:00.000Z",
    validUntil: "2026-09-23T21:00:00.000Z",
  },
};
export const config = {
  environment: "local" as const,
  directUrl: "postgresql://postgres:synthetic@127.0.0.1:54322/postgres",
  apiKey,
};
