import type { Route } from "next";
import Link from "next/link";
import { useTranslations } from "next-intl";

/**
 * What a Role in the Role personas mode shows on the Beta screens in place of the switch, the cycle
 * controls and the Searches tab: one line saying it runs on the new sourcing, and the way there.
 */
export function AutonomousSourcingRolePersonasLink({
  roleId,
  roleTitle,
}: Readonly<{ roleId: string; roleTitle: string }>) {
  const t = useTranslations("Product.AutonomousSourcing.rolePersonas");

  return (
    <p className="type-body">
      {t("line")}{" "}
      <Link
        className="font-medium underline underline-offset-4"
        href={`/v2/sourcing?role=${roleId}` as Route}
      >
        {t("link", { role: roleTitle })}
      </Link>
    </p>
  );
}
