import { Inject } from "@nestjs/common";
import { type IQueryHandler, QueryHandler } from "@nestjs/cqrs";
import type { ActivityAction, ActivityResult } from "../domain/mandate-activity-log";
import { MANDATE_REPOSITORY, type MandateRepository } from "../domain/mandate-repository";
import { loadOwnedMandate } from "./owned-mandate";

export const ACTIVITY_ACTORS = ["builtin_agent", "outside_agent"] as const;
export type ActivityActor = (typeof ACTIVITY_ACTORS)[number];

/** The most entries one read returns. */
export const ACTIVITY_LIMIT = 200;

export interface ActivityEntryView {
  id: string;
  at: string;
  actor: ActivityActor;
  keyHint: string;
  action: ActivityAction;
  result: ActivityResult;
  code: string | null;
}

export interface MandateActivityReadModel {
  /** Newest first (`at DESC, id DESC`), at most `limit` entries. */
  list(mandateId: string, limit: number, actor?: ActivityActor): Promise<ActivityEntryView[]>;
}

export const MANDATE_ACTIVITY_READ_MODEL = Symbol("MandateActivityReadModel");

export class ListMandateActivityQuery {
  constructor(
    readonly userId: string,
    readonly mandateId: string,
    readonly actor?: ActivityActor,
  ) {}
}

@QueryHandler(ListMandateActivityQuery)
export class ListMandateActivityHandler implements IQueryHandler<ListMandateActivityQuery, ActivityEntryView[]> {
  constructor(
    @Inject(MANDATE_REPOSITORY) private readonly mandates: MandateRepository,
    @Inject(MANDATE_ACTIVITY_READ_MODEL) private readonly readModel: MandateActivityReadModel,
  ) {}

  async execute({ userId, mandateId, actor }: ListMandateActivityQuery): Promise<ActivityEntryView[]> {
    await loadOwnedMandate(this.mandates, userId, mandateId);
    return this.readModel.list(mandateId, ACTIVITY_LIMIT, actor);
  }
}
