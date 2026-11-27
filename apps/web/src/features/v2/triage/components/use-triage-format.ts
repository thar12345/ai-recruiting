import { useTranslations } from "next-intl";

import type { SampleRoleId } from "../../sample-data/shared";
import type { SampleReplyTime } from "../../sample-data/triage";
import { companyName, roleTitle } from "../triage-model";

/** The composite lines Triage shows: times and "Role · Company". */
export function useTriageFormat() {
  const t = useTranslations("V2.Triage");

  return {
    at: (time: SampleReplyTime) =>
      t("time.at", {
        day: time.day,
        date: time.date ?? "",
        time: time.time,
      }),
    listTime: (time: SampleReplyTime | "justNow") =>
      time === "justNow"
        ? t("time.justNow")
        : t("time.at", {
            day: time.day,
            date: time.date ?? "",
            time: time.time,
          }),
    roleLine: (roleId: SampleRoleId) =>
      t("list.roleLine", {
        role: roleTitle(roleId),
        company: companyName(roleId),
      }),
  };
}
