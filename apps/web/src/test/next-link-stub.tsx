import type { MouseEvent, ReactNode } from "react";

/**
 * A stand-in for `next/link` in unit tests. The real Link runs `onNavigate`
 * and reports a pending state only under the App Router, which jsdom has not
 * got. Use it as `vi.mock("next/link", () => import("@/test/next-link-stub"))`
 * and set `linkStatus.pending` to draw every `useLinkStatus` consumer pending.
 */
export const linkStatus = { pending: false };

export function useLinkStatus() {
  return { pending: linkStatus.pending };
}

type StubLinkProps = Readonly<{
  children?: ReactNode;
  href: string;
  onClick?: (event: MouseEvent<HTMLAnchorElement>) => void;
  onNavigate?: (event: { preventDefault: () => void }) => void;
  prefetch?: boolean | "auto";
  replace?: boolean;
  scroll?: boolean;
}> &
  Omit<React.ComponentProps<"a">, "children" | "href" | "onClick" | "prefetch">;

/** The props Link consumes itself, which are not attributes of its anchor. */
const linkOnlyProps = new Set(["prefetch", "replace", "scroll"]);

export default function StubLink({
  children,
  href,
  onClick,
  onNavigate,
  ...rest
}: StubLinkProps) {
  const attributes = Object.fromEntries(
    Object.entries(rest).filter(([name]) => !linkOnlyProps.has(name)),
  );
  return (
    <a
      {...attributes}
      href={href}
      onClick={(event) => {
        onClick?.(event);
        if (event.defaultPrevented) return;
        // jsdom cannot follow a link, so no click is left to its default.
        event.preventDefault();
        const modified =
          event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
        if (modified || event.button !== 0) return;
        onNavigate?.({ preventDefault: () => undefined });
      }}
    >
      {children}
    </a>
  );
}
