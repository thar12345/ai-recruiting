import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import {
  CalibrationCardSkeleton,
  CandidateProfileSkeleton,
  LinkedInImportCardSkeleton,
  SourcingSkeleton,
} from "./sourcing-skeleton";

const calibration = englishMessages.Product.Role.sourcing.calibration;
const imports = englishMessages.Product.Role.sourcing.linkedinImport.card;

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

describe("LinkedInImportCardSkeleton", () => {
  it("draws the card's own heading and description with a busy body that stills for reduced motion", () => {
    const { container } = renderWithIntl(<LinkedInImportCardSkeleton />);

    const section = screen.getByRole("region", { name: imports.title });
    expect(section).toHaveAttribute("aria-busy", "true");
    expect(
      within(section).getByRole("heading", { level: 2, name: imports.title }),
    ).toBeVisible();
    expect(within(section).getByText(imports.description)).toBeVisible();
    expect(container.querySelector('[data-slot="skeleton"]')).toHaveClass(
      "motion-reduce:animate-none",
    );
  });
});

describe("SourcingSkeleton", () => {
  it("is a busy region named for the chat", () => {
    renderWithIntl(<SourcingSkeleton />);

    expect(
      screen.getByRole("region", {
        name: englishMessages.Product.Role.sourcing.chat.title,
      }),
    ).toHaveAttribute("aria-busy", "true");
  });

  it("draws a list of three chats, two transcript bubbles and a composer, all still for reduced motion", () => {
    const { container } = renderWithIntl(<SourcingSkeleton />);

    const blocks = [
      ...container.querySelectorAll<HTMLElement>('[data-slot="skeleton"]'),
    ];
    // New persona, three chats, two bubbles and the composer.
    expect(blocks).toHaveLength(7);
    for (const block of blocks) {
      expect(block).toHaveClass("motion-reduce:animate-none");
      expect(block.closest('[aria-hidden="true"]')).not.toBeNull();
    }
  });

  it("holds no step pills or results: the Review step is gone", () => {
    renderWithIntl(<SourcingSkeleton />);

    expect(screen.queryByRole("navigation")).toBeNull();
    expect(screen.getAllByRole("region")).toHaveLength(1);
  });
});

describe("CandidateProfileSkeleton", () => {
  it("holds a fixed height that stills for reduced motion, and leaves the announcing to the pane", () => {
    const { container } = renderWithIntl(<CandidateProfileSkeleton />);

    expect(screen.queryByRole("status")).toBeNull();
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    const block = container.querySelector('[data-slot="skeleton"]');
    expect(block).toHaveAttribute("aria-hidden", "true");
    expect(block).toHaveClass("h-48", "motion-reduce:animate-none");
  });
});
