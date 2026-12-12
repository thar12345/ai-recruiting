import Link from "next/link";
import { ArrowRightIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";

import { cn } from "@/lib/utils";

/** A text link that ends in an arrow, for "Open triage" style actions. */
export function V2ActionLink({
  children,
  className,
  href,
}: Readonly<{
  children: ReactNode;
  className?: string;
  href: ComponentProps<typeof Link>["href"];
}>) {
  return (
    <Link
      href={href}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-sm font-semibold text-v2-accent hover:text-v2-accent-hover hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-v2-accent",
        className,
      )}
    >
      {children}
      <ArrowRightIcon aria-hidden="true" className="size-4 shrink-0" />
    </Link>
  );
}
