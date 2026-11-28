import { useTranslations } from "next-intl";

import { V2Tag } from "../../../kit/v2-tag";
import type { CandidateProfileData } from "./schema";

type MustHave = CandidateProfileData["mustHaves"][number];

const readingTone = {
  met: "positive",
  unclear: "outline",
  notMet: "warning",
} as const satisfies Record<
  MustHave["status"],
  "positive" | "outline" | "warning"
>;

/**
 * The judge's reading of each must-have. A quote is the profile's own text; a
 * note says why there is none, so it never wears quotation marks.
 */
export function MustHaveList({
  items,
}: Readonly<{ items: readonly MustHave[] }>) {
  const t = useTranslations("V2.Chat.parts.candidateProfile");

  return (
    <ul aria-label={t("mustHaves")} className="flex flex-col gap-3">
      {items.map((item, index) => (
        <li key={`${index}-${item.label}`} className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 type-v2-body font-semibold break-words">
              {item.label}
            </span>
            <V2Tag tone={readingTone[item.status]}>
              {t(`status.${item.status}`)}
            </V2Tag>
          </div>
          {item.quote === undefined ? null : (
            <p className="type-v2-small text-v2-muted-foreground italic">
              <q>{item.quote}</q>
            </p>
          )}
          {item.note === undefined ? null : (
            <p className="type-v2-small text-v2-muted-foreground italic">
              {item.note}
            </p>
          )}
        </li>
      ))}
    </ul>
  );
}
