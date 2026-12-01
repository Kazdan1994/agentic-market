import { IsIn, IsOptional } from "class-validator";
import { ACTIVITY_ACTORS, type ActivityActor } from "../../application/list-mandate-activity.handler";

export class ListMandateActivityDto {
  @IsOptional()
  @IsIn(ACTIVITY_ACTORS)
  actor?: ActivityActor;
}
