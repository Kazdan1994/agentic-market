import type { CommandBus, QueryBus } from "@nestjs/cqrs";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  type CallToolResult,
  ErrorCode as McpErrorCode,
  ListToolsRequestSchema,
  McpError,
} from "@modelcontextprotocol/sdk/types.js";
import type { z } from "zod";
import { GetProductQuery } from "../catalog/application/get-product.handler";
import { SearchCatalogQuery } from "../catalog/application/search-catalog.handler";
import { CheckoutCommand } from "../checkout/application/checkout.handler";
import { GetOrderQuery } from "../checkout/application/get-order.handler";
import type { OrderView } from "../checkout/application/order-view";
import type { OrderRecord } from "../checkout/domain/order";
import { GetMandateQuery } from "../mandates/application/get-mandate.handler";
import type { MandateView } from "../mandates/application/mandate-view";
import { resultOf } from "../mandates/domain/activity-result";
import type { MandateActivityLog } from "../mandates/domain/mandate-activity-log";
import type { MandateRepository } from "../mandates/domain/mandate-repository";
import { type MandateAuth, STATUS_CODES, STATUS_MESSAGES } from "../mandates/infrastructure/http/mandate-key.guard";
import type { Clock } from "../shared/domain/clock";
import { DomainError } from "../shared/errors/domain-error";
import { ErrorCode } from "../shared/errors/error-codes";
import { inputJsonSchema, type ToolArguments, type ToolDefinition, TOOLS, type ToolName } from "./tools";

export const MCP_SERVER_NAME = "agentic-market";
export const MCP_SERVER_VERSION = "1.0.0";

export interface McpLogger {
  info(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
}

export interface McpServerDeps {
  commands: CommandBus;
  queries: QueryBus;
  mandates: MandateRepository;
  activity: MandateActivityLog;
  clock: Clock;
  logger: McpLogger;
}

type Output = Record<string, unknown>;

function success(output: Output): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(output) }], structuredContent: output };
}

function failure(code: string, message: string, details: Record<string, unknown> = {}): CallToolResult {
  const output = { error: { code, message, details } };
  return { isError: true, content: [{ type: "text", text: JSON.stringify(output) }], structuredContent: output };
}

function fieldErrors(error: z.ZodError): Record<string, string[]> {
  const fields: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const field = issue.path.join(".") || "input";
    (fields[field] ??= []).push(issue.message);
  }
  return fields;
}

/** One MCP server for one request, bound to the mandate and key that authenticated it. */
export function createMcpServer(deps: McpServerDeps, auth: MandateAuth): Server {
  const server = new Server({ name: MCP_SERVER_NAME, version: MCP_SERVER_VERSION }, { capabilities: { tools: {} } });

  async function assertMandateActive(): Promise<void> {
    const mandate = await deps.mandates.findById(auth.mandateId);
    if (!mandate) throw new DomainError(ErrorCode.NOT_FOUND, "Mandate not found.");
    const status = mandate.status(deps.clock.now());
    if (status !== "active") throw new DomainError(STATUS_CODES[status], STATUS_MESSAGES[status], { status });
  }

  // `args` already passed the tool's schema, so each case can state its own type.
  async function run(name: ToolName, args: unknown): Promise<Output> {
    switch (name) {
      case "search_catalog": {
        const { query, category, limit } = args as ToolArguments["search_catalog"];
        return { products: await deps.queries.execute(new SearchCatalogQuery(auth.mandateId, query, category, limit)) };
      }
      case "get_product": {
        const { productId } = args as ToolArguments["get_product"];
        return { product: await deps.queries.execute(new GetProductQuery(productId)) };
      }
      case "get_mandate":
        return { mandate: await deps.queries.execute<GetMandateQuery, MandateView>(new GetMandateQuery(auth.mandateId)) };
      case "checkout": {
        const { productId, expectedPriceMinor, idempotencyKey } = args as ToolArguments["checkout"];
        const placed = await deps.commands.execute<CheckoutCommand, OrderRecord>(
          new CheckoutCommand(auth.mandateId, auth.keyId, auth.keyKind, productId, expectedPriceMinor, idempotencyKey),
        );
        const order = await deps.queries.execute<GetOrderQuery, OrderView>(new GetOrderQuery(placed.id, { mandateId: auth.mandateId }));
        return { order };
      }
    }
  }

  async function execute(tool: ToolDefinition, rawArguments: unknown): Promise<{ result: CallToolResult; code: string | null }> {
    try {
      const parsed = tool.input.safeParse(rawArguments ?? {});
      if (!parsed.success) {
        throw new DomainError(ErrorCode.VALIDATION_FAILED, "Some fields are invalid.", fieldErrors(parsed.error));
      }
      await assertMandateActive();
      return { result: success(await run(tool.name, parsed.data)), code: null };
    } catch (error) {
      if (error instanceof DomainError) {
        return { result: failure(error.code, error.message, { ...error.details }), code: error.code };
      }
      deps.logger.error({ err: error instanceof Error ? { message: error.message, stack: error.stack } : String(error) }, "MCP tool failed");
      return { result: failure(ErrorCode.INTERNAL_ERROR, "Something went wrong. Please try again."), code: ErrorCode.INTERNAL_ERROR };
    }
  }

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: TOOLS.map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: inputJsonSchema(tool) as { type: "object" },
      annotations: { readOnlyHint: tool.readOnly },
    })),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const tool = TOOLS.find((candidate) => candidate.name === request.params.name);
    if (!tool) throw new McpError(McpErrorCode.InvalidParams, `Unknown tool: ${request.params.name}`);

    const { result, code } = await execute(tool, request.params.arguments);
    const outcome = resultOf(code);
    // Exactly one row per tool call, written once the result is known (FR-011).
    // The tool may already have placed an order, so a failed write is logged and the result still returned.
    try {
      await deps.activity.append({
        mandateId: auth.mandateId,
        keyId: auth.keyId,
        action: tool.action,
        result: outcome,
        detail: code ? { code } : {},
      });
    } catch (error) {
      deps.logger.error(
        {
          mandateId: auth.mandateId,
          keyId: auth.keyId,
          action: tool.action,
          result: outcome,
          err: error instanceof Error ? { message: error.message, stack: error.stack } : String(error),
        },
        "MCP activity write failed",
      );
    }
    deps.logger.info(
      { mandateId: auth.mandateId, keyId: auth.keyId, keyKind: auth.keyKind, action: tool.action, result: outcome },
      "mcp tool call",
    );
    return result;
  });

  return server;
}
