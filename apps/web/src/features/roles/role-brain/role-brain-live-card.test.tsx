import { screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

vi.mock("@/features/roles/role-brain/generation-actions", () => ({
  requestRoleBrainGenerationAction: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

import { RoleBrainLiveCard, roleBrainSectionIds } from "./role-brain-live-card";

const coverage = Object.freeze(
  Object.fromEntries(
    roleBrainSectionIds.map((section) => [
      section,
      section === "must_have" ? "covered" : "not_covered",
    ]),
  ),
) as Record<(typeof roleBrainSectionIds)[number], "covered" | "not_covered">;

describe("RoleBrainLiveCard", () => {
  it("renders all nine persisted sections and grounded evidence controls", () => {
    renderWithIntl(
      <RoleBrainLiveCard
        generationIdempotencyKey="11111111-1111-4111-8111-111111111111"
        latestTranscriptId="22222222-2222-4222-8222-222222222222"
        roleId="33333333-3333-4333-8333-333333333333"
        roleBrain={{
          currentVersion: {
            coverage,
            createdAt: "2026-09-02T12:00:00.000Z",
            id: "44444444-4444-4444-8444-444444444444",
            items: [
              {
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
                ordinal: 0,
                originKind: "ai_extracted",
                section: "must_have",
                stableKey: "must_have:1",
              },
            ],
            source: "ai",
            versionNumber: 1,
          },
          generation: null,
          latestApprovedVersionId: null,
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
        generationIdempotencyKey="11111111-1111-4111-8111-111111111111"
        latestTranscriptId="22222222-2222-4222-8222-222222222222"
        roleId="33333333-3333-4333-8333-333333333333"
        roleBrain={{
          currentVersion: null,
          generation: null,
          latestApprovedVersionId: null,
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
        generationIdempotencyKey="11111111-1111-4111-8111-111111111111"
        latestTranscriptId="22222222-2222-4222-8222-222222222222"
        roleId="33333333-3333-4333-8333-333333333333"
        roleBrain={{
          currentVersion: null,
          generation: {
            createdAt: "2026-09-02T12:00:00.000Z",
            errorCode: "provider_unavailable",
            jobId: "44444444-4444-4444-8444-444444444444",
            status: "dead_lettered",
            transcriptId: "22222222-2222-4222-8222-222222222222",
          },
          latestApprovedVersionId: null,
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
});
