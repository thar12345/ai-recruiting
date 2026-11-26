import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  consultedSources,
  hasCompletedSearch,
  searchReturnedSourceUrls,
} from "../src/openai-web-search-sources.js";

function search(urls: readonly string[], status = "completed") {
  return {
    action: {
      queries: ["synthetic query"],
      sources: urls.map((url) => ({ type: "url", url })),
      type: "search",
    },
    id: "search_synthetic",
    status,
    type: "web_search_call",
  };
}

function openPage(url: string | null | undefined, status = "completed") {
  return {
    action: { type: "open_page", ...(url === undefined ? {} : { url }) },
    id: "open_synthetic",
    status,
    type: "web_search_call",
  };
}

function findInPage(url: unknown) {
  return {
    action: { pattern: "synthetic", type: "find_in_page", url },
    id: "find_synthetic",
    status: "completed",
    type: "web_search_call",
  };
}

const message = {
  content: [{ annotations: [], text: "{}", type: "output_text" }],
  id: "message_synthetic",
  role: "assistant",
  status: "completed",
  type: "message",
};

const reasoning = { id: "reasoning_synthetic", summary: [], type: "reasoning" };

function response(output: unknown): never {
  return { output } as never;
}

const first = "https://news.example/stories/one";
const second = "https://wire.example/2026/11/two";
const third = "https://news.example/stories/three";

describe("searchReturnedSourceUrls", () => {
  it("unions the sources of every completed search, once each, in the order returned", () => {
    expect(
      searchReturnedSourceUrls(
        response([
          reasoning,
          search([first, second]),
          search([second, third]),
          message,
        ]),
        4,
      ),
    ).toEqual([first, second, third]);
  });

  it("allows a search that returned nothing beside one that returned pages", () => {
    expect(
      searchReturnedSourceUrls(
        response([search([]), search([first]), message]),
        4,
      ),
    ).toEqual([first]);
  });

  it("is an empty list when the completed searches returned nothing, so no page can be cited", () => {
    expect(
      searchReturnedSourceUrls(response([search([]), message]), 4),
    ).toEqual([]);
  });

  it("ignores the pages a model opened or searched within, and the calls that did not complete", () => {
    expect(
      searchReturnedSourceUrls(
        response([
          search([first]),
          openPage("https://news.example/stories/opened"),
          openPage(null),
          openPage(undefined),
          findInPage("https://news.example/stories/found"),
          search([second], "in_progress"),
          openPage("https://news.example/stories/unfinished", "failed"),
          message,
        ]),
        8,
      ),
    ).toEqual([first]);
  });

  it("is null when no search completed", () => {
    expect(
      searchReturnedSourceUrls(
        response([search([first], "in_progress"), message]),
        4,
      ),
    ).toBeNull();
    expect(
      searchReturnedSourceUrls(
        response([openPage("https://news.example/stories/opened"), message]),
        4,
      ),
    ).toBeNull();
    expect(searchReturnedSourceUrls(response([message]), 4)).toBeNull();
    expect(searchReturnedSourceUrls(response([]), 4)).toBeNull();
  });

  it("is null for more calls than the request allowed, finished or not", () => {
    const calls = [search([first]), search([second]), search([third])];
    expect(searchReturnedSourceUrls(response(calls), 3)).toEqual([
      first,
      second,
      third,
    ]);
    expect(searchReturnedSourceUrls(response(calls), 2)).toBeNull();
    expect(
      searchReturnedSourceUrls(
        response([search([first]), search([second], "in_progress")]),
        1,
      ),
    ).toBeNull();
  });

  it("is null for an output item it does not know", () => {
    expect(
      searchReturnedSourceUrls(
        response([search([first]), { id: "x", type: "computer_call" }]),
        4,
      ),
    ).toBeNull();
    expect(
      searchReturnedSourceUrls(response([search([first]), "message"]), 4),
    ).toBeNull();
    expect(searchReturnedSourceUrls(response([search([first]), null]), 4)).toBe(
      null,
    );
  });

  it("is null for a completed call it cannot read", () => {
    const withAction = (action: unknown) => ({
      action,
      id: "call_synthetic",
      status: "completed",
      type: "web_search_call",
    });
    for (const bad of [
      withAction(undefined),
      withAction(null),
      withAction("search"),
      withAction({ type: "run_code" }),
      withAction({ sources: "none", type: "search" }),
      withAction({ type: "search" }),
      withAction({ sources: [{ type: "url" }], type: "search" }),
      withAction({ sources: [null], type: "search" }),
      withAction({ sources: [{ url: 7 }], type: "search" }),
      withAction({ type: "open_page", url: 7 }),
      withAction({ type: "find_in_page" }),
      withAction({ type: "find_in_page", url: null }),
    ]) {
      expect(
        searchReturnedSourceUrls(response([search([first]), bad]), 4),
      ).toBeNull();
    }
  });

  it("is null when the response has no output list", () => {
    expect(searchReturnedSourceUrls({} as never, 4)).toBeNull();
    expect(searchReturnedSourceUrls({ output: "x" } as never, 4)).toBeNull();
  });

  it("returns a frozen list", () => {
    const urls = searchReturnedSourceUrls(
      response([search([first]), message]),
      4,
    );
    expect(Object.isFrozen(urls)).toBe(true);
  });
});

describe("hasCompletedSearch", () => {
  it("needs a completed web search call whose action is a search", () => {
    expect(hasCompletedSearch(response([search([]), message]))).toBe(true);
    expect(
      hasCompletedSearch(response([search([first], "in_progress"), message])),
    ).toBe(false);
    expect(hasCompletedSearch(response([openPage(first), message]))).toBe(
      false,
    );
    expect(hasCompletedSearch(response([message]))).toBe(false);
    expect(hasCompletedSearch({} as never)).toBe(false);
  });
});

describe("consultedSources", () => {
  it("lists the addresses a search returned, with no title, and refuses a search that returned none", () => {
    expect(
      consultedSources(response([search([first, second]), message]), false),
    ).toEqual([
      { title: null, url: first },
      { title: null, url: second },
    ]);
    expect(consultedSources(response([search([]), message]), false)).toBeNull();
  });

  it("refuses more than four calls, or an unfinished one, unless it is a deep research", () => {
    const five = Array.from({ length: 5 }, () => search([first]));
    expect(consultedSources(response(five), false)).toBeNull();
    expect(consultedSources(response(five), true)).toEqual(
      Array.from({ length: 5 }, () => ({ title: null, url: first })),
    );
    expect(
      consultedSources(
        response([search([first]), search([second], "in_progress")]),
        false,
      ),
    ).toBeNull();
  });
});
