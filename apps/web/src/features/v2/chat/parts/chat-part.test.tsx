import { screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import englishMessages from "../../../../../messages/en.json";
import { noticeSample } from "@/features/v2/sample-data/chat/notice";
import { resultListSample } from "@/features/v2/sample-data/chat/result-list";
import { renderWithIntl } from "@/test/render-with-intl";

import { V2ChatPart } from "./chat-part";
import { recordingV2ChatPartActions } from "./recording-actions";

const failure = vi.hoisted(() => ({ throwing: false }));

vi.mock("./notice/notice-part", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./notice/notice-part")>();

  return {
    ...actual,
    NoticePart: (props: Parameters<typeof actual.NoticePart>[0]) => {
      if (failure.throwing) throw new Error("renderer failed");
      return actual.NoticePart(props);
    },
  };
});

const unsupported = englishMessages.V2.Chat.message.unsupported;
const { actions } = recordingV2ChatPartActions();

describe("V2ChatPart", () => {
  beforeEach(() => {
    failure.throwing = false;
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders a valid part in a slot named by its kind", () => {
    const { container } = renderWithIntl(
      <V2ChatPart
        part={{ kind: "notice", data: noticeSample }}
        actions={actions}
      />,
    );

    expect(container.querySelector('[data-part-kind="notice"]')).not.toBeNull();
    expect(
      screen.getByRole("heading", { name: noticeSample.title }),
    ).toBeInTheDocument();
  });

  it("shows the unsupported card, and none of the payload, for an unknown kind", () => {
    renderWithIntl(
      <V2ChatPart
        part={{ kind: "hologram", data: { title: "LEAKED-TITLE" } }}
        actions={actions}
      />,
    );

    expect(
      screen.getByRole("heading", { name: unsupported.title }),
    ).toBeInTheDocument();
    expect(screen.getByText(unsupported.description)).toBeInTheDocument();
    expect(screen.queryByText(/LEAKED-TITLE/u)).not.toBeInTheDocument();
  });

  it("shows the unsupported card, and none of the payload, for invalid data", () => {
    renderWithIntl(
      <V2ChatPart
        part={{
          kind: "notice",
          data: { ...noticeSample, tone: "LEAKED-TONE", text: "LEAKED-TEXT" },
        }}
        actions={actions}
      />,
    );

    expect(
      screen.getByRole("heading", { name: unsupported.title }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/LEAKED/u)).not.toBeInTheDocument();
  });

  it("contains a renderer that throws, and still renders its siblings", () => {
    failure.throwing = true;
    renderWithIntl(
      <>
        <V2ChatPart
          part={{ kind: "result-list", data: resultListSample }}
          actions={actions}
        />
        <V2ChatPart
          part={{ kind: "notice", data: noticeSample }}
          actions={actions}
        />
        <V2ChatPart
          part={{ kind: "result-list", data: resultListSample }}
          actions={actions}
        />
      </>,
    );

    expect(
      screen.getAllByRole("heading", {
        name: "Tracked companies with new signals",
      }),
    ).toHaveLength(2);
    expect(
      screen.getByRole("heading", { name: unsupported.title }),
    ).toBeInTheDocument();
    expect(screen.queryByText(noticeSample.text)).not.toBeInTheDocument();
  });
});
