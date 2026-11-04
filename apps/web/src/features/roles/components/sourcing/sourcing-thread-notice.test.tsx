import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import { SourcingThreadNotice } from "./sourcing-thread-notice";

const chat = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const text = "That chat wasn't found, so the most recent chat is shown.";

describe("SourcingThreadNotice", () => {
  it("says an unknown chat was swapped for the most recent one, as a status", () => {
    renderWithIntl(<SourcingThreadNotice notFound threadId={chat} />);

    expect(screen.getByRole("status")).toHaveTextContent(text);
  });

  it("is dismissed by the Member, for the chat in view", () => {
    const { rerender } = renderWithIntl(
      <SourcingThreadNotice notFound threadId={chat} />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText(text)).toBeNull();

    rerender(<SourcingThreadNotice notFound threadId={other} />);
    expect(screen.getByText(text)).toBeVisible();
  });

  it("says nothing when the address named a chat of the Role", () => {
    renderWithIntl(<SourcingThreadNotice notFound={false} threadId={chat} />);

    expect(screen.queryByRole("status")).toBeNull();
  });
});
