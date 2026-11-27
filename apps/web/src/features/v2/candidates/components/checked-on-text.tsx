import { useTranslations } from "next-intl";

import { isoDate, type CheckedOn } from "../lib/candidates-view";

/** When a detail was last looked up: a date, "Just now" or "Not yet". */
export function CheckedOnText({ checked }: Readonly<{ checked: CheckedOn }>) {
  const t = useTranslations("V2.Candidates.checked");

  switch (checked.kind) {
    case "date":
      return t("date", { date: isoDate(checked.iso) });
    case "justNow":
      return t("justNow");
    case "notYet":
      return t("notYet");
  }
}
