import type { Metadata } from "next";
import { connection } from "next/server";

import { loadPublicClientConnectInvitationData } from "@/features/client-connect/client-connect-data";
import { PublicClientConnect } from "@/features/client-connect/components/public-client-connect";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function ClientConnectPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  await connection();
  const { token } = await params;
  const data = await loadPublicClientConnectInvitationData(token);
  return <PublicClientConnect data={data} />;
}
