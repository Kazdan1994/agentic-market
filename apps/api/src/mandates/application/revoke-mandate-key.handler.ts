import { Inject } from "@nestjs/common";
import { CommandHandler, type ICommandHandler } from "@nestjs/cqrs";
import { AUDIT_LOG, type AuditLog } from "../../shared/audit/audit-log";
import { CLOCK, type Clock } from "../../shared/domain/clock";
import { DomainError } from "../../shared/errors/domain-error";
import { ErrorCode } from "../../shared/errors/error-codes";
import { MANDATE_KEY_REPOSITORY, type MandateKeyRepository } from "../domain/mandate-key-repository";
import { MANDATE_REPOSITORY, type MandateRepository } from "../domain/mandate-repository";
import { type MandateKeyView, toMandateKeyView } from "./mandate-key-view";
import { loadOwnedMandate } from "./owned-mandate";

export class RevokeMandateKeyCommand {
  constructor(
    readonly userId: string,
    readonly mandateId: string,
    readonly keyId: string,
  ) {}
}

/** Revokes an outside-agent key. A key that is already revoked stays revoked and adds no audit event. */
@CommandHandler(RevokeMandateKeyCommand)
export class RevokeMandateKeyHandler implements ICommandHandler<RevokeMandateKeyCommand, MandateKeyView> {
  constructor(
    @Inject(MANDATE_REPOSITORY) private readonly mandates: MandateRepository,
    @Inject(MANDATE_KEY_REPOSITORY) private readonly keys: MandateKeyRepository,
    @Inject(AUDIT_LOG) private readonly auditLog: AuditLog,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async execute({ userId, mandateId, keyId }: RevokeMandateKeyCommand): Promise<MandateKeyView> {
    await loadOwnedMandate(this.mandates, userId, mandateId);
    const found = (await this.keys.listExternal(mandateId)).find((key) => key.id === keyId);
    if (!found) throw new DomainError(ErrorCode.NOT_FOUND, "Access key not found.");
    if (found.isRevoked()) return toMandateKeyView(found);

    const now = this.clock.now();
    await this.keys.revoke(keyId, now);
    await this.auditLog.append({
      type: "key.revoked",
      actorType: "user",
      actorId: userId,
      mandateId,
      payload: { keyId, hint: found.hint },
    });
    return toMandateKeyView(found.revoke(now));
  }
}
