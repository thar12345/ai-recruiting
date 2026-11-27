"use client";

import { useSyncExternalStore } from "react";
import { Menu } from "@base-ui/react/menu";
import {
  CheckIcon,
  ChevronsUpDownIcon,
  MonitorIcon,
  MoonIcon,
  SunIcon,
} from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useTheme } from "next-themes";

import { cn } from "@/lib/utils";

import { sampleAccount } from "../sample-data/shared";
import { useV2FontClassName } from "./v2-shell-provider";

const themeValues = ["system", "light", "dark"] as const;
type ThemeValue = (typeof themeValues)[number];

const subscribe = () => () => undefined;
const getClientSnapshot = () => true;
const getServerSnapshot = () => false;

function isThemeValue(value: string): value is ThemeValue {
  return themeValues.some((themeValue) => themeValue === value);
}

const itemClassName =
  "flex min-h-9 cursor-default items-center gap-2 rounded-lg px-2.5 type-v2-body outline-hidden select-none data-highlighted:bg-v2-accent-tint data-highlighted:text-v2-accent";

/**
 * The sample account at the foot of the sidebar. Its menu holds the theme
 * options and a way back to the current app. It has no sign out, because
 * signing out is a server action and /v2 calls none.
 */
export function V2AccountButton() {
  const t = useTranslations("V2.Shell.account");
  const themeLabels = useTranslations("Product.Shell.theme");
  const fontClassName = useV2FontClassName();
  const { setTheme, theme } = useTheme();
  const mounted = useSyncExternalStore(
    subscribe,
    getClientSnapshot,
    getServerSnapshot,
  );
  const selectedTheme =
    mounted && theme && isThemeValue(theme) ? theme : "system";
  const themeOptions = [
    { icon: MonitorIcon, label: themeLabels("system"), value: "system" },
    { icon: SunIcon, label: themeLabels("light"), value: "light" },
    { icon: MoonIcon, label: themeLabels("dark"), value: "dark" },
  ] as const;

  return (
    <Menu.Root>
      <Menu.Trigger
        disabled={!mounted}
        className="flex min-h-14 w-full cursor-pointer items-center gap-3 rounded-xl px-2.5 py-2 text-left hover:bg-v2-track focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-v2-accent data-popup-open:bg-v2-track"
      >
        <span
          aria-hidden="true"
          className="flex size-9 shrink-0 items-center justify-center rounded-full bg-v2-accent type-v2-label font-semibold text-v2-accent-foreground"
        >
          {sampleAccount.initials}
        </span>
        <span className="flex min-w-0 grow flex-col">
          <span className="truncate font-medium">{sampleAccount.name}</span>
          <span className="truncate type-v2-small text-v2-muted-foreground">
            {sampleAccount.email}
          </span>
        </span>
        <ChevronsUpDownIcon
          aria-hidden="true"
          className="size-4 shrink-0 text-v2-muted-foreground"
        />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner
          side="top"
          align="start"
          sideOffset={8}
          className="isolate z-50 outline-none"
        >
          <Menu.Popup
            className={cn(
              fontClassName,
              "min-w-56 rounded-xl border border-v2-border bg-v2-surface p-1.5 font-v2-sans text-v2-foreground shadow-lg outline-none",
            )}
          >
            <Menu.Group>
              <Menu.GroupLabel className="px-2.5 py-1.5 type-v2-small text-v2-muted-foreground">
                {t("sampleNote")}
              </Menu.GroupLabel>
            </Menu.Group>
            <Menu.Separator className="my-1.5 h-px bg-v2-border" />
            <Menu.Group>
              <Menu.GroupLabel className="px-2.5 py-1.5 type-v2-small font-semibold text-v2-muted-foreground">
                {themeLabels("label")}
              </Menu.GroupLabel>
              <Menu.RadioGroup
                value={selectedTheme}
                onValueChange={(value) => {
                  if (isThemeValue(value)) setTheme(value);
                }}
              >
                {themeOptions.map((option) => {
                  const Icon = option.icon;

                  return (
                    <Menu.RadioItem
                      key={option.value}
                      value={option.value}
                      closeOnClick
                      className={itemClassName}
                    >
                      <Icon aria-hidden="true" className="size-4" />
                      <span className="grow">{option.label}</span>
                      <Menu.RadioItemIndicator>
                        <CheckIcon aria-hidden="true" className="size-4" />
                      </Menu.RadioItemIndicator>
                    </Menu.RadioItem>
                  );
                })}
              </Menu.RadioGroup>
            </Menu.Group>
            <Menu.Separator className="my-1.5 h-px bg-v2-border" />
            <Menu.LinkItem
              render={<Link href="/dashboard" />}
              className={itemClassName}
            >
              {t("openCurrentApp")}
            </Menu.LinkItem>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
