import type { Metadata } from "next";
import { connection } from "next/server";
import { loadPublicMailboxInvitationData } from "@/features/outreach/client-mailbox-data";
import { PublicMailboxConnection } from "@/features/outreach/components/public-mailbox-connection";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function MailboxConnectionPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  await connection();
  const { token } = await params;
  const data = await loadPublicMailboxInvitationData(token, "connect");
  return <PublicMailboxConnection data={data} token={token} kind="connect" />;
}
