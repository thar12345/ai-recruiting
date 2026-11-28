import type {
  LinkedInSenderTask,
  SlackOperatorTask,
} from "@provena/application";
export function taskFixture(
  overrides: Partial<SlackOperatorTask> = {},
): SlackOperatorTask {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    type: "post_approval_intro",
    status: "open",
    companyId: "00000000-0000-4000-8000-000000000002",
    companyName: "Synthetic Company",
    companySlug: "synthetic-company",
    roleId: "00000000-0000-4000-8000-000000000003",
    roleTitle: "Synthetic Engineer",
    hiringManagerName: "Sample Manager",
    candidacyId: "00000000-0000-4000-8000-000000000004",
    submissionId: "00000000-0000-4000-8000-000000000005",
    candidateName: "Sample Candidate",
    conversationId: "00000000-0000-4000-8000-000000000006",
    cardUrl: "https://synthetic.slack.com/archives/C0SYNTH/p1700000000000001",
    createdAt: "2026-09-23T11:00:00Z",
    dismissedAt: null,
    reason: null,
    postedAt: "2026-09-18T12:00:00Z",
    businessDays: 3,
    ...overrides,
  };
}
export function linkedInTaskFixture(
  overrides: Partial<LinkedInSenderTask> = {},
): LinkedInSenderTask {
  return {
    id: "00000000-0000-4000-8000-000000000101",
    kind: "linkedin_sender_disconnected",
    status: "open",
    incidentId: "00000000-0000-4000-8000-000000000102",
    episode: 1,
    companyId: "00000000-0000-4000-8000-000000000002",
    companyName: "Synthetic Company",
    companySlug: "synthetic-company",
    senderAccountId: "00000000-0000-4000-8000-000000000103",
    senderFullName: "Sample Sender",
    ownerMemberId: "00000000-0000-4000-8000-000000000104",
    ownerName: "Sample Owner",
    ownerAuthorized: true,
    ownerLockVersion: 0,
    viewerRelation: "owner",
    affectedRoles: [
      {
        roleId: "00000000-0000-4000-8000-000000000003",
        title: "Synthetic Engineer",
        current: true,
      },
    ],
    affectedRolesTruncated: false,
    reconnectRoleId: "00000000-0000-4000-8000-000000000003",
    openedAt: "2026-09-23T10:30:00Z",
    createdAt: "2026-09-23T10:30:00Z",
    dismissedAt: null,
    ...overrides,
  };
}
