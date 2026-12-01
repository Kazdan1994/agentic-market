import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { inject } from "vitest";
import type { DataSource } from "typeorm";
import { createDataSource } from "../../src/database/data-source";

const DB_NAME = "trust_migration_test";

function urlFor(database: string): string {
  const url = new URL(inject("databaseUrl"));
  url.pathname = `/${database}`;
  return url.toString();
}

async function columns(ds: DataSource, table: string): Promise<Record<string, { default: string | null }>> {
  const rows: { column_name: string; column_default: string | null }[] = await ds.query(
    `SELECT column_name, column_default FROM information_schema.columns WHERE table_name = $1`,
    [table],
  );
  return Object.fromEntries(rows.map((r) => [r.column_name, { default: r.column_default }]));
}

async function enumValues(ds: DataSource, type: string): Promise<string[]> {
  const rows: { enumlabel: string }[] = await ds.query(
    `SELECT e.enumlabel FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid WHERE t.typname = $1 ORDER BY e.enumsortorder`,
    [type],
  );
  return rows.map((r) => r.enumlabel);
}

describe("migration 0009 merchant trust guard (Postgres)", () => {
  let admin: DataSource;
  let ds: DataSource;

  beforeAll(async () => {
    admin = createDataSource(inject("databaseUrl"));
    await admin.initialize();
    await admin.query(`DROP DATABASE IF EXISTS ${DB_NAME}`);
    await admin.query(`CREATE DATABASE ${DB_NAME}`);
    ds = createDataSource(urlFor(DB_NAME));
    await ds.initialize();
  });

  afterAll(async () => {
    await ds?.destroy();
    await admin?.query(`DROP DATABASE IF EXISTS ${DB_NAME}`);
    await admin?.destroy();
  });

  it("backfills first_listed_at from the earliest product listing, or now() when none", async () => {
    await ds.runMigrations({ transaction: "each" });
    // Roll 0010 and 0009 back, seed pre-feature rows, then apply them again to exercise the backfill.
    await ds.undoLastMigration(); // 0010
    await ds.undoLastMigration(); // 0009
    await ds.query(`INSERT INTO merchants (id, slug, name) VALUES
      ('00000000-0000-4000-8000-000000000001', 'with-products', 'With products'),
      ('00000000-0000-4000-8000-000000000002', 'no-products', 'No products')`);
    await ds.query(`INSERT INTO categories (id, slug, name) VALUES ('00000000-0000-4000-8000-0000000000c1', 'kitchen', 'Kitchen')`);
    await ds.query(`INSERT INTO products (id, merchant_id, category_id, item_ref, name, description, price_minor, currency, stock, listed_at) VALUES
      ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000c1', 'x', 'X', 'x', 100, 'EUR', 1, '2026-02-01T00:00:00Z'),
      ('00000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000c1', 'y', 'Y', 'y', 100, 'EUR', 1, '2026-01-15T00:00:00Z')`);
    await ds.runMigrations({ transaction: "each" });

    const rows: { slug: string; first_listed_at: Date }[] = await ds.query(
      `SELECT slug, first_listed_at FROM merchants ORDER BY slug`,
    );
    const withProducts = rows.find((r) => r.slug === "with-products");
    const noProducts = rows.find((r) => r.slug === "no-products");
    expect(withProducts?.first_listed_at.toISOString()).toBe("2026-01-15T00:00:00.000Z");
    expect(Date.now() - (noProducts?.first_listed_at.getTime() ?? 0)).toBeLessThan(60_000);
  });

  it("lets the audit log store the three new event types", async () => {
    expect(await enumValues(ds, "audit_event_type")).toEqual(
      expect.arrayContaining(["selection.offer_discarded", "selection.suspicious_choice_rejected", "merchant.trust.updated"]),
    );
  });

  it("creates the enums and merchant columns with safe defaults", async () => {
    expect(await enumValues(ds, "merchant_verification")).toEqual(["verified", "unverified"]);
    expect(await enumValues(ds, "min_trust_level")).toEqual(["trusted", "limited"]);
    const cols = await columns(ds, "merchants");
    expect(cols.verification_status?.default).toContain("unverified");
    expect(cols.delivered_order_count?.default).toBe("0");
    expect(cols.dispute_rate_bp?.default).toBe("0");
    expect(cols.first_listed_at).toBeDefined();
  });

  it("defaults mandates.min_trust_level to trusted", async () => {
    const cols = await columns(ds, "mandates");
    expect(cols.min_trust_level?.default).toContain("trusted");
  });

  it("rejects out-of-range merchant counters", async () => {
    await expect(
      ds.query(`UPDATE merchants SET dispute_rate_bp = 10001 WHERE slug = 'with-products'`),
    ).rejects.toThrow();
    await expect(
      ds.query(`UPDATE merchants SET delivered_order_count = -1 WHERE slug = 'with-products'`),
    ).rejects.toThrow();
  });

  it("accepts suspicious_choice in run_fallback_reason", async () => {
    expect(await enumValues(ds, "run_fallback_reason")).toContain("suspicious_choice");
  });

  it("down migration removes the columns and the enum value, and up works again", async () => {
    await ds.undoLastMigration(); // 0010
    await ds.undoLastMigration(); // 0009
    expect(Object.keys(await columns(ds, "merchants"))).not.toContain("verification_status");
    expect(Object.keys(await columns(ds, "mandates"))).not.toContain("min_trust_level");
    expect(await enumValues(ds, "run_fallback_reason")).not.toContain("suspicious_choice");
    expect(await enumValues(ds, "run_fallback_reason")).toContain("no_eligible_candidates");
    await ds.runMigrations({ transaction: "each" });
    expect(await enumValues(ds, "run_fallback_reason")).toContain("suspicious_choice");
  });
});
