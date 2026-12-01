import { ApiProperty } from "@nestjs/swagger";
import { ACTIVITY_ACTORS, type ActivityActor, type ActivityEntryView } from "../../application/list-mandate-activity.handler";
import type { ActivityAction, ActivityResult } from "../../domain/mandate-activity-log";

export class ActivityEntryResponse implements ActivityEntryView {
  @ApiProperty({ format: "uuid" })
  id!: string;
  @ApiProperty({ format: "date-time" })
  at!: string;
  @ApiProperty({ enum: ACTIVITY_ACTORS })
  actor!: ActivityActor;
  @ApiProperty({ description: "Last 4 characters of the key that made the call" })
  keyHint!: string;
  @ApiProperty({ enum: ["search", "view_product", "view_mandate", "checkout"] })
  action!: ActivityAction;
  @ApiProperty({ enum: ["ok", "refused", "declined", "error"] })
  result!: ActivityResult;
  @ApiProperty({ type: String, nullable: true, description: "Error code of a refused or failed call" })
  code!: string | null;
}
