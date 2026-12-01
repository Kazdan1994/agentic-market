import type { MigrationInterface, QueryRunner } from "typeorm";

export class MerchantTrustGuard1761130000009 implements MigrationInterface {
  name = "MerchantTrustGuard1761130000009";

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TYPE merchant_verification AS ENUM ('verified', 'unverified')`);
    await queryRunner.query(`CREATE TYPE min_trust_level AS ENUM ('trusted', 'limited')`);

    await queryRunner.query(`
      ALTER TABLE merchants
        ADD COLUMN verification_status merchant_verification NOT NULL DEFAULT 'unverified',
        ADD COLUMN first_listed_at timestamptz NULL,
        ADD COLUMN delivered_order_count integer NOT NULL DEFAULT 0 CHECK (delivered_order_count >= 0),
        ADD COLUMN dispute_rate_bp integer NOT NULL DEFAULT 0 CHECK (dispute_rate_bp BETWEEN 0 AND 10000)
    `);
    await queryRunner.query(`
      UPDATE merchants m
         SET first_listed_at = COALESCE(
           (SELECT min(p.listed_at) FROM products p WHERE p.merchant_id = m.id),
           now())
    `);
    await queryRunner.query(`ALTER TABLE merchants ALTER COLUMN first_listed_at SET NOT NULL`);

    await queryRunner.query(`ALTER TABLE mandates ADD COLUMN min_trust_level min_trust_level NOT NULL DEFAULT 'trusted'`);

    // The new values are committed with this migration but cannot be used inside it.
    await queryRunner.query(`ALTER TYPE run_fallback_reason ADD VALUE IF NOT EXISTS 'suspicious_choice'`);
    for (const type of ["selection.offer_discarded", "selection.suspicious_choice_rejected", "merchant.trust.updated"]) {
      await queryRunner.query(`ALTER TYPE audit_event_type ADD VALUE IF NOT EXISTS '${type}'`);
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE mandates DROP COLUMN min_trust_level`);
    await queryRunner.query(`
      ALTER TABLE merchants
        DROP COLUMN dispute_rate_bp,
        DROP COLUMN delivered_order_count,
        DROP COLUMN first_listed_at,
        DROP COLUMN verification_status
    `);
    await queryRunner.query(`DROP TYPE min_trust_level`);
    await queryRunner.query(`DROP TYPE merchant_verification`);

    // The audit log is append-only, so its enum keeps the three event types after a revert
    // (an unused enum value is harmless). Postgres cannot drop an enum value: swap in a type without it, remapping rows first.
    await queryRunner.query(`ALTER TYPE run_fallback_reason RENAME TO run_fallback_reason_old`);
    await queryRunner.query(`
      CREATE TYPE run_fallback_reason AS ENUM (
        'not_configured', 'forced_rules', 'unavailable', 'timeout', 'api_error',
        'unusable_answer', 'ineligible_choice', 'no_eligible_candidates')
    `);
    await queryRunner.query(`
      ALTER TABLE agent_runs
        ALTER COLUMN fallback_reason TYPE run_fallback_reason
        USING (CASE WHEN fallback_reason::text = 'suspicious_choice' THEN 'ineligible_choice'
                    ELSE fallback_reason::text END)::run_fallback_reason
    `);
    await queryRunner.query(`DROP TYPE run_fallback_reason_old`);
  }
}
