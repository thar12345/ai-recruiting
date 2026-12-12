import { redirect } from "next/navigation";

import {
  clientsHrefFromCompanies,
  clientsQueryOf,
} from "@/features/v2/clients/clients-focus";

/** Companies moved into Clients; an old address lands on the matching view. */
export default async function V2CompaniesPage(
  props: PageProps<"/v2/companies">,
) {
  redirect(clientsHrefFromCompanies(clientsQueryOf(await props.searchParams)));
}
