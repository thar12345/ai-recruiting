import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { projectRoleReadiness } from "@provena/domain";

import { renderWithIntl } from "@/test/render-with-intl";

vi.mock("@/features/roles/role-brain/transcript-actions", () => ({
  pasteRoleTranscriptAction: vi.fn(),
  uploadRoleTranscriptAction: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock("@/features/roles/role-archive-actions", () => ({
  archiveRoleAction: vi.fn(),
}));
vi.mock("@/features/roles/role-scheduling-actions", () => ({
  updateRoleSchedulingUrlAction: vi.fn(),
}));
vi.mock("@/features/roles/role-hiring-manager-actions", () => ({
  updateRoleHiringManagerAction: vi.fn(),
}));
vi.mock("@/features/roles/role-brain/generation-actions", () => ({
  requestRoleBrainGenerationAction: vi.fn(),
}));
vi.mock("@/features/roles/role-brain/diff-actions", () => ({
  applyRoleBrainDiffAction: vi.fn(),
  decideRoleBrainDiffAction: vi.fn(),
  requestRoleBrainDiffAction: vi.fn(),
  retryRoleBrainDiffAction: vi.fn(),
}));
vi.mock("@/features/roles/role-brain/review-actions", () => ({
  approveRoleBrainAction: vi.fn(),
  editRoleBrainAction: vi.fn(),
}));

import { RoleOverviewScreen } from "./role-overview-screen";
import { updateRoleHiringManagerAction } from "@/features/roles/role-hiring-manager-actions";
import { updateRoleSchedulingUrlAction } from "@/features/roles/role-scheduling-actions";

const unavailable = Object.freeze({ availability: "unavailable" as const });

function persistedRole(
  roleId: string,
  hiringManager: Readonly<{
    hiringManagerEmail?: string;
    hiringManagerName?: string;
  }>,
  lifecycleStatus: "active" | "archived" = "active",
) {
  return (
    <RoleOverviewScreen
      companyName="Acme"
      companySlug="acme"
      roleId={roleId}
      model={{
        lifecycleStatus,
        setup: {
          brainStatus: "empty",
          publishStatus: "blocked",
          transcriptStatus: "missing",
        },
      }}
      detailsAvailability="unavailable"
      readiness={projectRoleReadiness({
        brainApproval: unavailable,
        jobDescription: { availability: "available", met: false },
        slackChannel: { availability: "available", met: false },
        warmedInbox: unavailable,
      })}
      setup={{
        hiringManagerName: hiringManager.hiringManagerName ?? null,
        hiringManagerEmail: hiringManager.hiringManagerEmail ?? null,
        jobDescription: null,
        schedulingUrl: null,
        slackChannelConfigured: false,
        weeklyApprovalTarget: 3,
      }}
    />
  );
}

function renderPersistedRole(...arguments_: Parameters<typeof persistedRole>) {
  return renderWithIntl(persistedRole(...arguments_));
}

function renderOverview(readiness: ReturnType<typeof projectRoleReadiness>) {
  return renderWithIntl(
    <RoleOverviewScreen
      companyName="Acme"
      companySlug="acme"
      detailsAvailability="unavailable"
      readiness={readiness}
    />,
  );
}

describe("RoleOverviewScreen publish checklist", () => {
  it("saves a missing persisted scheduling link through the protected action", async () => {
    vi.mocked(updateRoleSchedulingUrlAction).mockResolvedValue({
      status: "updated",
    });
    const roleId = "00000000-0000-4000-8000-000000000601";
    renderWithIntl(
      <RoleOverviewScreen
        companyName="Acme"
        companySlug="acme"
        roleId={roleId}
        detailsAvailability="unavailable"
        readiness={projectRoleReadiness({
          brainApproval: unavailable,
          jobDescription: { availability: "available", met: false },
          slackChannel: { availability: "available", met: false },
          warmedInbox: unavailable,
        })}
        setup={{
          hiringManagerName: null,
          hiringManagerEmail: null,
          jobDescription: null,
          schedulingUrl: null,
          slackChannelConfigured: false,
          weeklyApprovalTarget: 3,
        }}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Edit Scheduling link" }),
    );
    fireEvent.change(screen.getByLabelText("Scheduling link value"), {
      target: { value: "https://cal.com/ari/interview" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(updateRoleSchedulingUrlAction).toHaveBeenCalledOnce(),
    );
    const form = vi.mocked(updateRoleSchedulingUrlAction).mock.calls[0]?.[0];
    expect(form?.get("roleId")).toBe(roleId);
    expect(form?.get("expectedSchedulingUrl")).toBe("");
    expect(form?.get("schedulingUrl")).toBe("https://cal.com/ari/interview");
  });
  it("adds a hiring manager to a persisted Role through the protected action", async () => {
    vi.mocked(updateRoleHiringManagerAction).mockResolvedValue({
      status: "updated",
    });
    const roleId = "00000000-0000-4000-8000-000000000602";
    renderPersistedRole(roleId, { hiringManagerName: "Sam Lee" });
    fireEvent.click(
      screen.getByRole("button", { name: "Edit Hiring manager" }),
    );
    expect(screen.getByLabelText("Hiring manager name")).toHaveValue("Sam Lee");
    fireEvent.change(screen.getByLabelText("Hiring manager email"), {
      target: { value: "sam@acme.example" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(
        screen.queryByLabelText("Hiring manager email"),
      ).not.toBeInTheDocument(),
    );
    const form = vi.mocked(updateRoleHiringManagerAction).mock.calls[0]?.[0];
    expect(Object.fromEntries(form?.entries() ?? [])).toEqual({
      roleId,
      expectedHiringManagerName: "Sam Lee",
      expectedHiringManagerEmail: "",
      hiringManagerName: "Sam Lee",
      hiringManagerEmail: "sam@acme.example",
    });
  });
  it("keeps the hiring manager editor open and marks the refused field", async () => {
    vi.mocked(updateRoleHiringManagerAction).mockResolvedValue({
      status: "invalid_email",
    });
    renderPersistedRole("00000000-0000-4000-8000-000000000603", {});
    fireEvent.click(
      screen.getByRole("button", { name: "Edit Hiring manager" }),
    );
    fireEvent.change(screen.getByLabelText("Hiring manager email"), {
      target: { value: "sam@@acme.example" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Enter a valid hiring manager email.",
    );
    expect(screen.getByLabelText("Hiring manager email")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(
      screen.getByLabelText("Hiring manager email"),
    ).toHaveAccessibleDescription("Enter a valid hiring manager email.");
    expect(screen.getByLabelText("Hiring manager name")).toHaveAttribute(
      "aria-invalid",
      "false",
    );
  });
  it("keeps the pair the Member began editing when the Role refreshes underneath", async () => {
    vi.mocked(updateRoleHiringManagerAction).mockResolvedValue({
      status: "conflict",
    });
    const roleId = "00000000-0000-4000-8000-000000000605";
    const view = renderPersistedRole(roleId, { hiringManagerName: "Sam Lee" });
    fireEvent.click(
      screen.getByRole("button", { name: "Edit Hiring manager" }),
    );
    fireEvent.change(screen.getByLabelText("Hiring manager email"), {
      target: { value: "sam@acme.example" },
    });
    view.rerender(
      persistedRole(roleId, {
        hiringManagerName: "Riley Example",
        hiringManagerEmail: "riley@acme.example",
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The hiring manager changed. Reload this Role before saving.",
    );
    const form = vi
      .mocked(updateRoleHiringManagerAction)
      .mock.calls.at(-1)?.[0];
    expect(form?.get("expectedHiringManagerName")).toBe("Sam Lee");
    expect(form?.get("expectedHiringManagerEmail")).toBe("");
  });
  it("offers no hiring manager edit on an archived Role", () => {
    renderPersistedRole(
      "00000000-0000-4000-8000-000000000604",
      { hiringManagerName: "Sam Lee" },
      "archived",
    );
    expect(screen.getByText("Sam Lee")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Edit Hiring manager" }),
    ).toBeNull();
  });
  it("announces a stored scheduling URL as a link", () => {
    renderWithIntl(
      <RoleOverviewScreen
        companyName="Acme"
        companySlug="acme"
        detailsAvailability="unavailable"
        readiness={projectRoleReadiness({
          brainApproval: unavailable,
          jobDescription: { availability: "available", met: false },
          slackChannel: { availability: "available", met: false },
          warmedInbox: unavailable,
        })}
        setup={{
          hiringManagerName: null,
          hiringManagerEmail: null,
          jobDescription: null,
          schedulingUrl: "https://cal.com/ari/interview",
          slackChannelConfigured: false,
          weeklyApprovalTarget: 3,
        }}
      />,
    );
    expect(
      screen.getByRole("link", { name: "Open Scheduling link" }),
    ).toHaveAttribute("href", "https://cal.com/ari/interview");
  });
  it.each([
    { name: null, email: null, label: "Not provided" },
    { name: "Sam Lee", email: null, label: "Sam Lee" },
    { name: null, email: "sam@acme.example", label: "sam@acme.example" },
  ])(
    "renders stored hiring-manager details without inventing missing values",
    ({ name, email, label }) => {
      renderWithIntl(
        <RoleOverviewScreen
          companyBrainAvailability="available"
          companyName="Acme"
          companySlug="acme"
          detailsAvailability="unavailable"
          readiness={projectRoleReadiness({
            brainApproval: unavailable,
            jobDescription: { availability: "available", met: false },
            slackChannel: { availability: "available", met: false },
            warmedInbox: unavailable,
          })}
          setup={{
            hiringManagerName: name,
            hiringManagerEmail: email,
            jobDescription: null,
            schedulingUrl: null,
            slackChannelConfigured: false,
            weeklyApprovalTarget: 5,
          }}
        />,
      );

      const hiringManager = screen
        .getByText("Hiring manager", { exact: true })
        .closest("dl");
      expect(hiringManager).not.toBeNull();
      expect(
        within(hiringManager!).getByText(label, { exact: true }),
      ).toBeVisible();
      expect(within(hiringManager!).queryByRole("button")).toBeNull();
      expect(screen.getByText("Ready", { exact: true })).toBeVisible();
    },
  );

  it.each([
    { sourceKind: "pasted_text", label: "Pasted job description" },
    { sourceKind: "uploaded_file", label: "Uploaded job description" },
  ] as const)(
    "labels a stored $sourceKind JD without an invented link",
    ({ sourceKind, label }) => {
      renderWithIntl(
        <RoleOverviewScreen
          companyName="Acme"
          companySlug="acme"
          detailsAvailability="unavailable"
          readiness={projectRoleReadiness({
            brainApproval: unavailable,
            jobDescription: { availability: "available", met: true },
            slackChannel: { availability: "available", met: false },
            warmedInbox: unavailable,
          })}
          setup={{
            hiringManagerName: null,
            hiringManagerEmail: null,
            jobDescription: {
              sourceKind,
              sourceUrl: null,
              versionId: "00000000-0000-4000-8000-000000000601",
            },
            schedulingUrl: null,
            slackChannelConfigured: false,
            weeklyApprovalTarget: 5,
          }}
        />,
      );

      expect(screen.getByText(label, { exact: true })).toBeVisible();
      expect(
        screen.queryByRole("button", { name: "Open Job description" }),
      ).toBeNull();
      expect(
        screen.getByRole("listitem", { name: "Job description: Complete" }),
      ).toBeVisible();
    },
  );

  it("renders successfully parsed persisted intake details without fixture values", () => {
    renderWithIntl(
      <RoleOverviewScreen
        companyBrainAvailability="available"
        companyName="Ashby"
        companySlug="ashby"
        detailsAvailability="unavailable"
        readiness={projectRoleReadiness({
          brainApproval: unavailable,
          jobDescription: { availability: "available", met: true },
          slackChannel: { availability: "available", met: false },
          warmedInbox: unavailable,
        })}
        setup={{
          hiringManagerEmail: "sam@ashby.example",
          hiringManagerName: "Sam Lee",
          jobDescription: {
            sourceKind: "url",
            sourceUrl: "https://jobs.ashbyhq.com/ashby/role-id",
            versionId: "00000000-0000-4000-8000-000000000601",
          },
          schedulingUrl: "https://cal.example/sam",
          slackChannelConfigured: false,
          weeklyApprovalTarget: 4,
        }}
      />,
    );

    const properties = screen.getByText("Role properties").closest("div");
    expect(properties).not.toBeNull();
    expect(screen.getByText("Sam Lee · sam@ashby.example")).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Open Job description" }),
    ).toHaveAttribute("href", "https://jobs.ashbyhq.com/ashby/role-id");
    expect(screen.getByText("4 approved / week")).toBeVisible();
    expect(screen.getByText("Ready", { exact: true })).toBeVisible();
    expect(screen.queryByText("Client review", { exact: true })).toBeNull();
    expect(
      screen.queryByText("Interview pipeline", { exact: true }),
    ).toBeNull();
    expect(screen.queryByText("Submissions", { exact: true })).toBeNull();
    expect(
      screen.queryByText("warp.dev/careers/sr-sdr"),
    ).not.toBeInTheDocument();
  });

  it("shows a generated Company Brain independently of deferred Role details", () => {
    renderWithIntl(
      <RoleOverviewScreen
        companyBrainAvailability="available"
        companyName="Acme"
        companySlug="acme"
        detailsAvailability="unavailable"
        readiness={projectRoleReadiness({
          brainApproval: unavailable,
          jobDescription: unavailable,
          slackChannel: unavailable,
          warmedInbox: unavailable,
        })}
      />,
    );

    expect(screen.getByText("Ready", { exact: true })).toBeInTheDocument();
    expect(
      screen.getByText(
        "Company research, positioning, competitors, and reusable candidate sell-points.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(
        "Company Brain status is not available for this role.",
      ),
    ).not.toBeInTheDocument();
  });

  it("renders the exact ordered checklist with distinct accessible states", () => {
    renderOverview(
      projectRoleReadiness({
        brainApproval: unavailable,
        jobDescription: { availability: "available", met: true },
        slackChannel: { availability: "available", met: false },
        warmedInbox: unavailable,
      }),
    );

    const checklist = screen.getByRole("region", {
      name: "Publish checklist",
    });
    expect(checklist).toHaveAccessibleDescription(
      "Complete every prerequisite before candidates enter outreach.",
    );
    const items = within(
      within(checklist).getByRole("list", { name: "Publish prerequisites" }),
    ).getAllByRole("listitem");

    expect(items).toHaveLength(3);
    expect(items.map((item) => item.getAttribute("aria-label"))).toEqual([
      "Job description: Complete",
      "Slack channel: Incomplete",
      "Warmed mailbox: Unavailable",
    ]);
    expect(items[0]).toHaveAccessibleName("Job description: Complete");
    expect(items[1]).toHaveAccessibleName("Slack channel: Incomplete");
    expect(items[2]).toHaveAccessibleName("Warmed mailbox: Unavailable");
    expect(within(items[0]!).getByText("Complete")).toHaveClass("text-success");
    expect(within(items[1]!).getByText("Incomplete")).toHaveClass(
      "text-warning",
    );
    expect(within(items[2]!).getByText("Unavailable")).toHaveClass(
      "bg-secondary",
      "text-secondary-foreground",
    );
    expect(items[0]!.querySelector("svg")).toHaveClass("text-success");
    expect(items[1]!.querySelector("svg")).toHaveClass("text-warning");
    expect(items[2]!.querySelector("svg")).toHaveClass("text-muted-foreground");
    expect(screen.queryByText("Role Brain approved")).not.toBeInTheDocument();
  });

  it("keeps unavailable dependencies neutral and exposes no fake fix action", () => {
    renderOverview(
      projectRoleReadiness({
        brainApproval: unavailable,
        jobDescription: unavailable,
        slackChannel: unavailable,
        warmedInbox: unavailable,
      }),
    );

    const checklist = screen.getByRole("region", {
      name: "Publish checklist",
    });
    const list = within(checklist).getByRole("list", {
      name: "Publish prerequisites",
    });
    const items = within(list).getAllByRole("listitem");

    expect(items).toHaveLength(3);
    expect(within(list).getAllByText("Unavailable")).toHaveLength(3);
    for (const item of items) {
      expect(within(item).getByText("Unavailable")).toHaveClass(
        "bg-secondary",
        "text-secondary-foreground",
      );
      expect(item.querySelector("svg")).toHaveClass("text-muted-foreground");
      expect(item.querySelector("svg")).not.toHaveClass("text-success");
      expect(item.querySelector("svg")).not.toHaveClass("text-warning");
    }
    expect(within(checklist).queryByRole("button")).not.toBeInTheDocument();
    expect(within(checklist).queryByRole("link")).not.toBeInTheDocument();
  });

  describe("archive card", () => {
    const archiveRoleId = "00000000-0000-4000-8000-000000000701";
    const archiveReadiness = projectRoleReadiness({
      brainApproval: unavailable,
      jobDescription: unavailable,
      slackChannel: unavailable,
      warmedInbox: unavailable,
    });

    function renderArchive(
      props: Readonly<{
        lifecycleStatus?: "active" | "archived";
        persisted?: boolean;
      }> = {},
    ) {
      return renderWithIntl(
        <RoleOverviewScreen
          companyBrainAvailability="available"
          companyName="Acme"
          companySlug="acme"
          detailsAvailability="unavailable"
          model={{
            lifecycleStatus: props.lifecycleStatus ?? "active",
            setup: {
              brainStatus: "empty",
              publishStatus: "blocked",
              transcriptStatus: "missing",
            },
          }}
          readiness={archiveReadiness}
          {...(props.persisted === false ? {} : { roleId: archiveRoleId })}
        />,
      );
    }

    it("sits in the right-hand column directly below the Company Brain card", () => {
      renderArchive();

      const summary = screen.getByRole("complementary", {
        name: "Role readiness and health",
      });
      const titles = Array.from(
        summary.querySelectorAll('[data-slot="card-title"]'),
      ).map((title) => title.textContent);
      const archive = titles.indexOf("Archive role");
      expect(archive).toBeGreaterThan(-1);
      expect(titles[archive - 1]).toBe("Company Brain");
      expect(
        within(summary).getByRole("button", { name: "Archive role" }),
      ).toBeVisible();
    });

    it("is absent for an archived Role", () => {
      renderArchive({ lifecycleStatus: "archived" });

      expect(screen.queryByRole("button", { name: "Archive role" })).toBeNull();
      expect(screen.queryByText("Archive role")).toBeNull();
    });

    it("keeps an archived Role's Brain and transcripts readable but not editable", () => {
      const versionId = "00000000-0000-4000-8000-000000000801";
      renderWithIntl(
        <RoleOverviewScreen
          companyBrainAvailability="available"
          companyName="Acme"
          companySlug="acme"
          detailsAvailability="unavailable"
          model={{
            lifecycleStatus: "archived",
            setup: {
              brainStatus: "draft",
              publishStatus: "blocked",
              transcriptStatus: "missing",
            },
          }}
          readiness={archiveReadiness}
          roleBrain={{
            currentVersion: {
              coverage: {
                anti_pattern: "not_covered",
                location_rule: "not_covered",
                must_have: "covered",
                nice_to_have: "not_covered",
                salary_band: "not_covered",
                selling_point: "not_covered",
                seniority: "not_covered",
                target_background: "not_covered",
                target_company: "not_covered",
              },
              createdAt: "2026-09-02T12:00:00.000Z",
              id: versionId,
              items: [
                {
                  createdByMemberId: null,
                  displayText: "Distributed systems experience",
                  evidence: [],
                  evidenceExemptionReason: "Synthetic exemption",
                  id: "00000000-0000-4000-8000-000000000802",
                  ordinal: 0,
                  originKind: "ai_extracted",
                  parentItemId: null,
                  section: "must_have",
                  stableKey: "must_have:1",
                },
              ],
              source: "ai",
              versionNumber: 1,
            },
            diff: {
              brainLockVersion: 0,
              currentVersionId: versionId,
              currentVersionTranscriptId: null,
              latestChangeSet: null,
              recovery: {
                action: "none",
                attemptNumber: null,
                latestTranscriptId: null,
                retryChangeSetId: null,
              },
              roleId: archiveRoleId,
            },
            generation: null,
            latestApprovedVersionId: null,
            lockVersion: 0,
            seniorityBand: null,
          }}
          roleBrainDiffIdempotencyKey="00000000-0000-4000-8000-000000000803"
          roleBrainGenerationIdempotencyKey="00000000-0000-4000-8000-000000000804"
          roleBrainReviewIdempotencyKey="00000000-0000-4000-8000-000000000805"
          roleId={archiveRoleId}
          transcriptPasteIdempotencyKey="00000000-0000-4000-8000-000000000806"
          transcriptUploadIdempotencyKey="00000000-0000-4000-8000-000000000807"
          transcripts={[]}
        />,
      );

      expect(screen.getByText("Distributed systems experience")).toBeVisible();
      expect(
        screen.getByText(
          "This role is archived, so transcripts can no longer be added. Saved versions stay readable.",
        ),
      ).toBeVisible();
      expect(screen.queryByRole("textbox")).toBeNull();
      for (const name of [
        /^Approve/u,
        /^Edit /u,
        "Save transcript",
        "Archive role",
      ]) {
        expect(screen.queryByRole("button", { name })).toBeNull();
      }
    });

    it("moves focus to the Overview and announces once when the Role becomes archived", async () => {
      const props = {
        companyBrainAvailability: "available",
        companyName: "Acme",
        companySlug: "acme",
        detailsAvailability: "unavailable",
        readiness: archiveReadiness,
        roleId: archiveRoleId,
      } as const;
      const model = (lifecycleStatus: "active" | "archived") => ({
        lifecycleStatus,
        setup: {
          brainStatus: "empty" as const,
          publishStatus: "blocked" as const,
          transcriptStatus: "missing" as const,
        },
      });
      const { rerender } = renderWithIntl(
        <RoleOverviewScreen {...props} model={model("active")} />,
      );
      const region = screen.getByRole("region", { name: "Role overview" });
      expect(region).not.toHaveFocus();
      const announced = () =>
        screen
          .getAllByRole("status")
          .map((status) => status.textContent)
          .join("");
      expect(announced()).toBe("");

      rerender(<RoleOverviewScreen {...props} model={model("archived")} />);

      await waitFor(() => expect(region).toHaveFocus());
      expect(announced()).toBe("This role is archived.");
    });

    it("announces nothing when an archived Role is simply opened", () => {
      renderArchive({ lifecycleStatus: "archived" });

      for (const status of screen.queryAllByRole("status")) {
        expect(status).toBeEmptyDOMElement();
      }
      expect(
        screen.getByRole("region", { name: "Role overview" }),
      ).not.toHaveFocus();
    });

    it("is absent when no persisted Role is shown", () => {
      renderArchive({ persisted: false });

      expect(screen.queryByText("Archive role")).toBeNull();
    });
  });
});
