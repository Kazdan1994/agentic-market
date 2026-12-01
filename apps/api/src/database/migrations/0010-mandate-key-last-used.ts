import type { MigrationInterface, QueryRunner } from "typeorm";

export class MandateKeyLastUsed1761130000010 implements MigrationInterface {
  name = "MandateKeyLastUsed1761130000010";

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE mandate_keys ADD COLUMN last_used_at timestamptz NULL`);
    await queryRunner.query(`
      CREATE INDEX mandate_keys_active_external_idx
        ON mandate_keys (mandate_id)
        WHERE kind = 'external' AND revoked_at IS NULL
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX mandate_keys_active_external_idx`);
    await queryRunner.query(`ALTER TABLE mandate_keys DROP COLUMN last_used_at`);
  }
}
