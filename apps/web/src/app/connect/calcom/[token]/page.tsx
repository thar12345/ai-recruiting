import type { Metadata } from "next";
import { connection } from "next/server";

import { loadPublicCalcomInvitationData } from "@/features/calcom/calcom-data";
import { PublicCalcomConnection } from "@/features/calcom/components/public-calcom-connection";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function CalcomConnectionPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  await connection();
  const { token } = await params;
  const data = await loadPublicCalcomInvitationData(token);
  return <PublicCalcomConnection data={data} token={token} />;
}
