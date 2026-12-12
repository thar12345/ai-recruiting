import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ pathname: "" }));
vi.mock("next/navigation", () => ({ usePathname: () => mocks.pathname }));

import englishMessages from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import { AutonomousSourcingRoleNav } from "./autonomous-sourcing-role-nav";

const copy = englishMessages.Product.AutonomousSourcing.role.nav;
const roleId = "00000000-0000-4000-8000-000000000201";

describe("AutonomousSourcingRoleNav", () => {
  beforeEach(() => {
    mocks.pathname = `/beta/autonomous-sourcing/${roleId}/companies`;
  });

  it("lists Review first, then Companies, Searches, Learnings, Activity and Metrics", () => {
    renderWithIntl(<AutonomousSourcingRoleNav roleId={roleId} />);

    expect(
      screen
        .getAllByRole("link")
        .map((link) => [link.textContent, link.getAttribute("href")]),
    ).toEqual([
      [copy.review, `/beta/autonomous-sourcing/${roleId}/review`],
      [copy.companies, `/beta/autonomous-sourcing/${roleId}/companies`],
      [copy.searches, `/beta/autonomous-sourcing/${roleId}/searches`],
      [copy.learnings, `/beta/autonomous-sourcing/${roleId}/learnings`],
      [copy.activity, `/beta/autonomous-sourcing/${roleId}/activity`],
      [copy.metrics, `/beta/autonomous-sourcing/${roleId}/metrics`],
    ]);
  });

  it("leaves Searches out of the tabs of a Role in Role personas and keeps every other page", () => {
    renderWithIntl(
      <AutonomousSourcingRoleNav roleId={roleId} withoutSearches />,
    );

    expect(
      screen
        .getAllByRole("link")
        .map((link) => [link.textContent, link.getAttribute("href")]),
    ).toEqual([
      [copy.review, `/beta/autonomous-sourcing/${roleId}/review`],
      [copy.companies, `/beta/autonomous-sourcing/${roleId}/companies`],
      [copy.learnings, `/beta/autonomous-sourcing/${roleId}/learnings`],
      [copy.activity, `/beta/autonomous-sourcing/${roleId}/activity`],
      [copy.metrics, `/beta/autonomous-sourcing/${roleId}/metrics`],
    ]);
    expect(screen.queryByRole("link", { name: copy.searches })).toBeNull();
  });

  it("marks Review current on its own page", () => {
    mocks.pathname = `/beta/autonomous-sourcing/${roleId}/review`;
    renderWithIntl(<AutonomousSourcingRoleNav roleId={roleId} />);

    expect(screen.getByRole("link", { name: copy.review })).toHaveAttribute(
      "aria-current",
      "page",
    );
    for (const name of [
      copy.companies,
      copy.searches,
      copy.learnings,
      copy.activity,
      copy.metrics,
    ]) {
      expect(screen.getByRole("link", { name })).not.toHaveAttribute(
        "aria-current",
      );
    }
  });

  it("links the Companies and Searches pages and marks the current one", () => {
    renderWithIntl(<AutonomousSourcingRoleNav roleId={roleId} />);

    const nav = screen.getByRole("navigation", { name: copy.label });
    const companies = screen.getByRole("link", { name: copy.companies });
    const searches = screen.getByRole("link", { name: copy.searches });
    expect(nav).toContainElement(companies);
    expect(nav).toContainElement(searches);
    expect(companies).toHaveAttribute(
      "href",
      `/beta/autonomous-sourcing/${roleId}/companies`,
    );
    expect(searches).toHaveAttribute(
      "href",
      `/beta/autonomous-sourcing/${roleId}/searches`,
    );
    expect(companies).toHaveAttribute("aria-current", "page");
    expect(searches).not.toHaveAttribute("aria-current");
  });

  it("marks Searches current on its own page", () => {
    mocks.pathname = `/beta/autonomous-sourcing/${roleId}/searches`;
    renderWithIntl(<AutonomousSourcingRoleNav roleId={roleId} />);

    expect(screen.getByRole("link", { name: copy.searches })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(
      screen.getByRole("link", { name: copy.companies }),
    ).not.toHaveAttribute("aria-current");
  });

  it("marks Learnings current on its own page", () => {
    mocks.pathname = `/beta/autonomous-sourcing/${roleId}/learnings`;
    renderWithIntl(<AutonomousSourcingRoleNav roleId={roleId} />);

    const learnings = screen.getByRole("link", { name: copy.learnings });
    expect(learnings).toHaveAttribute("aria-current", "page");
    expect(learnings).toHaveAttribute(
      "href",
      `/beta/autonomous-sourcing/${roleId}/learnings`,
    );
    for (const name of [copy.review, copy.companies, copy.searches]) {
      expect(screen.getByRole("link", { name })).not.toHaveAttribute(
        "aria-current",
      );
    }
  });

  it("marks Activity current on its own page", () => {
    mocks.pathname = `/beta/autonomous-sourcing/${roleId}/activity`;
    renderWithIntl(<AutonomousSourcingRoleNav roleId={roleId} />);

    const activity = screen.getByRole("link", { name: copy.activity });
    expect(activity).toHaveAttribute("aria-current", "page");
    expect(activity).toHaveAttribute(
      "href",
      `/beta/autonomous-sourcing/${roleId}/activity`,
    );
    for (const name of [
      copy.review,
      copy.companies,
      copy.searches,
      copy.learnings,
      copy.metrics,
    ]) {
      expect(screen.getByRole("link", { name })).not.toHaveAttribute(
        "aria-current",
      );
    }
  });

  it("marks Metrics current on its own page", () => {
    mocks.pathname = `/beta/autonomous-sourcing/${roleId}/metrics`;
    renderWithIntl(<AutonomousSourcingRoleNav roleId={roleId} />);

    const metrics = screen.getByRole("link", { name: copy.metrics });
    expect(metrics).toHaveAttribute("aria-current", "page");
    expect(metrics).toHaveAttribute(
      "href",
      `/beta/autonomous-sourcing/${roleId}/metrics`,
    );
    for (const name of [
      copy.review,
      copy.companies,
      copy.searches,
      copy.learnings,
      copy.activity,
    ]) {
      expect(screen.getByRole("link", { name })).not.toHaveAttribute(
        "aria-current",
      );
    }
  });

  it("does not mark a link current on another page", () => {
    mocks.pathname = `/beta/autonomous-sourcing/${roleId}`;
    renderWithIntl(<AutonomousSourcingRoleNav roleId={roleId} />);

    for (const name of [
      copy.review,
      copy.companies,
      copy.searches,
      copy.learnings,
      copy.activity,
      copy.metrics,
    ]) {
      expect(screen.getByRole("link", { name })).not.toHaveAttribute(
        "aria-current",
      );
    }
  });
});
