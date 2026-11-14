import { describe, expect, it } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import { ConversationTitleResult } from "./conversation-title-result";

describe("ConversationTitleResult", () => {
  it("draws nothing", () => {
    const { container } = renderWithIntl(<ConversationTitleResult />);

    expect(container).toBeEmptyDOMElement();
  });
});
