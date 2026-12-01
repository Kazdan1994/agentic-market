import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { seedCatalog } from "../../src/database/seed/seed-catalog";
import { seedUsers } from "../../src/database/seed/seed-users";
import { Argon2PasswordHasher } from "../../src/identity/infrastructure/argon2-password-hasher";
import { Agent } from "../../src/mandates/domain/agent";
import { Mandate } from "../../src/mandates/domain/mandate";
import { MandateKey, MandateKeySecrets } from "../../src/mandates/domain/mandate-key";
import { TypeOrmMandateKeyRepository } from "../../src/mandates/infrastructure/typeorm-mandate-key-repository";
import { TypeOrmMandateRepository } from "../../src/mandates/infrastructure/typeorm-mandate-repository";
import { DomainError } from "../../src/shared/errors/domain-error";
import { closeTestDataSource, getTestDataSource, truncateAll } from "../support/postgres";

const NOW = new Date("2026-12-01T12:00:00Z");
const ALICE = "01900000-0000-7000-8000-00000000a11c";
const AGENT_ID = "00000000-0000-7000-8000-0000000000a1";
const MANDATE_ID = "00000000-0000-7000-8000-0000000000b1";
const BUILTIN_KEY_ID = "00000000-0000-7000-8000-0000000000c0";

const keyId = (n: number) => `00000000-0000-7000-8000-0000000000c${n}`;
const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);

function externalKey(n: number, createdAt: Date): MandateKey {
  const material = MandateKeySecrets.generateExternal();
  return MandateKey.restore({
    id: keyId(n),
    mandateId: MANDATE_ID,
    kind: "external",
    keyHash: material.keyHash,
    hint: material.hint,
    label: `key ${n}`,
    createdAt,
    revokedAt: null,
    lastUsedAt: null,
  });
}

async function setup() {
  const ds = await getTestDataSource();
  await seedUsers(ds, new Argon2PasswordHasher(), "demo-password");
  await seedCatalog(ds);
  const categories: { id: string }[] = await ds.query(
    "SELECT id FROM categories WHERE slug = ANY($1)",
    [["audio"]],
  );
  const material = MandateKeySecrets.deriveBuiltin("k".repeat(32), MANDATE_ID);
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
      keyHash: material.keyHash,
      hint: material.hint,
      label: null,
      createdAt: NOW,
      revokedAt: null,
      lastUsedAt: null,
    }),
  );
  return new TypeOrmMandateKeyRepository(ds);
}

describe("TypeOrmMandateKeyRepository (Postgres)", () => {
  beforeEach(truncateAll);
  afterAll(closeTestDataSource);

  it("lists external keys only, newest first", async () => {
    const repo = await setup();
    await repo.createExternal(MANDATE_ID, externalKey(1, at(1)));
    await repo.createExternal(MANDATE_ID, externalKey(2, at(2)));
    const listed = await repo.listExternal(MANDATE_ID);
    expect(listed.map((k) => k.id)).toEqual([keyId(2), keyId(1)]);
    expect(listed.every((k) => k.kind === "external")).toBe(true);
  });

  it("refuses the 6th active external key and ignores built-in and revoked keys in the count", async () => {
    const repo = await setup();
    for (let n = 1; n <= 5; n++) await repo.createExternal(MANDATE_ID, externalKey(n, at(n)));
    const error = await repo
      .createExternal(MANDATE_ID, externalKey(6, at(6)))
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DomainError);
    expect(error).toMatchObject({
      code: "INVALID_REQUEST",
      details: { reason: "KEY_LIMIT_REACHED", limit: 5 },
    });
    await repo.revoke(keyId(1), at(10));
    await repo.createExternal(MANDATE_ID, externalKey(6, at(11)));
    expect((await repo.listExternal(MANDATE_ID)).length).toBe(6);
  });

  it("holds the limit under concurrent creates", async () => {
    const repo = await setup();
    const results = await Promise.allSettled(
      [1, 2, 3, 4, 5, 6, 7].map((n) => repo.createExternal(MANDATE_ID, externalKey(n, at(n)))),
    );
    expect(results.filter((r) => r.status === "fulfilled").length).toBe(5);
    expect((await repo.listExternal(MANDATE_ID)).length).toBe(5);
  });

  it("revokes a key and keeps the first revocation time on a second revoke", async () => {
    const repo = await setup();
    await repo.createExternal(MANDATE_ID, externalKey(1, at(1)));
    await repo.revoke(keyId(1), at(5));
    await repo.revoke(keyId(1), at(9));
    const [key] = await repo.listExternal(MANDATE_ID);
    expect(key?.revokedAt).toEqual(at(5));
  });

  it("sets last_used_at on touch", async () => {
    const repo = await setup();
    await repo.createExternal(MANDATE_ID, externalKey(1, at(1)));
    expect((await repo.listExternal(MANDATE_ID))[0]?.lastUsedAt).toBeNull();
    await repo.touch(keyId(1), at(7));
    expect((await repo.listExternal(MANDATE_ID))[0]?.lastUsedAt).toEqual(at(7));
  });
});
