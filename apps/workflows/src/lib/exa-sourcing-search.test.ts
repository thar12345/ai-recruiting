// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  unavailableExaSourcingRunSearch,
  unavailableSourcingCompanyLookup,
} from "@provena/application";

const mocks = vi.hoisted(() => ({
  companyLookup: { lookup: vi.fn(), provider: "exa" },
  createExaCompanySearch: vi.fn(),
  createExaPeopleSearch: vi.fn(),
  peopleSearch: { provider: "exa", search: vi.fn() },
}));

vi.mock("server-only", () => ({}));
vi.mock("@provena/integrations/exa", () => ({
  createExaCompanySearch: mocks.createExaCompanySearch,
  createExaPeopleSearch: mocks.createExaPeopleSearch,
}));
vi.mock("../observability", () => ({
  workflowsLogger: { warn: vi.fn() },
}));

import { workflowsLogger } from "../observability";
import {
  createExaSourcingPorts,
  logExaCompanySearchIssues,
} from "./exa-sourcing-search";

beforeEach(() => {
  vi.resetAllMocks();
  mocks.createExaCompanySearch.mockReturnValue(mocks.companyLookup);
  mocks.createExaPeopleSearch.mockReturnValue(mocks.peopleSearch);
});

describe("createExaSourcingPorts", () => {
  it("selects the unavailable ports and builds no provider without a key", async () => {
    const ports = createExaSourcingPorts({});

    expect(ports.peopleSearch).toBe(unavailableExaSourcingRunSearch);
    expect(ports.companyLookup).toBe(unavailableSourcingCompanyLookup);
    expect(Object.isFrozen(ports)).toBe(true);
    await expect(
      ports.peopleSearch.search(
        { numResults: 1, query: "q" },
        { correlationId: "job", deadline: new Date(0) },
      ),
    ).resolves.toMatchObject({
      dispatched: false,
      errorCode: "provider_not_configured",
      outcome: "failed",
      retryable: false,
    });
    expect(mocks.createExaPeopleSearch).not.toHaveBeenCalled();
    expect(mocks.createExaCompanySearch).not.toHaveBeenCalled();
  });

  it("builds both real adapters once with the key when one is configured", () => {
    const ports = createExaSourcingPorts({ exaApiKey: "test-key" });

    expect(ports.peopleSearch).toBe(mocks.peopleSearch);
    expect(ports.companyLookup).toBe(mocks.companyLookup);
    expect(mocks.createExaPeopleSearch).toHaveBeenCalledTimes(1);
    expect(mocks.createExaPeopleSearch).toHaveBeenCalledWith("test-key");
    expect(mocks.createExaCompanySearch).toHaveBeenCalledTimes(1);
    expect(mocks.createExaCompanySearch).toHaveBeenCalledWith("test-key", {
      onResponseIssues: logExaCompanySearchIssues,
    });
  });

  it("logs a company answer's issues as codes, counts and paths only", () => {
    logExaCompanySearchIssues({
      correlationId: "job",
      droppedCount: 1,
      errorCode: null,
      issues: [
        { code: "invalid_type", path: "results.1.entities.0.properties.name" },
      ],
    });

    expect(vi.mocked(workflowsLogger.warn)).toHaveBeenCalledWith(
      {
        correlation_id: "job",
        dropped_count: 1,
        error_code: null,
        issues: [
          {
            code: "invalid_type",
            path: "results.1.entities.0.properties.name",
          },
        ],
      },
      "exa_company_search_response_issues",
    );
  });
});
