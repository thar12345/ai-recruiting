import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import englishMessages from "../../../../messages/en.json";

import { RoleStatusBadge } from "./role-status-badge";

const labels = englishMessages.Product.Chat.roleStatus;

describe("RoleStatusBadge", () => {
  it.each(Object.entries(labels))("says %s as a word", (status, label) => {
    renderWithIntl(<RoleStatusBadge status={status as keyof typeof labels} />);

    expect(screen.getByText(label)).toBeVisible();
  });
});
