import type { Route } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { ChevronRightIcon } from "lucide-react";

import { V2EmptyState } from "../../kit/v2-empty-state";
import { V2SectionCard } from "../../kit/v2-section-card";
import type { HomeSectionStatus } from "../use-home-section";
import { HomeSectionError } from "./home-section-error";
import { ListSkeleton } from "./home-skeletons";

/** One row of a Home list: a tag, a title over its detail, and the screen it opens. */
export function HomeListRow({
  detail,
  href,
  tag,
  title,
}: Readonly<{
  detail: string;
  href: Route;
  tag: ReactNode;
  title: string;
}>) {
  return (
    <li className="border-t border-v2-border">
      <Link
        href={href}
        className="grid grid-cols-[5.5rem_minmax(0,1fr)_auto] items-start gap-3 px-5 py-3 hover:bg-v2-subtle focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-v2-accent"
      >
        <span className="flex items-center justify-self-start pt-0.5">
          {tag}
        </span>
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="font-semibold break-words">{title}</span>
          <span className="type-v2-small break-words text-v2-muted-foreground">
            {detail}
          </span>
        </span>
        <ChevronRightIcon
          aria-hidden="true"
          className="mt-1 size-4 shrink-0 text-v2-muted-foreground"
        />
      </Link>
    </li>
  );
}

/**
 * A titled list on Home with its own loading, error and empty states. The
 * header shows `countLabel` only when the rows are there to count.
 */
export function HomeList({
  children,
  countLabel,
  emptyLabel,
  rowCount,
  onRetry,
  status,
  title,
}: Readonly<{
  children: ReactNode;
  countLabel: string;
  emptyLabel: string;
  onRetry: () => void;
  rowCount: number;
  status: HomeSectionStatus;
  title: string;
}>) {
  const showRows = status === "ready" && rowCount > 0;

  return (
    <V2SectionCard
      title={title}
      action={
        showRows ? (
          <span className="type-v2-small text-v2-muted-foreground">
            {countLabel}
          </span>
        ) : undefined
      }
    >
      {status === "loading" ? <ListSkeleton /> : null}
      {status === "error" ? (
        <div className="border-t border-v2-border px-5 py-4">
          <HomeSectionError label={title} onRetry={onRetry} />
        </div>
      ) : null}
      {status === "ready" && rowCount === 0 ? (
        <div className="px-5 pb-5">
          <V2EmptyState title={emptyLabel} />
        </div>
      ) : null}
      {showRows ? <ul>{children}</ul> : null}
    </V2SectionCard>
  );
}
