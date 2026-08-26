"use client";

import { MoonIcon, SunIcon } from "lucide-react";
import { useTheme } from "next-themes";
import { useSyncExternalStore } from "react";

import { Button } from "@/components/ui/button";

type ThemeToggleProps = {
  useLightLabel: string;
  useDarkLabel: string;
};

const subscribe = () => () => undefined;
const getClientSnapshot = () => true;
const getServerSnapshot = () => false;

export function ThemeToggle({ useLightLabel, useDarkLabel }: ThemeToggleProps) {
  const { resolvedTheme, setTheme } = useTheme();
  const mounted = useSyncExternalStore(
    subscribe,
    getClientSnapshot,
    getServerSnapshot,
  );

  const isDark = mounted && resolvedTheme === "dark";
  const label = isDark ? useLightLabel : useDarkLabel;

  return (
    <Button
      type="button"
      variant="outline"
      onClick={() => setTheme(isDark ? "light" : "dark")}
      disabled={!mounted}
      aria-label={label}
    >
      {isDark ? (
        <SunIcon data-icon="inline-start" aria-hidden="true" />
      ) : (
        <MoonIcon data-icon="inline-start" aria-hidden="true" />
      )}
      {label}
    </Button>
  );
}
