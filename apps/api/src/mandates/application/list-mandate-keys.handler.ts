import { Inject } from "@nestjs/common";
import { type IQueryHandler, QueryHandler } from "@nestjs/cqrs";
import { MANDATE_KEY_REPOSITORY, type MandateKeyRepository } from "../domain/mandate-key-repository";
import { MANDATE_REPOSITORY, type MandateRepository } from "../domain/mandate-repository";
import { type MandateKeyView, toMandateKeyView } from "./mandate-key-view";
import { loadOwnedMandate } from "./owned-mandate";

export class ListMandateKeysQuery {
  constructor(
    readonly userId: string,
    readonly mandateId: string,
  ) {}
}

/** External keys only, newest first. Secrets are never returned. */
@QueryHandler(ListMandateKeysQuery)
export class ListMandateKeysHandler implements IQueryHandler<ListMandateKeysQuery, MandateKeyView[]> {
  constructor(
    @Inject(MANDATE_REPOSITORY) private readonly mandates: MandateRepository,
    @Inject(MANDATE_KEY_REPOSITORY) private readonly keys: MandateKeyRepository,
  ) {}

  async execute({ userId, mandateId }: ListMandateKeysQuery): Promise<MandateKeyView[]> {
    await loadOwnedMandate(this.mandates, userId, mandateId);
    return (await this.keys.listExternal(mandateId)).map(toMandateKeyView);
  }
}
