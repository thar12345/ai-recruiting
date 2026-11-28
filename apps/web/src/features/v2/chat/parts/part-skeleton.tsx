import { useTranslations } from "next-intl";

import { cn } from "@/lib/utils";

import { V2ChatCard } from "./chat-card";
import { v2ChatPartRegistry } from "./part-registry";
import type { V2ChatPartKind } from "./kinds";
import type { V2ChatSkeletonShape } from "./shared-schemas";

function Bar({ className }: Readonly<{ className: string }>) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "animate-pulse rounded-md bg-v2-track motion-reduce:animate-none",
        className,
      )}
    />
  );
}

function Shape({ shape }: Readonly<{ shape: V2ChatSkeletonShape }>) {
  if (shape === "line") return <Bar className="h-4 w-2/3" />;

  return (
    <V2ChatCard data-skeleton-shape={shape}>
      <Bar className="h-4 w-1/3" />
      {shape === "chart" ? (
        <Bar className="h-32 w-full" />
      ) : (
        [0, 1, 2].slice(0, shape === "list" ? 3 : 2).map((row) => (
          <div key={row} className="flex flex-col gap-2">
            <Bar className="h-3.5 w-3/4" />
            <Bar className="h-3.5 w-full" />
          </div>
        ))
      )}
    </V2ChatCard>
  );
}

/** One part's placeholder, announced to a screen reader as loading. */
export function V2ChatPartSkeleton({
  shape,
}: Readonly<{ shape: V2ChatSkeletonShape }>) {
  const t = useTranslations("V2.Chat.message");

  return (
    <div aria-busy="true" data-slot="chat-part-skeleton">
      <span className="sr-only">{t("loading")}</span>
      <Shape shape={shape} />
    </div>
  );
}

/** A turn's placeholder: one shape for each part the answer will have. */
export function V2ChatTurnSkeleton({
  kinds,
}: Readonly<{ kinds: readonly V2ChatPartKind[] }>) {
  const t = useTranslations("V2.Chat.message");

  return (
    <div
      aria-busy="true"
      data-slot="chat-turn-skeleton"
      className="flex flex-col gap-3"
    >
      <span className="sr-only">{t("loading")}</span>
      {kinds.map((kind, index) => (
        <Shape
          key={`${kind}-${index}`}
          shape={v2ChatPartRegistry[kind].skeleton}
        />
      ))}
    </div>
  );
}
