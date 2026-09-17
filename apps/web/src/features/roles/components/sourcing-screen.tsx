"use client";

import {
  ArrowUpIcon,
  BriefcaseBusinessIcon,
  Building2Icon,
  CheckIcon,
  ClockIcon,
  ExternalLinkIcon,
  FileTextIcon,
  HistoryIcon,
  Loader2Icon,
  MapPinIcon,
  MinusIcon,
  PlayIcon,
  SparklesIcon,
  TrendingUpIcon,
  UsersIcon,
  XIcon,
  type LucideIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import {
  SAMPLE_CANDIDATES,
  SAMPLE_FILTERS,
  SAMPLE_RANKING,
  SAMPLE_RUN_SIZES,
  SOURCING_FILTER_GROUPS,
  type SourcingFilter,
  type SourcingFilterGroup,
  type SourcingRankingWeight,
  type SourcingRunSize,
} from "@/features/roles/sourcing-preview-fixtures";
import { cn } from "@/lib/utils";

type ChatMessage = {
  id: string;
  author: "agent" | "member";
  text: string;
  changedFilters?: number;
};

type RunState =
  | { status: "idle" }
  | { status: "running"; size: SourcingRunSize }
  | { status: "complete"; size: SourcingRunSize };

const AGENT_REPLY_DELAY_MS = 900;
const RUN_DELAY_MS = 1400;
const SKELETON_ROWS = 6;

const FILTER_GROUP_ICONS: Record<SourcingFilterGroup, LucideIcon> = {
  currentTitle: BriefcaseBusinessIcon,
  pastCompany: HistoryIcon,
  location: MapPinIcon,
  companyHeadcount: UsersIcon,
  experience: ClockIcon,
  currentCompany: Building2Icon,
};

const WEIGHT_BADGE_VARIANT = {
  high: "info",
  medium: "secondary",
  low: "outline",
} as const satisfies Record<SourcingRankingWeight, string>;

function isRunSize(value: unknown): value is SourcingRunSize {
  return SAMPLE_RUN_SIZES.some((size) => size === value);
}

/** Frontend-only preview of chat-driven sourcing; every state is local. */
export function SourcingScreen() {
  const t = useTranslations("Product.Role.sourcing");
  const [messages, setMessages] = useState<ChatMessage[]>(() => [
    { id: "seed-greeting", author: "agent", text: t("chat.seed.greeting") },
    { id: "seed-prompt", author: "member", text: t("chat.seed.prompt") },
    {
      id: "seed-reply",
      author: "agent",
      text: t("chat.seed.reply"),
      changedFilters: SAMPLE_FILTERS.length,
    },
  ]);
  const [agentThinking, setAgentThinking] = useState(false);
  const [filters, setFilters] =
    useState<readonly SourcingFilter[]>(SAMPLE_FILTERS);
  const [approved, setApproved] = useState(false);
  const [runSize, setRunSize] = useState<SourcingRunSize>(300);
  const [run, setRun] = useState<RunState>({ status: "idle" });
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const timer of pending) clearTimeout(timer);
    };
  }, []);

  function schedule(callback: () => void, delay: number) {
    timers.current.push(setTimeout(callback, delay));
  }

  function sendMessage(text: string) {
    setMessages((current) => [
      ...current,
      { id: crypto.randomUUID(), author: "member", text },
    ]);
    setAgentThinking(true);
    setApproved(false);
    schedule(() => {
      setAgentThinking(false);
      setMessages((current) => [
        ...current,
        {
          id: crypto.randomUUID(),
          author: "agent",
          text: t("chat.seed.previewReply"),
        },
      ]);
    }, AGENT_REPLY_DELAY_MS);
  }

  function removeFilter(id: string) {
    setFilters((current) => current.filter((filter) => filter.id !== id));
    setApproved(false);
  }

  function startRun() {
    const size = runSize;
    setRun({ status: "running", size });
    schedule(() => setRun({ status: "complete", size }), RUN_DELAY_MS);
  }

  return (
    <section
      aria-label={t("chat.title")}
      data-slot="sourcing-workspace"
      className="flex min-w-0 flex-col gap-4"
    >
      <p className="flex flex-wrap items-center gap-2 type-caption text-muted-foreground">
        <Badge variant="secondary">{t("preview.badge")}</Badge>
        {t("preview.note")}
      </p>

      <div className="grid min-w-0 gap-4 lg:h-144 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <SourcingChat
          messages={messages}
          agentThinking={agentThinking}
          onSend={sendMessage}
        />
        <SourcingStrategy filters={filters} onRemoveFilter={removeFilter} />
      </div>

      <SourcingControls
        approved={approved}
        onApprovedChange={setApproved}
        runSize={runSize}
        onRunSizeChange={setRunSize}
        running={run.status === "running"}
        onRun={startRun}
      />

      {run.status === "idle" ? null : <SourcingResults run={run} />}
    </section>
  );
}

function SourcingChat({
  messages,
  agentThinking,
  onSend,
}: {
  messages: readonly ChatMessage[];
  agentThinking: boolean;
  onSend: (text: string) => void;
}) {
  const t = useTranslations("Product.Role.sourcing");
  const [draft, setDraft] = useState("");
  const logRef = useRef<HTMLDivElement>(null);
  const inputId = useId();
  const hintId = useId();

  useEffect(() => {
    const log = logRef.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [messages, agentThinking]);

  function submit() {
    const text = draft.trim();
    if (text === "" || agentThinking) return;
    onSend(text);
    setDraft("");
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    submit();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault();
      submit();
    }
  }

  return (
    <Card className="min-h-0 gap-0 py-0">
      <CardHeader className="border-b py-3">
        <CardTitle className="flex items-center gap-2 type-section-title">
          <SparklesIcon aria-hidden="true" className="size-4 text-info" />
          <h2>{t("chat.title")}</h2>
        </CardTitle>
        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          <span className="type-caption text-muted-foreground">
            {t("chat.contextLabel")}
          </span>
          <ContextChip label={t("chat.roleBrain")} />
          <ContextChip label={t("chat.companyBrain")} />
        </div>
      </CardHeader>

      <div
        ref={logRef}
        role="log"
        aria-label={t("chat.logLabel")}
        tabIndex={0}
        className="flex max-h-96 min-h-64 flex-1 flex-col gap-4 overflow-y-auto p-4 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset lg:max-h-none"
      >
        {messages.map((message) => (
          <ChatBubble key={message.id} message={message} />
        ))}
        {agentThinking ? (
          <div className="flex items-center gap-2 type-caption text-muted-foreground">
            <Loader2Icon
              aria-hidden="true"
              className="size-3.5 animate-spin motion-reduce:animate-none"
            />
            {t("chat.thinking")}
          </div>
        ) : null}
      </div>

      <form onSubmit={handleSubmit} className="border-t bg-muted/30 p-3">
        <label htmlFor={inputId} className="sr-only">
          {t("chat.inputLabel")}
        </label>
        <div className="flex flex-col gap-2 rounded-xl border border-input bg-background p-2 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50">
          <Textarea
            id={inputId}
            value={draft}
            rows={2}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={t("chat.inputPlaceholder")}
            aria-describedby={hintId}
            className="max-h-40 min-h-12 resize-none border-0 p-1 shadow-none focus-visible:ring-0 dark:bg-transparent"
          />
          <div className="flex items-center justify-between gap-2">
            <span id={hintId} className="type-caption text-muted-foreground">
              {t("chat.inputHint")}
            </span>
            <Button
              type="submit"
              size="icon-sm"
              aria-label={t("chat.send")}
              disabled={draft.trim() === "" || agentThinking}
            >
              <ArrowUpIcon aria-hidden="true" />
            </Button>
          </div>
        </div>
      </form>
    </Card>
  );
}

function ContextChip({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/50 px-1.5 py-0.5 type-caption font-semibold text-foreground">
      <FileTextIcon
        aria-hidden="true"
        className="size-3 text-muted-foreground"
      />
      {label}
    </span>
  );
}

function ChatBubble({ message }: { message: ChatMessage }) {
  const t = useTranslations("Product.Role.sourcing");

  if (message.author === "member") {
    return (
      <div className="flex flex-col items-end gap-1">
        <span className="sr-only">{t("chat.you")}</span>
        <p className="max-w-[85%] rounded-xl rounded-br-sm bg-primary px-3 py-2 type-body whitespace-pre-wrap text-primary-foreground">
          {message.text}
        </p>
      </div>
    );
  }

  return (
    <div className="flex items-start gap-2.5">
      <span
        aria-hidden="true"
        className="flex size-6 shrink-0 items-center justify-center rounded-full bg-info/10 text-info"
      >
        <SparklesIcon className="size-3.5" />
      </span>
      <div className="flex min-w-0 flex-col gap-1.5">
        <span className="sr-only">{t("chat.agent")}</span>
        <p className="type-body whitespace-pre-wrap text-foreground">
          {message.text}
        </p>
        {message.changedFilters === undefined ? null : (
          <span className="inline-flex w-fit items-center gap-1 type-caption text-muted-foreground">
            <CheckIcon aria-hidden="true" className="size-3 text-success" />
            {t("chat.changes", { count: message.changedFilters })}
          </span>
        )}
      </div>
    </div>
  );
}

function SourcingStrategy({
  filters,
  onRemoveFilter,
}: {
  filters: readonly SourcingFilter[];
  onRemoveFilter: (id: string) => void;
}) {
  const t = useTranslations("Product.Role.sourcing");
  const groups = SOURCING_FILTER_GROUPS.map((group) => ({
    group,
    filters: filters.filter((filter) => filter.group === group),
  })).filter((entry) => entry.filters.length > 0);

  return (
    <Card className="min-h-0 gap-0 py-0">
      <Tabs defaultValue="filters" className="min-h-0 flex-1 gap-0">
        <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
          <TabsList aria-label={t("strategy.tabsLabel")}>
            <TabsTrigger value="filters" className="px-3">
              {t("strategy.filtersTab")}
              <Badge variant="secondary" className="h-4 px-1.5">
                {filters.length}
              </Badge>
            </TabsTrigger>
            <TabsTrigger value="ranking" className="px-3">
              {t("strategy.rankingTab")}
              <Badge variant="secondary" className="h-4 px-1.5">
                {SAMPLE_RANKING.length}
              </Badge>
            </TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="filters" className="min-h-0 overflow-y-auto p-4">
          <p className="pb-4 type-caption text-muted-foreground">
            {t("strategy.filtersDescription")}
          </p>
          {groups.length === 0 ? (
            <p className="rounded-lg border border-dashed p-6 text-center type-body text-muted-foreground">
              {t("strategy.filtersEmpty")}
            </p>
          ) : (
            <dl className="flex flex-col gap-4">
              {groups.map(({ group, filters: groupFilters }) => {
                const Icon = FILTER_GROUP_ICONS[group];
                return (
                  <div
                    key={group}
                    className="grid gap-2 sm:grid-cols-[9rem_minmax(0,1fr)] sm:gap-4"
                  >
                    <dt className="flex items-center gap-1.5 type-label text-muted-foreground sm:h-8">
                      <Icon aria-hidden="true" className="size-3.5" />
                      {t(`strategy.groups.${group}`)}
                    </dt>
                    <dd>
                      <ul className="flex flex-wrap gap-2">
                        {groupFilters.map((filter) => (
                          <FilterBubble
                            key={filter.id}
                            filter={filter}
                            onRemove={() => onRemoveFilter(filter.id)}
                          />
                        ))}
                      </ul>
                    </dd>
                  </div>
                );
              })}
            </dl>
          )}
          <div className="flex flex-wrap items-center gap-4 pt-6 type-caption text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="size-3 rounded-sm border border-primary/30 bg-primary/10"
              />
              {t("strategy.include")}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <MinusIcon
                aria-hidden="true"
                className="size-3 text-destructive"
              />
              {t("strategy.exclude")}
            </span>
          </div>
        </TabsContent>

        <TabsContent value="ranking" className="min-h-0 overflow-y-auto p-4">
          <p className="pb-4 type-caption text-muted-foreground">
            {t("strategy.rankingDescription")}
          </p>
          <ol
            aria-label={t("strategy.rankingListLabel")}
            className="flex flex-col gap-2"
          >
            {SAMPLE_RANKING.map((criterion, index) => (
              <li
                key={criterion.id}
                className="flex items-center gap-3 rounded-lg border border-border bg-background px-3 py-2.5"
              >
                <span
                  aria-hidden="true"
                  className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted type-caption font-semibold text-muted-foreground"
                >
                  {t("strategy.rank", { rank: index + 1 })}
                </span>
                <span className="min-w-0 flex-1 type-body">
                  {criterion.criterion}
                </span>
                <Badge variant={WEIGHT_BADGE_VARIANT[criterion.weight]}>
                  {t(`strategy.weight.${criterion.weight}`)}
                </Badge>
              </li>
            ))}
          </ol>
        </TabsContent>
      </Tabs>
    </Card>
  );
}

function FilterBubble({
  filter,
  onRemove,
}: {
  filter: SourcingFilter;
  onRemove: () => void;
}) {
  const t = useTranslations("Product.Role.sourcing");
  const excluded = filter.mode === "exclude";

  return (
    <li
      className={cn(
        "inline-flex h-8 max-w-full items-center gap-1.5 rounded-lg border pr-1 pl-2.5 type-control font-semibold",
        excluded
          ? "border-dashed border-destructive/40 bg-destructive/5 text-destructive"
          : "border-primary/30 bg-primary/10 text-foreground",
      )}
    >
      {excluded ? (
        <MinusIcon aria-hidden="true" className="size-3.5 shrink-0" />
      ) : null}
      <span className="truncate">
        {excluded ? (
          <>
            <span className="sr-only">
              {t("strategy.excludedValue", { value: filter.value })}
            </span>
            <span aria-hidden="true">{filter.value}</span>
          </>
        ) : (
          filter.value
        )}
      </span>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label={t("strategy.removeFilter", { value: filter.value })}
        className="text-current hover:bg-foreground/10"
        onClick={onRemove}
      >
        <XIcon aria-hidden="true" />
      </Button>
    </li>
  );
}

function SourcingControls({
  approved,
  onApprovedChange,
  runSize,
  onRunSizeChange,
  running,
  onRun,
}: {
  approved: boolean;
  onApprovedChange: (approved: boolean) => void;
  runSize: SourcingRunSize;
  onRunSizeChange: (size: SourcingRunSize) => void;
  running: boolean;
  onRun: () => void;
}) {
  const t = useTranslations("Product.Role.sourcing");
  const sizeLabelId = useId();
  const blockedId = useId();
  const sizeItems = SAMPLE_RUN_SIZES.map((size) => ({
    value: size,
    label: t("run.sizeOption", { count: size }),
  }));

  return (
    <Card className="gap-0 py-0">
      <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 className="flex items-center gap-2 type-card-title">
            {t("approval.title")}
            {approved ? (
              <Badge variant="success">
                <CheckIcon data-icon="inline-start" aria-hidden="true" />
                {t("approval.approvedBadge")}
              </Badge>
            ) : null}
          </h2>
          <p className="type-caption text-muted-foreground" aria-live="polite">
            {approved ? t("approval.approved") : t("approval.pending")}
          </p>
        </div>
        {approved ? (
          <Button
            type="button"
            variant="outline"
            onClick={() => onApprovedChange(false)}
            disabled={running}
          >
            {t("approval.undo")}
          </Button>
        ) : (
          <Button type="button" onClick={() => onApprovedChange(true)}>
            <CheckIcon data-icon="inline-start" aria-hidden="true" />
            {t("approval.approve")}
          </Button>
        )}
      </div>

      <Separator />

      <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 className="type-card-title">{t("run.title")}</h2>
          {approved ? null : (
            <p id={blockedId} className="type-caption text-muted-foreground">
              {t("run.blocked")}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span id={sizeLabelId} className="type-label text-muted-foreground">
            {t("run.sizeLabel")}
          </span>
          <Select
            items={sizeItems}
            value={runSize}
            onValueChange={(value) => {
              if (isRunSize(value)) onRunSizeChange(value);
            }}
          >
            <SelectTrigger aria-labelledby={sizeLabelId} className="min-w-32">
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end" alignItemWithTrigger={false}>
              <SelectGroup>
                {sizeItems.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
          <Button
            type="button"
            onClick={onRun}
            disabled={!approved || running}
            aria-describedby={approved ? undefined : blockedId}
          >
            {running ? (
              <Loader2Icon
                data-icon="inline-start"
                aria-hidden="true"
                className="animate-spin motion-reduce:animate-none"
              />
            ) : (
              <PlayIcon data-icon="inline-start" aria-hidden="true" />
            )}
            {running ? t("run.running") : t("run.run")}
          </Button>
        </div>
      </div>
    </Card>
  );
}

function SourcingResults({
  run,
}: {
  run: Exclude<RunState, { status: "idle" }>;
}) {
  const t = useTranslations("Product.Role.sourcing");
  const running = run.status === "running";
  const columns = [
    "name",
    "linkedin",
    "title",
    "location",
    "company",
    "education",
    "trajectory",
    "tenure",
  ] as const;

  return (
    <Card className="min-w-0" aria-busy={running}>
      <CardHeader>
        <CardTitle className="type-section-title">
          <h2>{t("results.title")}</h2>
        </CardTitle>
        <CardDescription aria-live="polite">
          {running
            ? t("results.runningDescription", { count: run.size })
            : t("results.description", { count: run.size })}
        </CardDescription>
        <CardAction>
          <Badge variant="secondary">{t("preview.badge")}</Badge>
        </CardAction>
      </CardHeader>
      <CardContent>
        <Table scrollRegionLabel={t("results.tableCaption")}>
          <TableCaption className="sr-only">
            {t("results.tableCaption")}
          </TableCaption>
          <TableHeader>
            <TableRow>
              {columns.map((column) => (
                <TableHead key={column}>
                  {t(`results.columns.${column}`)}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {running
              ? Array.from({ length: SKELETON_ROWS }, (_, row) => (
                  <TableRow key={row}>
                    {columns.map((column) => (
                      <TableCell key={column}>
                        <Skeleton className="h-4 w-24" />
                      </TableCell>
                    ))}
                  </TableRow>
                ))
              : SAMPLE_CANDIDATES.map((candidate) => (
                  <TableRow key={candidate.id}>
                    <TableCell className="font-semibold">
                      {candidate.name}
                    </TableCell>
                    <TableCell>
                      <a
                        href={candidate.linkedinUrl}
                        target="_blank"
                        rel="noreferrer"
                        aria-label={t("results.openProfile", {
                          name: candidate.name,
                        })}
                        className="inline-flex items-center gap-1 text-primary underline-offset-4 hover:underline focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                      >
                        {new URL(candidate.linkedinUrl).pathname.slice(1)}
                        <ExternalLinkIcon
                          aria-hidden="true"
                          className="size-3"
                        />
                      </a>
                    </TableCell>
                    <TableCell>{candidate.title}</TableCell>
                    <TableCell className="text-muted-foreground">
                      {candidate.location}
                    </TableCell>
                    <TableCell>{candidate.company}</TableCell>
                    <TableCell className="text-muted-foreground">
                      {candidate.education}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-col">
                        <span className="inline-flex items-center gap-1">
                          <TrendingUpIcon
                            aria-hidden="true"
                            className="size-3.5 text-success"
                          />
                          {candidate.trajectory}
                        </span>
                        <span className="type-caption text-muted-foreground">
                          {candidate.trajectoryDetail}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className="tabular-nums">
                      {t("results.tenure", {
                        years: candidate.tenureYears,
                        months: candidate.tenureMonths,
                      })}
                    </TableCell>
                  </TableRow>
                ))}
          </TableBody>
        </Table>
      </CardContent>
      {running ? null : (
        <CardFooter>
          <span className="type-caption text-muted-foreground">
            {t("results.visibleSummary", {
              shown: SAMPLE_CANDIDATES.length,
              total: run.size,
            })}
          </span>
        </CardFooter>
      )}
    </Card>
  );
}
