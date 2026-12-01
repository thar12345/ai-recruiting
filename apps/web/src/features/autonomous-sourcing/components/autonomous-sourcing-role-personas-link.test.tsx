import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import { AutonomousSourcingRolePersonasLink } from "./autonomous-sourcing-role-personas-link";

const copy = englishMessages.Product.AutonomousSourcing.rolePersonas;
const roleId = "00000000-0000-4000-8000-000000000201";

describe("AutonomousSourcingRolePersonasLink", () => {
  it("says in one line that the Role runs on the new sourcing and links to it for that Role", () => {
    const { container } = renderWithIntl(
      <AutonomousSourcingRolePersonasLink
        roleId={roleId}
        roleTitle="Staff Engineer"
      />,
    );

    expect(container.children).toHaveLength(1);
    expect(container.firstElementChild?.tagName).toBe("P");
    expect(container.firstElementChild).toHaveTextContent(
      "This Role runs on the new sourcing. Open Staff Engineer in the new sourcing",
    );
    expect(copy.line).toBe("This Role runs on the new sourcing.");
    const link = screen.getByRole("link", {
      name: "Open Staff Engineer in the new sourcing",
    });
    expect(link).toHaveAttribute("href", `/v2/sourcing?role=${roleId}`);
  });

  it("is reachable by keyboard and names the Role it links to, so a list of them is told apart", () => {
    renderWithIntl(
      <>
        <AutonomousSourcingRolePersonasLink
          roleId={roleId}
          roleTitle="Staff Engineer"
        />
        <AutonomousSourcingRolePersonasLink
          roleId="00000000-0000-4000-8000-000000000202"
          roleTitle="Designer"
        />
      </>,
    );

    const links = screen.getAllByRole("link");
    expect(links.map((link) => link.textContent)).toEqual([
      "Open Staff Engineer in the new sourcing",
      "Open Designer in the new sourcing",
    ]);
    for (const link of links) expect(link).not.toHaveAttribute("tabindex");
  });
});
