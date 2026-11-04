import { act, fireEvent, render, screen } from "@testing-library/react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Avatar, AvatarFallback, AvatarImage } from "./avatar";

const photo = "https://images.example.test/river.jpg";

function Person({
  size,
  src = photo,
}: Readonly<{ size?: "default" | "sm" | "lg"; src?: string }>) {
  return (
    <Avatar {...(size === undefined ? {} : { size })}>
      <AvatarImage alt="" referrerPolicy="no-referrer" src={src} />
      <AvatarFallback>RB</AvatarFallback>
    </Avatar>
  );
}

function image(container: HTMLElement): HTMLImageElement | null {
  return container.querySelector<HTMLImageElement>(
    'img[data-slot="avatar-image"]',
  );
}

describe("Avatar", () => {
  const hydratedRoots: Root[] = [];

  afterEach(() => {
    act(() => {
      for (const root of hydratedRoots.splice(0)) root.unmount();
    });
    document.body.replaceChildren();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("renders a native lazy image with explicit dimensions over the initials", () => {
    const { container } = render(<Person />);

    const element = image(container)!;
    expect(element).toHaveAttribute("src", photo);
    expect(element).toHaveAttribute("loading", "lazy");
    expect(element).toHaveAttribute("decoding", "async");
    expect(element).toHaveAttribute("width", "32");
    expect(element).toHaveAttribute("height", "32");
    expect(element).toHaveAttribute("alt", "");
    expect(element).toHaveAttribute("referrerpolicy", "no-referrer");
    expect(element).toHaveAttribute("data-status", "loading");
    expect(element).toHaveClass("opacity-0");
    expect(element).not.toHaveClass("hidden");
    expect(screen.getByText("RB")).toBeInTheDocument();
  });

  it.each([
    ["sm", "24"],
    ["default", "32"],
    ["lg", "40"],
  ] as const)("sizes the %s image to %s pixels", (size, pixels) => {
    const { container } = render(<Person size={size} />);

    const element = image(container)!;
    expect(element).toHaveAttribute("width", pixels);
    expect(element).toHaveAttribute("height", pixels);
  });

  it("lets a caller override the dimensions", () => {
    const { container } = render(
      <Avatar>
        <AvatarImage alt="" height={16} src={photo} width={20} />
        <AvatarFallback>RB</AvatarFallback>
      </Avatar>,
    );

    const element = image(container)!;
    expect(element).toHaveAttribute("width", "20");
    expect(element).toHaveAttribute("height", "16");
  });

  it("never preloads through window.Image", () => {
    const constructed = vi.fn();
    vi.stubGlobal(
      "Image",
      class {
        constructor() {
          constructed();
        }
      },
    );

    const { container } = render(<Person />);
    fireEvent.load(image(container)!);

    expect(constructed).not.toHaveBeenCalled();
  });

  it("reveals the image and drops the initials once it has loaded", () => {
    const { container } = render(<Person />);

    fireEvent.load(image(container)!);

    expect(image(container)).toHaveAttribute("data-status", "loaded");
    expect(image(container)).toHaveClass("data-[status=loaded]:opacity-100");
    expect(screen.queryByText("RB")).not.toBeInTheDocument();
  });

  it("keeps the initials and removes the image when it fails", () => {
    const { container } = render(<Person />);

    fireEvent.error(image(container)!);

    expect(image(container)).toBeNull();
    expect(screen.getByText("RB")).toBeInTheDocument();
  });

  it("starts over when the source changes", () => {
    const { container, rerender } = render(<Person />);
    fireEvent.load(image(container)!);
    expect(screen.queryByText("RB")).not.toBeInTheDocument();

    rerender(<Person src="https://images.example.test/other.jpg" />);

    expect(image(container)).toHaveAttribute("data-status", "loading");
    expect(screen.getByText("RB")).toBeInTheDocument();
  });

  it("tries a new source after the previous one failed", () => {
    const { container, rerender } = render(<Person />);
    fireEvent.error(image(container)!);
    expect(image(container)).toBeNull();

    rerender(<Person src="https://images.example.test/other.jpg" />);

    expect(image(container)).toHaveAttribute(
      "src",
      "https://images.example.test/other.jpg",
    );
    expect(screen.getByText("RB")).toBeInTheDocument();
  });

  it("renders no image without a source", () => {
    const { container, rerender } = render(
      <Avatar>
        <AvatarImage alt="" src={undefined} />
        <AvatarFallback>RB</AvatarFallback>
      </Avatar>,
    );
    expect(image(container)).toBeNull();
    expect(screen.getByText("RB")).toBeInTheDocument();

    rerender(
      <Avatar>
        <AvatarImage alt="" src="" />
        <AvatarFallback>RB</AvatarFallback>
      </Avatar>,
    );
    expect(image(container)).toBeNull();
    expect(screen.getByText("RB")).toBeInTheDocument();
  });

  it("hides the initials from assistive technology", () => {
    render(<Person />);

    expect(screen.getByText("RB")).toHaveAttribute("aria-hidden", "true");
  });

  it("keeps the root size fixed whichever of image or initials shows", () => {
    const { container } = render(<Person size="lg" />);

    const root = container.querySelector('[data-slot="avatar"]')!;
    expect(root).toHaveClass("size-8", "data-[size=lg]:size-10");
    expect(root).toHaveAttribute("data-size", "lg");
    expect(image(container)).toHaveClass("absolute", "inset-0");
  });

  describe("hydrating an image the browser already settled", () => {
    function hydrate(settled: { complete: boolean; naturalWidth: number }) {
      const container = document.createElement("div");
      document.body.append(container);
      container.innerHTML = renderToString(<Person />);
      vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(
        settled.complete,
      );
      vi.spyOn(
        HTMLImageElement.prototype,
        "naturalWidth",
        "get",
      ).mockReturnValue(settled.naturalWidth);
      act(() => {
        hydratedRoots.push(hydrateRoot(container, <Person />));
      });
      return container;
    }

    it("shows an image that finished before hydration", () => {
      const container = hydrate({ complete: true, naturalWidth: 64 });

      expect(image(container)).toHaveAttribute("data-status", "loaded");
      expect(container).not.toHaveTextContent("RB");
    });

    it("keeps the initials for an image that failed before hydration", () => {
      const container = hydrate({ complete: true, naturalWidth: 0 });

      expect(image(container)).toBeNull();
      expect(container).toHaveTextContent("RB");
    });

    it("keeps waiting for an image still loading at hydration", () => {
      const container = hydrate({ complete: false, naturalWidth: 0 });

      expect(image(container)).toHaveAttribute("data-status", "loading");
      expect(container).toHaveTextContent("RB");
    });
  });
});
