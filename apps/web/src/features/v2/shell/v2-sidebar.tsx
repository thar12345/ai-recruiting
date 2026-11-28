"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";

import { ProvenaMark } from "@/components/product/provena-mark";
import type { EnvironmentAccent } from "@/design-system/environment-accent";
import { cn } from "@/lib/utils";

import { v2NavItems, v2SettingsNavItem, type V2NavItem } from "./nav-items";
import { v2Routes } from "./routes";
import { V2AccountButton } from "./v2-account-button";
import { V2EnvironmentBadge } from "./v2-environment-badge";
import { useV2Shell } from "./v2-shell-provider";

const focusClassName =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-v2-accent";

function isActive(pathname: string, item: V2NavItem): boolean {
  if (item.href === v2Routes.home) return pathname === v2Routes.home;
  return pathname === item.href || pathname.startsWith(`${item.href}/`);
}

/** The /v2 navigation: wordmark, the screens, Settings and the account menu. */
export function V2Sidebar({
  environment,
}: Readonly<{ environment: EnvironmentAccent | undefined }>) {
  const t = useTranslations("V2.Shell");
  const pathname = usePathname();
  const { heldReplyCount } = useV2Shell();

  function renderItem(item: V2NavItem) {
    const Icon = item.icon;
    const active = isActive(pathname, item);
    const showBadge = item.key === "triage" && heldReplyCount > 0;

    return (
      <li key={item.key}>
        <Link
          href={item.href}
          aria-current={active ? "page" : undefined}
          aria-label={
            showBadge ? t("triageCount", { count: heldReplyCount }) : undefined
          }
          className={cn(
            "flex min-h-10 items-center gap-2.5 rounded-lg px-3 py-2",
            focusClassName,
            active
              ? "bg-v2-accent-tint font-semibold text-v2-accent"
              : "text-v2-foreground hover:bg-v2-track",
          )}
        >
          <Icon aria-hidden="true" className="size-4.5 shrink-0" />
          <span className="grow">{t(item.labelKey)}</span>
          {showBadge ? (
            <span
              aria-hidden="true"
              className="min-w-5.5 rounded-full bg-v2-accent px-1.75 py-px text-center type-v2-label font-semibold text-v2-accent-foreground"
            >
              {heldReplyCount}
            </span>
          ) : null}
        </Link>
      </li>
    );
  }

  return (
    <nav
      aria-label={t("navLabel")}
      className="flex flex-col gap-1 border-b border-v2-border bg-v2-subtle px-3 pt-4 pb-3 md:sticky md:top-0 md:h-svh md:w-62 md:shrink-0 md:overflow-y-auto md:border-r md:border-b-0"
    >
      <div className="mb-4 flex items-center gap-2 pr-3">
        <Link
          href={v2Routes.home}
          aria-label={t("homeLabel")}
          className={cn(
            "flex min-h-11 items-center gap-2.5 rounded-lg px-3 py-1 text-v2-foreground",
            focusClassName,
          )}
        >
          <ProvenaMark className="size-7.5" />
          <span className="type-v2-wordmark tracking-page-title">
            {t("wordmark")}
          </span>
        </Link>
        <V2EnvironmentBadge environment={environment} />
      </div>
      <ul className="flex flex-col gap-1">{v2NavItems.map(renderItem)}</ul>
      <div className="min-h-4 grow" />
      <ul className="flex flex-col gap-1">{renderItem(v2SettingsNavItem)}</ul>
      <V2AccountButton />
    </nav>
  );
}
