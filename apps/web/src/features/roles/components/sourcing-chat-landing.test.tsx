import { screen, within } from "@testing-library/react";
import type { Route } from "next";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => import("@/test/next-link-stub"));

import englishMessages from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import {
  SourcingChatLanding,
  SourcingChatLandingSkeleton,
} from "./sourcing-chat-landing";

const copy = englishMessages.Product.Role.sourcing.landing;
const roleId = "10000000-0000-4000-8000-000000000001";
const calibration = <div data-testid="calibration">Calibration row</div>;

describe("SourcingChatLanding", () => {
  it("continues the Member's chat with a link and keeps Calibration", () => {
    renderWithIntl(
      <SourcingChatLanding
        calibration={calibration}
        view={{ href: "/chat/abc" as Route, kind: "continue" }}
      />,
    );

    const region = screen.getByRole("region", { name: copy.title });
    expect(
      within(region).getByRole("link", { name: copy.continue }),
    ).toHaveAttribute("href", "/chat/abc");
    expect(within(region).queryByRole("link", { name: copy.start })).toBeNull();
    expect(screen.getByTestId("calibration")).toBeVisible();
  });

  it("starts a chat with the Role preselected when there is none", () => {
    renderWithIntl(
      <SourcingChatLanding
        calibration={calibration}
        view={{
          href: `/chat?role=${roleId}` as Route,
          kind: "start",
          lookupFailed: false,
        }}
      />,
    );

    expect(screen.getByRole("link", { name: copy.start })).toHaveAttribute(
      "href",
      `/chat?role=${roleId}`,
    );
    expect(screen.queryByText(copy.unavailable)).toBeNull();
  });

  it("says the look failed and still offers to start", () => {
    renderWithIntl(
      <SourcingChatLanding
        calibration={null}
        view={{
          href: `/chat?role=${roleId}` as Route,
          kind: "start",
          lookupFailed: true,
        }}
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent(copy.unavailable);
    expect(screen.getByRole("link", { name: copy.start })).toBeVisible();
  });

  it("offers neither link for an archived Role, and still shows Calibration", () => {
    renderWithIntl(
      <SourcingChatLanding
        calibration={calibration}
        view={{ kind: "archived" }}
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent(copy.archived);
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByTestId("calibration")).toBeVisible();
  });

  it("offers no link while the Sourcing tab is locked, and still shows Calibration", () => {
    renderWithIntl(
      <SourcingChatLanding
        calibration={calibration}
        view={{ kind: "locked" }}
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent(copy.locked);
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByTestId("calibration")).toBeVisible();
  });

  it("draws no composer and no list of chats", () => {
    renderWithIntl(
      <SourcingChatLanding
        calibration={calibration}
        view={{ href: "/chat/abc" as Route, kind: "continue" }}
      />,
    );

    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("names its busy skeleton like the landing", () => {
    renderWithIntl(<SourcingChatLandingSkeleton />);

    expect(screen.getByRole("region", { name: copy.title })).toHaveAttribute(
      "aria-busy",
      "true",
    );
  });
});
