import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../messages/en.json";
import { v2ChatSamplePayloads } from "@/features/v2/sample-data/chat";
import { renderWithIntl } from "@/test/render-with-intl";

import { V2ChatPart } from "./chat-part";
import { v2ChatPartKinds } from "./kinds";
import { recordingV2ChatPartActions } from "./recording-actions";

const { actions } = recordingV2ChatPartActions();

/** React generates base-36 ids (`_r_1k_`) per render; the markup is otherwise identical. */
function stable(html: string): string {
  return html.replace(/_r_[0-9a-z]+_/gu, "id");
}

describe("every chat part kind", () => {
  it.each(v2ChatPartKinds.map(({ slug }) => slug))(
    "renders the %s sample, never as unsupported, the same every time",
    (slug) => {
      const part = { kind: slug, data: v2ChatSamplePayloads[slug] };
      const first = renderWithIntl(
        <V2ChatPart part={part} actions={actions} />,
      );

      expect(
        first.container.querySelector(`[data-part-kind="${slug}"]`),
      ).not.toBeNull();
      expect(first.container.textContent).not.toContain(
        englishMessages.V2.Chat.message.unsupported.title,
      );
      const html = stable(first.container.innerHTML);
      first.unmount();

      const second = renderWithIntl(
        <V2ChatPart part={part} actions={actions} />,
      );
      expect(stable(second.container.innerHTML)).toBe(html);
    },
  );
});
