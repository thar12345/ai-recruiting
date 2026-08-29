"use client";

import { useSyncExternalStore } from "react";
import { MonitorIcon, MoonIcon, SunIcon } from "lucide-react";
import { useTheme } from "next-themes";
import { useTranslations } from "next-intl";

import {
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from "@/components/ui/dropdown-menu";

const themeValues = ["system", "light", "dark"] as const;

type ThemeValue = (typeof themeValues)[number];

const subscribe = () => () => undefined;
const getClientSnapshot = () => true;
const getServerSnapshot = () => false;

function isThemeValue(value: string): value is ThemeValue {
  return themeValues.some((themeValue) => themeValue === value);
}

export function ThemeMenuGroup() {
  const t = useTranslations("Product.Shell.theme");
  const { setTheme, theme } = useTheme();
  const mounted = useSyncExternalStore(
    subscribe,
    getClientSnapshot,
    getServerSnapshot,
  );
  const selectedTheme =
    mounted && theme && isThemeValue(theme) ? theme : "system";
  const options = [
    { icon: MonitorIcon, label: t("system"), value: "system" },
    { icon: SunIcon, label: t("light"), value: "light" },
    { icon: MoonIcon, label: t("dark"), value: "dark" },
  ] as const;

  function selectTheme(value: string) {
    if (isThemeValue(value)) {
      setTheme(value);
    }
  }

  return (
    <DropdownMenuRadioGroup value={selectedTheme} onValueChange={selectTheme}>
      <DropdownMenuLabel>{t("label")}</DropdownMenuLabel>
      {options.map((option) => {
        const Icon = option.icon;

        return (
          <DropdownMenuRadioItem
            key={option.value}
            value={option.value}
            closeOnClick
          >
            <Icon aria-hidden="true" />
            {option.label}
          </DropdownMenuRadioItem>
        );
      })}
    </DropdownMenuRadioGroup>
  );
}
