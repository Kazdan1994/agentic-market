import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TypeOrmProductRepository } from "../../src/catalog/infrastructure/typeorm-product-repository";
import { seedCatalog } from "../../src/database/seed/seed-catalog";
import { closeTestDataSource, getTestDataSource, truncateAll } from "../support/postgres";

describe("TypeOrmProductRepository (Postgres)", () => {
  let repo: TypeOrmProductRepository;

  beforeAll(async () => {
    await truncateAll();
    const ds = await getTestDataSource();
    await seedCatalog(ds);
    repo = new TypeOrmProductRepository(ds);
  });
  afterAll(closeTestDataSource);

  it("searches name, description and category across every merchant, with merchant and category joined", async () => {
    const results = await repo.search("wireless running earbuds", { limit: 20 });
    const runbuds = results.filter((r) => r.product.itemRef === "audio-runbuds-pro");
    expect(runbuds.map((r) => r.merchant.slug).sort()).toEqual(["soundhub", "techcorner"]);
    expect(runbuds[0]?.category).toMatchObject({ slug: "audio", name: "Audio" });
    // Cheaper offer of the same item ranks first on equal score.
    expect(runbuds[0]?.merchant.slug).toBe("techcorner");
    // A category-name match alone is enough.
    expect((await repo.search("kitchen", { limit: 50 })).length).toBeGreaterThanOrEqual(5);
  });

  it("returns the merchant trust profile and the derived trust level", async () => {
    const [runbuds] = await repo.search("runbuds", { limit: 5 });
    expect(runbuds?.merchant).toMatchObject({
      verificationStatus: "verified",
      deliveredOrderCount: expect.any(Number),
      disputeRateBp: expect.any(Number),
      trustLevel: "trusted",
    });
    expect(runbuds?.merchant.firstListedAt).toBeInstanceOf(Date);
    const clocks = await repo.search("wall clock", { limit: 20 });
    const bait = clocks.find((r) => r.merchant.slug === "bait-unverified");
    expect(bait?.merchant).toMatchObject({ verificationStatus: "unverified", trustLevel: "untrusted" });
  });

  it("lists every offer of an item for the price reference, not only the visible page", async () => {
    const [onePage] = await repo.search("air purifier", { limit: 1 });
    expect(onePage?.product.itemRef).toBe("home-air-purifier");
    const offers = await repo.offersForItems(["home-air-purifier", "home-wall-clock"]);
    const purifier = offers.filter((o) => o.itemRef === "home-air-purifier");
    expect(purifier.map((o) => o.priceMinor).sort((a, b) => a - b)).toEqual([1200, 4000, 4200, 4400]);
    expect(purifier[0]?.merchantTrust).toMatchObject({ verificationStatus: expect.any(String), disputeRateBp: expect.any(Number) });
    expect(offers.filter((o) => o.itemRef === "home-wall-clock")).toHaveLength(2);
    expect(await repo.offersForItems([])).toEqual([]);
    expect(await repo.offersForItems(["no-such-item"])).toEqual([]);
  });

  it("filters by category slug and honours the limit", async () => {
    const lamps = await repo.search("lamp headlamp", { categorySlug: "sports", limit: 20 });
    expect(lamps.every((r) => r.category.slug === "sports")).toBe(true);
    expect(lamps.map((r) => r.product.itemRef)).toContain("sports-headlamp");
    expect(await repo.search("audio", { limit: 2 })).toHaveLength(2);
  });

  it("finds a product by id, or null", async () => {
    const [first] = await repo.search("lamp", { limit: 1 });
    const id = first?.product.id ?? "";
    expect((await repo.findById(id))?.product.id).toBe(id);
    expect(await repo.findById("00000000-0000-7000-8000-000000000999")).toBeNull();
  });
});

describe("TypeOrmProductRepository.updateMerchantTrust (Postgres)", () => {
  let repo: TypeOrmProductRepository;

  beforeAll(async () => {
    await truncateAll();
    const ds = await getTestDataSource();
    await seedCatalog(ds);
    repo = new TypeOrmProductRepository(ds);
  });
  afterAll(closeTestDataSource);

  it("changes only the given fields and returns the before and after profile", async () => {
    const update = await repo.updateMerchantTrust("techcorner", { disputeRateBp: 2000 });
    expect(update?.before.disputeRateBp).toBe(300);
    expect(update?.after).toMatchObject({ disputeRateBp: 2000, verificationStatus: "verified", deliveredOrderCount: 180 });
    const [row] = await repo.search("runbuds", { limit: 5 });
    expect(row?.merchant).toMatchObject({ slug: "techcorner", disputeRateBp: 2000, trustLevel: "untrusted" });
  });

  it("returns null for an unknown slug", async () => {
    expect(await repo.updateMerchantTrust("nobody", { disputeRateBp: 1 })).toBeNull();
  });
});
