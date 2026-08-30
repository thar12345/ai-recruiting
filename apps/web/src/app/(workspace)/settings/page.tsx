import { SettingsScreen } from "@/features/settings/components/settings-screen";
import { requireMember } from "@/lib/auth/require-member";

export default async function SettingsPage() {
  await requireMember();

  return <SettingsScreen />;
}
