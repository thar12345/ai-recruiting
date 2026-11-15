"use client";

import type { ClientMailboxesData } from "@/features/outreach/client-mailbox-view";
import type {
  CompanySendingDomainSnapshot,
  CompanySuppressionListEntry,
} from "@provena/application";
import { useActionState, useTransition } from "react";

import { CompanyOperationsPanel } from "@/features/companies/components/company-operations-panel";
import {
  idleSuppressionMutationState,
  type SuppressionMutationState,
} from "@/features/companies/suppression-action-state";
import { addCompanySuppressionAction } from "@/features/companies/suppression-actions";
import { toSuppressionEntries } from "@/features/companies/suppression-entries";

export type CompanyOperationsIslandProps = Readonly<{
  clientMailboxes?: ClientMailboxesData;
  mailboxRoles?: readonly Readonly<{ roleId: string; title: string }>[] | null;
  companyId: string;
  companyName: string;
  companySlug: string;
  domains: readonly CompanySendingDomainSnapshot[];
  suppressions: readonly CompanySuppressionListEntry[];
}>;

export function CompanyOperationsIsland({
  clientMailboxes,
  mailboxRoles,
  companyId,
  companyName,
  companySlug,
  domains,
  suppressions,
}: CompanyOperationsIslandProps) {
  const [, submit] = useActionState<SuppressionMutationState, FormData>(
    addCompanySuppressionAction,
    idleSuppressionMutationState,
  );
  const [, startSubmit] = useTransition();

  return (
    <CompanyOperationsPanel
      {...(clientMailboxes === undefined ? {} : { clientMailboxes })}
      {...(mailboxRoles === undefined ? {} : { mailboxRoles })}
      companyId={companyId}
      companyName={companyName}
      domains={domains}
      persist={(form) => {
        const data = new FormData();
        data.set("companyId", companyId);
        data.set("companySlug", companySlug);
        data.set("displayName", form.displayName);
        data.set("email", form.email);
        data.set("linkedInUrl", form.linkedInUrl);
        data.set("reasonNote", form.reasonNote);
        startSubmit(() => submit(data));
      }}
      suppressions={toSuppressionEntries(suppressions)}
    />
  );
}
