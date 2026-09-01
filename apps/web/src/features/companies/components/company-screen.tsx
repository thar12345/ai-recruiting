"use client";

import type { CompanySendingDomainSnapshot } from "@provena/application";

import { CompanySendingRegister } from "@/features/companies/components/company-sending-register";
import Link from "next/link";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { ExternalLinkIcon } from "lucide-react";

import { PageHeader } from "@/components/product/page-header";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Textarea } from "@/components/ui/textarea";
import { CompanySuppressionCard } from "@/features/companies/components/company-suppression-card";
import { OrderDomainDialog } from "@/features/companies/components/order-domain-dialog";
import {
  buildSuppressionEntry,
  type SuppressionEntry,
} from "@/features/companies/suppression-entries";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

const brainSections = [
  {
    labelKey: "whatTheyDo",
  },
  {
    labelKey: "stageFunding",
  },
  {
    labelKey: "competitors",
  },
  {
    labelKey: "talentPool",
  },
  {
    labelKey: "sellPoints",
  },
] as const;

type BrainSectionKey = (typeof brainSections)[number]["labelKey"];
type CompanyBrain = Record<BrainSectionKey, string>;

const companyFixtures = {
  warp: {
    brain: {
      whatTheyDo:
        "Warp builds a modern Rust-based terminal and developer productivity platform.",
      stageFunding:
        "Series B · developer tools · growing the first outbound team",
      competitors: "Terminal, iTerm2, Fig, developer productivity platforms",
      talentPool:
        "Early-stage devtools and infrastructure companies with outbound motions",
      sellPoints:
        "Category-defining product, technical buyers, ownership of a new motion",
    },
    name: "Warp",
    initials: "W",
    domain: "warpcareers.com",
    orderedDate: "July 18",
    roles: [
      {
        approved: 2,
        id: "demo-role",
        name: "Sr SDR",
        statusKey: "active",
        target: 3,
      },
      {
        approved: 3,
        id: "founding-ae",
        name: "Founding AE",
        statusKey: "active",
        target: 3,
      },
    ],
    suppression: [
      {
        displayName: "Marcus Lee",
        identifiers: [{ kind: "email", value: "marcus@example.com" }],
        reason: "unsubscribe",
        suppressionId: "fixture-warp-1",
      },
      {
        displayName: "Avery Ross",
        identifiers: [
          { kind: "linkedin_url", value: "linkedin.com/in/avery-ross" },
        ],
        reason: "client_dnc",
        suppressionId: "fixture-warp-2",
      },
    ],
    inboxes: [
      {
        address: "recruiting@warpcareers.com",
        assignment: "Sr SDR",
        safeDate: "August 5",
        status: "warmed",
      },
      {
        address: "talent@warpcareers.com",
        assignment: null,
        safeDate: "September 11",
        status: "warming",
      },
    ],
  },
  "nimbus-health": {
    brain: {
      whatTheyDo:
        "Nimbus Health builds clinical workflow software for specialty care teams.",
      stageFunding:
        "Series A · healthcare software · expanding the product team",
      competitors:
        "Legacy EHR workflows and vertical care operations platforms",
      talentPool:
        "Applied ML and data infrastructure teams in regulated health products",
      sellPoints:
        "Direct clinical impact, complex technical systems, and early product ownership",
    },
    name: "Nimbus Health",
    initials: "NH",
    domain: "nimbushealthcareers.com",
    orderedDate: "August 2",
    roles: [
      {
        approved: 0,
        id: "ml-engineer",
        name: "ML Engineer",
        statusKey: "active",
        target: 3,
      },
    ],
    suppression: [
      {
        displayName: "Taylor Wong",
        identifiers: [{ kind: "email", value: "taylor@example.com" }],
        reason: "bounce",
        suppressionId: "fixture-nimbus-1",
      },
      {
        displayName: "Morgan Patel",
        identifiers: [
          { kind: "linkedin_url", value: "linkedin.com/in/morgan-patel" },
        ],
        reason: "not_interested",
        suppressionId: "fixture-nimbus-2",
      },
    ],
    inboxes: [
      {
        address: "talent@nimbushealthcareers.com",
        assignment: "ML Engineer",
        safeDate: "August 20",
        status: "warmed",
      },
      {
        address: "recruiting@nimbushealthcareers.com",
        assignment: null,
        safeDate: "September 18",
        status: "warming",
      },
    ],
  },
} as const;

export type CompanyScreenProps = {
  companyId?: string;
  /**
   * The Company's stored suppression list and the action that records an
   * addition. Supplied by the page once the Company resolves; absent on the
   * fixture screens, which keep their own list.
   */
  stored?: Readonly<{
    companyId: string;
    persist: (form: {
      displayName: string;
      email: string;
      linkedInUrl: string;
      reasonNote: string;
    }) => void;
    suppressions: readonly SuppressionEntry[];
    /**
     * The Company's sending register: its domains, their inboxes, and which
     * Role holds each. Read-only - ordering creates a Role's campaign version,
     * so it belongs on that Role's Outreach tab.
     */
    domains: readonly CompanySendingDomainSnapshot[];
  }>;
};

function inboxStatusVariant(status: "warmed" | "warming") {
  return status === "warmed" ? ("success" as const) : ("warning" as const);
}

export function CompanyScreen({
  companyId = "warp",
  stored,
}: CompanyScreenProps) {
  const common = useTranslations("Product.Common");
  const t = useTranslations("Product.Company");
  const company =
    companyFixtures[companyId as keyof typeof companyFixtures] ??
    companyFixtures.warp;
  const [brainValues, setBrainValues] = useState<CompanyBrain>(() => ({
    ...company.brain,
  }));
  const [brainDraft, setBrainDraft] = useState<CompanyBrain>(() => ({
    ...company.brain,
  }));
  const [isEditingBrain, setIsEditingBrain] = useState(false);

  function startBrainEdit() {
    setBrainDraft({ ...brainValues });
    setIsEditingBrain(true);
  }

  function cancelBrainEdit() {
    setBrainDraft({ ...brainValues });
    setIsEditingBrain(false);
  }

  function saveBrainEdit() {
    setBrainValues({ ...brainDraft });
    setIsEditingBrain(false);
  }

  return (
    <div className="flex min-h-svh flex-col">
      <PageHeader
        title={
          <span className="flex items-center gap-3">
            <Avatar>
              <AvatarFallback>{company.initials}</AvatarFallback>
            </Avatar>
            <span>{company.name}</span>
            <Badge variant="success">{t("status.active")}</Badge>
          </span>
        }
        action={<Button variant="outline">{common("edit")}</Button>}
      />
      <div className="grid gap-4 p-4 sm:p-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(20rem,1fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          <Card>
            <CardHeader>
              <CardTitle>{t("brain.title")}</CardTitle>
              <CardDescription>{t("brain.description")}</CardDescription>
              <CardAction>
                {isEditingBrain ? (
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={cancelBrainEdit}
                    >
                      {common("cancel")}
                    </Button>
                    <Button type="button" size="sm" onClick={saveBrainEdit}>
                      {t("brain.save")}
                    </Button>
                  </div>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={startBrainEdit}
                  >
                    {common("edit")}
                  </Button>
                )}
              </CardAction>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              {brainSections.map((section, index) => {
                const label = t(`brain.sections.${section.labelKey}`);

                return (
                  <div key={section.labelKey} className="flex flex-col gap-2">
                    {index > 0 ? <Separator /> : null}
                    <div className="flex flex-col gap-1 pt-1">
                      <h2 className="type-table-heading font-semibold tracking-table-heading text-muted-foreground uppercase">
                        {label}
                      </h2>
                      {isEditingBrain ? (
                        <Textarea
                          aria-label={t("brain.editLabel", { section: label })}
                          value={brainDraft[section.labelKey]}
                          onChange={(event) =>
                            setBrainDraft((current) => ({
                              ...current,
                              [section.labelKey]: event.target.value,
                            }))
                          }
                        />
                      ) : (
                        <p>{brainValues[section.labelKey]}</p>
                      )}
                    </div>
                  </div>
                );
              })}
            </CardContent>
          </Card>

          <Card className="gap-0 py-0">
            <CardHeader className="py-4">
              <CardTitle>{t("roles.title")}</CardTitle>
              <CardDescription>{t("roles.description")}</CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("roles.columns.role")}</TableHead>
                    <TableHead>{t("roles.columns.status")}</TableHead>
                    <TableHead>{t("roles.columns.health")}</TableHead>
                    <TableHead>
                      <span className="sr-only">
                        {t("roles.columns.actions")}
                      </span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {company.roles.map((role) => (
                    <TableRow key={role.id}>
                      <TableCell className="font-medium">{role.name}</TableCell>
                      <TableCell>
                        <Badge variant="success">
                          {t(`status.${role.statusKey}`)}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        {t("roles.health", {
                          approved: role.approved,
                          target: role.target,
                        })}
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          render={<Link href={`/roles/${role.id}`} />}
                          nativeButton={false}
                          variant="ghost"
                          size="sm"
                        >
                          {t("roles.open")}
                          <ExternalLinkIcon data-icon="inline-end" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          <Card>
            <CardHeader>
              <CardTitle>{t("infrastructure.title")}</CardTitle>
              <CardDescription>
                {stored === undefined
                  ? t("infrastructure.description")
                  : t("infrastructure.registerDescription")}
              </CardDescription>
              {/*
                PRD V1-OUT-1, amended: ordering creates the Role's campaign
                version, and a Company page has no Role in context. With stored
                data the card is a read-only register; a Role orders from its
                Outreach tab.
              */}
              {stored === undefined ? (
                <CardAction>
                  <OrderDomainDialog
                    company={company.name}
                    domain={company.domain}
                    inbox={company.inboxes[0].address}
                    sender="Hayk G."
                    triggerLabel={t("infrastructure.order")}
                  />
                </CardAction>
              ) : null}
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              {stored === undefined ? null : (
                <CompanySendingRegister domains={stored.domains} />
              )}
              {stored !== undefined ? null : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-col gap-0.5">
                      <span className="font-medium">{company.domain}</span>
                      <span className="text-xs text-muted-foreground">
                        {t("infrastructure.ordered", {
                          date: company.orderedDate,
                        })}
                      </span>
                    </div>
                    <Badge variant="success">
                      {t("infrastructure.warmed")}
                    </Badge>
                  </div>
                  <Separator />
                  <div className="flex flex-col gap-3">
                    {company.inboxes.map((inbox) => (
                      <div
                        key={inbox.address}
                        className="flex flex-wrap items-center justify-between gap-2"
                      >
                        <div className="flex flex-col gap-0.5">
                          <span className="font-medium">{inbox.address}</span>
                          <span className="text-xs text-muted-foreground">
                            {inbox.assignment ?? t("infrastructure.unassigned")}
                          </span>
                          <span className="text-xs text-muted-foreground">
                            {t("infrastructure.safeDate", {
                              date: inbox.safeDate,
                            })}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge variant={inboxStatusVariant(inbox.status)}>
                            {inbox.status === "warmed"
                              ? t("infrastructure.warmed")
                              : t("infrastructure.warming")}
                          </Badge>
                          <Badge variant="outline">
                            {t("infrastructure.cap", { count: 30 })}
                          </Badge>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </CardContent>
          </Card>

          <CompanySuppressionCard
            companyId={stored?.companyId ?? companyId}
            companyName={company.name}
            entries={
              stored?.suppressions ??
              company.suppression
                .map(buildSuppressionEntry)
                .filter((entry) => entry !== null)
            }
            {...(stored === undefined ? {} : { persist: stored.persist })}
          />
        </div>
      </div>
    </div>
  );
}
