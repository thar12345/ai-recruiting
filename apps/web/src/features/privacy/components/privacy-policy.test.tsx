import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import { PrivacyPolicy } from "./privacy-policy";

const privacy = englishMessages.Product.Privacy;

describe("PrivacyPolicy", () => {
  it("names every section as a heading under one page title", () => {
    renderWithIntl(<PrivacyPolicy />);

    expect(
      screen.getByRole("heading", { level: 1, name: privacy.title }),
    ).toBeVisible();
    expect(
      screen
        .getAllByRole("heading", { level: 2 })
        .map((heading) => heading.textContent),
    ).toEqual([
      privacy.collect.title,
      privacy.use.title,
      privacy.share.title,
      privacy.retention.title,
      privacy.choices.title,
      privacy.google.title,
      privacy.changes.title,
    ]);
    expect(screen.getByRole("link", { name: privacy.home })).toHaveAttribute(
      "href",
      "/",
    );
  });

  it("states Google's Limited Use commitment with links to the policy", () => {
    renderWithIntl(<PrivacyPolicy />);

    const statement = screen.getByText((_, element) =>
      element?.tagName === "P"
        ? element.textContent?.startsWith(
            "Provena's use and transfer to any other app of information received from Google APIs will adhere to the Google API Services User Data Policy, including the Limited Use requirements.",
          ) === true
        : false,
    );
    expect(statement).toBeVisible();
    expect(
      screen.getByRole("link", {
        name: "Google API Services User Data Policy",
      }),
    ).toHaveAttribute(
      "href",
      "https://developers.google.com/terms/api-services-user-data-policy",
    );
    expect(
      screen.getByRole("link", { name: "Limited Use requirements" }),
    ).toHaveAttribute(
      "href",
      "https://developers.google.com/terms/api-services-user-data-policy#additional_requirements_for_specific_api_scopes",
    );
    expect(
      screen.getByRole("link", {
        name: "myaccount.google.com/connections",
      }),
    ).toHaveAttribute("href", "https://myaccount.google.com/connections");
  });

  it("links the privacy contact wherever a reader is told to write", () => {
    renderWithIntl(<PrivacyPolicy />);

    expect(privacy.contactAddress).toMatch(/^[^\s@[\]]+@[^\s@[\]]+\.[a-z]+$/u);
    const links = screen.getAllByRole("link", { name: privacy.contactAddress });
    expect(links).toHaveLength(2);
    for (const link of links) {
      expect(link).toHaveAttribute("href", `mailto:${privacy.contactAddress}`);
    }
  });
});
