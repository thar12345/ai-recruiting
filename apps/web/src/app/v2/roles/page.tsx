import { redirect } from "next/navigation";

import {
  clientsHrefFromRoles,
  clientsQueryOf,
} from "@/features/v2/clients/clients-focus";

/** Roles moved into Clients; an old address lands on the matching view. */
export default async function V2RolesPage(props: PageProps<"/v2/roles">) {
  redirect(clientsHrefFromRoles(clientsQueryOf(await props.searchParams)));
}
