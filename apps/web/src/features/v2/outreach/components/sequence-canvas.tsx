import { MailIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { cn } from "@/lib/utils";

import type { OutreachStep } from "../../sample-data/outreach";

const selectedStepClassName = "border-2 border-v2-accent";
const unselectedStepClassName = "border border-v2-border";

function Connector() {
  return <div aria-hidden="true" className="h-4 w-0.5 bg-v2-input" />;
}

/** The steps of the sequence as cards on a dotted canvas, with the waits between. */
export function SequenceCanvas({
  onSelect,
  selectedIndex,
  steps,
}: Readonly<{
  onSelect: (index: number) => void;
  selectedIndex: number;
  steps: readonly OutreachStep[];
}>) {
  const t = useTranslations("V2.Outreach.canvas");

  return (
    <section
      aria-label={t("label")}
      className="flex min-w-0 flex-col items-center rounded-[1rem] border border-v2-border bg-v2-subtle bg-radial from-v2-input from-[1px] to-transparent to-[1px] bg-size-[16px_16px] px-5 py-8"
    >
      {steps.map((step, index) => {
        const selected = index === selectedIndex;

        return (
          <div
            key={step.id}
            className="flex w-full max-w-65 flex-col items-center"
          >
            {index === 0 ? null : (
              <>
                <Connector />
                <span className="rounded-full border border-v2-input bg-v2-surface px-2.5 py-0.5 type-v2-label text-v2-muted-foreground">
                  {t("wait", { days: step.waitDays })}
                </span>
                <Connector />
              </>
            )}
            <button
              type="button"
              aria-pressed={selected}
              onClick={() => onSelect(index)}
              className={cn(
                "flex w-full cursor-pointer flex-col gap-1 rounded-xl bg-v2-surface px-3.5 py-3 text-left shadow-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-v2-accent",
                selected ? selectedStepClassName : unselectedStepClassName,
              )}
            >
              <span className="type-v2-label tracking-table-heading text-v2-muted-foreground uppercase">
                {t("kind")}
              </span>
              <span className="flex items-center gap-2 font-semibold">
                <MailIcon aria-hidden="true" className="size-4" />
                {t("channel")}
              </span>
              <span className="type-v2-small text-v2-muted-foreground">
                {t("stepOf", { step: index + 1, total: steps.length })}
              </span>
            </button>
          </div>
        );
      })}
      <Connector />
      <span className="rounded-full border border-dashed border-v2-input bg-v2-surface px-2.5 py-0.5 type-v2-label text-v2-muted-foreground">
        {t("end")}
      </span>
    </section>
  );
}
