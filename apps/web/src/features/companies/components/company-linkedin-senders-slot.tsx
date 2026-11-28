import { useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { loadCompanyLinkedInIncidentsData } from "@/features/companies/company-linkedin-incident-data";
import { CompanyLinkedInSendersCard } from "@/features/companies/components/company-linkedin-senders-card";

/**
 * The Company page's LinkedIn sender incidents, on their own Suspense
 * boundary. With no unresolved incident nothing is drawn; a failed read draws
 * an unavailable card, never an empty one.
 */
export async function CompanyLinkedInSendersSlot({
  companyId,
  name,
}: Readonly<{ companyId: string; name: string }>) {
  const state = await loadCompanyLinkedInIncidentsData({ companyId, name });
  if (state.status === "unavailable")
    return <CompanyLinkedInSendersUnavailable />;
  if (state.view.incidents.length === 0) return null;
  return <CompanyLinkedInSendersCard view={state.view} />;
}

export function CompanyLinkedInSendersUnavailable() {
  const t = useTranslations("Product.Companies.linkedinSenders");
  return (
    <Card
      id="linkedin-senders"
      role="region"
      aria-labelledby="linkedin-senders-title"
      data-linkedin-senders-card="unavailable"
    >
      <CardHeader>
        <CardTitle>
          <h2 id="linkedin-senders-title">{t("title")}</h2>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <Alert variant="destructive">
          <AlertTitle>{t("unavailable.title")}</AlertTitle>
          <AlertDescription>{t("unavailable.description")}</AlertDescription>
        </Alert>
      </CardContent>
    </Card>
  );
}
