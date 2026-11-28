import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { V2ChatCard } from "./chat-card";

describe("V2ChatCard", () => {
  it("is 14px round and still takes className and the V2Card props", () => {
    render(
      <V2ChatCard dashed data-testid="card" className="bg-v2-subtle">
        content
      </V2ChatCard>,
    );
    const card = screen.getByTestId("card");

    expect(card).toHaveClass("rounded-xl", "bg-v2-subtle", "border-dashed");
    expect(card).not.toHaveClass("rounded-[1rem]");
  });
});
