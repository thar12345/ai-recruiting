import { useTranslations } from "next-intl";

import { V2Tag } from "../../../kit/v2-tag";
import type { CandidateProfileData } from "./schema";

type Contact = CandidateProfileData["contacts"][number];

const statusTone = {
  verified: "positive",
  found: "neutral",
  notFound: "neutral",
  risky: "warning",
  pending: "outline",
} as const satisfies Record<
  Contact["status"],
  "positive" | "neutral" | "warning" | "outline"
>;

/** One chip per channel. The status is always written out, never colour alone. */
export function ContactChips({
  contacts,
}: Readonly<{ contacts: readonly Contact[] }>) {
  const t = useTranslations("V2.Chat.parts.candidateProfile");

  if (contacts.length === 0) return null;

  return (
    <ul aria-label={t("contact.label")} className="flex flex-wrap gap-2">
      {contacts.map(({ channel, status }) => (
        <li key={channel}>
          <V2Tag tone={statusTone[status]}>
            {t("contact.chip", {
              channel: t(`contact.channel.${channel}`),
              status: t(`contact.status.${status}`),
            })}
          </V2Tag>
        </li>
      ))}
    </ul>
  );
}
