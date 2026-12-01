import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { CommandBus, QueryBus } from "@nestjs/cqrs";
import { describe, expect, it, vi } from "vitest";
import type { Mandate } from "../mandates/domain/mandate";
import type { MandateActivityLog } from "../mandates/domain/mandate-activity-log";
import type { MandateRepository } from "../mandates/domain/mandate-repository";
import { createMcpServer, type McpServerDeps } from "./mcp-server.factory";

const AUTH = { mandateId: "mandate-1", keyId: "key-1", keyKind: "external" as const };
const MANDATE_VIEW = { id: "mandate-1", status: "active" };

function deps(activity: MandateActivityLog) {
  const logger = { info: vi.fn<(obj: object, msg: string) => void>(), error: vi.fn<(obj: object, msg: string) => void>() };
  const mandate = { status: () => "active" } as unknown as Mandate;
  return {
    commands: {} as CommandBus,
    queries: { execute: vi.fn().mockResolvedValue(MANDATE_VIEW) } as unknown as QueryBus,
    mandates: { findById: vi.fn().mockResolvedValue(mandate) } as unknown as MandateRepository,
    activity,
    clock: { now: () => new Date("2026-12-01T10:00:00.000Z") },
    logger,
  } satisfies McpServerDeps;
}

async function connect(d: McpServerDeps): Promise<Client> {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createMcpServer(d, AUTH).connect(serverSide);
  const client = new Client({ name: "unit-test", version: "1.0.0" });
  await client.connect(clientSide);
  return client;
}

describe("createMcpServer", () => {
  it("returns the tool result when the activity write fails, and logs the failure", async () => {
    const d = deps({ append: vi.fn().mockRejectedValue(new Error("db down")) });
    const client = await connect(d);

    const result = await client.callTool({ name: "get_mandate", arguments: {} });

    expect(result.isError).toBeUndefined();
    expect(result.structuredContent).toEqual({ mandate: MANDATE_VIEW });
    expect(d.logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ mandateId: AUTH.mandateId, action: "view_mandate" }),
      "MCP activity write failed",
    );
  });
});
