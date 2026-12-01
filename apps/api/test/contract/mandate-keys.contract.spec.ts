import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedCatalog } from "../../src/database/seed/seed-catalog";
import { seedUsers } from "../../src/database/seed/seed-users";
import { Argon2PasswordHasher } from "../../src/identity/infrastructure/argon2-password-hasher";
import { createTestApp, type TestApp } from "../support/app";
import { expectSchema } from "../support/openapi-contract";
import { getTestDataSource, truncateAll } from "../support/postgres";
import { createAgent } from "../support/agents";
import { DEMO_PASSWORD, loginAs } from "../support/session";

const KEY_FIELDS = ["createdAt", "hint", "id", "label", "lastUsedAt", "revokedAt"];

describe("mandate keys (contract, /v1/mandates/{mandateId}/keys)", () => {
  let testApp: TestApp;
  let alice: string;
  let bob: string;

  const keysUrl = (mandateId: string) => `/v1/mandates/${mandateId}/keys`;
  const post = (mandateId: string, cookie: string, body: object = {}) =>
    request(testApp.baseUrl).post(keysUrl(mandateId)).set("Cookie", cookie).send(body);

  beforeAll(async () => {
    await truncateAll();
    const ds = await getTestDataSource();
    await seedUsers(ds, new Argon2PasswordHasher(), DEMO_PASSWORD);
    await seedCatalog(ds);
    testApp = await createTestApp();
    alice = await loginAs(testApp.baseUrl, "alice@demo.local");
    bob = await loginAs(testApp.baseUrl, "bob@demo.local");
  });
  afterAll(async () => testApp.close());

  it("creates a key: 201 with the secret once, then lists it masked without built-in keys, newest first", async () => {
    const { mandateId } = await createAgent(testApp.baseUrl, alice);
    const first = await post(mandateId, alice, { label: "first" }).expect(201);
    const second = await post(mandateId, alice).expect(201);

    expect(Object.keys(first.body).sort()).toEqual([...KEY_FIELDS, "secret"]);
    expect(first.body.secret).toMatch(/^amk_[A-Za-z0-9_-]{43}$/);
    expect(first.body.hint).toBe(first.body.secret.slice(-4));
    expect(first.body).toMatchObject({ label: "first", lastUsedAt: null, revokedAt: null });
    expect(second.body.label).toBeNull();

    const list = await request(testApp.baseUrl).get(keysUrl(mandateId)).set("Cookie", alice).expect(200);
    expect(list.body.map((k: { id: string }) => k.id)).toEqual([second.body.id, first.body.id]);
    for (const item of list.body) expect(Object.keys(item).sort()).toEqual(KEY_FIELDS);
    expect(JSON.stringify(list.body)).not.toContain(first.body.secret);
  });

  it("accepts the new key on the next request and refuses it once revoked", async () => {
    const { mandateId } = await createAgent(testApp.baseUrl, alice);
    const created = await post(mandateId, alice).expect(201);
    const auth = { Authorization: `Bearer ${created.body.secret}` };

    await request(testApp.baseUrl).get("/v1/mandate").set(auth).expect(200);
    const listed = await request(testApp.baseUrl).get(keysUrl(mandateId)).set("Cookie", alice).expect(200);
    expect(listed.body[0].lastUsedAt).not.toBeNull();

    const revoked = await request(testApp.baseUrl)
      .post(`${keysUrl(mandateId)}/${created.body.id}/revoke`)
      .set("Cookie", alice)
      .expect(200);
    expect(revoked.body.revokedAt).not.toBeNull();
    expect(Object.keys(revoked.body).sort()).toEqual(KEY_FIELDS);

    const again = await request(testApp.baseUrl)
      .post(`${keysUrl(mandateId)}/${created.body.id}/revoke`)
      .set("Cookie", alice)
      .expect(200);
    expect(again.body.revokedAt).toBe(revoked.body.revokedAt);

    const refused = await request(testApp.baseUrl).get("/v1/mandate").set(auth).expect(401);
    expectSchema("Error", refused.body);
    expect(refused.body.error.code).toBe("UNAUTHORIZED");
  });

  it("rejects a label outside 1..60 characters with 400 VALIDATION_FAILED", async () => {
    const { mandateId } = await createAgent(testApp.baseUrl, alice);
    for (const label of ["", "x".repeat(61)]) {
      const res = await post(mandateId, alice, { label }).expect(400);
      expect(res.body.error.code).toBe("VALIDATION_FAILED");
    }
    await post(mandateId, alice, { label: "x".repeat(60) }).expect(201);
  });

  it("refuses a key for a non-active mandate with 409 MANDATE_NOT_ACTIVE and its status", async () => {
    const { mandateId } = await createAgent(testApp.baseUrl, alice);
    const ds = await getTestDataSource();
    await ds.query("UPDATE mandates SET revoked_at = now() WHERE id = $1", [mandateId]);
    const res = await post(mandateId, alice).expect(409);
    expectSchema("Error", res.body);
    expect(res.body.error).toMatchObject({ code: "MANDATE_NOT_ACTIVE", details: { status: "revoked" } });
  });

  it("refuses the 6th active key with 422 KEY_LIMIT_REACHED", async () => {
    const { mandateId } = await createAgent(testApp.baseUrl, alice);
    for (let n = 0; n < 5; n++) await post(mandateId, alice).expect(201);
    const res = await post(mandateId, alice).expect(422);
    expectSchema("Error", res.body);
    expect(res.body.error).toMatchObject({
      code: "INVALID_REQUEST",
      details: { reason: "KEY_LIMIT_REACHED", limit: 5 },
    });
  });

  it("answers another user's mandate like a missing one: 404 NOT_FOUND", async () => {
    const { mandateId } = await createAgent(testApp.baseUrl, alice);
    const created = await post(mandateId, alice).expect(201);
    const missing = await request(testApp.baseUrl)
      .get(keysUrl("00000000-0000-7000-8000-00000000dead"))
      .set("Cookie", bob)
      .expect(404);

    const attempts = [
      request(testApp.baseUrl).get(keysUrl(mandateId)).set("Cookie", bob),
      post(mandateId, bob),
      request(testApp.baseUrl).post(`${keysUrl(mandateId)}/${created.body.id}/revoke`).set("Cookie", bob),
    ];
    for (const attempt of attempts) {
      const res = await attempt.expect(404);
      expect(res.body).toEqual(missing.body);
    }
    await request(testApp.baseUrl).get(keysUrl(mandateId)).expect(401);
  });

  it("returns 404 when the key is not an external key of the mandate", async () => {
    const { mandateId } = await createAgent(testApp.baseUrl, alice);
    const ds = await getTestDataSource();
    const [builtin]: { id: string }[] = await ds.query("SELECT id FROM mandate_keys WHERE mandate_id = $1", [mandateId]);
    await request(testApp.baseUrl)
      .post(`${keysUrl(mandateId)}/${builtin?.id}/revoke`)
      .set("Cookie", alice)
      .expect(404);
  });

  it("never logs or audits the full secret", async () => {
    const { mandateId } = await createAgent(testApp.baseUrl, alice);
    const created = await post(mandateId, alice).expect(201);
    const ds = await getTestDataSource();
    const audits: { payload: unknown }[] = await ds.query("SELECT payload FROM audit_events WHERE mandate_id = $1", [mandateId]);
    expect(JSON.stringify(audits)).not.toContain(created.body.secret);
    expect(audits.length).toBeGreaterThan(0);
  });
});
