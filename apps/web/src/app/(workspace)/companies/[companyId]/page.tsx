import { Suspense } from "react";
import { notFound } from "next/navigation";

import { CompanyBrainSlot } from "@/features/company-brain/company-brain-slot";
import { CompanyBrainPanelSkeleton } from "@/features/company-brain/company-brain-panel";
import { CompanyRolesSlot } from "@/features/company-brain/company-roles-slot";
import { CompanyRolesTableSkeleton } from "@/features/company-brain/company-roles-table";
import { loadCompanyIdentityData } from "@/features/companies/company-page-data";
import {
  CompanyClientStageSkeleton,
  CompanyClientStageSlot,
} from "@/features/companies/components/company-client-stage-slot";
import {
  CompanyDataUsePolicySkeleton,
  CompanyDataUsePolicySlot,
} from "@/features/companies/components/company-data-use-policy-slot";
import {
  CompanyIdentityUnavailablePage,
  CompanyLivePage,
} from "@/features/companies/components/company-live-page";
import { CompanyLinkedInSendersSlot } from "@/features/companies/components/company-linkedin-senders-slot";
import {
  CompanyOperationsSkeleton,
  CompanyOperationsSlot,
} from "@/features/companies/components/company-operations-slot";
import {
  CompanySlackChannelSkeleton,
  CompanySlackChannelSlot,
} from "@/features/companies/components/company-slack-channel-slot";
import {
  CompanyBookingSyncSkeleton,
  CompanyBookingSyncSlot,
} from "@/features/booking-sync/components/company-booking-sync-slot";
import { requireMember } from "@/lib/auth/require-member";

export default async function CompanyPage(
  props: PageProps<"/companies/[companyId]">,
) {
  await requireMember();
  const { companyId: slug } = await props.params;
  const identityState = await loadCompanyIdentityData(slug);
  if (identityState.status === "not_found") notFound();
  if (identityState.status === "unavailable") {
    return <CompanyIdentityUnavailablePage />;
  }
  const { identity } = identityState;

  return (
    <CompanyLivePage
      identity={identity}
      brain={
        <Suspense fallback={<CompanyBrainPanelSkeleton />}>
          <CompanyBrainSlot
            companyId={identity.companyId}
            companySlug={identity.slug}
          />
        </Suspense>
      }
      roles={
        <Suspense fallback={<CompanyRolesTableSkeleton />}>
          <CompanyRolesSlot companyId={identity.companyId} />
        </Suspense>
      }
      clientStage={
        <Suspense
          fallback={<CompanyClientStageSkeleton company={identity.name} />}
        >
          <CompanyClientStageSlot
            companyId={identity.companyId}
            name={identity.name}
            slug={identity.slug}
          />
        </Suspense>
      }
      dataUse={
        <Suspense
          fallback={<CompanyDataUsePolicySkeleton company={identity.name} />}
        >
          <CompanyDataUsePolicySlot
            companyId={identity.companyId}
            name={identity.name}
            slug={identity.slug}
          />
        </Suspense>
      }
      operations={
        <>
          <Suspense
            fallback={<CompanySlackChannelSkeleton company={identity.name} />}
          >
            <CompanySlackChannelSlot
              companyId={identity.companyId}
              name={identity.name}
              slug={identity.slug}
            />
          </Suspense>
          <Suspense fallback={<CompanyBookingSyncSkeleton />}>
            <CompanyBookingSyncSlot companyId={identity.companyId} />
          </Suspense>
          {/* Usually empty, so it loads without a placeholder that would flash. */}
          <Suspense fallback={null}>
            <CompanyLinkedInSendersSlot
              companyId={identity.companyId}
              name={identity.name}
            />
          </Suspense>
          <Suspense fallback={<CompanyOperationsSkeleton />}>
            <CompanyOperationsSlot
              companyId={identity.companyId}
              slug={identity.slug}
            />
          </Suspense>
        </>
      }
    />
  );
}
