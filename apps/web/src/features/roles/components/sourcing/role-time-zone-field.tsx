"use client";

import { useMemo, useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";

import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@/components/ui/combobox";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { cn } from "@/lib/utils";

function subscribeToNothing() {
  return () => undefined;
}

function readBrowserTimeZone(): string | null {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
}

function readServerTimeZone(): string | null {
  return null;
}

/**
 * The browser's own zone is known only after hydration, so the server renders
 * the stored zone (or nothing) and the client fills the suggestion in without
 * a hydration mismatch or a state write inside an effect.
 */
export function useSuggestedTimeZone(
  storedTimeZone: string | null,
): string | null {
  const browserTimeZone = useSyncExternalStore(
    subscribeToNothing,
    readBrowserTimeZone,
    readServerTimeZone,
  );
  return storedTimeZone ?? browserTimeZone;
}

export function RoleTimeZoneField({
  describedById,
  disabled,
  id,
  inputClassName,
  onValueChange,
  value,
}: Readonly<{
  describedById: string;
  disabled: boolean;
  id: string;
  inputClassName?: string;
  onValueChange: (timeZone: string | null) => void;
  value: string | null;
}>) {
  const t = useTranslations("Product.Role.sourcing.activation.timeZoneField");
  const timeZones = useMemo(() => {
    const supported = Intl.supportedValuesOf("timeZone");
    // A stored or browser zone can be a legacy alias the canonical list
    // omits; keep it selectable so the suggestion is never silently dropped.
    return value === null || supported.includes(value)
      ? supported
      : [value, ...supported];
  }, [value]);
  return (
    <Field className="w-full sm:w-72">
      <FieldLabel htmlFor={id}>{t("label")}</FieldLabel>
      <Combobox
        disabled={disabled}
        items={timeZones}
        value={value}
        onValueChange={(next: string | null) => onValueChange(next)}
      >
        <ComboboxInput
          aria-describedby={describedById}
          aria-required="true"
          className={cn("w-full", inputClassName)}
          clearLabel={t("clear")}
          disabled={disabled}
          id={id}
          placeholder={t("placeholder")}
          triggerLabel={t("trigger")}
        />
        <ComboboxContent>
          <ComboboxEmpty>{t("empty")}</ComboboxEmpty>
          <ComboboxList>
            {(timeZone: string) => (
              <ComboboxItem key={timeZone} value={timeZone}>
                {timeZone}
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
      <FieldDescription id={describedById}>{t("description")}</FieldDescription>
    </Field>
  );
}
