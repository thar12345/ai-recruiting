import type { Metadata } from "next";
import { connection } from "next/server";

import { loadClientConnectConsentData } from "@/features/client-connect/client-connect-consent-data";
import { ClientConnectConsent } from "@/features/client-connect/components/client-connect-consent";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function ClientConnectConsentPage({
  params,
}: {
  params: Promise<{ handle: string }>;
}) {
  await connection();
  const { handle } = await params;
  const data = await loadClientConnectConsentData(handle);
  return <ClientConnectConsent data={data} />;
}
