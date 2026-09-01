"use client";

import { useActionState, useTransition } from "react";

import { CompanyScreen } from "@/features/companies/components/company-screen";
import { addCompanySuppressionAction } from "@/features/companies/suppression-actions";
import {
  idleSuppressionMutationState,
  type SuppressionMutationState,
} from "@/features/companies/suppression-action-state";
import type { CompanyPageView } from "@/features/companies/company-page-data";
import { toSuppressionEntries } from "@/features/companies/suppression-entries";

/**
 * The Company page over stored data.
 *
 * The suppression card renders the list the server supplied and hands each
 * addition to the Server Action, which revalidates this route - so the list a
 * CPL sees afterwards is the stored one rather than a local guess that could
 * disagree with what the cascade actually decided.
 */
export function CompanyStoredScreen({
  view,
}: Readonly<{ view: CompanyPageView }>) {
  const [, submit] = useActionState<SuppressionMutationState, FormData>(
    addCompanySuppressionAction,
    idleSuppressionMutationState,
  );
  // useActionState's dispatch has to run inside a transition when it is called
  // from an event handler rather than a form action, or React drops it.
  const [, startSubmit] = useTransition();

  return (
    <CompanyScreen
      companyId={view.slug}
      stored={{
        companyId: view.companyId,
        domains: view.domains,
        persist: (form) => {
          const data = new FormData();
          data.set("companyId", view.companyId);
          data.set("companySlug", view.slug);
          data.set("displayName", form.displayName);
          data.set("email", form.email);
          data.set("linkedInUrl", form.linkedInUrl);
          data.set("reasonNote", form.reasonNote);
          startSubmit(() => submit(data));
        },
        suppressions: toSuppressionEntries(view.suppressions),
      }}
    />
  );
}
