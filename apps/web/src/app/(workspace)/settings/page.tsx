import { SettingsScreen } from "@/features/settings/components/settings-screen";
import { loadSettingsConnectionData } from "@/features/settings/settings-connection-data";
import { loadSettingsEnrichmentData } from "@/features/settings/settings-enrichment-data";
import { loadSettingsMemberData } from "@/features/settings/settings-member-data";
import { loadSettingsSendingHealthData } from "@/features/settings/settings-sending-health-data";
import { requireMember } from "@/lib/auth/require-member";

export default async function SettingsPage() {
  await requireMember();
  const [data, connection, enrichment, sendingHealth] = await Promise.all([
    loadSettingsMemberData(),
    loadSettingsConnectionData(),
    loadSettingsEnrichmentData(),
    loadSettingsSendingHealthData(),
  ]);

  return (
    <SettingsScreen
      connection={connection}
      enrichment={enrichment}
      currentMemberId={data.currentMemberId}
      members={data.members}
      sendingHealth={sendingHealth}
    />
  );
}
