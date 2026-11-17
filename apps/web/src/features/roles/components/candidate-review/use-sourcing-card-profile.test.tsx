import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { loaded, roleId, runId } from "./results-test-fixtures";
import { useSourcingCardProfile } from "./use-sourcing-card-profile";

const firstResult = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const secondResult = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const url = (resultId: string) =>
  `/api/roles/${roleId}/sourcing/profile?result=${resultId}&run=${runId}`;

type Held = {
  reject: (error: unknown) => void;
  resolve: (response: Response) => void;
  signal: AbortSignal;
  url: string;
};

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }));
let held: Held[] = [];

/** Every request waits until the test answers it, and rejects as a browser
 * does when its signal aborts. */
function holdRequests() {
  mocks.fetch.mockImplementation(
    (input: string, init: RequestInit) =>
      new Promise<Response>((resolve, reject) => {
        const signal = init.signal as AbortSignal;
        signal.addEventListener("abort", () =>
          reject(new DOMException("aborted", "AbortError")),
        );
        held.push({ reject, resolve, signal, url: input });
      }),
  );
}
const requested = () => held.map((request) => request.url);
const pendingFor = (resultId: string) => {
  const request = held
    .filter((candidate) => candidate.url === url(resultId))
    .at(-1);
  if (request === undefined) throw new Error(`no request for ${resultId}`);
  return request;
};

type Props = Parameters<typeof useSourcingCardProfile>[0];
const props = (overrides: Partial<Props> = {}): Props => ({
  active: true,
  resultId: firstResult,
  roleId,
  runId,
  ...overrides,
});
const render = (initialProps: Props = props()) =>
  renderHook((hookProps: Props) => useSourcingCardProfile(hookProps), {
    initialProps,
  });

describe("useSourcingCardProfile", () => {
  beforeEach(() => {
    held = [];
    mocks.fetch.mockReset();
    vi.stubGlobal("fetch", mocks.fetch);
    holdRequests();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reads nothing while the details are closed", () => {
    const { result } = render(props({ active: false }));

    expect(result.current.state).toEqual({ status: "loading" });
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("reads the profile from the profile route when the details open and answers loading until then", async () => {
    const { rerender, result } = render(props({ active: false }));

    rerender(props());

    expect(result.current.state).toEqual({ status: "loading" });
    expect(requested()).toEqual([url(firstResult)]);
    expect(mocks.fetch.mock.calls[0]?.[1]).toMatchObject({
      cache: "no-store",
      credentials: "same-origin",
    });

    await act(async () => {
      pendingFor(firstResult).resolve(Response.json(loaded()));
    });

    await waitFor(() =>
      expect(result.current.state).toMatchObject({
        profile: { fullName: "River Bista" },
        status: "loaded",
      }),
    );
  });

  it("cancels a read still in flight when the details close, and reads again when they reopen", async () => {
    const { rerender, result } = render();
    const request = pendingFor(firstResult);

    rerender(props({ active: false }));

    expect(request.signal.aborted).toBe(true);
    expect(result.current.state).toEqual({ status: "loading" });

    rerender(props());
    expect(requested()).toEqual([url(firstResult), url(firstResult)]);
    await act(async () => {
      pendingFor(firstResult).resolve(Response.json(loaded()));
    });
    await waitFor(() => expect(result.current.state.status).toBe("loaded"));
  });

  it("keeps an answer that arrived, and reads nothing when the details reopen", async () => {
    const { rerender, result } = render();
    await act(async () => {
      pendingFor(firstResult).resolve(Response.json(loaded()));
    });
    await waitFor(() => expect(result.current.state.status).toBe("loaded"));

    rerender(props({ active: false }));
    expect(result.current.state.status).toBe("loaded");
    rerender(props());

    expect(result.current.state.status).toBe("loaded");
    expect(requested()).toEqual([url(firstResult)]);
  });

  it("answers loading for another result and drops a late answer for the first", async () => {
    const { rerender, result } = render();
    const firstRequest = pendingFor(firstResult);

    rerender(props({ resultId: secondResult }));

    expect(firstRequest.signal.aborted).toBe(true);
    expect(requested()).toEqual([url(firstResult), url(secondResult)]);
    expect(result.current.state).toEqual({ status: "loading" });
  });

  it("answers unsupported for a profile saved by a build this one cannot read", async () => {
    const { result } = render();

    await act(async () => {
      pendingFor(firstResult).resolve(
        Response.json({ status: "unsupported_profile" }),
      );
    });

    await waitFor(() =>
      expect(result.current.state).toEqual({ status: "unsupported" }),
    );
  });

  it.each([400, 403, 404])(
    "answers not found for a %s, which a second request would meet again",
    async (status) => {
      const { result } = render();

      await act(async () => {
        pendingFor(firstResult).resolve(new Response(null, { status }));
      });

      await waitFor(() =>
        expect(result.current.state).toEqual({ status: "not_found" }),
      );
    },
  );

  it.each([500, 503])("answers unavailable for a %s", async (status) => {
    const { result } = render();

    await act(async () => {
      pendingFor(firstResult).resolve(new Response(null, { status }));
    });

    await waitFor(() =>
      expect(result.current.state).toEqual({ status: "unavailable" }),
    );
  });

  it("answers unavailable when the connection is lost", async () => {
    const { result } = render();

    await act(async () => {
      pendingFor(firstResult).reject(new TypeError("network"));
    });

    await waitFor(() =>
      expect(result.current.state).toEqual({ status: "unavailable" }),
    );
  });

  it("answers unavailable for a body that is not JSON", async () => {
    const { result } = render();

    await act(async () => {
      pendingFor(firstResult).resolve(new Response("<html>login</html>"));
    });

    await waitFor(() =>
      expect(result.current.state).toEqual({ status: "unavailable" }),
    );
  });

  it.each([
    ["an unknown status", { status: "other" }],
    ["an unknown key", { ...loaded(), extra: true }],
    [
      "a photo that is not https",
      {
        ...loaded(),
        profile: {
          ...loaded().profile,
          photoUrl: "http://images.example.test/river.jpg",
        },
      },
    ],
  ])("answers unavailable for %s", async (_name, body) => {
    const { result } = render();

    await act(async () => {
      pendingFor(firstResult).resolve(Response.json(body));
    });

    await waitFor(() =>
      expect(result.current.state).toEqual({ status: "unavailable" }),
    );
  });

  it("asks again only when retried, never on a redraw", async () => {
    const { rerender, result } = render();
    await act(async () => {
      pendingFor(firstResult).resolve(new Response(null, { status: 503 }));
    });
    await waitFor(() =>
      expect(result.current.state).toEqual({ status: "unavailable" }),
    );

    rerender(props());
    expect(requested()).toHaveLength(1);

    act(() => result.current.retry());

    await waitFor(() => expect(requested()).toHaveLength(2));
    expect(result.current.state).toEqual({ status: "loading" });
    await act(async () => {
      pendingFor(firstResult).resolve(Response.json(loaded()));
    });
    await waitFor(() => expect(result.current.state.status).toBe("loaded"));
  });
});
