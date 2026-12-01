import { describe, expect, it } from "vitest";
import { FixedClock } from "../../../test/support/fixed-clock";
import { testMandate } from "../../../test/support/mandates";
import type { AuditEventInput, AuditLog } from "../../shared/audit/audit-log";
import { MandateKey, MandateKeySecrets } from "../domain/mandate-key";
import type { MandateKeyRepository } from "../domain/mandate-key-repository";
import type { MandateRepository } from "../domain/mandate-repository";
import { RevokeMandateKeyCommand, RevokeMandateKeyHandler } from "./revoke-mandate-key.handler";

const NOW = new Date("2026-12-01T12:00:00Z");
const EARLIER = new Date("2026-12-01T09:00:00Z");
const ALICE = "01900000-0000-7000-8000-00000000a11c";
const BOB = "01900000-0000-7000-8000-000000000b0b";
const MANDATE_ID = "00000000-0000-7000-8000-0000000000b1";
const KEY_ID = "00000000-0000-7000-8000-0000000000c1";
const OTHER_KEY_ID = "00000000-0000-7000-8000-0000000000c2";

function key(id: string, revokedAt: Date | null = null): MandateKey {
  const material = MandateKeySecrets.generateExternal();
  return MandateKey.restore({
    id,
    mandateId: MANDATE_ID,
    kind: "external",
    keyHash: material.keyHash,
    hint: material.hint,
    label: null,
    createdAt: EARLIER,
    revokedAt,
    lastUsedAt: null,
  });
}

function setup(stored: MandateKey[]) {
  const revokedCalls: { keyId: string; at: Date }[] = [];
  const keys: MandateKeyRepository = {
    listExternal: async () => stored,
    createExternal: async () => {},
    revoke: async (keyId, at) => void revokedCalls.push({ keyId, at }),
    touch: async () => {},
  };
  const audit: AuditEventInput[] = [];
  const auditLog: AuditLog = { append: async (event) => void audit.push(event) };
  const mandates = { findById: async () => testMandate() } as unknown as MandateRepository;
  return { handler: new RevokeMandateKeyHandler(mandates, keys, auditLog, new FixedClock(NOW)), revokedCalls, audit };
}

describe("RevokeMandateKeyHandler", () => {
  it("sets revokedAt and audits the revocation without the secret", async () => {
    const stored = key(KEY_ID);
    const { handler, revokedCalls, audit } = setup([stored]);
    const view = await handler.execute(new RevokeMandateKeyCommand(ALICE, MANDATE_ID, KEY_ID));

    expect(view.revokedAt).toBe(NOW.toISOString());
    expect(revokedCalls).toEqual([{ keyId: KEY_ID, at: NOW }]);
    expect(audit).toEqual([
      expect.objectContaining({
        type: "key.revoked",
        actorType: "user",
        actorId: ALICE,
        mandateId: MANDATE_ID,
        payload: { keyId: KEY_ID, hint: stored.hint },
      }),
    ]);
  });

  it("is idempotent: a revoked key keeps its first revocation time and adds no audit event", async () => {
    const { handler, revokedCalls, audit } = setup([key(KEY_ID, EARLIER)]);
    const view = await handler.execute(new RevokeMandateKeyCommand(ALICE, MANDATE_ID, KEY_ID));
    expect(view.revokedAt).toBe(EARLIER.toISOString());
    expect(revokedCalls).toEqual([]);
    expect(audit).toEqual([]);
  });

  it("reports NOT_FOUND when the key is not an external key of this mandate", async () => {
    const { handler, revokedCalls } = setup([key(OTHER_KEY_ID)]);
    const error = await handler.execute(new RevokeMandateKeyCommand(ALICE, MANDATE_ID, KEY_ID)).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: "NOT_FOUND" });
    expect(revokedCalls).toEqual([]);
  });

  it("reports another user's mandate as NOT_FOUND", async () => {
    const { handler } = setup([key(KEY_ID)]);
    const error = await handler.execute(new RevokeMandateKeyCommand(BOB, MANDATE_ID, KEY_ID)).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: "NOT_FOUND" });
  });
});
