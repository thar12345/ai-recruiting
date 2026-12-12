import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => import("@/test/next-link-stub"));
vi.mock("next/navigation", () => import("@/test/next-navigation-search-stub"));

import { PackPanelHostProvider } from "@/features/chat/pack-panel-host";
import { packPanelIds } from "@/features/chat/pack-panel-fixtures";
import { followHistory } from "@/test/next-navigation-search-stub";
import { renderWithIntl } from "@/test/render-with-intl";

import { PackOpenButton } from "./pack-open-button";

const conversationId = "00000000-0000-4000-8000-0000000000c1";
const opener = {
  packId: packPanelIds.pack,
  roleId: packPanelIds.role,
  toolCallId: packPanelIds.toolCall,
};
const photo = "https://images.example.test/ada.jpg";
const label = "Open Run 2 candidates";

let restoreHistory: () => void = () => undefined;
let fetchMock: ReturnType<typeof vi.fn>;

function answerWith(body: unknown, status = 200) {
  fetchMock.mockImplementation(async () => Response.json(body, { status }));
}

function renderButton(
  props: Partial<Parameters<typeof PackOpenButton>[0]> = {},
  host: "panel" | "none" = "panel",
) {
  const button = (
    <PackOpenButton
      fallbackHref="/roles"
      label={label}
      matches={2}
      nearMisses={1}
      opener={opener}
      {...props}
    />
  );
  return renderWithIntl(
    host === "panel" ? (
      <PackPanelHostProvider conversationId={conversationId} turnOf={new Map()}>
        {button}
      </PackPanelHostProvider>
    ) : (
      button
    ),
  );
}

const avatars = () =>
  Array.from(document.querySelectorAll<HTMLElement>('[data-slot="avatar"]'));

beforeEach(() => {
  restoreHistory = followHistory();
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("IntersectionObserver", undefined);
});
afterEach(() => {
  restoreHistory();
  vi.unstubAllGlobals();
});

describe("PackOpenButton faces", () => {
  it("asks for the live preview even when stored initials are given, and shows those first", async () => {
    let release: (response: Response) => void = () => undefined;
    fetchMock.mockImplementation(
      () => new Promise<Response>((resolve) => (release = resolve)),
    );
    renderButton({ initials: ["AL", "GH"] });

    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    const requested = String(fetchMock.mock.calls[0]?.[0]);
    expect(requested).toContain(`/packs/${packPanelIds.pack}?`);
    expect(requested).toContain("preview=1");
    expect(avatars().map((avatar) => avatar.textContent)).toEqual(["AL", "GH"]);

    await act(async () => {
      release(
        Response.json({
          faces: [{ initials: "AL", photoUrl: photo }],
          matches: 2,
          nearMisses: 1,
        }),
      );
    });
    await waitFor(() => expect(avatars()).toHaveLength(1));
  });

  it("draws a photo face with no referrer and no alt text, over its initials until it loads", async () => {
    answerWith({
      faces: [
        { initials: "AL", photoUrl: photo },
        { initials: "GH", photoUrl: null },
      ],
      matches: 2,
      nearMisses: 1,
    });
    renderButton();

    const image = await waitFor(() => {
      const found = document.querySelector<HTMLImageElement>(
        'img[data-slot="avatar-image"]',
      );
      expect(found).not.toBeNull();
      return found as HTMLImageElement;
    });
    expect(image).toHaveAttribute("src", photo);
    expect(image).toHaveAttribute("referrerpolicy", "no-referrer");
    expect(image).toHaveAttribute("alt", "");
    const [first, second] = avatars();
    expect(first).toHaveTextContent("AL");
    expect(second).toHaveTextContent("GH");
    expect(second?.querySelector("img")).toBeNull();

    await act(async () => {
      fireEvent.load(image);
    });
    expect(first).not.toHaveTextContent("AL");
  });

  it("keeps the initials when the photo cannot be loaded", async () => {
    answerWith({
      faces: [{ initials: "AL", photoUrl: photo }],
      matches: 2,
      nearMisses: 1,
    });
    renderButton();
    const image = await waitFor(() => {
      const found = document.querySelector<HTMLImageElement>("img");
      expect(found).not.toBeNull();
      return found as HTMLImageElement;
    });
    await act(async () => {
      fireEvent.error(image);
    });
    expect(document.querySelector("img")).toBeNull();
    expect(avatars()[0]).toHaveTextContent("AL");
  });

  it.each([
    ["a refusal", () => answerWith({ code: "unavailable" }, 503)],
    [
      "an answer that is not a preview",
      () =>
        answerWith({
          faces: [{ initials: "AL", photoUrl: "http://images.example.test/a" }],
          matches: 2,
          nearMisses: 1,
        }),
    ],
    [
      "a failed request",
      () => fetchMock.mockRejectedValue(new Error("offline")),
    ],
  ])("keeps the stored initials after %s", async (_name, arrange) => {
    arrange();
    renderButton({ initials: ["AL", "GH"] });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    await act(async () => {
      await Promise.resolve();
    });
    expect(avatars().map((avatar) => avatar.textContent)).toEqual(["AL", "GH"]);
    expect(document.querySelector("img")).toBeNull();
  });

  it("asks for nothing without a panel host", () => {
    renderButton({ initials: ["AL"] }, "none");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(avatars().map((avatar) => avatar.textContent)).toEqual(["AL"]);
  });

  it("asks for nothing when the pack has no candidates", () => {
    renderButton({ matches: 0, nearMisses: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps its accessible name whatever the faces are", async () => {
    answerWith({
      faces: [{ initials: "AL", photoUrl: photo }],
      matches: 2,
      nearMisses: 1,
    });
    renderButton({ initials: ["AL"] });
    await waitFor(() => expect(document.querySelector("img")).not.toBeNull());
    expect(screen.getByRole("button", { name: label })).toBeVisible();
  });
});
