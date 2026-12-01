import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiError, json, stubApi } from "@/test-utils";
import { ApiError } from "./useAgents";
import { useMandateActivity } from "./useMandateActivity";

const MANDATE = "01900000-0000-7000-8000-00000000aa01";

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("useMandateActivity", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("returns the entries as the API ordered them", async () => {
    const entries = [
      { id: "e2", at: "2026-12-01T10:02:00.000Z", actor: "outside_agent", keyHint: "QytM", action: "checkout", result: "refused", code: "OVER_PER_PURCHASE_CAP" },
      { id: "e1", at: "2026-12-01T10:01:00.000Z", actor: "builtin_agent", keyHint: "ab12", action: "search", result: "ok", code: null },
    ];
    stubApi((request) => (new URL(request.url).pathname === `/v1/mandates/${MANDATE}/activity` ? json(200, entries) : undefined));
    const { result } = renderHook(() => useMandateActivity(MANDATE), { wrapper });
    await waitFor(() => expect(result.current.data).toEqual(entries));
  });

  it("fails with the API error", async () => {
    stubApi(() => apiError(404, "NOT_FOUND", "Mandate not found."));
    const { result } = renderHook(() => useMandateActivity(MANDATE), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBeInstanceOf(ApiError);
  });
});
