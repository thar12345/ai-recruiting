import { SettingsScreen } from "@/features/settings/components/settings-screen";
import { loadSettingsConnectionData } from "@/features/settings/settings-connection-data";
import { loadSettingsCrustCapabilityData } from "@/features/settings/settings-crust-capability-data";
import { loadSettingsEnrichmentData } from "@/features/settings/settings-enrichment-data";
import { loadSettingsMemberData } from "@/features/settings/settings-member-data";
import { loadSettingsSendingHealthData } from "@/features/settings/settings-sending-health-data";
import { loadSettingsSlackData } from "@/features/settings/settings-slack-data";
import { triageInboxEnabled } from "@/features/triage/triage-runtime-availability.server";
import { requireMember } from "@/lib/auth/require-member";

export default async function SettingsPage() {
  await requireMember();
  const [
    data,
    connection,
    enrichment,
    crustCapabilities,
    sendingHealth,
    slack,
  ] = await Promise.all([
    loadSettingsMemberData(),
    loadSettingsConnectionData(),
    loadSettingsEnrichmentData(),
    loadSettingsCrustCapabilityData(),
    loadSettingsSendingHealthData(),
    loadSettingsSlackData(),
  ]);

  return (
    <SettingsScreen
      connection={connection}
      crustCapabilities={crustCapabilities}
      enrichment={enrichment}
      currentMemberId={data.currentMemberId}
      members={data.members}
      sendingHealth={sendingHealth}
      slack={slack}
      triageInboxEnabled={triageInboxEnabled()}
    />
  );
}
