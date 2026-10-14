import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import {
  CalibrationCardSkeleton,
  CandidateProfileSkeleton,
  SourcingResultsSkeleton,
  SourcingSkeleton,
} from "./sourcing-skeleton";

const calibration = englishMessages.Product.Role.sourcing.calibration;

describe("CalibrationCardSkeleton", () => {
  it("draws the card's own heading and description with a busy body", () => {
    renderWithIntl(<CalibrationCardSkeleton />);

    const section = screen.getByRole("region", { name: calibration.title });
    expect(section).toHaveAttribute("aria-busy", "true");
    expect(
      within(section).getByRole("heading", {
        level: 2,
        name: calibration.title,
      }),
    ).toBeVisible();
    expect(within(section).getByText(calibration.description)).toBeVisible();
  });

  it("holds the height of the card's shortest state and stills for reduced motion", () => {
    const { container } = renderWithIntl(<CalibrationCardSkeleton />);

    const body = container.querySelector('[data-slot="skeleton"]');
    expect(body).toHaveAttribute("aria-hidden", "true");
    expect(body).toHaveClass("min-h-36", "motion-reduce:animate-none");
  });
});

describe("the Sourcing tab's other skeletons", () => {
  it("keeps the step pills and the results skeleton on Review", () => {
    renderWithIntl(<SourcingSkeleton step="review" />);

    expect(
      screen.getByRole("region", {
        name: englishMessages.Product.Role.sourcing.results.title,
      }),
    ).toHaveAttribute("aria-busy", "true");
  });

  it("labels the results skeleton for assistive technology", () => {
    renderWithIntl(<SourcingResultsSkeleton />);

    expect(
      screen.getByRole("region", {
        name: englishMessages.Product.Role.sourcing.results.title,
      }),
    ).toHaveAttribute("aria-busy", "true");
  });
});

describe("CandidateProfileSkeleton", () => {
  it("announces the load and holds a fixed height that stills for reduced motion", () => {
    const { container } = renderWithIntl(<CandidateProfileSkeleton />);

    const status = screen.getByRole("status");
    expect(status).toHaveAttribute("aria-busy", "true");
    expect(status).toHaveTextContent(
      englishMessages.Product.Role.sourcing.candidateCard.profileLoading,
    );
    const block = container.querySelector('[data-slot="skeleton"]');
    expect(block).toHaveAttribute("aria-hidden", "true");
    expect(block).toHaveClass("h-48", "motion-reduce:animate-none");
  });
});
