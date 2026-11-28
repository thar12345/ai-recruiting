import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../../messages/en.json";
import { needsYouDigestSample } from "@/features/v2/sample-data/chat/needs-you-digest";
import { renderWithIntl } from "@/test/render-with-intl";

import { recordingV2ChatPartActions } from "../recording-actions";
import { NeedsYouDigestPart } from "./needs-you-digest-part";

const copy = englishMessages.V2.Chat.parts.needsYouDigest;

describe("NeedsYouDigestPart", () => {
  it("renders each item with a link to its screen and marks the urgent one", () => {
    const { actions, calls } = recordingV2ChatPartActions();
    renderWithIntl(
      <NeedsYouDigestPart data={needsYouDigestSample} actions={actions} />,
    );

    expect(
      screen.getByRole("heading", { name: copy.label }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    expect(screen.getByRole("link", { name: "Triage" })).toHaveAttribute(
      "href",
      "/v2/triage?company=string&role=fe&view=held",
    );
    expect(screen.getByText(copy.urgent)).toBeInTheDocument();
    expect(calls.linkTo).toHaveLength(3);
  });

  it("says so when nothing needs the person", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(
      <NeedsYouDigestPart
        data={{ ...needsYouDigestSample, items: [] }}
        actions={actions}
      />,
    );

    expect(screen.getByText(copy.empty)).toBeInTheDocument();
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
  });
});
