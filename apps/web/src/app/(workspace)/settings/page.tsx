import { SettingsScreen } from "@/features/settings/components/settings-screen";
import { loadSettingsConnectionData } from "@/features/settings/settings-connection-data";
import { loadSettingsMemberData } from "@/features/settings/settings-member-data";
import { requireMember } from "@/lib/auth/require-member";

export default async function SettingsPage() {
  await requireMember();
  const [data, connection] = await Promise.all([
    loadSettingsMemberData(),
    loadSettingsConnectionData(),
  ]);

  return (
    <SettingsScreen
      connection={connection}
      currentMemberId={data.currentMemberId}
      members={data.members}
    />
  );
}
