import { SettingsScreen } from "@/features/settings/components/settings-screen";
import { loadSettingsConnectionData } from "@/features/settings/settings-connection-data";
import { loadSettingsCrustCapabilityData } from "@/features/settings/settings-crust-capability-data";
import { loadSettingsEnrichmentData } from "@/features/settings/settings-enrichment-data";
import { loadSettingsMemberData } from "@/features/settings/settings-member-data";
import { requireMember } from "@/lib/auth/require-member";

export default async function SettingsPage() {
  await requireMember();
  const [data, connection, enrichment, crustCapabilities] = await Promise.all([
    loadSettingsMemberData(),
    loadSettingsConnectionData(),
    loadSettingsEnrichmentData(),
    loadSettingsCrustCapabilityData(),
  ]);

  return (
    <SettingsScreen
      connection={connection}
      crustCapabilities={crustCapabilities}
      enrichment={enrichment}
      currentMemberId={data.currentMemberId}
      members={data.members}
    />
  );
}
