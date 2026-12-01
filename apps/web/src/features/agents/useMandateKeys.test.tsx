import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiError, json, stubApi } from "@/test-utils";
import { ApiError } from "./useAgents";
import { useCreateMandateKey, useMandateKeys, useRevokeMandateKey } from "./useMandateKeys";

const MANDATE = "01900000-0000-7000-8000-00000000aa01";
const KEYS_PATH = `/v1/mandates/${MANDATE}/keys`;

const key = (id: string, over: object = {}) => ({
  id,
  hint: "QytM",
  label: null,
  createdAt: "2026-12-01T10:00:00.000Z",
  lastUsedAt: null,
  revokedAt: null,
  ...over,
});

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("mandate key hooks", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("lists the keys of a mandate", async () => {
    stubApi((request) => (new URL(request.url).pathname === KEYS_PATH ? json(200, [key("k1")]) : undefined));
    const { result } = renderHook(() => useMandateKeys(MANDATE), { wrapper });
    await waitFor(() => expect(result.current.data).toEqual([key("k1")]));
  });

  it("creates a key with its label and refreshes the list", async () => {
    let created = false;
    const calls = stubApi((request) => {
      if (new URL(request.url).pathname !== KEYS_PATH) return undefined;
      if (request.method === "POST") {
        created = true;
        return json(201, { ...key("k1", { label: "Desktop" }), secret: "amk_secret" });
      }
      return json(200, created ? [key("k1", { label: "Desktop" })] : []);
    });
    const { result } = renderHook(() => ({ list: useMandateKeys(MANDATE), create: useCreateMandateKey(MANDATE) }), { wrapper });
    await waitFor(() => expect(result.current.list.data).toEqual([]));

    let secret: string | undefined;
    await act(async () => {
      secret = (await result.current.create.mutateAsync("Desktop")).secret;
    });

    expect(secret).toBe("amk_secret");
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ label: "Desktop" });
    await waitFor(() => expect(result.current.list.data).toHaveLength(1));
  });

  it("sends an empty body without a label and surfaces the limit error", async () => {
    const calls = stubApi((request) =>
      request.method === "POST" && new URL(request.url).pathname === KEYS_PATH
        ? apiError(422, "INVALID_REQUEST", "Limit", { reason: "KEY_LIMIT_REACHED", limit: 5 })
        : undefined,
    );
    const { result } = renderHook(() => useCreateMandateKey(MANDATE), { wrapper });
    const failure = await act(async () => result.current.mutateAsync(undefined).catch((e: unknown) => e));
    expect(calls[0]?.body).toEqual({});
    expect(failure).toBeInstanceOf(ApiError);
    expect(failure).toMatchObject({ code: "INVALID_REQUEST", details: { reason: "KEY_LIMIT_REACHED" } });
  });

  it("revokes a key and refreshes the list", async () => {
    let revoked = false;
    const calls = stubApi((request) => {
      const path = new URL(request.url).pathname;
      if (path === `${KEYS_PATH}/k1/revoke`) {
        revoked = true;
        return json(200, key("k1", { revokedAt: "2026-12-01T11:00:00.000Z" }));
      }
      if (path === KEYS_PATH) return json(200, [key("k1", revoked ? { revokedAt: "2026-12-01T11:00:00.000Z" } : {})]);
      return undefined;
    });
    const { result } = renderHook(() => ({ list: useMandateKeys(MANDATE), revoke: useRevokeMandateKey(MANDATE) }), { wrapper });
    await waitFor(() => expect(result.current.list.data?.[0]?.revokedAt).toBeNull());

    await act(async () => {
      await result.current.revoke.mutateAsync("k1");
    });

    expect(calls.some((c) => c.method === "POST" && c.path === `${KEYS_PATH}/k1/revoke`)).toBe(true);
    await waitFor(() => expect(result.current.list.data?.[0]?.revokedAt).not.toBeNull());
  });
});
