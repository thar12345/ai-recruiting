import { SettingsScreen } from "@/features/settings/components/settings-screen";
import { loadSettingsMemberData } from "@/features/settings/settings-member-data";
import { requireMember } from "@/lib/auth/require-member";

export default async function SettingsPage() {
  await requireMember();
  const data = await loadSettingsMemberData();

  return (
    <SettingsScreen
      currentMemberId={data.currentMemberId}
      members={data.members}
    />
  );
}
