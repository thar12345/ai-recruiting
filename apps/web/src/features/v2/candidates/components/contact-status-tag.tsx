import { useTranslations } from "next-intl";

import { V2Tag } from "../../kit/v2-tag";
import type { ContactStatus } from "../../sample-data/candidates";

const tones = {
  verified: "positive",
  found: "outline",
  risky: "warning",
  notFound: "neutral",
  pending: "outline",
} as const satisfies Record<ContactStatus, string>;

export function ContactStatusTag({
  status,
}: Readonly<{ status: ContactStatus }>) {
  const t = useTranslations("V2.Candidates.contactStatus");
  const labels = {
    verified: t("verified"),
    found: t("found"),
    risky: t("risky"),
    notFound: t("notFound"),
    pending: t("pending"),
  } as const satisfies Record<ContactStatus, string>;

  return <V2Tag tone={tones[status]}>{labels[status]}</V2Tag>;
}
