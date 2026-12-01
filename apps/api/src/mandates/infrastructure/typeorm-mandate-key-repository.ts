import { Injectable } from "@nestjs/common";
import { DataSource, IsNull } from "typeorm";
import { DomainError } from "../../shared/errors/domain-error";
import { ErrorCode } from "../../shared/errors/error-codes";
import type { MandateKey } from "../domain/mandate-key";
import {
  MAX_ACTIVE_EXTERNAL_KEYS,
  type MandateKeyRepository,
} from "../domain/mandate-key-repository";
import { MandateEntity } from "./mandate.entity";
import { MandateKeyEntity } from "./mandate-key.entity";
import { MandateMapper } from "./mandate.mapper";

@Injectable()
export class TypeOrmMandateKeyRepository implements MandateKeyRepository {
  constructor(private readonly dataSource: DataSource) {}

  async listExternal(mandateId: string): Promise<MandateKey[]> {
    const rows = await this.dataSource
      .getRepository(MandateKeyEntity)
      .find({ where: { mandateId, kind: "external" }, order: { createdAt: "DESC", id: "DESC" } });
    return rows.map(MandateMapper.keyToDomain);
  }

  async createExternal(mandateId: string, key: MandateKey): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      // The mandate row lock serialises concurrent creates, so the count below cannot go stale.
      await manager
        .createQueryBuilder(MandateEntity, "m")
        .setLock("pessimistic_write")
        .where("m.id = :mandateId", { mandateId })
        .getOne();
      const active = await manager.countBy(MandateKeyEntity, {
        mandateId,
        kind: "external",
        revokedAt: IsNull(),
      });
      if (active >= MAX_ACTIVE_EXTERNAL_KEYS) {
        throw new DomainError(
          ErrorCode.INVALID_REQUEST,
          "This mandate already has 5 active access keys.",
          {
            reason: "KEY_LIMIT_REACHED",
            limit: MAX_ACTIVE_EXTERNAL_KEYS,
          },
        );
      }
      await manager.insert(MandateKeyEntity, MandateMapper.keyToRow(key));
    });
  }

  async revoke(keyId: string, at: Date): Promise<void> {
    await this.dataSource
      .getRepository(MandateKeyEntity)
      .update({ id: keyId, revokedAt: IsNull() }, { revokedAt: at });
  }

  async touch(keyId: string, at: Date): Promise<void> {
    await this.dataSource.getRepository(MandateKeyEntity).update({ id: keyId }, { lastUsedAt: at });
  }
}
