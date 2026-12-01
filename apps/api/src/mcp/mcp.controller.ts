import { Controller, Delete, Get, Inject, Post, Req, Res, UseGuards } from "@nestjs/common";
import { CommandBus, QueryBus } from "@nestjs/cqrs";
import { ApiExcludeController } from "@nestjs/swagger";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { Request, Response } from "express";
import { PinoLogger } from "nestjs-pino";
import { MANDATE_ACTIVITY_LOG, type MandateActivityLog } from "../mandates/domain/mandate-activity-log";
import { MANDATE_REPOSITORY, type MandateRepository } from "../mandates/domain/mandate-repository";
import { CurrentMandate } from "../mandates/infrastructure/http/current-mandate.decorator";
import { AllowInactiveMandate, type MandateAuth, MandateKeyGuard } from "../mandates/infrastructure/http/mandate-key.guard";
import { CLOCK, type Clock } from "../shared/domain/clock";
import { createMcpServer } from "./mcp-server.factory";

const METHOD_NOT_ALLOWED = { jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null };

/** `POST /mcp`: stateless Streamable HTTP, one server and one transport per request. */
@ApiExcludeController()
@Controller("mcp")
export class McpController {
  constructor(
    private readonly commands: CommandBus,
    private readonly queries: QueryBus,
    @Inject(MANDATE_REPOSITORY) private readonly mandates: MandateRepository,
    @Inject(MANDATE_ACTIVITY_LOG) private readonly activity: MandateActivityLog,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext("Mcp");
  }

  @Post()
  @UseGuards(MandateKeyGuard)
  @AllowInactiveMandate()
  async handle(@CurrentMandate() auth: MandateAuth, @Req() req: Request, @Res() res: Response): Promise<void> {
    const server = createMcpServer(
      {
        commands: this.commands,
        queries: this.queries,
        mandates: this.mandates,
        activity: this.activity,
        clock: this.clock,
        logger: this.logger,
      },
      auth,
    );
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  }

  @Get()
  rejectGet(@Res() res: Response): void {
    res.status(405).set("Allow", "POST").json(METHOD_NOT_ALLOWED);
  }

  @Delete()
  rejectDelete(@Res() res: Response): void {
    res.status(405).set("Allow", "POST").json(METHOD_NOT_ALLOWED);
  }
}
