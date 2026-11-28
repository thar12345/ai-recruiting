import { fireEvent, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import { sampleRoles } from "../sample-data/shared";
import { filterByFocus, V2FocusChips, type V2Focus } from "./v2-focus-chips";

const copy = englishMessages.V2.Kit.focusChips;

function Harness({ initial }: { initial?: V2Focus }) {
  const [focus, setFocus] = useState<V2Focus>(
    initial ?? { companyId: null, roleId: null },
  );

  return <V2FocusChips value={focus} onValueChange={setFocus} />;
}

function pressed(name: string) {
  return screen.getByRole("button", { name }).getAttribute("aria-pressed");
}

describe("V2FocusChips", () => {
  it("starts on All companies and All roles", () => {
    renderWithIntl(<Harness />);

    expect(pressed(copy.allCompanies)).toBe("true");
    expect(pressed(copy.allRoles)).toBe("true");
    expect(
      screen.getByRole("button", { name: "Senior Account Executive" }),
    ).toBeVisible();
  });

  it("shows only the chosen company's roles", () => {
    renderWithIntl(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "String" }));

    expect(pressed("String")).toBe("true");
    expect(
      screen.getByRole("button", { name: "Founding Engineer" }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Product Engineer" }),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "Head of Design" })).toBeNull();
  });

  it("says a company with no roles has none yet", () => {
    renderWithIntl(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Harbor" }));

    expect(screen.getByText(copy.noRoles)).toBeVisible();
    expect(screen.queryByRole("button", { name: copy.allRoles })).toBeNull();
  });

  it("resets the role when the company changes", () => {
    renderWithIntl(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "String" }));
    fireEvent.click(screen.getByRole("button", { name: "Product Engineer" }));
    expect(pressed("Product Engineer")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "Northwind" }));

    expect(pressed(copy.allRoles)).toBe("true");
    expect(pressed("Senior Account Executive")).toBe("false");
  });

  it("returns to every company from All companies", () => {
    renderWithIntl(<Harness initial={{ companyId: "lumen", roleId: "hod" }} />);

    fireEvent.click(screen.getByRole("button", { name: copy.allCompanies }));

    expect(pressed(copy.allCompanies)).toBe("true");
    expect(pressed(copy.allRoles)).toBe("true");
  });
});

describe("filterByFocus", () => {
  const items = sampleRoles.map((role) => ({
    companyId: role.companyId,
    roleId: role.id,
  }));

  it("keeps everything with no focus", () => {
    expect(
      filterByFocus(items, { companyId: null, roleId: null }),
    ).toHaveLength(4);
  });

  it("keeps a company's items, then one role's", () => {
    expect(
      filterByFocus(items, { companyId: "string", roleId: null }).map(
        (item) => item.roleId,
      ),
    ).toEqual(["fe", "pe"]);
    expect(filterByFocus(items, { companyId: "string", roleId: "pe" })).toEqual(
      [{ companyId: "string", roleId: "pe" }],
    );
  });

  it("keeps nothing for a company with no items", () => {
    expect(filterByFocus(items, { companyId: "harbor", roleId: null })).toEqual(
      [],
    );
  });
});
