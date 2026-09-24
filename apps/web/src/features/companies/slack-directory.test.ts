import { describe, expect, it, vi } from "vitest";

import {
  createSlackDirectoryCache,
  filterSlackDirectory,
  loadSlackTeamDirectory,
  slackDirectoryCacheTtlMs,
  slackDirectoryMaximumPages,
  slackDirectoryMaximumResults,
} from "./slack-directory";

const page = (users: readonly string[], nextCursor: string | null) => ({
  ok: true as const,
  value: {
    nextCursor,
    users: users.map((userId) => ({
      displayName: userId,
      title: null,
      userId,
    })),
  },
});

describe("loadSlackTeamDirectory", () => {
  it("lists a team once per minute however many searches ask", async () => {
    const cache = createSlackDirectoryCache();
    const list = vi.fn().mockResolvedValue(page(["U0A"], null));

    await loadSlackTeamDirectory(cache, list, "T0CLIENT1", 1_000);
    await loadSlackTeamDirectory(
      cache,
      list,
      "T0CLIENT1",
      1_000 + slackDirectoryCacheTtlMs - 1,
    );
    expect(list).toHaveBeenCalledTimes(1);

    await loadSlackTeamDirectory(
      cache,
      list,
      "T0CLIENT1",
      1_000 + slackDirectoryCacheTtlMs,
    );
    expect(list).toHaveBeenCalledTimes(2);
    await loadSlackTeamDirectory(cache, list, "T0CLIENT2", 1_000);
    expect(list).toHaveBeenCalledTimes(3);
  });

  it("follows the cursor through a bounded number of pages", async () => {
    const list = vi
      .fn()
      .mockResolvedValueOnce(page(["U0A"], "c1"))
      .mockResolvedValueOnce(page(["U0B"], "c2"))
      .mockResolvedValue(page(["U0C"], "more"));

    const people = await loadSlackTeamDirectory(
      createSlackDirectoryCache(),
      list,
      "T0X",
      0,
    );

    expect(people?.map((person) => person.userId)).toEqual([
      "U0A",
      "U0B",
      ...Array.from({ length: slackDirectoryMaximumPages - 2 }, () => "U0C"),
    ]);
    expect(list).toHaveBeenCalledTimes(slackDirectoryMaximumPages);
    expect(list.mock.calls[1]?.[0]).toEqual({ cursor: "c1", teamId: "T0X" });
  });

  it("names a person by real name, then display name, and skips one with neither", async () => {
    const list = vi.fn().mockResolvedValue({
      ok: true,
      value: {
        nextCursor: null,
        users: [
          {
            displayName: "tom",
            realName: "Tom Becker",
            title: null,
            userId: "U1",
          },
          { displayName: "ada", realName: null, title: null, userId: "U2" },
          { displayName: null, realName: null, title: "Ghost", userId: "U3" },
        ],
      },
    });
    const people = await loadSlackTeamDirectory(
      createSlackDirectoryCache(),
      list,
      "T0N",
      0,
    );
    expect(people?.map((person) => person.name)).toEqual(["Tom Becker", "ada"]);
  });

  it("does not remember a refusal", async () => {
    const cache = createSlackDirectoryCache();
    const list = vi
      .fn()
      .mockResolvedValueOnce({ error: "ratelimited", ok: false })
      .mockResolvedValueOnce(page(["U0A"], null));

    expect(await loadSlackTeamDirectory(cache, list, "T0X", 0)).toBeNull();
    expect(await loadSlackTeamDirectory(cache, list, "T0X", 1)).toHaveLength(1);
  });
});

describe("filterSlackDirectory", () => {
  const people = [
    { name: "Tom Becker", title: "Co-founder", userId: "U1" },
    { name: "Ada Lin", title: "Engineering Manager", userId: "U2" },
    { name: "U3", title: null, userId: "U3" },
  ];

  it("matches the name or title without regard to case", () => {
    expect(filterSlackDirectory(people, "TOM").map((p) => p.userId)).toEqual([
      "U1",
    ]);
    expect(
      filterSlackDirectory(people, "manager").map((p) => p.userId),
    ).toEqual(["U2"]);
    expect(filterSlackDirectory(people, "zzz")).toEqual([]);
  });

  it("lists the first people for an empty query, bounded", () => {
    const many = Array.from({ length: 40 }, (_, index) => ({
      name: `Person ${String(index)}`,
      title: null,
      userId: `U${String(index)}`,
    }));
    expect(filterSlackDirectory(many, "  ")).toHaveLength(
      slackDirectoryMaximumResults,
    );
  });
});
