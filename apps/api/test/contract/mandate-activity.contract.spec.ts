import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedCatalog } from "../../src/database/seed/seed-catalog";
import { seedUsers } from "../../src/database/seed/seed-users";
import { Argon2PasswordHasher } from "../../src/identity/infrastructure/argon2-password-hasher";
import { createAgent } from "../support/agents";
import { createTestApp, type TestApp } from "../support/app";
import { getTestDataSource, truncateAll } from "../support/postgres";
import { DEMO_PASSWORD, loginAs } from "../support/session";

const ENTRY_FIELDS = ["action", "actor", "at", "code", "id", "keyHint", "result"];

describe("mandate activity (contract, GET /v1/mandates/{mandateId}/activity)", () => {
  let testApp: TestApp;
  let alice: string;
  let bob: string;

  const activityUrl = (mandateId: string) => `/v1/mandates/${mandateId}/activity`;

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

  it("returns ActivityEntry[] newest first, with actor, key hint, result and code", async () => {
    const { mandateId, builtinKey } = await createAgent(testApp.baseUrl, alice);
    const created = await request(testApp.baseUrl)
      .post(`/v1/mandates/${mandateId}/keys`)
      .set("Cookie", alice)
      .send({})
      .expect(201);
    await request(testApp.baseUrl).get("/v1/mandate").set("Authorization", `Bearer ${builtinKey}`).expect(200);
    await request(testApp.baseUrl)
      .get("/v1/mandate")
      .set("Authorization", `Bearer ${created.body.secret}`)
      .expect(200);

    const res = await request(testApp.baseUrl).get(activityUrl(mandateId)).set("Cookie", alice).expect(200);
    expect(res.body).toHaveLength(2);
    for (const entry of res.body) {
      expect(Object.keys(entry).sort()).toEqual(ENTRY_FIELDS);
      expect(entry).toMatchObject({ action: "view_mandate", result: "ok", code: null });
    }
    expect(res.body[0]).toMatchObject({ actor: "outside_agent", keyHint: created.body.hint });
    expect(res.body[1].actor).toBe("builtin_agent");
    expect(Date.parse(res.body[0].at)).toBeGreaterThanOrEqual(Date.parse(res.body[1].at));
  });

  it("filters with ?actor and rejects an unknown actor with 400", async () => {
    const { mandateId, builtinKey } = await createAgent(testApp.baseUrl, alice);
    await request(testApp.baseUrl).get("/v1/mandate").set("Authorization", `Bearer ${builtinKey}`).expect(200);

    const outside = await request(testApp.baseUrl)
      .get(activityUrl(mandateId))
      .query({ actor: "outside_agent" })
      .set("Cookie", alice)
      .expect(200);
    expect(outside.body).toEqual([]);
    const builtin = await request(testApp.baseUrl)
      .get(activityUrl(mandateId))
      .query({ actor: "builtin_agent" })
      .set("Cookie", alice)
      .expect(200);
    expect(builtin.body).toHaveLength(1);
    await request(testApp.baseUrl)
      .get(activityUrl(mandateId))
      .query({ actor: "robot" })
      .set("Cookie", alice)
      .expect(400);
  });

  it("answers another user's mandate like a missing one: 404 NOT_FOUND", async () => {
    const { mandateId } = await createAgent(testApp.baseUrl, alice);
    const missing = await request(testApp.baseUrl)
      .get(activityUrl("00000000-0000-7000-8000-00000000dead"))
      .set("Cookie", bob)
      .expect(404);
    const other = await request(testApp.baseUrl).get(activityUrl(mandateId)).set("Cookie", bob).expect(404);
    expect(other.body).toEqual(missing.body);
    await request(testApp.baseUrl).get(activityUrl(mandateId)).expect(401);
  });
});
