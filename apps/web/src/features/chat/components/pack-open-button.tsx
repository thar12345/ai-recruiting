"use client";

import type { Route } from "next";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  packPanelPath,
  packPreviewResponseSchema,
  packPreviewSize,
  type PackPreviewResponse,
} from "@/features/chat/pack-panel-contract";
import {
  usePackPanelHost,
  type PackOpener,
} from "@/features/chat/pack-panel-host";
import { cn } from "@/lib/utils";

const triggerClassName =
  "h-auto min-h-20 w-full flex-wrap justify-between gap-x-4 gap-y-2 rounded-xl bg-linear-to-r from-primary to-primary-hover px-4 py-3 text-left whitespace-normal hover:from-primary-hover hover:to-primary";

/** The card can open immediately; the live faces load only near the viewport, and the stored initials stand in until they answer. */
export function PackOpenButton({
  fallbackHref,
  initials,
  label,
  matches,
  nearMisses,
  opener,
}: Readonly<{
  fallbackHref?: Route;
  initials?: readonly string[] | undefined;
  label: string;
  matches: number | null;
  nearMisses: number | null;
  opener: PackOpener;
}>) {
  const t = useTranslations("Product.Chat.toolResult.pack");
  const host = usePackPanelHost();
  const summaryId = useId();
  const container = useRef<HTMLDivElement>(null);
  const [loaded, setLoaded] = useState<Readonly<{
    path: string;
    preview: PackPreviewResponse;
  }> | null>(null);
  const conversationId = host?.conversationId;
  const path =
    conversationId && (matches !== 0 || nearMisses !== 0)
      ? packPanelPath(conversationId, opener.packId, {
          page: 1,
          preview: true,
          roleId: opener.roleId,
          tab: "matches",
          toolCallId: opener.toolCallId,
        })
      : null;

  useEffect(() => {
    const target = container.current;
    if (target === null || path === null) return;
    const controller = new AbortController();
    const load = async () => {
      try {
        const response = await fetch(path, {
          cache: "no-store",
          credentials: "same-origin",
          redirect: "manual",
          signal: controller.signal,
        });
        if (!response.ok) return;
        const parsed = packPreviewResponseSchema.safeParse(
          await response.json(),
        );
        if (parsed.success && !controller.signal.aborted)
          setLoaded({ path, preview: parsed.data });
      } catch {
        // The pack still opens when the optional faces cannot be read.
      }
    };
    const observer =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver(
            (entries) => {
              if (!entries.some((entry) => entry.isIntersecting)) return;
              observer?.disconnect();
              void load();
            },
            { rootMargin: "128px" },
          );
    if (observer === null) void load();
    else observer.observe(target);
    return () => {
      observer?.disconnect();
      controller.abort();
    };
  }, [path]);

  if (host === null && fallbackHref === undefined) return null;
  const preview = loaded?.path === path ? loaded.preview : null;
  const matchCount = preview?.matches ?? matches;
  const nearMissCount = preview?.nearMisses ?? nearMisses;
  const faces = (
    preview?.faces ??
    initials?.map((face) => ({ initials: face, photoUrl: null })) ??
    []
  ).slice(0, packPreviewSize);
  const contents = (
    <>
      <span className="min-w-0 grow basis-36">
        <span className="block type-reading font-semibold">{t("title")}</span>
        <span className="block type-body font-normal" id={summaryId}>
          {matchCount === null
            ? nearMissCount === null
              ? t("countsUnavailable")
              : t("nearMissesCount", { count: nearMissCount })
            : nearMissCount === null
              ? t("matchesCount", { count: matchCount })
              : t("counts", { matches: matchCount, nearMisses: nearMissCount })}
        </span>
      </span>
      {faces.length > 0 ? (
        <span
          aria-hidden="true"
          className="flex shrink-0 items-center -space-x-2"
        >
          {faces.map((face, index) => (
            <Avatar className="ring-2 ring-primary" key={index}>
              <AvatarImage
                alt=""
                referrerPolicy="no-referrer"
                src={face.photoUrl ?? undefined}
              />
              <AvatarFallback>{face.initials}</AvatarFallback>
            </Avatar>
          ))}
        </span>
      ) : null}
    </>
  );
  return (
    <div ref={container}>
      {host === null ? (
        fallbackHref === undefined ? null : (
          <Link
            aria-describedby={summaryId}
            aria-label={label}
            className={cn(buttonVariants({ size: "lg" }), triggerClassName)}
            href={fallbackHref}
          >
            {contents}
          </Link>
        )
      ) : (
        <Button
          aria-controls="pack-panel"
          aria-describedby={summaryId}
          aria-expanded={host.location?.packId === opener.packId.toLowerCase()}
          aria-label={label}
          className={triggerClassName}
          onClick={() => host.openPack(opener)}
          size="lg"
          type="button"
        >
          {contents}
        </Button>
      )}
    </div>
  );
}
