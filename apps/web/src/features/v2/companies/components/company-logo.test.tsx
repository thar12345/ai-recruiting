import { fireEvent } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import { CompanyLogo } from "./company-logo";

describe("CompanyLogo", () => {
  it("draws the initial when the company has no logo", () => {
    const { container } = renderWithIntl(
      <CompanyLogo logoSrc={null} name="northwind" tone="active" />,
    );

    expect(container).toHaveTextContent("N");
    expect(container.querySelector("img")).toBeNull();
  });

  it("draws the logo, with no text of its own, when there is one", () => {
    const { container } = renderWithIntl(
      <CompanyLogo
        logoSrc="/brand/provena-logo-black.svg"
        name="Northwind"
        tone="active"
      />,
    );

    const image = container.querySelector("img");
    expect(image).toHaveAttribute("src", "/brand/provena-logo-black.svg");
    expect(image).toHaveAttribute("alt", "");
    expect(container).not.toHaveTextContent("N");
  });

  it("falls back to the initial when the logo fails to load", () => {
    const { container } = renderWithIntl(
      <CompanyLogo logoSrc="/missing.svg" name="Northwind" tone="settingUp" />,
    );

    const image = container.querySelector("img");
    expect(image).not.toBeNull();
    if (image !== null) fireEvent.error(image);

    expect(container.querySelector("img")).toBeNull();
    expect(container).toHaveTextContent("N");
  });
});
