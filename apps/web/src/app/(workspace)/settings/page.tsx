import { SettingsScreen } from "@/features/settings/components/settings-screen";
import { loadSettingsConnectionData } from "@/features/settings/settings-connection-data";
import { loadSettingsEnrichmentData } from "@/features/settings/settings-enrichment-data";
import { loadSettingsMemberData } from "@/features/settings/settings-member-data";
import { requireMember } from "@/lib/auth/require-member";

export default async function SettingsPage() {
  await requireMember();
  const [data, connection, enrichment] = await Promise.all([
    loadSettingsMemberData(),
    loadSettingsConnectionData(),
    loadSettingsEnrichmentData(),
  ]);

  return (
    <SettingsScreen
      connection={connection}
      enrichment={enrichment}
      currentMemberId={data.currentMemberId}
      members={data.members}
    />
  );
}
