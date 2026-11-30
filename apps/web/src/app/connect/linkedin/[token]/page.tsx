import type { Metadata } from "next";
import { connection } from "next/server";
import { loadPublicLinkedInInvitationData } from "@/features/outreach/client-linkedin-data";
import { PublicLinkedInConnection } from "@/features/outreach/components/public-linkedin-connection";
export const metadata: Metadata = {
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};
export default async function LinkedInConnectionPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  await connection();
  const { token } = await params;
  return (
    <PublicLinkedInConnection
      token={token}
      data={await loadPublicLinkedInInvitationData(token)}
    />
  );
}
