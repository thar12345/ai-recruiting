import type { SuppressionMutationState } from "../suppression-action-state";
import { ConnectClientEmailDialog } from "@/features/outreach/components/client-mailbox-dialogs";
import { ClientMailboxInventory } from "@/features/outreach/components/client-mailbox-card";
import type { ClientMailboxesData } from "@/features/outreach/client-mailbox-view";
import type { CompanySendingDomainSnapshot } from "@provena/application";
import { useTranslations } from "next-intl";

import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { CompanySendingRegister } from "@/features/companies/components/company-sending-register";
import { CompanySuppressionCard } from "@/features/companies/components/company-suppression-card";
import type { SuppressionEntry } from "@/features/companies/suppression-entries";

export type CompanyOperationsPanelProps = Readonly<{
  mutationState?: SuppressionMutationState;
  pending?: boolean;
  clientMailboxes?: ClientMailboxesData;
  mailboxRoles?: readonly Readonly<{ roleId: string; title: string }>[] | null;
  companyId: string;
  companyName: string;
  domains: readonly CompanySendingDomainSnapshot[];
  persist: (form: {
    displayName: string;
    email: string;
    linkedInUrl: string;
    reasonNote: string;
  }) => Promise<SuppressionMutationState>;
  suppressions: readonly SuppressionEntry[];
}>;

export function CompanyOperationsPanel({
  clientMailboxes,
  mailboxRoles,
  companyId,
  companyName,
  domains,
  persist,
  mutationState,
  pending,
  suppressions,
}: CompanyOperationsPanelProps) {
  const t = useTranslations("Product.Company.infrastructure");
  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>{t("title")}</CardTitle>
          <CardDescription>{t("registerDescription")}</CardDescription>
          <CardAction className="col-start-1 row-span-1 row-start-3 mt-2 justify-self-start sm:col-start-2 sm:row-span-2 sm:row-start-1 sm:mt-0 sm:justify-self-end">
            <ConnectClientEmailDialog scope={{ companyId, roleId: null }} />
          </CardAction>
        </CardHeader>
        <CardContent className="flex min-w-0 flex-col gap-5">
          <CompanySendingRegister domains={domains} />
          <ClientMailboxInventory
            data={clientMailboxes ?? { status: "unavailable" }}
            roles={mailboxRoles ?? null}
          />
        </CardContent>
      </Card>
      <CompanySuppressionCard
        companyId={companyId}
        companyName={companyName}
        entries={suppressions}
        persist={persist}
        {...(mutationState === undefined ? {} : { mutationState })}
        {...(pending === undefined ? {} : { pending })}
      />
    </>
  );
}
