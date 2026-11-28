import { useTranslations } from "next-intl";

import { sampleCompanies, sampleRoles } from "@/features/v2/sample-data/shared";

import { V2Tag } from "../../../kit/v2-tag";
import type { V2ChatPartProps } from "../actions";
import { V2ChatCard } from "../chat-card";
import { EmailThreadMessageItem } from "./email-thread-message";
import { EmailThreadOutcome } from "./email-thread-outcome";
import type { EmailThreadData } from "./schema";

function roleTitle(roleId: EmailThreadData["roleId"]): {
  company: string;
  role: string;
} {
  const role = sampleRoles.find(({ id }) => id === roleId);
  const company = sampleCompanies.find(({ id }) => id === role?.companyId);

  return { company: company?.name ?? "", role: role?.title ?? "" };
}

export function EmailThreadPart({ data }: V2ChatPartProps<EmailThreadData>) {
  const t = useTranslations("V2.Chat.parts.emailThread");

  return (
    <V2ChatCard
      role="group"
      aria-label={t("title", roleTitle(data.roleId))}
      className="gap-4 sm:p-5"
    >
      <div className="flex min-w-0 flex-col gap-4">
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
          <h3 className="min-w-0">
            <span className="block type-v2-small text-v2-muted-foreground">
              {t("label")}
            </span>{" "}
            <span className="block type-v2-body font-semibold text-v2-foreground">
              {t("title", roleTitle(data.roleId))}
            </span>
          </h3>
          <div className="relative">
            <span className="sr-only">{t("labelPrefix")}</span>
            <V2Tag tone="positive">{t(`labels.${data.label}`)}</V2Tag>
          </div>
        </div>
        <ol
          aria-label={t("conversation", { name: data.candidateName })}
          className="flex min-w-0 flex-col gap-3"
        >
          {data.messages.map((message) => (
            <EmailThreadMessageItem
              key={`${message.sender}-${message.sentAt}`}
              asOf={data.asOf}
              candidateName={data.candidateName}
              message={message}
            />
          ))}
        </ol>
        <EmailThreadOutcome
          candidateName={data.candidateName}
          outcome={data.outcome}
        />
      </div>
    </V2ChatCard>
  );
}
