import { ReviewScreen } from "@/features/roles/components/review-screen";
import { requireMember } from "@/lib/auth/require-member";

export default async function RoleReviewPage() {
  await requireMember();

  return <ReviewScreen />;
}
