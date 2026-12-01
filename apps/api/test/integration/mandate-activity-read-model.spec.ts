import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { seedCatalog } from "../../src/database/seed/seed-catalog";
import { seedUsers } from "../../src/database/seed/seed-users";
import { Argon2PasswordHasher } from "../../src/identity/infrastructure/argon2-password-hasher";
import { Agent } from "../../src/mandates/domain/agent";
import { Mandate } from "../../src/mandates/domain/mandate";
import { MandateKey, MandateKeySecrets } from "../../src/mandates/domain/mandate-key";
import { TypeOrmMandateActivityReadModel } from "../../src/mandates/infrastructure/typeorm-mandate-activity-read-model";
import { TypeOrmMandateKeyRepository } from "../../src/mandates/infrastructure/typeorm-mandate-key-repository";
import { TypeOrmMandateRepository } from "../../src/mandates/infrastructure/typeorm-mandate-repository";
import { closeTestDataSource, getTestDataSource, truncateAll } from "../support/postgres";

const NOW = new Date("2026-12-01T12:00:00Z");
const ALICE = "01900000-0000-7000-8000-00000000a11c";
const AGENT_ID = "00000000-0000-7000-8000-0000000000a1";
const MANDATE_ID = "00000000-0000-7000-8000-0000000000b1";
const BUILTIN_KEY_ID = "00000000-0000-7000-8000-0000000000c0";
const EXTERNAL_KEY_ID = "00000000-0000-7000-8000-0000000000c1";
const CORRELATION = "00000000-0000-7000-8000-0000000000f1";

const rowId = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);

async function setup() {
  const ds = await getTestDataSource();
  await seedUsers(ds, new Argon2PasswordHasher(), "demo-password");
  await seedCatalog(ds);
  const categories: { id: string }[] = await ds.query("SELECT id FROM categories WHERE slug = 'audio'");
  const builtin = MandateKeySecrets.deriveBuiltin("k".repeat(32), MANDATE_ID);
  await new TypeOrmMandateRepository(ds).create(
    Agent.create({ id: AGENT_ID, userId: ALICE, name: "Runner", createdAt: NOW }),
    Mandate.create(
      {
        id: MANDATE_ID,
        agentId: AGENT_ID,
        userId: ALICE,
        perPurchaseCapMinor: 10_000,
        totalBudgetMinor: 15_000,
        categoryIds: categories.map((c) => c.id),
        expiresAt: new Date("2030-01-01T00:00:00Z"),
      },
      NOW,
    ),
    MandateKey.restore({
      id: BUILTIN_KEY_ID,
      mandateId: MANDATE_ID,
      kind: "builtin",
      keyHash: builtin.keyHash,
      hint: builtin.hint,
      label: null,
      createdAt: NOW,
      revokedAt: null,
      lastUsedAt: null,
    }),
  );
  const external = MandateKeySecrets.generateExternal();
  await new TypeOrmMandateKeyRepository(ds).createExternal(
    MANDATE_ID,
    MandateKey.restore({
      id: EXTERNAL_KEY_ID,
      mandateId: MANDATE_ID,
      kind: "external",
      keyHash: external.keyHash,
      hint: external.hint,
      label: null,
      createdAt: NOW,
      revokedAt: null,
      lastUsedAt: null,
    }),
  );
  return { ds, builtinHint: builtin.hint, externalHint: external.hint };
}

async function insertActivity(
  n: number,
  keyId: string,
  minutes: number,
  action: string,
  result: string,
  detail: object = {},
) {
  const ds = await getTestDataSource();
  await ds.query(
    `INSERT INTO mandate_activity (id, mandate_id, key_id, at, action, result, detail, correlation_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [rowId(n), MANDATE_ID, keyId, at(minutes), action, result, JSON.stringify(detail), CORRELATION],
  );
}

describe("TypeOrmMandateActivityReadModel (Postgres)", () => {
  beforeEach(truncateAll);
  afterAll(closeTestDataSource);

  it("joins the key for actor and hint, and reads the code from detail", async () => {
    const { ds, builtinHint, externalHint } = await setup();
    await insertActivity(1, BUILTIN_KEY_ID, 1, "search", "ok");
    await insertActivity(2, EXTERNAL_KEY_ID, 2, "checkout", "refused", { code: "OVER_PER_PURCHASE_CAP" });
    const entries = await new TypeOrmMandateActivityReadModel(ds).list(MANDATE_ID, 200);

    expect(entries).toEqual([
      {
        id: rowId(2),
        at: at(2).toISOString(),
        actor: "outside_agent",
        keyHint: externalHint,
        action: "checkout",
        result: "refused",
        code: "OVER_PER_PURCHASE_CAP",
      },
      {
        id: rowId(1),
        at: at(1).toISOString(),
        actor: "builtin_agent",
        keyHint: builtinHint,
        action: "search",
        result: "ok",
        code: null,
      },
    ]);
  });

  it("orders by at then id, newest first", async () => {
    const { ds } = await setup();
    await insertActivity(1, EXTERNAL_KEY_ID, 5, "search", "ok");
    await insertActivity(3, EXTERNAL_KEY_ID, 5, "view_product", "ok");
    await insertActivity(2, EXTERNAL_KEY_ID, 9, "view_mandate", "ok");
    const entries = await new TypeOrmMandateActivityReadModel(ds).list(MANDATE_ID, 200);
    expect(entries.map((e) => e.id)).toEqual([rowId(2), rowId(3), rowId(1)]);
  });

  it("keeps only the newest entries up to the limit", async () => {
    const { ds } = await setup();
    for (let n = 1; n <= 5; n++) await insertActivity(n, EXTERNAL_KEY_ID, n, "search", "ok");
    const entries = await new TypeOrmMandateActivityReadModel(ds).list(MANDATE_ID, 3);
    expect(entries.map((e) => e.id)).toEqual([rowId(5), rowId(4), rowId(3)]);
  });

  it("filters by actor", async () => {
    const { ds } = await setup();
    await insertActivity(1, BUILTIN_KEY_ID, 1, "search", "ok");
    await insertActivity(2, EXTERNAL_KEY_ID, 2, "search", "ok");
    const model = new TypeOrmMandateActivityReadModel(ds);
    expect((await model.list(MANDATE_ID, 200, "builtin_agent")).map((e) => e.id)).toEqual([rowId(1)]);
    expect((await model.list(MANDATE_ID, 200, "outside_agent")).map((e) => e.id)).toEqual([rowId(2)]);
  });

  it("returns no entries for another mandate", async () => {
    const { ds } = await setup();
    await insertActivity(1, EXTERNAL_KEY_ID, 1, "search", "ok");
    expect(await new TypeOrmMandateActivityReadModel(ds).list(rowId(999), 200)).toEqual([]);
  });
});
