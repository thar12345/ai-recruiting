import Image from "next/image";
import { getTranslations } from "next-intl/server";

import { ProvenaMark } from "@/components/product/provena-mark";
import { Button } from "@/components/ui/button";
import { signInWithGoogle } from "@/lib/auth/actions";

export default async function LoginPage() {
  const t = await getTranslations("Product.Auth");

  return (
    <main className="relative isolate flex min-h-svh items-center justify-center overflow-hidden bg-sidebar p-6">
      {/* The landing page's night sky, so signing in continues the website. */}
      <Image
        src="/brand/login-night-sky.webp"
        alt=""
        width={1724}
        height={1035}
        priority
        sizes="100vw"
        className="absolute inset-0 -z-10 size-full object-cover"
      />
      <div className="flex w-full max-w-sm flex-col items-center gap-6 text-center">
        <ProvenaMark
          alt={t("appName")}
          className="size-12"
          priority
          surface="sidebar"
        />
        <form action={signInWithGoogle}>
          {/* The landing page's pale-blue action on the dark sky, in both themes. */}
          <Button
            type="submit"
            size="lg"
            className="bg-sidebar-primary text-sidebar-primary-foreground hover:bg-sidebar-primary/85 focus-visible:ring-sidebar-ring"
          >
            {/* Google requires the G mark to remain in its official colors. */}
            <Image
              src="/brand/google-g.png"
              alt=""
              width={200}
              height={204}
              className="h-4 w-auto"
              data-icon="inline-start"
              data-slot="google-mark"
              aria-hidden="true"
              unoptimized
            />
            {t("signIn")}
          </Button>
        </form>
      </div>
    </main>
  );
}
