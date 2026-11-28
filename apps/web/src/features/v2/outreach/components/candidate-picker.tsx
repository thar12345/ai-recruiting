import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { useId } from "react";
import { useTranslations } from "next-intl";

import type { OutreachPreviewCandidate } from "../../sample-data/outreach";

/** Chooses whose details fill the preview; the arrow keys move between them. */
export function CandidatePicker({
  candidates,
  onSelect,
  selectedId,
}: Readonly<{
  candidates: readonly OutreachPreviewCandidate[];
  onSelect: (id: string) => void;
  selectedId: string;
}>) {
  const t = useTranslations("V2.Outreach.preview");
  const labelId = useId();

  return (
    <div className="flex flex-col gap-1.5">
      <span id={labelId} className="font-semibold">
        {t("candidate")}
      </span>
      <RadioGroup
        aria-labelledby={labelId}
        value={selectedId}
        onValueChange={onSelect}
        className="flex flex-wrap gap-2"
      >
        {candidates.map((candidate) => (
          <Radio.Root
            key={candidate.id}
            value={candidate.id}
            className="flex min-h-10 cursor-pointer items-center rounded-full border border-v2-input bg-v2-surface px-3.5 font-medium text-v2-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-v2-accent data-checked:border-v2-accent data-checked:bg-v2-accent data-checked:text-v2-accent-foreground"
          >
            {t("candidateOption", {
              name: candidate.name,
              title: candidate.title,
              company: candidate.company,
            })}
          </Radio.Root>
        ))}
      </RadioGroup>
    </div>
  );
}
