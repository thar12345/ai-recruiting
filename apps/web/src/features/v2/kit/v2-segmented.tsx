"use client";

import { useTranslations } from "next-intl";

import { cn } from "@/lib/utils";

const selectedClassName = "bg-v2-surface text-v2-foreground shadow-sm";
const unselectedClassName = "text-v2-track-foreground hover:text-v2-foreground";

export type V2SegmentedOption<V extends string> = {
  count?: number;
  label: string;
  value: V;
};

/** Tabs or views on a grey track, with the selected one raised. */
export function V2Segmented<V extends string>({
  className,
  label,
  onValueChange,
  options,
  value,
}: Readonly<{
  className?: string;
  label: string;
  onValueChange: (value: V) => void;
  options: readonly V2SegmentedOption<V>[];
  value: V;
}>) {
  const t = useTranslations("V2.Kit.segmented");

  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        "inline-flex flex-wrap gap-1 rounded-full bg-v2-track p-1",
        className,
      )}
    >
      {options.map((option) => {
        const selected = option.value === value;

        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={selected}
            aria-label={
              option.count === undefined
                ? undefined
                : t("withCount", { label: option.label, count: option.count })
            }
            onClick={() => onValueChange(option.value)}
            className={cn(
              "flex min-h-10 cursor-pointer items-center gap-1.5 rounded-full px-4 type-v2-body font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-v2-accent",
              selected ? selectedClassName : unselectedClassName,
            )}
          >
            <span>{option.label}</span>
            {option.count === undefined ? null : (
              <span className="tabular-nums">{option.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
