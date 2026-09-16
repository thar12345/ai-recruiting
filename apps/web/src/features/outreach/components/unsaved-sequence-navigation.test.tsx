import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import Link from "next/link";

import englishMessages from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";
import { UnsavedSequenceNavigation } from "./unsaved-sequence-navigation";

const copy = englishMessages.Product.Outreach.sequence.editor.leave;

describe("unsaved sequence navigation", () => {
  it.each([
    { label: "command click", mouse: { metaKey: true }, href: "/roles/other" },
    { label: "control click", mouse: { ctrlKey: true }, href: "/roles/other" },
    { label: "shift click", mouse: { shiftKey: true }, href: "/roles/other" },
    { label: "alt click", mouse: { altKey: true }, href: "/roles/other" },
    { label: "middle click", mouse: { button: 1 }, href: "/roles/other" },
    { label: "new tab", target: "_blank", href: "/roles/other" },
    { label: "download", download: true, href: "/roles/other" },
    { label: "same document", href: "#sequence-preview" },
    { label: "external link", href: "https://example.test/" },
  ])("leaves $label behavior untouched", ({ mouse, href, ...attributes }) => {
    const navigate = vi.fn();
    renderWithIntl(
      <>
        <a
          href={href}
          target={"target" in attributes ? attributes.target : undefined}
          download={"download" in attributes ? attributes.download : undefined}
          onClick={(event) => {
            navigate(event.defaultPrevented);
            event.preventDefault();
          }}
        >
          Destination
        </a>
        <UnsavedSequenceNavigation />
      </>,
    );
    fireEvent.click(screen.getByRole("link"), mouse);
    expect(navigate).toHaveBeenCalledExactlyOnceWith(false);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("intercepts keyboard activation and returns focus after Escape", async () => {
    const navigate = vi.fn();
    renderWithIntl(
      <>
        <Link
          href="/roles"
          onClick={(event) => {
            event.preventDefault();
            navigate();
          }}
        >
          Destination
        </Link>
        <UnsavedSequenceNavigation />
      </>,
    );
    const link = screen.getByRole("link");
    link.focus();
    fireEvent.click(link, { detail: 0 });
    const dialog = screen.getByRole("dialog", { name: copy.title });
    await waitFor(() =>
      expect(
        within(dialog).getByRole("button", { name: copy.stay }),
      ).toHaveFocus(),
    );
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(link).toHaveFocus());
    expect(navigate).not.toHaveBeenCalled();
  });

  it("does not navigate a link that changes destination while confirmation is open", async () => {
    const navigate = vi.fn();
    renderWithIntl(
      <>
        <Link
          href="/roles"
          onClick={(event) => {
            event.preventDefault();
            navigate();
          }}
        >
          Destination
        </Link>
        <UnsavedSequenceNavigation />
      </>,
    );
    const link = screen.getByRole("link");
    fireEvent.click(link);
    link.setAttribute("href", "/companies/another");
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: copy.discard,
      }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(navigate).not.toHaveBeenCalled();
  });

  it("removes the native unload warning when the dirty guard unmounts", () => {
    const rendered = renderWithIntl(<UnsavedSequenceNavigation />);
    const dirty = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(dirty);
    expect(dirty.defaultPrevented).toBe(true);
    rendered.unmount();
    const clean = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(clean);
    expect(clean.defaultPrevented).toBe(false);
  });

  it("permits exactly one native unload after an unhandled confirmed link click", async () => {
    const href = "/roles/native-navigation";
    const unloads: boolean[] = [];
    renderWithIntl(
      <>
        <a
          href={href}
          onClick={(event) => {
            expect(document.querySelector('[role="dialog"]')).toBeNull();
            // jsdom cannot leave the document. Exercise its native unload signal
            // before preventing that unsupported default navigation in the fixture.
            for (let index = 0; index < 2; index++) {
              const unload = new Event("beforeunload", { cancelable: true });
              window.dispatchEvent(unload);
              unloads.push(unload.defaultPrevented);
            }
            event.preventDefault();
          }}
        >
          Native destination
        </a>
        <UnsavedSequenceNavigation />
      </>,
    );
    fireEvent.click(screen.getByRole("link"));
    expect(unloads).toEqual([]);
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: copy.discard,
      }),
    );
    await waitFor(() => expect(unloads).toEqual([false, true]));
  });
});
