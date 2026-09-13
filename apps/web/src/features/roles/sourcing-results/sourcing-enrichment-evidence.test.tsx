import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import {
  SourcingEnrichedEvidence,
  SourcingEnrichmentStatus,
} from "./sourcing-enrichment-evidence";
import type { SourcingEnrichmentView } from "./sourcing-results-state";

const fact = (fieldId: string, value: string | null) => ({
  availability: value === null ? ("absent" as const) : ("present" as const),
  fieldId,
  value,
});

function enrichment(
  overrides: Partial<SourcingEnrichmentView> = {},
): SourcingEnrichmentView {
  return {
    devPlatformState: "loaded",
    enrichedProfile: {
      collections: {
        currentEmploymentTruncated: false,
        educationTruncated: false,
        pastEmploymentTruncated: false,
      },
      currentEmployment: [],
      devPlatform: {
        availability: "present",
        lastPushedOn: "2026-08-30",
        maximumRepositoryStars: 40,
        primaryLanguages: ["TypeScript", "Go"],
        repositoryCount: 12,
        totalStars: 55,
      },
      education: [],
      pastEmployment: [],
      photoState: "unavailable",
      profileSummary: fact(
        "basic_profile.summary",
        "Builds reliable developer platforms.",
      ),
      skills: {
        availability: "present",
        fieldId: "basic_profile.skills",
        values: ["TypeScript", "Kubernetes"],
      },
    },
    generation: 1,
    request: null,
    requestReason: "already_enriched",
    source: "automatic",
    stage2FailureSubCode: null,
    stage2Status: "succeeded",
    state: "loaded",
    ...overrides,
  };
}

describe("Sourcing enrichment evidence", () => {
  it("shows enriched summary, skills and identity-free GitHub totals", () => {
    renderWithIntl(
      <SourcingEnrichedEvidence
        enrichment={enrichment()}
        headingLevel={3}
        idPrefix="result"
      />,
    );
    expect(
      screen.getByRole("heading", { level: 3, name: "Enriched evidence" }),
    ).toBeVisible();
    expect(
      screen.getByText("Builds reliable developer platforms."),
    ).toBeVisible();
    expect(screen.getByText("Kubernetes")).toBeVisible();
    expect(screen.getByText("12 repositories · 55 stars")).toBeVisible();
    expect(screen.getByText("Languages: TypeScript and Go")).toBeVisible();
    expect(screen.getByText(/^Last push /u)).toBeVisible();
  });

  it("labels absent and unrequested GitHub evidence without counting it against the candidate", () => {
    const loaded = enrichment();
    const profile = loaded.enrichedProfile!;
    const { rerender } = renderWithIntl(
      <SourcingEnrichedEvidence
        enrichment={{
          ...loaded,
          enrichedProfile: {
            ...profile,
            devPlatform: {
              availability: "absent",
              lastPushedOn: null,
              maximumRepositoryStars: null,
              primaryLanguages: [],
              repositoryCount: null,
              totalStars: null,
            },
          },
        }}
        headingLevel={4}
        idPrefix="absent"
      />,
    );
    expect(
      screen.getByText(
        "No GitHub evidence was found. It does not count against this candidate.",
      ),
    ).toBeVisible();
    rerender(
      <SourcingEnrichedEvidence
        enrichment={{
          ...loaded,
          enrichedProfile: { ...profile, devPlatform: null },
        }}
        headingLevel={4}
        idPrefix="unrequested"
      />,
    );
    expect(
      screen.getByText("GitHub evidence was not requested for this profile."),
    ).toBeVisible();
  });

  it("renders nothing without a loaded enriched profile", () => {
    const { container } = renderWithIntl(
      <SourcingEnrichedEvidence
        enrichment={enrichment({ enrichedProfile: null, state: "pending" })}
        headingLevel={4}
        idPrefix="pending"
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("names requested state, source, attempt and rescoring in words", () => {
    renderWithIntl(
      <SourcingEnrichmentStatus
        enrichment={enrichment({
          enrichedProfile: null,
          generation: 2,
          source: "manual",
          stage2FailureSubCode: null,
          stage2Status: "not_registered",
          state: "calling",
        })}
      />,
    );
    expect(screen.getByText("Enriching now")).toBeVisible();
    expect(screen.getByText("Requested by a Member")).toBeVisible();
    expect(screen.getByText("Attempt 2")).toBeVisible();
    expect(screen.getByText("Rescoring not started")).toBeVisible();
  });

  it.each([
    [
      "sourcing_scoring_evidence_claim_invalid",
      "The model cited evidence this profile does not support, so the rescore was refused.",
    ],
    [
      "sourcing_scoring_output_schema_invalid",
      "The model's answer was not a readable assessment, so the rescore was refused.",
    ],
    [
      "provider_http_server_error",
      "OpenAI was unavailable, so the rescore did not finish.",
    ],
    [
      "database_validation_refused",
      "The stored assessment failed the database check, so the rescore was refused.",
    ],
  ] as const)(
    "explains a failed rescore with the %s cause in words",
    (stage2FailureSubCode, sentence) => {
      const { container } = renderWithIntl(
        <SourcingEnrichmentStatus
          enrichment={enrichment({
            stage2FailureSubCode,
            stage2Status: "failed",
          })}
        />,
      );
      expect(
        screen.getByText("Rescoring failed; the Search score stands"),
      ).toBeVisible();
      expect(screen.getByText(sentence)).toBeVisible();
      expect(
        container.querySelector(
          `[data-stage2-failure-sub-code="${stage2FailureSubCode}"]`,
        ),
      ).not.toBeNull();
    },
  );

  it("adds no cause sentence to a failed rescore that recorded none", () => {
    const { container } = renderWithIntl(
      <SourcingEnrichmentStatus
        enrichment={enrichment({
          stage2FailureSubCode: null,
          stage2Status: "failed",
        })}
      />,
    );
    expect(
      screen.getByText("Rescoring failed; the Search score stands"),
    ).toBeVisible();
    expect(
      container.querySelector("[data-stage2-failure-sub-code]"),
    ).toBeNull();
  });

  it("explains why an unrequested result cannot be enriched and hides ordinary rows", () => {
    const { container, rerender } = renderWithIntl(
      <SourcingEnrichmentStatus
        enrichment={enrichment({
          devPlatformState: null,
          enrichedProfile: null,
          generation: null,
          requestReason: "run_active",
          source: null,
          stage2FailureSubCode: null,
          stage2Status: "not_registered",
          state: "not_requested",
        })}
      />,
    );
    expect(
      screen.getByText(
        "Enrichment waits until this Run's current work finishes.",
      ),
    ).toBeVisible();
    rerender(
      <SourcingEnrichmentStatus
        enrichment={enrichment({
          devPlatformState: null,
          enrichedProfile: null,
          generation: null,
          request: {
            generation: 1,
            priceMilliCredits: 1_000,
            scoringReservationMilliUsd: 176,
          },
          requestReason: "available",
          source: null,
          stage2FailureSubCode: null,
          stage2Status: "not_registered",
          state: "not_requested",
        })}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
