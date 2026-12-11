import type { Metadata } from "next";
import { connection } from "next/server";

import { loadPublicBookingInvitationData } from "@/features/booking-sync/booking-sync-data";
import {
  otherProviderRefusalQuery,
  readSignInRefusal,
} from "@/features/booking-sync/booking-sync-view";
import { PublicBookingConnection } from "@/features/booking-sync/components/public-booking-connection";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function BookingConnectionPage(
  props: PageProps<"/connect/calendar/[token]">,
) {
  await connection();
  const { token } = await props.params;
  const searchParams = await props.searchParams;
  const data = await loadPublicBookingInvitationData(token);
  return (
    <PublicBookingConnection
      data={data}
      token={token}
      refusedForOtherProvider={
        searchParams[otherProviderRefusalQuery.name] ===
        otherProviderRefusalQuery.value
      }
      signInRefusal={readSignInRefusal(
        searchParams[otherProviderRefusalQuery.name],
      )}
    />
  );
}
