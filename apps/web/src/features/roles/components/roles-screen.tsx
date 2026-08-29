"use client";

import Link from "next/link";
import type { FormEvent } from "react";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { BriefcaseBusinessIcon, PlusIcon } from "lucide-react";

import { PageHeader } from "@/components/product/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@/components/ui/combobox";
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
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";

const roleRows = [
  {
    id: "demo-role",
    name: "Sr SDR",
    company: "Warp",
    companyId: "warp",
    approved: 2,
    target: 3,
    submitted: 14,
    pending: 2,
    pendingDays: 2,
    contacted: 96,
    inSequence: 41,
    assignee: "Hayk G.",
  },
  {
    id: "founding-ae",
    name: "Founding AE",
    company: "Warp",
    companyId: "warp",
    approved: 3,
    target: 3,
    submitted: 9,
    pending: 0,
    pendingDays: 0,
    contacted: 58,
    inSequence: 22,
    assignee: "Hayk G.",
  },
  {
    id: "ml-engineer",
    name: "ML Engineer",
    company: "Nimbus Health",
    companyId: "nimbus-health",
    approved: 0,
    target: 3,
    submitted: 2,
    pending: 1,
    pendingDays: 1,
    contacted: 30,
    inSequence: 12,
    assignee: "Thar S.",
  },
] as const;

function roleHealthVariant(behind: boolean) {
  return behind ? ("warning" as const) : ("success" as const);
}

function CreateRoleDialog() {
  const common = useTranslations("Product.Common");
  const t = useTranslations("Product.Roles.create");
  const createCompanyOption = t("createCompanyOption");
  const companies = ["Warp", "Nimbus Health", createCompanyOption];
  const [selectedCompany, setSelectedCompany] = useState<string | null>("Warp");
  const [open, setOpen] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [isDirty, setIsDirty] = useState(false);

  function resetDraft() {
    setSelectedCompany("Warp");
    setIsDirty(false);
  }

  function handleOpenChange(nextOpen: boolean) {
    if (nextOpen) {
      setOpen(true);
      return;
    }

    if (isDirty) {
      setDiscardOpen(true);
      return;
    }

    setOpen(false);
  }

  function handleCompanyChange(company: string | null) {
    setSelectedCompany(company);
    setIsDirty(true);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    resetDraft();
    setOpen(false);
  }

  function discardDraft() {
    setDiscardOpen(false);
    resetDraft();
    setOpen(false);
  }

  return (
    <>
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogTrigger render={<Button />}>
          <PlusIcon data-icon="inline-start" />
          {t("trigger")}
        </DialogTrigger>
        <DialogContent closeLabel={common("close")} className="sm:max-w-2xl">
          <form
            className="contents"
            onInput={() => setIsDirty(true)}
            onSubmit={handleSubmit}
          >
            <DialogHeader>
              <DialogTitle>{t("title")}</DialogTitle>
              <DialogDescription>{t("description")}</DialogDescription>
            </DialogHeader>
            <FieldGroup className="grid gap-4 sm:grid-cols-2">
              <Field data-invalid={selectedCompany === null}>
                <FieldLabel htmlFor="role-company">
                  {t("company.label")}
                </FieldLabel>
                <Combobox
                  items={companies}
                  value={selectedCompany}
                  onValueChange={handleCompanyChange}
                >
                  <ComboboxInput
                    id="role-company"
                    aria-invalid={selectedCompany === null}
                    name="company"
                    className="w-full"
                    clearLabel={t("company.clearLabel")}
                    placeholder={t("company.placeholder")}
                    showClear
                    triggerLabel={t("company.triggerLabel")}
                  />
                  <ComboboxContent>
                    <ComboboxEmpty>{t("company.empty")}</ComboboxEmpty>
                    <ComboboxList>
                      {(company) => (
                        <ComboboxItem key={company} value={company}>
                          {company}
                        </ComboboxItem>
                      )}
                    </ComboboxList>
                  </ComboboxContent>
                </Combobox>
                {selectedCompany === null ? (
                  <FieldError>{t("company.required")}</FieldError>
                ) : null}
              </Field>
              {selectedCompany === createCompanyOption ? (
                <>
                  <Field>
                    <FieldLabel htmlFor="new-company-name">
                      {t("company.newName")}
                    </FieldLabel>
                    <Input
                      id="new-company-name"
                      name="newCompanyName"
                      required
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="new-company-domain">
                      {t("company.newDomain")}
                    </FieldLabel>
                    <Input
                      id="new-company-domain"
                      name="newCompanyDomain"
                      type="url"
                      required
                    />
                    <FieldDescription>
                      {t("company.researchDescription")}
                    </FieldDescription>
                  </Field>
                </>
              ) : null}
              <Field>
                <FieldLabel htmlFor="role-title">
                  {t("roleTitle.label")}
                </FieldLabel>
                <Input
                  id="role-title"
                  name="roleTitle"
                  defaultValue="Sr SDR"
                  required
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="manager-name">
                  {t("managerName.label")}
                </FieldLabel>
                <Input
                  id="manager-name"
                  name="managerName"
                  defaultValue="Sarah Chen"
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="manager-email">
                  {t("managerEmail.label")}
                </FieldLabel>
                <Input
                  id="manager-email"
                  name="managerEmail"
                  type="email"
                  defaultValue="sarah@warp.dev"
                />
              </Field>
              <Field className="sm:col-span-2">
                <FieldLabel htmlFor="job-description">
                  {t("jd.label")}
                </FieldLabel>
                <Textarea
                  id="job-description"
                  name="jobDescription"
                  placeholder={t("jd.placeholder")}
                  className="min-h-24"
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="scheduling-link">
                  {t("scheduling.label")}
                </FieldLabel>
                <Input
                  id="scheduling-link"
                  name="schedulingLink"
                  type="url"
                  placeholder={t("scheduling.placeholder")}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="slack-channel">
                  {t("slack.label")}
                </FieldLabel>
                <Input
                  id="slack-channel"
                  name="slackChannel"
                  placeholder={t("slack.placeholder")}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="weekly-target">
                  {t("target.label")}
                </FieldLabel>
                <Input
                  id="weekly-target"
                  name="weeklyTarget"
                  type="number"
                  min={1}
                  defaultValue={3}
                />
                <FieldDescription>{t("target.description")}</FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="suppression-upload">
                  {t("upload.label")}
                </FieldLabel>
                <Input
                  id="suppression-upload"
                  name="suppressionUpload"
                  type="file"
                  accept=".csv"
                />
                <FieldDescription>{t("upload.description")}</FieldDescription>
              </Field>
            </FieldGroup>
            <DialogFooter>
              <DialogClose render={<Button variant="outline" />}>
                {common("cancel")}
              </DialogClose>
              <Button type="submit" disabled={selectedCompany === null}>
                {t("submit")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={discardOpen} onOpenChange={setDiscardOpen}>
        <DialogContent closeLabel={common("close")}>
          <DialogHeader>
            <DialogTitle>{t("discard.title")}</DialogTitle>
            <DialogDescription>{t("discard.description")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>
              {t("discard.keepEditing")}
            </DialogClose>
            <Button type="button" variant="destructive" onClick={discardDraft}>
              {t("discard.confirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function RolesTable() {
  const t = useTranslations("Product.Roles");

  return (
    <Card className="gap-0 py-0">
      <CardHeader className="sr-only">
        <CardTitle>{t("table.title")}</CardTitle>
        <CardDescription>{t("table.description")}</CardDescription>
      </CardHeader>
      <CardContent className="p-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("table.columns.role")}</TableHead>
              <TableHead>{t("table.columns.company")}</TableHead>
              <TableHead>{t("table.columns.health")}</TableHead>
              <TableHead className="text-right">
                {t("table.columns.contacted")}
              </TableHead>
              <TableHead className="text-right">
                {t("table.columns.inSequence")}
              </TableHead>
              <TableHead>{t("table.columns.assignee")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {roleRows.map((role) => {
              const behind = role.approved < role.target;

              return (
                <TableRow key={role.id}>
                  <TableCell>
                    <Link
                      href={`/roles/${role.id}`}
                      className="font-medium hover:underline hover:underline-offset-4"
                    >
                      {role.name}
                    </Link>
                  </TableCell>
                  <TableCell>
                    <Link
                      href={`/companies/${role.companyId}`}
                      className="text-muted-foreground hover:text-foreground"
                    >
                      {role.company}
                    </Link>
                  </TableCell>
                  <TableCell>
                    <div className="flex min-w-44 flex-col items-start gap-1">
                      <Badge variant={roleHealthVariant(behind)}>
                        {t("table.healthApproved", {
                          approved: role.approved,
                          target: role.target,
                        })}
                      </Badge>
                      <span className="text-xs text-muted-foreground">
                        {t("table.healthSubmitted", {
                          submitted: role.submitted,
                          pending: role.pending,
                          days: role.pendingDays,
                        })}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {role.contacted}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {role.inSequence}
                  </TableCell>
                  <TableCell>{role.assignee}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

function LifecycleEmptyState({
  description,
  title,
}: {
  description: string;
  title: string;
}) {
  return (
    <Card>
      <CardHeader className="sr-only">
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <BriefcaseBusinessIcon />
            </EmptyMedia>
            <EmptyTitle>{title}</EmptyTitle>
            <EmptyDescription>{description}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      </CardContent>
    </Card>
  );
}

export function RolesScreen() {
  const t = useTranslations("Product.Roles");

  return (
    <div className="flex min-h-svh flex-col">
      <PageHeader title={t("title")} action={<CreateRoleDialog />} />
      <Tabs defaultValue="active" className="min-w-0 flex-1 gap-0">
        <div className="border-b bg-card px-4 sm:px-6">
          <TabsList variant="line">
            <TabsTrigger value="active">
              {t("tabs.active", { count: 3 })}
            </TabsTrigger>
            <TabsTrigger value="draft">
              {t("tabs.draft", { count: 1 })}
            </TabsTrigger>
            <TabsTrigger value="archived">
              {t("tabs.archived", { count: 4 })}
            </TabsTrigger>
          </TabsList>
        </div>
        <div className="p-4 sm:p-6">
          <TabsContent value="active">
            <RolesTable />
          </TabsContent>
          <TabsContent value="draft">
            <LifecycleEmptyState
              title={t("empty.draft.title")}
              description={t("empty.draft.description")}
            />
          </TabsContent>
          <TabsContent value="archived">
            <LifecycleEmptyState
              title={t("empty.archived.title")}
              description={t("empty.archived.description")}
            />
          </TabsContent>
        </div>
      </Tabs>
    </div>
  );
}
