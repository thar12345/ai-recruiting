import { useTranslations } from "next-intl";

import { V2Tag } from "../../../kit/v2-tag";
import type { ContactDetailsStatus } from "./schema";

const tones = {
  verified: "positive",
  found: "outline",
  risky: "warning",
  notFound: "neutral",
  pending: "outline",
} as const satisfies Record<ContactDetailsStatus, string>;

export function ContactStatusTag({
  status,
}: Readonly<{ status: ContactDetailsStatus }>) {
  const t = useTranslations("V2.Chat.parts.contactDetails.status");

  return <V2Tag tone={tones[status]}>{t(status)}</V2Tag>;
}
