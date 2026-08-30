import { getTranslations } from "next-intl/server";

import { Button } from "@/components/ui/button";
import { signOut } from "@/lib/auth/actions";

export default async function NotAuthorizedPage() {
  const t = await getTranslations("Product.Auth");

  return (
    <main className="flex min-h-svh items-center justify-center p-6">
      <section
        aria-labelledby="not-authorized-title"
        className="flex w-full max-w-56 flex-col items-center gap-2.5 text-center"
      >
        <h1
          className="font-heading type-section-title font-semibold"
          id="not-authorized-title"
        >
          {t("notAuthorized.title")}
        </h1>
        <p className="type-body text-muted-foreground">
          {t("notAuthorized.description")}
        </p>
        <form action={signOut}>
          <Button size="xs" type="submit" variant="underlined-link">
            {t("signOut")}
          </Button>
        </form>
      </section>
    </main>
  );
}
