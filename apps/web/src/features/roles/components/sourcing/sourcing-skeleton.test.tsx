import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import {
  CalibrationRowSkeleton,
  CandidateProfileSkeleton,
  SourcingSkeleton,
} from "./sourcing-skeleton";

describe("CalibrationRowSkeleton", () => {
  it("is a busy placeholder of the closed row's height that says nothing and stills for reduced motion", () => {
    const { container } = renderWithIntl(<CalibrationRowSkeleton />);

    const placeholder = container.querySelector(
      '[data-slot="calibration-row-skeleton"]',
    );
    expect(placeholder).toHaveAttribute("aria-busy", "true");
    expect(placeholder).toHaveTextContent("");
    const body = container.querySelector('[data-slot="skeleton"]');
    expect(body).toHaveAttribute("aria-hidden", "true");
    expect(body).toHaveClass("h-11", "lg:h-8", "motion-reduce:animate-none");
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
