import { Controller, Get, Param, ParseUUIDPipe, Query, UseGuards } from "@nestjs/common";
import { QueryBus } from "@nestjs/cqrs";
import { ApiCookieAuth, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from "@nestjs/swagger";
import { CurrentUser } from "../../../identity/infrastructure/http/current-user.decorator";
import { type AuthenticatedUser, UserAuthGuard } from "../../../identity/infrastructure/http/user-auth.guard";
import {
  ACTIVITY_ACTORS,
  type ActivityEntryView,
  ListMandateActivityQuery,
} from "../../application/list-mandate-activity.handler";
import { ListMandateActivityDto } from "./list-mandate-activity.dto";
import { ActivityEntryResponse } from "./mandate-activity.response";

@ApiTags("user")
@ApiCookieAuth()
@Controller("v1/mandates/:mandateId/activity")
@UseGuards(UserAuthGuard)
export class MandateActivityController {
  constructor(private readonly queries: QueryBus) {}

  @Get()
  @ApiOperation({ operationId: "listMandateActivity" })
  @ApiQuery({ name: "actor", required: false, enum: ACTIVITY_ACTORS })
  @ApiOkResponse({ type: ActivityEntryResponse, isArray: true })
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Param("mandateId", new ParseUUIDPipe()) mandateId: string,
    @Query() query: ListMandateActivityDto,
  ): Promise<ActivityEntryView[]> {
    return this.queries.execute<ListMandateActivityQuery, ActivityEntryView[]>(
      new ListMandateActivityQuery(user.userId, mandateId, query.actor),
    );
  }
}
