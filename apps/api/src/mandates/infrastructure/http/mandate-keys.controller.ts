import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from "@nestjs/common";
import { CommandBus, QueryBus } from "@nestjs/cqrs";
import { ApiCookieAuth, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import { CurrentUser } from "../../../identity/infrastructure/http/current-user.decorator";
import { type AuthenticatedUser, UserAuthGuard } from "../../../identity/infrastructure/http/user-auth.guard";
import { CreateMandateKeyCommand } from "../../application/create-mandate-key.handler";
import { ListMandateKeysQuery } from "../../application/list-mandate-keys.handler";
import type { CreatedMandateKeyView, MandateKeyView } from "../../application/mandate-key-view";
import { RevokeMandateKeyCommand } from "../../application/revoke-mandate-key.handler";
import { CreateMandateKeyDto } from "./create-mandate-key.dto";
import { CreatedMandateKeyResponse, MandateKeyResponse } from "./mandate-key.response";

@ApiTags("user")
@ApiCookieAuth()
@Controller("v1/mandates/:mandateId/keys")
@UseGuards(UserAuthGuard)
export class MandateKeysController {
  constructor(
    private readonly commands: CommandBus,
    private readonly queries: QueryBus,
  ) {}

  @Get()
  @ApiOperation({ operationId: "listMandateKeys" })
  @ApiOkResponse({ type: MandateKeyResponse, isArray: true })
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Param("mandateId", new ParseUUIDPipe()) mandateId: string,
  ): Promise<MandateKeyView[]> {
    return this.queries.execute<ListMandateKeysQuery, MandateKeyView[]>(new ListMandateKeysQuery(user.userId, mandateId));
  }

  @Post()
  @ApiOperation({ operationId: "createMandateKey" })
  @ApiCreatedResponse({ type: CreatedMandateKeyResponse })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Param("mandateId", new ParseUUIDPipe()) mandateId: string,
    @Body() body: CreateMandateKeyDto,
  ): Promise<CreatedMandateKeyView> {
    return this.commands.execute<CreateMandateKeyCommand, CreatedMandateKeyView>(
      new CreateMandateKeyCommand(user.userId, mandateId, body.label),
    );
  }

  @Post(":keyId/revoke")
  @HttpCode(200)
  @ApiOperation({ operationId: "revokeMandateKey" })
  @ApiOkResponse({ type: MandateKeyResponse })
  revoke(
    @CurrentUser() user: AuthenticatedUser,
    @Param("mandateId", new ParseUUIDPipe()) mandateId: string,
    @Param("keyId", new ParseUUIDPipe()) keyId: string,
  ): Promise<MandateKeyView> {
    return this.commands.execute<RevokeMandateKeyCommand, MandateKeyView>(
      new RevokeMandateKeyCommand(user.userId, mandateId, keyId),
    );
  }
}
