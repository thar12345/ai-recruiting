"use client";

import { useOptimistic, useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";

import { FieldError, FieldLegend, FieldSet } from "@/components/ui/field";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { setLocalePreference } from "@/i18n/actions";
import { isAppLocale, locales } from "@/i18n/config";

export function LocaleSwitcher() {
  const locale = useLocale();
  const t = useTranslations("LocaleSwitcher");
  const [optimisticLocale, setOptimisticLocale] = useOptimistic(locale);
  const [hasError, setHasError] = useState(false);
  const [isPending, startTransition] = useTransition();

  function handleValueChange(values: string[]) {
    const candidate = values[0];

    if (!isAppLocale(candidate) || candidate === locale) {
      return;
    }

    setHasError(false);
    startTransition(async () => {
      setOptimisticLocale(candidate);

      try {
        if (!(await setLocalePreference(candidate))) {
          setHasError(true);
        }
      } catch {
        setHasError(true);
      }
    });
  }

  return (
    <FieldSet className="gap-2">
      <FieldLegend variant="label">{t("label")}</FieldLegend>
      <ToggleGroup
        aria-label={t("label")}
        aria-busy={isPending}
        disabled={isPending}
        onValueChange={handleValueChange}
        spacing={0}
        value={[optimisticLocale]}
        variant="outline"
      >
        {locales.map((option) => (
          <ToggleGroupItem key={option} value={option}>
            {t(`options.${option}`)}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {hasError ? <FieldError>{t("error")}</FieldError> : null}
    </FieldSet>
  );
}
