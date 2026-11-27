import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

const mocks = vi.hoisted(() => ({
  applyDiff: vi.fn(),
  approve: vi.fn(),
  decideDiff: vi.fn(),
  edit: vi.fn(),
  generate: vi.fn(),
  refresh: vi.fn(),
  requestDiff: vi.fn(),
  retryDiff: vi.fn(),
}));

vi.mock("@/features/roles/role-brain/generation-actions", () => ({
  requestRoleBrainGenerationAction: mocks.generate,
}));
vi.mock("@/features/roles/role-brain/diff-actions", () => ({
  applyRoleBrainDiffAction: mocks.applyDiff,
  decideRoleBrainDiffAction: mocks.decideDiff,
  requestRoleBrainDiffAction: mocks.requestDiff,
  retryRoleBrainDiffAction: mocks.retryDiff,
}));
vi.mock("@/features/roles/role-brain/review-actions", () => ({
  approveRoleBrainAction: mocks.approve,
  editRoleBrainAction: mocks.edit,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));

beforeEach(() => {
  vi.clearAllMocks();
});

import {
  RoleBrainLiveCard,
  roleBrainSectionIds,
  type RoleBrainLiveView,
} from "./role-brain-live-card";

const coverage = Object.freeze(
  Object.fromEntries(
    roleBrainSectionIds.map((section) => [
      section,
      section === "must_have" ? "covered" : "not_covered",
    ]),
  ),
) as Record<(typeof roleBrainSectionIds)[number], "covered" | "not_covered">;

const emptyDiff = Object.freeze({
  brainLockVersion: 1,
  currentVersionId: "44444444-4444-4444-8444-444444444444",
  currentVersionTranscriptId: "22222222-2222-4222-8222-222222222222",
  latestChangeSet: null,
  recovery: {
    action: "none" as const,
    attemptNumber: null,
    latestTranscriptId: "22222222-2222-4222-8222-222222222222",
    retryChangeSetId: null,
  },
  roleId: "33333333-3333-4333-8333-333333333333",
});

function renderRecovery(
  recovery: RoleBrainLiveView["diff"]["recovery"],
  latestChangeSet: RoleBrainLiveView["diff"]["latestChangeSet"] = null,
) {
  return renderWithIntl(
    <RoleBrainLiveCard
      diffIdempotencyKey="88888888-8888-4888-8888-888888888888"
      generationIdempotencyKey="11111111-1111-4111-8111-111111111111"
      latestTranscriptId="99999999-9999-4999-8999-999999999999"
      reviewIdempotencyKey="77777777-7777-4777-8777-777777777777"
      roleId="33333333-3333-4333-8333-333333333333"
      roleBrain={{
        currentVersion: {
          coverage,
          createdAt: "2026-09-02T12:00:00.000Z",
          id: "44444444-4444-4444-8444-444444444444",
          items: [],
          source: "ai",
          versionNumber: 1,
        },
        diff: { ...emptyDiff, latestChangeSet, recovery },
        generation: null,
        latestApprovedVersionId: "44444444-4444-4444-8444-444444444444",
        lockVersion: 1,
        seniorityBand: null,
      }}
    />,
  );
}

describe("RoleBrainLiveCard", () => {
  it("renders all nine persisted sections and grounded evidence controls", () => {
    renderWithIntl(
      <RoleBrainLiveCard
        diffIdempotencyKey="88888888-8888-4888-8888-888888888888"
        generationIdempotencyKey="11111111-1111-4111-8111-111111111111"
        latestTranscriptId="22222222-2222-4222-8222-222222222222"
        reviewIdempotencyKey="77777777-7777-4777-8777-777777777777"
        roleId="33333333-3333-4333-8333-333333333333"
        roleBrain={{
          diff: emptyDiff,
          currentVersion: {
            coverage,
            createdAt: "2026-09-02T12:00:00.000Z",
            id: "44444444-4444-4444-8444-444444444444",
            items: [
              {
                createdByMemberId: null,
                displayText: "Distributed systems experience",
                evidence: [
                  {
                    lineId: "55555555-5555-4555-8555-555555555555",
                    lineNumber: 3,
                    speakerLabel: "Hiring manager",
                    text: "They need distributed systems experience.",
                  },
                ],
                id: "66666666-6666-4666-8666-666666666666",
                evidenceExemptionReason: null,
                ordinal: 0,
                originKind: "ai_extracted",
                parentItemId: null,
                section: "must_have",
                stableKey: "must_have:1",
              },
            ],
            source: "ai",
            versionNumber: 1,
          },
          generation: null,
          latestApprovedVersionId: null,
          lockVersion: 1,
          seniorityBand: null,
        }}
      />,
    );
    expect(screen.getAllByRole("heading", { level: 2 })).toHaveLength(9);
    expect(screen.getByText("Target companies")).toBeInTheDocument();
    expect(screen.getByText("Salary band")).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "View transcript source for Distributed systems experience",
      }),
    ).toBeInTheDocument();
    expect(screen.getByText("Draft (v1)")).toBeInTheDocument();
  });

  it("keeps an archived Role's Brain readable with no way to change it", () => {
    const versionId = "44444444-4444-4444-8444-444444444444";
    const weeklyTranscriptId = "99999999-9999-4999-8999-999999999999";
    renderWithIntl(
      <RoleBrainLiveCard
        diffIdempotencyKey="88888888-8888-4888-8888-888888888888"
        generationIdempotencyKey="11111111-1111-4111-8111-111111111111"
        latestTranscriptId={weeklyTranscriptId}
        readOnly
        reviewIdempotencyKey="77777777-7777-4777-8777-777777777777"
        roleId="33333333-3333-4333-8333-333333333333"
        roleBrain={{
          currentVersion: {
            coverage,
            createdAt: "2026-09-02T12:00:00.000Z",
            id: versionId,
            items: [
              {
                createdByMemberId: null,
                displayText: "Distributed systems experience",
                evidence: [],
                evidenceExemptionReason: "Synthetic exemption",
                id: "66666666-6666-4666-8666-666666666666",
                ordinal: 0,
                originKind: "ai_extracted",
                parentItemId: null,
                section: "must_have",
                stableKey: "must_have:1",
              },
            ],
            source: "ai",
            versionNumber: 1,
          },
          diff: {
            brainLockVersion: 1,
            currentVersionId: versionId,
            currentVersionTranscriptId: "22222222-2222-4222-8222-222222222222",
            latestChangeSet: {
              appliedVersionId: null,
              baseVersionId: versionId,
              changeSetId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
              createdAt: "2026-09-03T12:00:00.000Z",
              errorCode: null,
              lockVersion: 3,
              proposals: [
                {
                  beforeDisplayText: "TypeScript",
                  decision: "pending",
                  evidence: [],
                  operation: "change",
                  ordinal: 0,
                  proposalId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
                  proposedDisplayText: "TypeScript and distributed systems",
                  section: "must_have",
                  targetStableKey: "must_have:1",
                },
              ],
              status: "reviewable",
              transcriptId: weeklyTranscriptId,
            },
            recovery: {
              action: "fresh_newer_transcript",
              attemptNumber: null,
              latestTranscriptId: weeklyTranscriptId,
              retryChangeSetId: null,
            },
            roleId: "33333333-3333-4333-8333-333333333333",
          },
          generation: null,
          latestApprovedVersionId: null,
          lockVersion: 1,
          seniorityBand: null,
        }}
      />,
    );

    expect(screen.getByText("Distributed systems experience")).toBeVisible();
    expect(
      screen.getByText("TypeScript and distributed systems"),
    ).toBeVisible();
    for (const name of [
      /^Approve/u,
      /^Edit /u,
      "Accept",
      "Reject",
      "Apply reviewed changes",
      /Compare/u,
      /Retry/u,
    ]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
  });

  it("hides extraction for an archived Role that has a transcript but no Brain", () => {
    renderWithIntl(
      <RoleBrainLiveCard
        diffIdempotencyKey="88888888-8888-4888-8888-888888888888"
        generationIdempotencyKey="11111111-1111-4111-8111-111111111111"
        latestTranscriptId="22222222-2222-4222-8222-222222222222"
        readOnly
        reviewIdempotencyKey="77777777-7777-4777-8777-777777777777"
        roleId="33333333-3333-4333-8333-333333333333"
        roleBrain={{
          currentVersion: null,
          diff: emptyDiff,
          generation: null,
          latestApprovedVersionId: null,
          lockVersion: 0,
          seniorityBand: null,
        }}
      />,
    );

    expect(screen.queryByRole("button")).toBeNull();
  });

  it("offers extraction only when a transcript exists", () => {
    renderWithIntl(
      <RoleBrainLiveCard
        diffIdempotencyKey="88888888-8888-4888-8888-888888888888"
        generationIdempotencyKey="11111111-1111-4111-8111-111111111111"
        latestTranscriptId="22222222-2222-4222-8222-222222222222"
        reviewIdempotencyKey="77777777-7777-4777-8777-777777777777"
        roleId="33333333-3333-4333-8333-333333333333"
        roleBrain={{
          diff: {
            ...emptyDiff,
            brainLockVersion: 0,
            currentVersionId: null,
            currentVersionTranscriptId: null,
          },
          currentVersion: null,
          generation: null,
          latestApprovedVersionId: null,
          lockVersion: 0,
          seniorityBand: null,
        }}
      />,
    );
    const form = screen
      .getByRole("button", { name: "Extract Role Brain" })
      .closest("form");
    expect(form).not.toBeNull();
    expect(
      within(form!).getByDisplayValue("22222222-2222-4222-8222-222222222222"),
    ).toHaveAttribute("name", "transcriptId");
  });

  it("distinguishes an exhausted dead letter from a retryable provider failure", () => {
    renderWithIntl(
      <RoleBrainLiveCard
        diffIdempotencyKey="88888888-8888-4888-8888-888888888888"
        generationIdempotencyKey="11111111-1111-4111-8111-111111111111"
        latestTranscriptId="22222222-2222-4222-8222-222222222222"
        reviewIdempotencyKey="77777777-7777-4777-8777-777777777777"
        roleId="33333333-3333-4333-8333-333333333333"
        roleBrain={{
          diff: {
            ...emptyDiff,
            brainLockVersion: 0,
            currentVersionId: null,
            currentVersionTranscriptId: null,
          },
          currentVersion: null,
          generation: {
            createdAt: "2026-09-02T12:00:00.000Z",
            errorCode: "provider_unavailable",
            jobId: "44444444-4444-4444-8444-444444444444",
            status: "dead_lettered",
            transcriptId: "22222222-2222-4222-8222-222222222222",
          },
          latestApprovedVersionId: null,
          lockVersion: 0,
          seniorityBand: null,
        }}
      />,
    );

    expect(screen.getByText("Extraction needs attention")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Automatic retries were exhausted. No draft was saved; retry when the provider is available.",
      ),
    ).toBeInTheDocument();
  });

  it.each([
    [
      "provider_authentication_failed",
      "The OpenAI credential was rejected. Ask an operator to correct the workflows credential before retrying.",
    ],
    [
      "provider_credits_exhausted",
      "The OpenAI account has no available credits or spend capacity. Add credits or raise the applicable limit before retrying.",
    ],
    [
      "provider_permission_denied",
      "The OpenAI project does not permit this request. Correct its model or project access before retrying.",
    ],
    [
      "provider_unknown_failure",
      "OpenAI did not accept the request. Review the configured model, request, and schema before retrying.",
    ],
  ] as const)("shows the next action for %s", (errorCode, expectedMessage) => {
    renderWithIntl(
      <RoleBrainLiveCard
        diffIdempotencyKey="88888888-8888-4888-8888-888888888888"
        generationIdempotencyKey="11111111-1111-4111-8111-111111111111"
        latestTranscriptId="22222222-2222-4222-8222-222222222222"
        reviewIdempotencyKey="77777777-7777-4777-8777-777777777777"
        roleId="33333333-3333-4333-8333-333333333333"
        roleBrain={{
          diff: {
            ...emptyDiff,
            brainLockVersion: 0,
            currentVersionId: null,
            currentVersionTranscriptId: null,
          },
          currentVersion: null,
          generation: {
            createdAt: "2026-09-02T12:00:00.000Z",
            errorCode,
            jobId: "44444444-4444-4444-8444-444444444444",
            status: "failed",
            transcriptId: "22222222-2222-4222-8222-222222222222",
          },
          latestApprovedVersionId: null,
          lockVersion: 0,
          seniorityBand: null,
        }}
      />,
    );

    expect(screen.getByText(expectedMessage)).toBeInTheDocument();
  });

  it("builds an exact-version edit snapshot and approval request", () => {
    const versionId = "44444444-4444-4444-8444-444444444444";
    renderWithIntl(
      <RoleBrainLiveCard
        diffIdempotencyKey="88888888-8888-4888-8888-888888888888"
        generationIdempotencyKey="11111111-1111-4111-8111-111111111111"
        latestTranscriptId="22222222-2222-4222-8222-222222222222"
        reviewIdempotencyKey="77777777-7777-4777-8777-777777777777"
        roleId="33333333-3333-4333-8333-333333333333"
        roleBrain={{
          diff: { ...emptyDiff, brainLockVersion: 4 },
          currentVersion: {
            coverage,
            createdAt: "2026-09-02T12:00:00.000Z",
            id: versionId,
            items: [
              {
                createdByMemberId: null,
                displayText: "Distributed systems experience",
                evidence: [
                  {
                    lineId: "55555555-5555-4555-8555-555555555555",
                    lineNumber: 3,
                    speakerLabel: "Hiring manager",
                    text: "They need distributed systems experience.",
                  },
                ],
                evidenceExemptionReason: null,
                id: "66666666-6666-4666-8666-666666666666",
                ordinal: 0,
                originKind: "ai_extracted",
                parentItemId: null,
                section: "must_have",
                stableKey: "must_have:1",
              },
            ],
            source: "ai",
            versionNumber: 1,
          },
          generation: null,
          latestApprovedVersionId: null,
          lockVersion: 4,
          seniorityBand: null,
        }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Edit Must-haves" }));
    const editor = screen.getByRole("dialog", { name: "Edit Must-haves" });
    const value = within(editor).getByLabelText("Value 1");
    fireEvent.change(value, {
      target: { value: "Distributed data systems experience" },
    });
    const editForm = within(editor)
      .getByRole("button", { name: "Save" })
      .closest("form");
    expect(editForm).not.toBeNull();
    const submittedSnapshot = JSON.parse(
      editForm!.querySelector<HTMLInputElement>('input[name="snapshot"]')!
        .value,
    ) as readonly {
      coverage: string;
      items: readonly { displayText: string; sourceItemId: string | null }[];
      section: string;
    }[];
    expect(submittedSnapshot).toHaveLength(9);
    expect(submittedSnapshot[0]).toMatchObject({
      coverage: "covered",
      items: [
        {
          displayText: "Distributed data systems experience",
          sourceItemId: "66666666-6666-4666-8666-666666666666",
        },
      ],
      section: "must_have",
    });

    fireEvent.click(within(editor).getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "Approve Role Brain" }));
    const approval = screen.getByRole("dialog", {
      name: "Approve this Role Brain?",
    });
    const approvalForm = within(approval)
      .getByRole("button", {
        name: "Approve Role Brain",
      })
      .closest("form");
    expect(approvalForm).not.toBeNull();
    expect(
      approvalForm!.querySelector<HTMLInputElement>(
        'input[name="expectedCurrentVersionId"]',
      ),
    ).toHaveValue(versionId);
    expect(
      approvalForm!.querySelector<HTMLInputElement>(
        'input[name="expectedLockVersion"]',
      ),
    ).toHaveValue("4");
  });

  it("shows a newer weekly transcript as reviewable proposals without auto-applying", () => {
    const versionId = "44444444-4444-4444-8444-444444444444";
    const weeklyTranscriptId = "99999999-9999-4999-8999-999999999999";
    renderWithIntl(
      <RoleBrainLiveCard
        diffIdempotencyKey="88888888-8888-4888-8888-888888888888"
        generationIdempotencyKey="11111111-1111-4111-8111-111111111111"
        latestTranscriptId={weeklyTranscriptId}
        reviewIdempotencyKey="77777777-7777-4777-8777-777777777777"
        roleId="33333333-3333-4333-8333-333333333333"
        roleBrain={{
          currentVersion: {
            coverage,
            createdAt: "2026-09-02T12:00:00.000Z",
            id: versionId,
            items: [],
            source: "ai",
            versionNumber: 1,
          },
          diff: {
            brainLockVersion: 1,
            currentVersionId: versionId,
            currentVersionTranscriptId: "22222222-2222-4222-8222-222222222222",
            latestChangeSet: {
              appliedVersionId: null,
              baseVersionId: versionId,
              changeSetId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
              createdAt: "2026-09-03T12:00:00.000Z",
              errorCode: null,
              lockVersion: 3,
              proposals: [
                {
                  beforeDisplayText: "TypeScript",
                  decision: "pending",
                  evidence: [
                    {
                      lineId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
                      lineNumber: 4,
                      speakerLabel: "Hiring manager",
                      text: "Distributed systems are now required.",
                    },
                  ],
                  operation: "change",
                  ordinal: 0,
                  proposalId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
                  proposedDisplayText: "TypeScript and distributed systems",
                  section: "must_have",
                  targetStableKey: "must_have:1",
                },
              ],
              status: "reviewable",
              transcriptId: weeklyTranscriptId,
            },
            recovery: {
              action: "none",
              attemptNumber: null,
              latestTranscriptId: weeklyTranscriptId,
              retryChangeSetId: null,
            },
            roleId: "33333333-3333-4333-8333-333333333333",
          },
          generation: null,
          latestApprovedVersionId: versionId,
          lockVersion: 1,
          seniorityBand: null,
        }}
      />,
    );

    expect(
      screen.getByRole("heading", { name: "Weekly transcript changes" }),
    ).toBeInTheDocument();
    expect(screen.getByText("TypeScript")).toHaveClass("line-through");
    expect(
      screen.getByText("TypeScript and distributed systems"),
    ).toBeInTheDocument();
    const acceptForm = screen
      .getByRole("button", { name: "Accept" })
      .closest("form");
    expect(acceptForm).not.toBeNull();
    expect(
      acceptForm!.querySelector<HTMLInputElement>(
        'input[name="expectedLockVersion"]',
      ),
    ).toHaveValue("3");
    expect(
      screen.getByRole("button", { name: "Apply reviewed changes" }),
    ).toBeDisabled();
  });

  it("offers an exact retry while preserving the terminal predecessor", () => {
    const predecessorId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    renderRecovery(
      {
        action: "retry_exact",
        attemptNumber: 1,
        latestTranscriptId: "99999999-9999-4999-8999-999999999999",
        retryChangeSetId: predecessorId,
      },
      {
        appliedVersionId: null,
        baseVersionId: "44444444-4444-4444-8444-444444444444",
        changeSetId: predecessorId,
        createdAt: "2026-09-03T12:00:00.000Z",
        errorCode: "provider_rate_limited",
        lockVersion: 2,
        proposals: [],
        status: "failed",
        transcriptId: "99999999-9999-4999-8999-999999999999",
      },
    );

    const form = screen
      .getByRole("button", { name: "Retry weekly comparison" })
      .closest("form");
    expect(form).not.toBeNull();
    expect(
      form!.querySelector<HTMLInputElement>(
        'input[name="predecessorChangeSetId"]',
      ),
    ).toHaveValue(predecessorId);
    expect(
      screen.getByText(/Attempt 2 will compare the same transcript/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Compare weekly transcript" }),
    ).not.toBeInTheDocument();
  });

  it("offers a fresh comparison from an obsolete base", () => {
    renderRecovery({
      action: "fresh_obsolete_base",
      attemptNumber: null,
      latestTranscriptId: "99999999-9999-4999-8999-999999999999",
      retryChangeSetId: null,
    });

    const form = screen
      .getByRole("button", { name: "Compare weekly transcript" })
      .closest("form");
    expect(form).not.toBeNull();
    expect(
      form!.querySelector<HTMLInputElement>('input[name="transcriptId"]'),
    ).toHaveValue("99999999-9999-4999-8999-999999999999");
    expect(
      screen.getByText(
        /earlier comparison used an obsolete Role Brain version/,
      ),
    ).toBeInTheDocument();
  });

  it("shows exhausted exact retries without another action", () => {
    renderRecovery({
      action: "retry_exhausted",
      attemptNumber: 6,
      latestTranscriptId: "99999999-9999-4999-8999-999999999999",
      retryChangeSetId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    });

    expect(
      screen.getByText("Weekly comparison retries exhausted"),
    ).toBeInTheDocument();
    expect(screen.getByText(/All 6 allowed attempts/)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Retry weekly comparison" }),
    ).not.toBeInTheDocument();
  });
});

describe("RoleBrainLiveCard successful actions", () => {
  const roleId = "33333333-3333-4333-8333-333333333333";
  const versionId = "44444444-4444-4444-8444-444444444444";
  const weeklyTranscriptId = "99999999-9999-4999-8999-999999999999";
  const currentVersion = Object.freeze({
    coverage,
    createdAt: "2026-09-02T12:00:00.000Z",
    id: versionId,
    items: [
      {
        createdByMemberId: null,
        displayText: "Distributed systems experience",
        evidence: [
          {
            lineId: "55555555-5555-4555-8555-555555555555",
            lineNumber: 3,
            speakerLabel: "Hiring manager",
            text: "They need distributed systems experience.",
          },
        ],
        evidenceExemptionReason: null,
        id: "66666666-6666-4666-8666-666666666666",
        ordinal: 0,
        originKind: "ai_extracted" as const,
        parentItemId: null,
        section: "must_have" as const,
        stableKey: "must_have:1",
      },
    ],
    source: "ai" as const,
    versionNumber: 1,
  });

  function reviewableChangeSet(decision: "accepted" | "pending") {
    return {
      appliedVersionId: null,
      baseVersionId: versionId,
      changeSetId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      createdAt: "2026-09-03T12:00:00.000Z",
      errorCode: null,
      lockVersion: 3,
      proposals: [
        {
          beforeDisplayText: "TypeScript",
          decision,
          evidence: [
            {
              lineId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
              lineNumber: 4,
              speakerLabel: "Hiring manager",
              text: "Distributed systems are now required.",
            },
          ],
          operation: "change" as const,
          ordinal: 0,
          proposalId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
          proposedDisplayText: "TypeScript and distributed systems",
          section: "must_have" as const,
          targetStableKey: "must_have:1",
        },
      ],
      status: "reviewable" as const,
      transcriptId: weeklyTranscriptId,
    };
  }

  function renderCard(
    roleBrain: Partial<RoleBrainLiveView>,
    latestTranscriptId: string = weeklyTranscriptId,
  ) {
    return renderWithIntl(
      <RoleBrainLiveCard
        diffIdempotencyKey="88888888-8888-4888-8888-888888888888"
        generationIdempotencyKey="11111111-1111-4111-8111-111111111111"
        latestTranscriptId={latestTranscriptId}
        reviewIdempotencyKey="77777777-7777-4777-8777-777777777777"
        roleId={roleId}
        roleBrain={{
          currentVersion,
          diff: emptyDiff,
          generation: null,
          latestApprovedVersionId: null,
          lockVersion: 1,
          seniorityBand: null,
          ...roleBrain,
        }}
      />,
    );
  }

  async function submit(button: HTMLElement) {
    await act(async () => {
      fireEvent.click(button);
    });
  }

  it("commits a queued extraction from its revalidating response without a second route refresh", async () => {
    mocks.generate.mockResolvedValue({
      jobId: "12121212-1212-4212-8212-121212121212",
      status: "success",
    });
    renderCard({
      currentVersion: null,
      diff: {
        ...emptyDiff,
        brainLockVersion: 0,
        currentVersionId: null,
        currentVersionTranscriptId: null,
      },
      lockVersion: 0,
    });

    await submit(screen.getByRole("button", { name: "Extract Role Brain" }));

    expect(mocks.generate).toHaveBeenCalledOnce();
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Extract Role Brain" }),
      ).toBeEnabled(),
    );
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it("commits a saved section edit from its revalidating response without a second route refresh", async () => {
    mocks.edit.mockResolvedValue({
      status: "success",
      versionId,
      versionNumber: 2,
    });
    renderCard({});

    fireEvent.click(screen.getByRole("button", { name: "Edit Must-haves" }));
    const editor = screen.getByRole("dialog", { name: "Edit Must-haves" });
    fireEvent.change(within(editor).getByLabelText("Value 1"), {
      target: { value: "Distributed data systems experience" },
    });
    await submit(within(editor).getByRole("button", { name: "Save" }));

    expect(mocks.edit).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it("commits an approval from its revalidating response without a second route refresh", async () => {
    mocks.approve.mockResolvedValue({
      status: "success",
      versionId,
      versionNumber: 1,
    });
    renderCard({});

    fireEvent.click(screen.getByRole("button", { name: "Approve Role Brain" }));
    const approval = screen.getByRole("dialog", {
      name: "Approve this Role Brain?",
    });
    await submit(
      within(approval).getByRole("button", { name: "Approve Role Brain" }),
    );

    expect(mocks.approve).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it.each([
    {
      action: mocks.requestDiff,
      button: "Compare weekly transcript",
      diff: {
        ...emptyDiff,
        recovery: {
          action: "fresh_obsolete_base" as const,
          attemptNumber: null,
          latestTranscriptId: weeklyTranscriptId,
          retryChangeSetId: null,
        },
      },
      kind: "weekly comparison request",
      result: { action: "requested", status: "success" },
    },
    {
      action: mocks.retryDiff,
      button: "Retry weekly comparison",
      diff: {
        ...emptyDiff,
        latestChangeSet: {
          ...reviewableChangeSet("pending"),
          errorCode: "provider_rate_limited",
          proposals: [],
          status: "failed" as const,
        },
        recovery: {
          action: "retry_exact" as const,
          attemptNumber: 1,
          latestTranscriptId: weeklyTranscriptId,
          retryChangeSetId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        },
      },
      kind: "weekly comparison retry",
      result: { action: "retried", status: "success" },
    },
    {
      action: mocks.decideDiff,
      button: "Accept",
      diff: { ...emptyDiff, latestChangeSet: reviewableChangeSet("pending") },
      kind: "proposal decision",
      result: { action: "decided", status: "success" },
    },
    {
      action: mocks.applyDiff,
      button: "Apply reviewed changes",
      diff: { ...emptyDiff, latestChangeSet: reviewableChangeSet("accepted") },
      kind: "reviewed change application",
      result: { action: "applied", status: "success" },
    },
  ])(
    "commits a $kind from its revalidating response without a second route refresh",
    async ({ action, button, diff, result }) => {
      action.mockResolvedValue(result);
      renderCard({ diff, latestApprovedVersionId: versionId });

      await submit(screen.getByRole("button", { name: button }));

      expect(action).toHaveBeenCalledOnce();
      await waitFor(() =>
        expect(screen.getByRole("button", { name: button })).toBeEnabled(),
      );
      expect(mocks.refresh).not.toHaveBeenCalled();
    },
  );

  it("keeps refreshing while extraction runs in the background", () => {
    vi.useFakeTimers();
    try {
      renderCard({
        currentVersion: null,
        diff: {
          ...emptyDiff,
          brainLockVersion: 0,
          currentVersionId: null,
          currentVersionTranscriptId: null,
        },
        generation: {
          createdAt: "2026-09-02T12:00:00.000Z",
          errorCode: null,
          jobId: "12121212-1212-4212-8212-121212121212",
          status: "processing",
          transcriptId: weeklyTranscriptId,
        },
        lockVersion: 0,
      });

      act(() => {
        vi.advanceTimersByTime(2_000);
      });
      expect(mocks.refresh).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("RoleBrainLiveCard seniority band", () => {
  const versionId = "44444444-4444-4444-8444-444444444444";
  const band = Object.freeze({
    levelMax: "senior" as const,
    levelMin: "mid" as const,
    yearsMax: 10,
    yearsMin: 3,
  });

  function renderBand(
    seniorityBand: RoleBrainLiveView["seniorityBand"],
    readOnly = false,
  ) {
    return renderWithIntl(
      <RoleBrainLiveCard
        diffIdempotencyKey="88888888-8888-4888-8888-888888888888"
        generationIdempotencyKey="11111111-1111-4111-8111-111111111111"
        latestTranscriptId="22222222-2222-4222-8222-222222222222"
        readOnly={readOnly}
        reviewIdempotencyKey="77777777-7777-4777-8777-777777777777"
        roleId="33333333-3333-4333-8333-333333333333"
        roleBrain={{
          currentVersion: {
            coverage,
            createdAt: "2026-09-02T12:00:00.000Z",
            id: versionId,
            items: [],
            source: "ai",
            versionNumber: 1,
          },
          diff: emptyDiff,
          generation: null,
          latestApprovedVersionId: versionId,
          lockVersion: 4,
          seniorityBand,
        }}
      />,
    );
  }

  function openSeniorityEditor() {
    fireEvent.click(screen.getByRole("button", { name: "Edit Seniority" }));
    return screen.getByRole("dialog", { name: "Edit Seniority" });
  }

  function submittedBand(editor: HTMLElement): unknown {
    const form = within(editor)
      .getByRole("button", { name: "Save" })
      .closest("form");
    return JSON.parse(
      form!.querySelector<HTMLInputElement>('input[name="seniorityBand"]')!
        .value,
    );
  }

  async function chooseLevel(editor: HTMLElement, label: string, name: string) {
    const trigger = within(editor).getByRole("combobox", { name: label });
    await act(async () => {
      trigger.focus();
      fireEvent.keyDown(trigger, { key: "ArrowDown" });
    });
    const item = await screen.findByRole("option", { name });
    await act(async () => {
      item.focus();
      fireEvent.keyDown(item, { key: "Enter" });
    });
  }

  it("says there is no band and what it blocks when the version has none", () => {
    renderBand(null);

    expect(screen.getByTestId("seniority-band-missing")).toHaveTextContent(
      "No seniority band is set. Autonomous sourcing can't be switched on for this Role until its Role Brain has one.",
    );
    expect(screen.queryByTestId("seniority-band")).toBeNull();
  });

  it("shows the level range and the years of experience under the Seniority section", () => {
    renderBand(band);

    const summary = screen.getByRole("group", { name: "Seniority band" });
    expect(within(summary).getByText("Mid to Senior")).toBeVisible();
    expect(within(summary).getByText("3 to 10 years")).toBeVisible();
    expect(screen.queryByTestId("seniority-band-missing")).toBeNull();
  });

  it("names a single level and a single number of years once", () => {
    renderBand({ ...band, levelMax: "mid", yearsMax: 1, yearsMin: 1 });

    const summary = screen.getByRole("group", { name: "Seniority band" });
    expect(within(summary).getByText("Mid")).toBeVisible();
    expect(within(summary).getByText("1 year")).toBeVisible();
  });

  it("never shows the band's years as an age", () => {
    renderBand(band);

    expect(screen.queryByText(/\bage\b/iu)).toBeNull();
  });

  it("posts the version's own band when another section is edited", () => {
    renderBand(band);

    fireEvent.click(screen.getByRole("button", { name: "Edit Must-haves" }));
    const editor = screen.getByRole("dialog", { name: "Edit Must-haves" });

    expect(submittedBand(editor)).toEqual(band);
    expect(
      within(editor).queryByRole("group", { name: "Seniority band" }),
    ).toBeNull();
  });

  it("posts no band when another section is edited on a version without one", () => {
    renderBand(null);

    fireEvent.click(screen.getByRole("button", { name: "Edit Must-haves" }));

    expect(
      submittedBand(screen.getByRole("dialog", { name: "Edit Must-haves" })),
    ).toBeNull();
  });

  it("starts the Seniority editor from the saved band and posts it unchanged", () => {
    renderBand(band);

    const editor = openSeniorityEditor();

    expect(
      within(editor).getByRole("combobox", { name: "Lowest level" }),
    ).toHaveTextContent("Mid");
    expect(
      within(editor).getByRole("combobox", { name: "Highest level" }),
    ).toHaveTextContent("Senior");
    expect(
      within(editor).getByLabelText("Fewest years of experience"),
    ).toHaveValue("3");
    expect(
      within(editor).getByLabelText("Most years of experience"),
    ).toHaveValue("10");
    expect(submittedBand(editor)).toEqual(band);
    expect(within(editor).getByRole("button", { name: "Save" })).toBeEnabled();
  });

  it("builds a band from all four values and posts it", async () => {
    renderBand(null);

    const editor = openSeniorityEditor();
    expect(submittedBand(editor)).toBeNull();

    await chooseLevel(editor, "Lowest level", "Senior");
    await chooseLevel(editor, "Highest level", "Lead");
    fireEvent.change(
      within(editor).getByLabelText("Fewest years of experience"),
      {
        target: { value: "5" },
      },
    );
    fireEvent.change(
      within(editor).getByLabelText("Most years of experience"),
      {
        target: { value: "12" },
      },
    );

    expect(submittedBand(editor)).toEqual({
      levelMax: "lead",
      levelMin: "senior",
      yearsMax: 12,
      yearsMin: 5,
    });
    expect(within(editor).getByRole("button", { name: "Save" })).toBeEnabled();
  });

  it("blocks saving a band that is only partly set and says what is missing", () => {
    renderBand(null);

    const editor = openSeniorityEditor();
    fireEvent.change(
      within(editor).getByLabelText("Fewest years of experience"),
      {
        target: { value: "5" },
      },
    );

    expect(within(editor).getByRole("alert")).toHaveTextContent(
      "Set all four values, or clear the band to leave it unset.",
    );
    expect(within(editor).getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("blocks saving years that run backwards or leave the range", () => {
    renderBand(band);

    const editor = openSeniorityEditor();
    const fewest = within(editor).getByLabelText("Fewest years of experience");
    const most = within(editor).getByLabelText("Most years of experience");

    fireEvent.change(fewest, { target: { value: "11" } });
    expect(within(editor).getByRole("alert")).toHaveTextContent(
      "The fewest years can't be more than the most years.",
    );
    expect(fewest).toHaveAttribute("aria-invalid", "true");
    expect(within(editor).getByRole("button", { name: "Save" })).toBeDisabled();

    fireEvent.change(fewest, { target: { value: "3" } });
    fireEvent.change(most, { target: { value: "51" } });
    expect(within(editor).getByRole("alert")).toHaveTextContent(
      "Enter whole years from 0 to 50.",
    );
    expect(within(editor).getByRole("button", { name: "Save" })).toBeDisabled();

    fireEvent.change(most, { target: { value: "2.5" } });
    expect(within(editor).getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("blocks saving levels that run backwards", async () => {
    renderBand(band);

    const editor = openSeniorityEditor();
    await chooseLevel(editor, "Highest level", "Junior");

    expect(within(editor).getByRole("alert")).toHaveTextContent(
      "The lowest level can't be above the highest level.",
    );
    expect(within(editor).getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("clears the band so the version saves with none", () => {
    renderBand(band);

    const editor = openSeniorityEditor();
    fireEvent.click(
      within(editor).getByRole("button", { name: "Clear the band" }),
    );

    expect(submittedBand(editor)).toBeNull();
    expect(within(editor).getByRole("button", { name: "Save" })).toBeEnabled();
    expect(
      within(editor).queryByRole("button", { name: "Clear the band" }),
    ).toBeNull();
  });

  it("does not say a read-only card needs a band it has no switch for", () => {
    renderBand(null, true);

    expect(screen.queryByTestId("seniority-band-missing")).toBeNull();
  });

  it("offers no way to change the band on a read-only card", () => {
    renderBand(band, true);

    expect(screen.getByRole("group", { name: "Seniority band" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Edit Seniority" })).toBeNull();
  });
});
