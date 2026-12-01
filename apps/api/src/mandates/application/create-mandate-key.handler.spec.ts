import { describe, expect, it } from "vitest";
import { FixedClock } from "../../../test/support/fixed-clock";
import { testMandate } from "../../../test/support/mandates";
import { SequentialIds } from "../../../test/support/sequential-ids";
import type { AuditEventInput, AuditLog } from "../../shared/audit/audit-log";
import { DomainError } from "../../shared/errors/domain-error";
import type { Mandate } from "../domain/mandate";
import type { MandateKey } from "../domain/mandate-key";
import { MAX_ACTIVE_EXTERNAL_KEYS, type MandateKeyRepository } from "../domain/mandate-key-repository";
import type { MandateRepository } from "../domain/mandate-repository";
import { CreateMandateKeyCommand, CreateMandateKeyHandler } from "./create-mandate-key.handler";

const NOW = new Date("2026-12-01T12:00:00Z");
const ALICE = "01900000-0000-7000-8000-00000000a11c";
const BOB = "01900000-0000-7000-8000-000000000b0b";
const MANDATE_ID = "00000000-0000-7000-8000-0000000000b1";

class InMemoryKeys implements MandateKeyRepository {
  readonly stored: MandateKey[] = [];
  async listExternal(): Promise<MandateKey[]> {
    return [...this.stored];
  }
  async createExternal(_mandateId: string, key: MandateKey): Promise<void> {
    if (this.stored.length >= MAX_ACTIVE_EXTERNAL_KEYS) {
      throw new DomainError("INVALID_REQUEST", "limit", { reason: "KEY_LIMIT_REACHED", limit: MAX_ACTIVE_EXTERNAL_KEYS });
    }
    this.stored.push(key);
  }
  async revoke(): Promise<void> {}
  async touch(): Promise<void> {}
}

function setup(mandate: Mandate | null = testMandate()) {
  const keys = new InMemoryKeys();
  const audit: AuditEventInput[] = [];
  const auditLog: AuditLog = { append: async (event) => void audit.push(event) };
  const mandates = { findById: async () => mandate } as unknown as MandateRepository;
  const handler = new CreateMandateKeyHandler(mandates, keys, auditLog, new FixedClock(NOW), new SequentialIds());
  return { handler, keys, audit };
}

describe("CreateMandateKeyHandler", () => {
  it("returns the secret once, stores only its hash and audits id and hint", async () => {
    const { handler, keys, audit } = setup();
    const view = await handler.execute(new CreateMandateKeyCommand(ALICE, MANDATE_ID, "Claude Desktop"));

    expect(view.secret).toMatch(/^amk_/);
    expect(view).toMatchObject({
      label: "Claude Desktop",
      hint: view.secret.slice(-4),
      createdAt: NOW.toISOString(),
      lastUsedAt: null,
      revokedAt: null,
    });
    expect(keys.stored).toHaveLength(1);
    expect(keys.stored[0]?.kind).toBe("external");
    expect(JSON.stringify(audit)).not.toContain(view.secret);
    expect(audit).toEqual([
      expect.objectContaining({
        type: "key.created",
        actorType: "user",
        actorId: ALICE,
        mandateId: MANDATE_ID,
        payload: { keyId: view.id, hint: view.hint },
      }),
    ]);
  });

  it("accepts a missing label", async () => {
    const { handler } = setup();
    expect((await handler.execute(new CreateMandateKeyCommand(ALICE, MANDATE_ID))).label).toBeNull();
  });

  it.each([
    ["revoked", { revokedAt: new Date("2026-11-30T00:00:00Z") }],
    ["expired", { expiresAt: new Date("2026-11-30T00:00:00Z") }],
    ["exhausted", { spentMinor: 15_000 }],
  ])("refuses a %s mandate with MANDATE_NOT_ACTIVE and its status", async (status, over) => {
    const { handler, keys } = setup(testMandate(over));
    const error = await handler.execute(new CreateMandateKeyCommand(ALICE, MANDATE_ID)).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: "MANDATE_NOT_ACTIVE", details: { status } });
    expect(keys.stored).toHaveLength(0);
  });

  it("refuses the 6th key with KEY_LIMIT_REACHED", async () => {
    const { handler } = setup();
    for (let n = 0; n < MAX_ACTIVE_EXTERNAL_KEYS; n++) await handler.execute(new CreateMandateKeyCommand(ALICE, MANDATE_ID));
    const error = await handler.execute(new CreateMandateKeyCommand(ALICE, MANDATE_ID)).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: "INVALID_REQUEST", details: { reason: "KEY_LIMIT_REACHED", limit: 5 } });
  });

  it("reports another user's mandate and a missing mandate the same way", async () => {
    const other = await setup().handler.execute(new CreateMandateKeyCommand(BOB, MANDATE_ID)).catch((e: unknown) => e);
    const missing = await setup(null).handler.execute(new CreateMandateKeyCommand(ALICE, MANDATE_ID)).catch((e: unknown) => e);
    expect(other).toMatchObject({ code: "NOT_FOUND" });
    expect(missing).toEqual(other);
  });
});
