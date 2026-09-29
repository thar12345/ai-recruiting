import type { SlackOperatorTask } from "@provena/application";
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
