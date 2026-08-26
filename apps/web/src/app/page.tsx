import { getTranslations } from "next-intl/server";

import { LocaleSwitcher } from "@/components/locale-switcher";
import { Badge } from "@/components/ui/badge";

export default async function Home() {
  const app = await getTranslations("App");
  const page = await getTranslations("HomePage");

  return (
    <main className="flex min-h-svh items-center justify-center p-6">
      <section className="flex w-full max-w-md flex-col gap-4">
        <Badge variant="secondary">{page("status")}</Badge>
        <div className="flex flex-col gap-2">
          <h1 className="font-heading text-3xl font-semibold tracking-tight">
            {app("name")}
          </h1>
          <p className="text-muted-foreground">{page("description")}</p>
        </div>
        <LocaleSwitcher />
      </section>
    </main>
  );
}
