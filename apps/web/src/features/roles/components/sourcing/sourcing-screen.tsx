import { useTranslations } from "next-intl";

import type { SourcingWorkspaceData } from "@/features/roles/sourcing-data";
import { SourcingChat } from "@/features/roles/components/sourcing/sourcing-chat";
import { SourcingControls } from "@/features/roles/components/sourcing/sourcing-controls";
import { SourcingResults } from "@/features/roles/components/sourcing/sourcing-results";
import { SourcingStrategy } from "@/features/roles/components/sourcing/sourcing-strategy";
import { SourcingUnavailableCard } from "@/features/roles/components/sourcing/sourcing-unavailable-card";

/**
 * The Role Sourcing tab: the stored strategy in place of the fixture-backed
 * preview. Chat and approval are live (F3, F5); running a search remains out
 * of scope (F6) and Run renders as an honest, disabled surface rather than
 * sample data.
 *
 * This is server composition: the field catalog, the compiler and every
 * chip's data crossed the server/client boundary already in
 * `sourcing-view-model.ts`, so only the interactive cards need to be Client
 * Components at all.
 */
export function SourcingScreen({
  archived,
  data,
}: {
  archived: boolean;
  data: SourcingWorkspaceData;
}) {
  const t = useTranslations("Product.Role.sourcing");

  if (data.status !== "ready") {
    return <SourcingUnavailableCard />;
  }

  return (
    <section
      aria-label={t("chat.title")}
      data-slot="sourcing-workspace"
      className="flex min-w-0 flex-col gap-4"
    >
      <div className="grid min-w-0 gap-4 lg:h-144 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <SourcingChat archived={archived} view={data.view} />
        <SourcingStrategy view={data.view} archived={archived} />
      </div>

      <SourcingControls archived={archived} view={data.view} />

      <SourcingResults />
    </section>
  );
}
