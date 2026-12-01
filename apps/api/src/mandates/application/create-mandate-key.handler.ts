import { Inject } from "@nestjs/common";
import { CommandHandler, type ICommandHandler } from "@nestjs/cqrs";
import { AUDIT_LOG, type AuditLog } from "../../shared/audit/audit-log";
import { CLOCK, type Clock } from "../../shared/domain/clock";
import { ID_GENERATOR, type IdGenerator } from "../../shared/domain/id-generator";
import { DomainError } from "../../shared/errors/domain-error";
import { ErrorCode } from "../../shared/errors/error-codes";
import { MandateKey, MandateKeySecrets } from "../domain/mandate-key";
import { MANDATE_KEY_REPOSITORY, type MandateKeyRepository } from "../domain/mandate-key-repository";
import { MANDATE_REPOSITORY, type MandateRepository } from "../domain/mandate-repository";
import { type CreatedMandateKeyView, toMandateKeyView } from "./mandate-key-view";
import { loadOwnedMandate } from "./owned-mandate";

export class CreateMandateKeyCommand {
  constructor(
    readonly userId: string,
    readonly mandateId: string,
    readonly label?: string,
  ) {}
}

/** Creates an access key for an outside agent. Only the SHA-256 hash is stored (FR-013). */
@CommandHandler(CreateMandateKeyCommand)
export class CreateMandateKeyHandler implements ICommandHandler<CreateMandateKeyCommand, CreatedMandateKeyView> {
  constructor(
    @Inject(MANDATE_REPOSITORY) private readonly mandates: MandateRepository,
    @Inject(MANDATE_KEY_REPOSITORY) private readonly keys: MandateKeyRepository,
    @Inject(AUDIT_LOG) private readonly auditLog: AuditLog,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
  ) {}

  async execute({ userId, mandateId, label }: CreateMandateKeyCommand): Promise<CreatedMandateKeyView> {
    const mandate = await loadOwnedMandate(this.mandates, userId, mandateId);
    const now = this.clock.now();
    const status = mandate.status(now);
    if (status !== "active") {
      throw new DomainError(ErrorCode.MANDATE_NOT_ACTIVE, "This mandate is no longer active.", { status });
    }

    const material = MandateKeySecrets.generateExternal();
    const key = MandateKey.restore({
      id: this.ids.next(),
      mandateId,
      kind: "external",
      keyHash: material.keyHash,
      hint: material.hint,
      label: label ?? null,
      createdAt: now,
      revokedAt: null,
      lastUsedAt: null,
    });
    await this.keys.createExternal(mandateId, key);
    await this.auditLog.append({
      type: "key.created",
      actorType: "user",
      actorId: userId,
      mandateId,
      payload: { keyId: key.id, hint: key.hint },
    });
    return { ...toMandateKeyView(key), secret: material.secret };
  }
}
