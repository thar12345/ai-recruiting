import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

vi.mock("@/features/roles/role-brain/generation-actions", () => ({
  requestRoleBrainGenerationAction: vi.fn(),
}));
vi.mock("@/features/roles/role-brain/diff-actions", () => ({
  applyRoleBrainDiffAction: vi.fn(),
  decideRoleBrainDiffAction: vi.fn(),
  requestRoleBrainDiffAction: vi.fn(),
  retryRoleBrainDiffAction: vi.fn(),
}));
vi.mock("@/features/roles/role-brain/review-actions", () => ({
  approveRoleBrainAction: vi.fn(),
  editRoleBrainAction: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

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
