import { getTranslations } from "next-intl/server";

import { PageState } from "@/components/page-state";
import { Button } from "@/components/ui/button";
import { signOut } from "@/lib/auth/actions";

export default async function NotAuthorizedPage() {
  const t = await getTranslations("Product.Auth");

  return (
    <PageState
      title={t("notAuthorized.title")}
      action={
        <form action={signOut}>
          <Button type="submit" variant="link">
            {t("signOut")}
          </Button>
        </form>
      }
    />
  );
}
