"use client";

import {
  Fragment,
  useEffect,
  useId,
  useRef,
  useState,
  useTransition,
} from "react";
import type { Route } from "next";
import Link from "next/link";
import { useTranslations } from "next-intl";
import type { RoleReadinessProjection } from "@provena/domain";
import {
  ArrowRightIcon,
  CheckIcon,
  CircleAlertIcon,
  CircleCheckBigIcon,
  CircleIcon,
  Clock3Icon,
  CopyIcon,
  ExternalLinkIcon,
  FileTextIcon,
  InboxIcon,
  Link2Icon,
  PencilIcon,
  RefreshCwIcon,
  SaveIcon,
  SparklesIcon,
  UploadIcon,
  UserRoundIcon,
  XIcon,
} from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Textarea } from "@/components/ui/textarea";
import {
  RoleBrainLiveCard,
  type RoleBrainLiveView,
} from "@/features/roles/role-brain/role-brain-live-card";
import {
  RoleTranscriptCard,
  type RoleTranscriptView,
} from "@/features/roles/role-brain/role-transcript-card";
import {
  pipelineStages,
  roleOverviewFixture,
  roleOverviewModelsByState,
  type RoleBrainStatus,
  type RoleLifecycleStatus,
  type RoleOverviewModel,
  type RoleTranscriptStatus,
  type RoleWorkspaceState,
} from "@/features/roles/overview-fixtures";
import { cn } from "@/lib/utils";
import { ArchiveRoleCard } from "@/features/roles/components/archive-role-card";
import { updateRoleHiringManagerAction } from "@/features/roles/role-hiring-manager-actions";
import { updateRoleSchedulingUrlAction } from "@/features/roles/role-scheduling-actions";

export type {
  RoleBrainStatus,
  RoleLifecycleStatus,
  RoleOverviewModel,
  RoleSetupState,
  RoleTranscriptStatus,
  RoleWorkspaceState,
} from "@/features/roles/overview-fixtures";

export type RolePropertyId =
  | "company"
  | "hiring-manager"
  | "job-description"
  | "scheduling-link"
  | "slack-channel"
  | "weekly-target"
  | "client-review";

export type RoleBrainSectionId =
  | "must-haves"
  | "nice-to-haves"
  | "anti-patterns"
  | "target-backgrounds"
  | "sell-points"
  | "comp-band"
  | "location"
  | "seniority";

type RoleProperty = {
  id: RolePropertyId;
  label: string;
  value: string;
  inputType: "number" | "text" | "url";
  editable?: boolean;
  editValue?: number | string;
  href?: string;
};

export type PersistedRoleSetup = Readonly<{
  hiringManagerEmail: string | null;
  hiringManagerName: string | null;
  jobDescription: Readonly<{
    sourceKind: "pasted_text" | "uploaded_file" | "url";
    sourceUrl: string | null;
    versionId: string;
  }> | null;
  schedulingUrl: string | null;
  slackChannelConfigured: boolean;
  weeklyApprovalTarget: number;
}>;

type Submission = (typeof roleOverviewFixture.submissions)[number];
type PipelineCandidate = (typeof roleOverviewFixture.pipeline)[number];

function RolePropertiesCard({
  companyName,
  detailsAvailable,
  model,
  initialEditingPropertyId,
  roleId,
  setup,
}: {
  companyName: string;
  detailsAvailable: boolean;
  model: RoleOverviewModel;
  initialEditingPropertyId?: RolePropertyId | undefined;
  roleId?: string | undefined;
  setup?: PersistedRoleSetup | undefined;
}) {
  const t = useTranslations("Product.Role");
  const fixture = roleOverviewFixture.role;
  const [editingPropertyId, setEditingPropertyId] =
    useState<RolePropertyId | null>(initialEditingPropertyId ?? null);
  const [schedulingDraft, setSchedulingDraft] = useState(
    setup?.schedulingUrl ?? "",
  );
  const [schedulingError, setSchedulingError] = useState<string | null>(null);
  const [schedulingPending, startSchedulingTransition] = useTransition();
  function saveSchedulingLink() {
    if (roleId === undefined || setup === undefined) return;
    const form = new FormData();
    form.set("roleId", roleId);
    form.set("expectedSchedulingUrl", setup.schedulingUrl ?? "");
    form.set("schedulingUrl", schedulingDraft);
    setSchedulingError(null);
    startSchedulingTransition(async () => {
      const result = await updateRoleSchedulingUrlAction(form);
      if (result.status === "updated") {
        setEditingPropertyId(null);
      } else {
        setSchedulingError(
          t(`overview.properties.schedulingErrors.${result.status}`),
        );
      }
    });
  }
  // The pair the Member saw when editing began; a refresh while the editor is
  // open must not move it, or a concurrent change would be overwritten.
  const [hiringManagerDraft, setHiringManagerDraft] = useState({
    email: setup?.hiringManagerEmail ?? "",
    expectedEmail: setup?.hiringManagerEmail ?? "",
    expectedName: setup?.hiringManagerName ?? "",
    name: setup?.hiringManagerName ?? "",
  });
  const [hiringManagerError, setHiringManagerError] = useState<Readonly<{
    field: "email" | "name" | null;
    message: string;
  }> | null>(null);
  const [hiringManagerPending, startHiringManagerTransition] = useTransition();
  const hiringManagerErrorId = useId();
  function saveHiringManager() {
    if (roleId === undefined || setup === undefined) return;
    const form = new FormData();
    form.set("roleId", roleId);
    form.set("expectedHiringManagerName", hiringManagerDraft.expectedName);
    form.set("expectedHiringManagerEmail", hiringManagerDraft.expectedEmail);
    form.set("hiringManagerName", hiringManagerDraft.name);
    form.set("hiringManagerEmail", hiringManagerDraft.email);
    setHiringManagerError(null);
    startHiringManagerTransition(async () => {
      const result = await updateRoleHiringManagerAction(form);
      if (result.status === "updated") {
        setEditingPropertyId(null);
      } else {
        setHiringManagerError({
          field:
            result.status === "invalid_name"
              ? "name"
              : result.status === "invalid_email"
                ? "email"
                : null,
          message: t(
            `overview.properties.hiringManagerErrors.${result.status}`,
          ),
        });
      }
    });
  }
  const description =
    setup !== undefined
      ? t("overview.properties.persistedDescription")
      : detailsAvailable
        ? t("overview.properties.description")
        : t("overview.properties.unavailableDescription");
  const companyProperty: RoleProperty = {
    id: "company",
    label: t("overview.properties.fields.company"),
    value: companyName,
    inputType: "text",
    editable: detailsAvailable && setup === undefined,
  };
  const properties: RoleProperty[] =
    setup !== undefined
      ? [
          companyProperty,
          {
            id: "hiring-manager",
            label: t("overview.properties.fields.hiringManager"),
            value:
              setup.hiringManagerName !== null &&
              setup.hiringManagerEmail !== null
                ? t("overview.properties.hiringManagerValue", {
                    name: setup.hiringManagerName,
                    email: setup.hiringManagerEmail,
                  })
                : (setup.hiringManagerName ??
                  setup.hiringManagerEmail ??
                  t("overview.properties.notProvided")),
            inputType: "text",
            editable:
              roleId !== undefined && model.lifecycleStatus !== "archived",
          },
          {
            id: "job-description",
            label: t("overview.properties.fields.jobDescription"),
            value:
              setup.jobDescription?.sourceUrl ??
              (setup.jobDescription === null
                ? t("overview.properties.notProvided")
                : setup.jobDescription.sourceKind === "uploaded_file"
                  ? t("overview.properties.uploadedJobDescription")
                  : t("overview.properties.pastedJobDescription")),
            inputType: "url",
            editable: false,
            ...(setup.jobDescription?.sourceUrl === null ||
            setup.jobDescription === null
              ? {}
              : { href: setup.jobDescription.sourceUrl }),
          },
          {
            id: "scheduling-link",
            label: t("overview.properties.fields.schedulingLink"),
            value: setup.schedulingUrl ?? t("overview.properties.notProvided"),
            inputType: "url",
            editable:
              roleId !== undefined && model.lifecycleStatus !== "archived",
            ...(setup.schedulingUrl === null
              ? {}
              : { href: setup.schedulingUrl }),
          },
          {
            id: "slack-channel",
            label: t("overview.properties.fields.slackChannel"),
            value: setup.slackChannelConfigured
              ? t("overview.properties.configured")
              : t("overview.properties.notProvided"),
            inputType: "text",
            editable: false,
          },
          {
            id: "weekly-target",
            label: t("overview.properties.fields.weeklyTarget"),
            value: t("overview.properties.weeklyTargetValue", {
              count: setup.weeklyApprovalTarget,
            }),
            inputType: "number",
            editable: false,
          },
        ]
      : detailsAvailable
        ? [
            companyProperty,
            {
              id: "hiring-manager",
              label: t("overview.properties.fields.hiringManager"),
              value: t("overview.properties.hiringManagerValue", {
                name: fixture.hiringManager,
                email: fixture.hiringManagerEmail,
              }),
              inputType: "text",
            },
            {
              id: "job-description",
              label: t("overview.properties.fields.jobDescription"),
              value: fixture.jobDescriptionDisplay,
              inputType: "url",
              editValue: fixture.jobDescriptionUrl,
              href: fixture.jobDescriptionUrl,
            },
            {
              id: "scheduling-link",
              label: t("overview.properties.fields.schedulingLink"),
              value: fixture.schedulingDisplay,
              inputType: "url",
              editValue: fixture.schedulingUrl,
              href: fixture.schedulingUrl,
            },
            {
              id: "slack-channel",
              label: t("overview.properties.fields.slackChannel"),
              value: fixture.slackChannel,
              inputType: "text",
            },
            {
              id: "weekly-target",
              label: t("overview.properties.fields.weeklyTarget"),
              value: t("overview.properties.weeklyTargetValue", {
                count: fixture.weeklyTarget,
              }),
              inputType: "number",
              editValue: fixture.weeklyTarget,
            },
          ]
        : [companyProperty];

  if (detailsAvailable && model.lifecycleStatus !== "draft") {
    properties.push({
      id: "client-review",
      label: t("overview.properties.fields.clientReview"),
      value: t("overview.properties.clientReviewOn"),
      inputType: "text",
    });
  }

  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>{t("overview.properties.title")}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="flex flex-col">
          {properties.map((property, index) => (
            <Fragment key={property.id}>
              {index > 0 ? <Separator /> : null}
              <dl className="grid gap-1 py-2 sm:grid-cols-[minmax(8rem,0.7fr)_minmax(0,1.3fr)] sm:items-center">
                <dt className="text-muted-foreground">{property.label}</dt>
                <dd className="min-w-0 sm:text-right">
                  {editingPropertyId === property.id &&
                  property.editable !== false ? (
                    <FieldGroup className="gap-2">
                      {setup !== undefined &&
                      property.id === "hiring-manager" ? (
                        <>
                          <Field
                            data-invalid={hiringManagerError?.field === "name"}
                          >
                            <FieldLabel htmlFor="role-property-hiring-manager-name">
                              {t("overview.properties.hiringManagerName")}
                            </FieldLabel>
                            <Input
                              id="role-property-hiring-manager-name"
                              autoComplete="off"
                              aria-invalid={
                                hiringManagerError?.field === "name"
                              }
                              aria-describedby={
                                hiringManagerError?.field === "name"
                                  ? hiringManagerErrorId
                                  : undefined
                              }
                              value={hiringManagerDraft.name}
                              onChange={(event) =>
                                setHiringManagerDraft((draft) => ({
                                  ...draft,
                                  name: event.target.value,
                                }))
                              }
                              autoFocus
                            />
                          </Field>
                          <Field
                            data-invalid={hiringManagerError?.field === "email"}
                          >
                            <FieldLabel htmlFor="role-property-hiring-manager-email">
                              {t("overview.properties.hiringManagerEmail")}
                            </FieldLabel>
                            <Input
                              id="role-property-hiring-manager-email"
                              type="email"
                              autoComplete="off"
                              aria-invalid={
                                hiringManagerError?.field === "email"
                              }
                              aria-describedby={
                                hiringManagerError?.field === "email"
                                  ? hiringManagerErrorId
                                  : undefined
                              }
                              value={hiringManagerDraft.email}
                              onChange={(event) =>
                                setHiringManagerDraft((draft) => ({
                                  ...draft,
                                  email: event.target.value,
                                }))
                              }
                            />
                          </Field>
                          {hiringManagerError !== null ? (
                            <p
                              id={hiringManagerErrorId}
                              role="alert"
                              className="text-destructive"
                            >
                              {hiringManagerError.message}
                            </p>
                          ) : null}
                        </>
                      ) : (
                        <Field>
                          <FieldLabel
                            htmlFor={`role-property-${property.id}`}
                            className="sr-only"
                          >
                            {t("overview.properties.valueLabel", {
                              label: property.label,
                            })}
                          </FieldLabel>
                          <Input
                            id={`role-property-${property.id}`}
                            type={property.inputType}
                            {...(setup !== undefined &&
                            property.id === "scheduling-link"
                              ? {
                                  value: schedulingDraft,
                                  onChange: (event) =>
                                    setSchedulingDraft(event.target.value),
                                }
                              : {
                                  defaultValue:
                                    property.editValue ?? property.value,
                                })}
                            autoFocus
                          />
                        </Field>
                      )}
                      {setup !== undefined &&
                      property.id === "scheduling-link" &&
                      schedulingError !== null ? (
                        <p role="alert" className="text-destructive">
                          {schedulingError}
                        </p>
                      ) : null}
                      <div className="flex justify-end gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="xs"
                          onClick={() => {
                            setSchedulingError(null);
                            setHiringManagerError(null);
                            setEditingPropertyId(null);
                          }}
                        >
                          <XIcon data-icon="inline-start" aria-hidden="true" />
                          {t("overview.properties.cancelEdit")}
                        </Button>
                        <Button
                          type="button"
                          size="xs"
                          disabled={schedulingPending || hiringManagerPending}
                          onClick={() => {
                            if (
                              setup !== undefined &&
                              property.id === "scheduling-link"
                            )
                              saveSchedulingLink();
                            else if (
                              setup !== undefined &&
                              property.id === "hiring-manager"
                            )
                              saveHiringManager();
                            else setEditingPropertyId(null);
                          }}
                        >
                          <SaveIcon
                            data-icon="inline-start"
                            aria-hidden="true"
                          />
                          {t("overview.properties.saveProperty")}
                        </Button>
                      </div>
                    </FieldGroup>
                  ) : (
                    <div className="flex min-w-0 items-center justify-end gap-1">
                      {property.href === undefined ? (
                        <span className="truncate">{property.value}</span>
                      ) : (
                        <Button
                          variant="link"
                          size="xs"
                          className="max-w-full min-w-0 justify-end"
                          render={
                            <a
                              href={property.href}
                              target="_blank"
                              rel="noreferrer"
                              aria-label={t("overview.properties.openLink", {
                                label: property.label,
                              })}
                            />
                          }
                          nativeButton={false}
                          role="link"
                        >
                          <span className="truncate">{property.value}</span>
                          <ExternalLinkIcon
                            data-icon="inline-end"
                            aria-hidden="true"
                          />
                        </Button>
                      )}
                      {property.editable === false ? null : (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          aria-label={t("overview.properties.editProperty", {
                            label: property.label,
                          })}
                          onClick={() => {
                            if (
                              setup !== undefined &&
                              property.id === "scheduling-link"
                            ) {
                              setSchedulingDraft(setup.schedulingUrl ?? "");
                              setSchedulingError(null);
                            }
                            if (
                              setup !== undefined &&
                              property.id === "hiring-manager"
                            ) {
                              setHiringManagerDraft({
                                email: setup.hiringManagerEmail ?? "",
                                expectedEmail: setup.hiringManagerEmail ?? "",
                                expectedName: setup.hiringManagerName ?? "",
                                name: setup.hiringManagerName ?? "",
                              });
                              setHiringManagerError(null);
                            }
                            setEditingPropertyId(property.id);
                          }}
                        >
                          <PencilIcon
                            data-icon="inline-start"
                            aria-hidden="true"
                          />
                        </Button>
                      )}
                    </div>
                  )}
                </dd>
              </dl>
            </Fragment>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

function FixtureTranscriptCard({
  brainStatus,
  detailsAvailable,
  transcriptStatus,
}: {
  brainStatus: RoleBrainStatus;
  detailsAvailable: boolean;
  transcriptStatus: RoleTranscriptStatus;
}) {
  const t = useTranslations("Product.Role");
  const transcript = roleOverviewFixture.transcript;

  if (!detailsAvailable) {
    return (
      <Card size="sm">
        <CardHeader>
          <CardTitle>{t("overview.transcript.title")}</CardTitle>
          <CardDescription>
            {t("overview.unavailable.description")}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <FileTextIcon aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>{t("overview.unavailable.label")}</EmptyTitle>
              <EmptyDescription>
                {t("overview.unavailable.description")}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        </CardContent>
      </Card>
    );
  }

  if (transcriptStatus === "missing") {
    return (
      <Card size="sm">
        <CardHeader>
          <CardTitle>{t("overview.transcript.title")}</CardTitle>
          <CardDescription>
            {t("overview.transcript.sourceHint", {
              source: transcript.source,
            })}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <FileTextIcon aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>{t("overview.transcript.dropTitle")}</EmptyTitle>
              <EmptyDescription>
                {t("overview.transcript.dropDescription")}
              </EmptyDescription>
            </EmptyHeader>
            <Button type="button" variant="outline">
              <UploadIcon data-icon="inline-start" aria-hidden="true" />
              {t("overview.transcript.chooseFile")}
            </Button>
          </Empty>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="role-intake-transcript" className="sr-only">
                {t("overview.transcript.pasteLabel")}
              </FieldLabel>
              <Textarea
                id="role-intake-transcript"
                placeholder={t("overview.transcript.pastePlaceholder")}
                defaultValue={transcript.excerpt}
                className="min-h-24"
              />
            </Field>
          </FieldGroup>
        </CardContent>
        <CardFooter className="flex-col items-start gap-2 sm:flex-row sm:items-center">
          <Button type="button">
            <SparklesIcon data-icon="inline-start" aria-hidden="true" />
            {t("overview.transcript.extract")}
          </Button>
          <p className="text-muted-foreground">
            {t("overview.transcript.extractionHelp")}
          </p>
        </CardFooter>
      </Card>
    );
  }

  const isApproved = brainStatus === "approved";

  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>{t("overview.transcript.title")}</CardTitle>
        <CardDescription>
          {t("overview.transcript.uploadedSummary", {
            source: transcript.source,
            date: transcript.pastedAt,
            wordCount: transcript.wordCount,
          })}
        </CardDescription>
        <CardAction>
          <Badge variant="success">
            {isApproved
              ? t("overview.transcript.approvedBadge", {
                  version: roleOverviewFixture.brainVersion,
                })
              : t("overview.transcript.extractedBadge")}
          </Badge>
        </CardAction>
      </CardHeader>
      <CardContent>
        <p className="text-muted-foreground">
          {isApproved
            ? t("overview.transcript.approvedDescription")
            : t("overview.transcript.extractedDescription")}
        </p>
      </CardContent>
      <CardFooter className="justify-end">
        <Button type="button" variant="outline" size="sm">
          <RefreshCwIcon data-icon="inline-start" aria-hidden="true" />
          {t("overview.transcript.reextract")}
        </Button>
      </CardFooter>
    </Card>
  );
}

function SourceItem({ item }: { item: string }) {
  const t = useTranslations("Product.Role");
  const sourceContext = roleOverviewFixture.transcript.sourceContext;

  return (
    <li className="flex min-w-0 items-center gap-1">
      <Badge variant="secondary">{item}</Badge>
      <Popover>
        <PopoverTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={t("overview.brain.sourceLabel", { item })}
            />
          }
        >
          <Link2Icon data-icon="inline-start" aria-hidden="true" />
        </PopoverTrigger>
        <PopoverContent align="start" className="w-80">
          <PopoverHeader>
            <PopoverTitle>{t("overview.brain.source.title")}</PopoverTitle>
            <PopoverDescription>
              {t("overview.brain.source.description", {
                end: sourceContext.lineEnd,
                source: roleOverviewFixture.transcript.source,
                start: sourceContext.lineStart,
              })}
            </PopoverDescription>
          </PopoverHeader>
          <p
            aria-label={t("overview.brain.source.excerptLabel")}
            className="text-muted-foreground"
          >
            {sourceContext.excerpt}
          </p>
        </PopoverContent>
      </Popover>
    </li>
  );
}

function RoleBrainCard({
  brainStatus,
  detailsAvailable,
  initialEditingSectionId,
}: {
  brainStatus: RoleBrainStatus;
  detailsAvailable: boolean;
  initialEditingSectionId?: RoleBrainSectionId | undefined;
}) {
  const t = useTranslations("Product.Role");
  const [editingSectionId, setEditingSectionId] =
    useState<RoleBrainSectionId | null>(initialEditingSectionId ?? null);

  if (!detailsAvailable) {
    return (
      <Card id="role-brain" size="sm">
        <CardHeader>
          <CardTitle>{t("overview.brain.title")}</CardTitle>
          <CardDescription>
            {t("overview.unavailable.description")}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <SparklesIcon aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>{t("overview.unavailable.label")}</EmptyTitle>
              <EmptyDescription>
                {t("overview.unavailable.description")}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        </CardContent>
      </Card>
    );
  }

  if (brainStatus === "empty") {
    return (
      <Card id="role-brain" size="sm">
        <CardHeader>
          <CardTitle>{t("overview.brain.title")}</CardTitle>
          <CardDescription>
            {t("overview.brain.emptyDescription")}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <SparklesIcon aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>{t("overview.brain.emptyTitle")}</EmptyTitle>
              <EmptyDescription>
                {t("overview.brain.emptyDescription")}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        </CardContent>
      </Card>
    );
  }

  const isApproved = brainStatus === "approved";
  const brain = isApproved
    ? roleOverviewFixture.approvedBrain
    : roleOverviewFixture.draftedBrain;
  const sourceSections = [
    {
      id: "must-haves",
      title: t("overview.brain.sections.mustHaves"),
      items: brain.mustHaves,
    },
    {
      id: "nice-to-haves",
      title: t("overview.brain.sections.niceToHaves"),
      items: brain.niceToHaves,
    },
    {
      id: "anti-patterns",
      title: t("overview.brain.sections.antiPatterns"),
      items: brain.antiPatterns,
    },
    {
      id: "target-backgrounds",
      title: t("overview.brain.sections.targetBackgrounds"),
      items: brain.targetBackgrounds,
    },
    {
      id: "sell-points",
      title: t("overview.brain.sections.sellPoints"),
      items: brain.sellPoints,
    },
  ] as const satisfies ReadonlyArray<{
    id: RoleBrainSectionId;
    title: string;
    items: readonly string[];
  }>;
  const detailSections = [
    {
      id: "comp-band",
      title: t("overview.brain.sections.compBand"),
      value: brain.compBand,
    },
    {
      id: "location",
      title: t("overview.brain.sections.location"),
      value: brain.location,
    },
    {
      id: "seniority",
      title: t("overview.brain.sections.seniority"),
      value: brain.seniority,
    },
  ] as const satisfies ReadonlyArray<{
    id: RoleBrainSectionId;
    title: string;
    value: string | null;
  }>;

  return (
    <Card id="role-brain" size="sm">
      <CardHeader>
        <CardTitle>{t("overview.brain.title")}</CardTitle>
        <CardDescription>
          {isApproved
            ? t("overview.brain.approvedDescription")
            : t("overview.brain.draftDescription")}
        </CardDescription>
        <CardAction>
          <Badge variant={isApproved ? "success" : "secondary"}>
            {isApproved
              ? t("overview.brain.approvedBadge", {
                  version: roleOverviewFixture.brainVersion,
                })
              : t("overview.brain.draftBadge")}
          </Badge>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {sourceSections.map((section) => (
          <section key={section.id} className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-heading type-card-title font-semibold">
                {section.title}
              </h2>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={t("overview.brain.editSection", {
                  section: section.title,
                })}
                onClick={() => setEditingSectionId(section.id)}
              >
                <PencilIcon data-icon="inline-start" aria-hidden="true" />
              </Button>
            </div>
            {editingSectionId === section.id ? (
              <FieldGroup className="gap-2">
                <Field>
                  <FieldLabel
                    htmlFor={`role-brain-${section.id}`}
                    className="sr-only"
                  >
                    {t("overview.brain.sectionValueLabel", {
                      section: section.title,
                    })}
                  </FieldLabel>
                  <Textarea
                    id={`role-brain-${section.id}`}
                    defaultValue={section.items.join("\n")}
                    className="min-h-24"
                    autoFocus
                  />
                </Field>
                <div className="flex justify-end gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={() => setEditingSectionId(null)}
                  >
                    <XIcon data-icon="inline-start" aria-hidden="true" />
                    {t("overview.brain.cancelEdit")}
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    onClick={() => setEditingSectionId(null)}
                  >
                    <SaveIcon data-icon="inline-start" aria-hidden="true" />
                    {t("overview.brain.saveSection")}
                  </Button>
                </div>
              </FieldGroup>
            ) : (
              <ul className="flex flex-wrap gap-2">
                {section.items.map((item) => (
                  <SourceItem key={item} item={item} />
                ))}
              </ul>
            )}
          </section>
        ))}

        <Separator />

        <div className="grid gap-3 sm:grid-cols-3">
          {detailSections.map((section) => (
            <section key={section.id} className="flex min-w-0 flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-heading type-card-title font-semibold">
                  {section.title}
                </h2>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label={t("overview.brain.editSection", {
                    section: section.title,
                  })}
                  onClick={() => setEditingSectionId(section.id)}
                >
                  <PencilIcon data-icon="inline-start" aria-hidden="true" />
                </Button>
              </div>
              {editingSectionId === section.id ? (
                <FieldGroup className="gap-2">
                  <Field>
                    <FieldLabel
                      htmlFor={`role-brain-${section.id}`}
                      className="sr-only"
                    >
                      {t("overview.brain.sectionValueLabel", {
                        section: section.title,
                      })}
                    </FieldLabel>
                    <Input
                      id={`role-brain-${section.id}`}
                      defaultValue={section.value ?? ""}
                      autoFocus
                    />
                  </Field>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      onClick={() => setEditingSectionId(null)}
                    >
                      <XIcon data-icon="inline-start" aria-hidden="true" />
                      {t("overview.brain.cancelEdit")}
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      onClick={() => setEditingSectionId(null)}
                    >
                      <SaveIcon data-icon="inline-start" aria-hidden="true" />
                      {t("overview.brain.saveSection")}
                    </Button>
                  </div>
                </FieldGroup>
              ) : section.value === null ? (
                <Alert variant="warning">
                  <CircleAlertIcon aria-hidden="true" />
                  <AlertTitle>
                    {t("overview.brain.compMissingTitle")}
                  </AlertTitle>
                  <AlertDescription>
                    {t("overview.brain.compMissingDescription")}
                  </AlertDescription>
                </Alert>
              ) : (
                <p>{section.value}</p>
              )}
            </section>
          ))}
        </div>
      </CardContent>
      <CardFooter className="flex-col items-start gap-2 sm:flex-row sm:items-center">
        {isApproved ? (
          <p className="text-muted-foreground">
            {t("overview.brain.versionNote")}
          </p>
        ) : (
          <>
            <Dialog>
              <DialogTrigger render={<Button type="button" />}>
                <CheckIcon data-icon="inline-start" aria-hidden="true" />
                {t("overview.brain.approve")}
              </DialogTrigger>
              <DialogContent
                closeLabel={t("overview.brain.approvalDialog.close")}
              >
                <DialogHeader>
                  <DialogTitle>
                    {t("overview.brain.approvalDialog.title")}
                  </DialogTitle>
                  <DialogDescription>
                    {t("overview.brain.approvalDialog.description", {
                      version: roleOverviewFixture.brainVersion,
                    })}
                  </DialogDescription>
                </DialogHeader>
                <DialogFooter>
                  <DialogClose render={<Button variant="outline" />}>
                    {t("overview.brain.approvalDialog.cancel")}
                  </DialogClose>
                  <DialogClose render={<Button />}>
                    <CheckIcon data-icon="inline-start" aria-hidden="true" />
                    {t("overview.brain.approvalDialog.confirm")}
                  </DialogClose>
                </DialogFooter>
              </DialogContent>
            </Dialog>
            <p className="text-muted-foreground">
              {t("overview.brain.approveHelp")}
            </p>
          </>
        )}
      </CardFooter>
    </Card>
  );
}

function PublishChecklistCard({
  readiness,
}: {
  readiness: RoleReadinessProjection;
}) {
  const t = useTranslations("Product.Role");
  const titleId = useId();
  const descriptionId = useId();
  const itemLabels = {
    job_description: t("overview.checklist.items.jobDescription"),
    slack_channel: t("overview.checklist.items.slackChannel"),
    warmed_inbox: t("overview.checklist.items.warmedInbox"),
  } as const;
  const stateLabels = {
    met: t("overview.checklist.complete"),
    unavailable: t("overview.checklist.unavailable"),
    unmet: t("overview.checklist.incomplete"),
  } as const;
  const stateVariants = {
    met: "success",
    unavailable: "secondary",
    unmet: "warning",
  } as const;
  const stateIcons = {
    met: CircleCheckBigIcon,
    unavailable: CircleIcon,
    unmet: CircleIcon,
  } as const;

  return (
    <Card
      size="sm"
      role="region"
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
    >
      <CardHeader>
        <CardTitle id={titleId}>{t("overview.checklist.title")}</CardTitle>
        <CardDescription id={descriptionId}>
          {t("overview.checklist.description")}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ul
          aria-label={t("overview.checklist.itemsLabel")}
          className="flex flex-col gap-3"
        >
          {readiness.checklist.map((item) => {
            const itemLabel = itemLabels[item.id];
            const stateLabel = stateLabels[item.state];
            const StatusIcon = stateIcons[item.state];

            return (
              <li
                key={item.id}
                aria-label={t("overview.checklist.itemState", {
                  item: itemLabel,
                  state: stateLabel,
                })}
                className="grid grid-cols-[auto_1fr_auto] items-center gap-2"
              >
                <StatusIcon
                  aria-hidden="true"
                  className={cn("size-4", {
                    "text-muted-foreground": item.state === "unavailable",
                    "text-success": item.state === "met",
                    "text-warning": item.state === "unmet",
                  })}
                />
                <span>{itemLabel}</span>
                <Badge variant={stateVariants[item.state]}>{stateLabel}</Badge>
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}

function ThisWeekCard({
  detailsAvailable,
  lifecycleStatus,
}: {
  detailsAvailable: boolean;
  lifecycleStatus: RoleLifecycleStatus;
}) {
  const t = useTranslations("Product.Role");
  const metrics =
    lifecycleStatus === "draft"
      ? roleOverviewFixture.metrics.draft
      : roleOverviewFixture.metrics.active;

  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>{t("overview.thisWeek.title")}</CardTitle>
        <CardDescription>{t("overview.thisWeek.description")}</CardDescription>
      </CardHeader>
      {detailsAvailable ? (
        <CardContent className="grid grid-cols-3 gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <strong className="font-heading text-lg text-warning">
              {t("overview.thisWeek.approvedValue", {
                approved: metrics.approved,
                target: metrics.target,
              })}
            </strong>
            <span className="text-muted-foreground">
              {t("overview.thisWeek.approvedVsTarget")}
            </span>
          </div>
          <div className="flex min-w-0 flex-col gap-1">
            <strong className="font-heading text-lg">
              {metrics.submitted}
            </strong>
            <span className="text-muted-foreground">
              {t("overview.thisWeek.submitted")}
            </span>
          </div>
          <div className="flex min-w-0 flex-col gap-1">
            <strong className="font-heading text-lg text-destructive">
              {metrics.pending}
            </strong>
            <span className="text-muted-foreground">
              {t("overview.thisWeek.pending")}
            </span>
          </div>
        </CardContent>
      ) : (
        <CardContent>
          <p className="text-muted-foreground">
            {t("overview.unavailable.description")}
          </p>
        </CardContent>
      )}
    </Card>
  );
}

function CompanyBrainCard({
  availability,
  companyName,
  companySlug,
}: {
  availability: "available" | "unavailable";
  companyName: string;
  companySlug: string;
}) {
  const t = useTranslations("Product.Role");
  const available = availability === "available";
  const status = available
    ? t("overview.companyBrain.ready")
    : t("overview.companyBrain.unavailable");
  const summary = available
    ? t("overview.companyBrain.summary")
    : t("overview.companyBrain.unavailableSummary");

  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>{t("overview.companyBrain.title")}</CardTitle>
        <CardDescription>
          {t("overview.companyBrain.description", {
            company: companyName,
          })}
        </CardDescription>
        <CardAction>
          <Badge variant={available ? "success" : "secondary"}>{status}</Badge>
        </CardAction>
      </CardHeader>
      <CardContent>
        <p className="text-muted-foreground">{summary}</p>
      </CardContent>
      <CardFooter>
        <Link
          href={`/companies/${companySlug}` as Route}
          className={buttonVariants({ variant: "link" })}
        >
          {t("overview.companyBrain.view")}
          <ArrowRightIcon data-icon="inline-end" aria-hidden="true" />
        </Link>
      </CardFooter>
    </Card>
  );
}

function SubmissionDate({ submission }: { submission: Submission }) {
  const t = useTranslations("Product.Role");

  if (submission.submitted.kind === "today") {
    return t("overview.submissions.submittedToday", {
      time: submission.submitted.time,
    });
  }

  if (submission.submitted.kind === "yesterday") {
    return t("overview.submissions.submittedYesterday");
  }

  return t("overview.submissions.submittedOn", {
    date: submission.submitted.date,
  });
}

function SubmissionOutcomeBadge({ submission }: { submission: Submission }) {
  const t = useTranslations("Product.Role");
  const outcome = submission.outcome;

  if (outcome.kind === "approved") {
    return (
      <Badge variant="success">
        {t("overview.submissions.outcomes.approved", { age: outcome.age })}
      </Badge>
    );
  }

  if (outcome.kind === "passed") {
    return (
      <Badge variant="destructive">
        {t("overview.submissions.outcomes.passed")}
      </Badge>
    );
  }

  return (
    <Badge variant={outcome.age === "4d" ? "warning" : "secondary"}>
      {t("overview.submissions.outcomes.pending", { age: outcome.age })}
    </Badge>
  );
}

function SubmissionsCard({
  model,
  showPendingNudge,
}: {
  model: RoleOverviewModel;
  showPendingNudge: boolean;
}) {
  const t = useTranslations("Product.Role");
  const hasSubmissions = model.setup.publishStatus === "published";

  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>{t("overview.submissions.title")}</CardTitle>
        <CardDescription>
          {t("overview.submissions.description")}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {hasSubmissions ? (
          <div className="flex flex-col">
            {roleOverviewFixture.submissions.map((submission, index) => (
              <Fragment key={submission.id}>
                {index > 0 ? <Separator /> : null}
                <div className="flex flex-col gap-1 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <strong>{submission.name}</strong>
                    <SubmissionOutcomeBadge submission={submission} />
                  </div>
                  <span className="text-muted-foreground">
                    <SubmissionDate submission={submission} />
                  </span>
                </div>
              </Fragment>
            ))}
          </div>
        ) : (
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <InboxIcon aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>{t("overview.submissions.emptyTitle")}</EmptyTitle>
              <EmptyDescription>
                {t("overview.submissions.emptyDescription")}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}

        {hasSubmissions && showPendingNudge ? (
          <Alert variant="warning">
            <Clock3Icon aria-hidden="true" />
            <AlertTitle>
              {t("overview.submissions.nudgeTitle", {
                candidate: roleOverviewFixture.pendingNudge.candidate,
                days: roleOverviewFixture.pendingNudge.businessDays,
              })}
            </AlertTitle>
            <AlertDescription className="flex flex-col items-start gap-2">
              <p>{roleOverviewFixture.pendingNudge.message}</p>
              <Button type="button" variant="outline" size="sm">
                <CopyIcon data-icon="inline-start" aria-hidden="true" />
                {t("overview.submissions.copyForSlack")}
              </Button>
            </AlertDescription>
          </Alert>
        ) : null}
      </CardContent>
      {hasSubmissions ? (
        <CardFooter>
          <p className="text-muted-foreground">
            {t("overview.submissions.moreDecided", { count: 9 })}
          </p>
        </CardFooter>
      ) : null}
    </Card>
  );
}

function PipelineCandidateDetail({
  candidate,
}: {
  candidate: PipelineCandidate;
}) {
  const t = useTranslations("Product.Role");

  if (candidate.detail.kind === "introduced") {
    return t("overview.pipeline.details.introduced", {
      time: candidate.detail.time,
      note: candidate.detail.note,
    });
  }

  if (candidate.detail.kind === "scheduled") {
    return t("overview.pipeline.details.scheduled", {
      time: candidate.detail.time,
      interviewer: candidate.detail.interviewer,
    });
  }

  return t("overview.pipeline.details.interviewing", {
    round: candidate.detail.round,
  });
}

function PipelineCandidateCard({
  candidate,
  openStageMenu,
}: {
  candidate: PipelineCandidate;
  openStageMenu: boolean;
}) {
  const t = useTranslations("Product.Role");
  const stageItems = pipelineStages.map((stage) => ({
    label: t(`overview.pipeline.stages.${stage}`),
    value: stage,
  }));
  const stageSelectId = `pipeline-stage-${candidate.id}`;

  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>{candidate.name}</CardTitle>
        <CardDescription>
          <PipelineCandidateDetail candidate={candidate} />
        </CardDescription>
      </CardHeader>
      <CardContent>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor={stageSelectId} className="sr-only">
              {t("overview.pipeline.stageLabel", {
                candidate: candidate.name,
              })}
            </FieldLabel>
            <Select
              items={stageItems}
              defaultValue={candidate.stage}
              defaultOpen={openStageMenu}
            >
              <SelectTrigger id={stageSelectId} size="sm" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="start">
                <SelectGroup>
                  {stageItems.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
        </FieldGroup>
      </CardContent>
    </Card>
  );
}

function PipelineCard({
  model,
  stageMenuOpen,
}: {
  model: RoleOverviewModel;
  stageMenuOpen: boolean;
}) {
  const t = useTranslations("Product.Role");
  const candidates =
    model.setup.publishStatus === "published"
      ? roleOverviewFixture.pipeline
      : ([] as const);

  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>{t("overview.pipeline.title")}</CardTitle>
        <CardDescription>{t("overview.pipeline.description")}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {pipelineStages.map((stage) => {
          const stageCandidates = candidates.filter(
            (candidate) => candidate.stage === stage,
          );

          return (
            <section
              key={stage}
              aria-labelledby={`pipeline-${stage}`}
              className="flex min-h-40 min-w-0 flex-col gap-3 rounded-lg bg-muted p-3"
            >
              <h2
                id={`pipeline-${stage}`}
                className="font-heading type-table-heading font-semibold tracking-table-heading text-muted-foreground uppercase"
              >
                {t("overview.pipeline.columnTitle", {
                  stage: t(`overview.pipeline.stages.${stage}`),
                  count: stageCandidates.length,
                })}
              </h2>

              {stageCandidates.length > 0 ? (
                <div className="flex flex-col gap-2">
                  {stageCandidates.map((candidate) => (
                    <PipelineCandidateCard
                      key={candidate.id}
                      candidate={candidate}
                      openStageMenu={
                        stageMenuOpen && candidate.id === "dana-fox"
                      }
                    />
                  ))}
                </div>
              ) : (
                <Empty className="min-h-24 border">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <UserRoundIcon aria-hidden="true" />
                    </EmptyMedia>
                    <EmptyTitle>{t("overview.pipeline.empty")}</EmptyTitle>
                  </EmptyHeader>
                </Empty>
              )}
            </section>
          );
        })}
      </CardContent>
    </Card>
  );
}

export type RoleOverviewScreenProps = {
  companyBrainAvailability?: "available" | "unavailable";
  companyName: string;
  companySlug: string;
  readiness: RoleReadinessProjection;
  roleId?: string;
  transcripts?: readonly RoleTranscriptView[];
  transcriptPasteIdempotencyKey?: string;
  transcriptUploadIdempotencyKey?: string;
  roleBrain?: RoleBrainLiveView;
  roleBrainDiffIdempotencyKey?: string;
  roleBrainGenerationIdempotencyKey?: string;
  roleBrainReviewIdempotencyKey?: string;
  detailsAvailability?: "available" | "unavailable";
  setup?: PersistedRoleSetup;
  model?: RoleOverviewModel;
  /** @deprecated Prefer model for new feature work. */
  state?: RoleWorkspaceState;
  initialEditingPropertyId?: RolePropertyId;
  initialEditingBrainSectionId?: RoleBrainSectionId;
  showPendingNudge?: boolean;
  stageMenuOpen?: boolean;
  className?: string;
};

export function RoleOverviewScreen({
  companyBrainAvailability,
  companyName,
  companySlug,
  readiness,
  roleId,
  transcripts,
  transcriptPasteIdempotencyKey,
  transcriptUploadIdempotencyKey,
  roleBrain,
  roleBrainDiffIdempotencyKey,
  roleBrainGenerationIdempotencyKey,
  roleBrainReviewIdempotencyKey,
  detailsAvailability = "available",
  setup,
  model,
  state = "active",
  initialEditingPropertyId,
  initialEditingBrainSectionId,
  showPendingNudge = false,
  stageMenuOpen = false,
  className,
}: RoleOverviewScreenProps) {
  const t = useTranslations("Product.Role");
  const resolvedModel = model ?? roleOverviewModelsByState[state];
  const detailsAvailable = detailsAvailability === "available";
  const resolvedCompanyBrainAvailability =
    companyBrainAvailability ?? detailsAvailability;
  const roleBrainCardKey = [
    roleBrain?.currentVersion?.id ?? roleId,
    roleBrain?.diff.latestChangeSet?.changeSetId ?? "none",
    roleBrain?.diff.latestChangeSet?.lockVersion ?? 0,
  ].join(":");

  const archived = resolvedModel.lifecycleStatus === "archived";
  const regionRef = useRef<HTMLElement>(null);
  const announcementRef = useRef<HTMLDivElement>(null);
  const wasArchived = useRef(archived);
  // The Archive card unmounts with the refreshed Overview, so the confirmation
  // lives here: focus moves to the Overview region and a polite live region
  // announces the result. Opening an already archived Role announces nothing.
  useEffect(() => {
    if (archived && !wasArchived.current) {
      if (announcementRef.current !== null) {
        announcementRef.current.textContent = t("overview.archive.success");
      }
      regionRef.current?.focus();
    }
    wasArchived.current = archived;
  }, [archived, t]);

  return (
    <section
      aria-label={t("overview.label")}
      className={cn(
        "bg-background p-4 focus-visible:outline-none md:p-6",
        className,
      )}
      ref={regionRef}
      tabIndex={-1}
    >
      <div
        aria-live="polite"
        className="sr-only"
        ref={announcementRef}
        role="status"
      />
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-4">
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(18rem,1fr)]">
          <div className="flex min-w-0 flex-col gap-4">
            <RolePropertiesCard
              companyName={companyName}
              detailsAvailable={detailsAvailable}
              model={resolvedModel}
              setup={setup}
              roleId={roleId}
              initialEditingPropertyId={initialEditingPropertyId}
            />
            {roleId !== undefined &&
            transcripts !== undefined &&
            transcriptPasteIdempotencyKey !== undefined &&
            transcriptUploadIdempotencyKey !== undefined ? (
              <RoleTranscriptCard
                key={transcripts[0]?.transcriptId}
                pasteIdempotencyKey={transcriptPasteIdempotencyKey}
                readOnly={resolvedModel.lifecycleStatus === "archived"}
                roleId={roleId}
                transcripts={transcripts}
                uploadIdempotencyKey={transcriptUploadIdempotencyKey}
              />
            ) : (
              <FixtureTranscriptCard
                brainStatus={resolvedModel.setup.brainStatus}
                detailsAvailable={detailsAvailable}
                transcriptStatus={resolvedModel.setup.transcriptStatus}
              />
            )}
            {roleId !== undefined &&
            roleBrain !== undefined &&
            roleBrainDiffIdempotencyKey !== undefined &&
            roleBrainGenerationIdempotencyKey !== undefined &&
            roleBrainReviewIdempotencyKey !== undefined ? (
              <RoleBrainLiveCard
                key={roleBrainCardKey}
                diffIdempotencyKey={roleBrainDiffIdempotencyKey}
                generationIdempotencyKey={roleBrainGenerationIdempotencyKey}
                latestTranscriptId={transcripts?.[0]?.transcriptId ?? null}
                readOnly={resolvedModel.lifecycleStatus === "archived"}
                reviewIdempotencyKey={roleBrainReviewIdempotencyKey}
                roleBrain={roleBrain}
                roleId={roleId}
              />
            ) : (
              <RoleBrainCard
                brainStatus={resolvedModel.setup.brainStatus}
                detailsAvailable={detailsAvailable}
                initialEditingSectionId={initialEditingBrainSectionId}
              />
            )}
          </div>
          <aside
            aria-label={t("overview.summaryLabel")}
            className="flex min-w-0 flex-col gap-4"
          >
            <PublishChecklistCard readiness={readiness} />
            <ThisWeekCard
              detailsAvailable={detailsAvailable}
              lifecycleStatus={resolvedModel.lifecycleStatus}
            />
            <CompanyBrainCard
              availability={resolvedCompanyBrainAvailability}
              companyName={companyName}
              companySlug={companySlug}
            />
            {roleId !== undefined &&
            resolvedModel.lifecycleStatus !== "archived" ? (
              <ArchiveRoleCard roleId={roleId} />
            ) : null}
            {detailsAvailable ? (
              <SubmissionsCard
                model={resolvedModel}
                showPendingNudge={showPendingNudge}
              />
            ) : null}
          </aside>
        </div>

        {detailsAvailable ? (
          <PipelineCard model={resolvedModel} stageMenuOpen={stageMenuOpen} />
        ) : null}
      </div>
    </section>
  );
}
