import { describe, expect, it } from "vitest";
import type { AuditEventInput, AuditLog } from "../../shared/audit/audit-log";
import { DomainError } from "../../shared/errors/domain-error";
import type { MerchantTrustProfile } from "../domain/merchant-trust";
import type { MerchantTrustPatch, MerchantTrustUpdate, ProductRepository } from "../domain/product-repository";
import { SetMerchantTrustCommand, SetMerchantTrustHandler } from "./set-merchant-trust.handler";

const MERCHANT_ID = "00000000-0000-7000-8000-0000000000f1";
const START: MerchantTrustProfile = {
  verificationStatus: "verified",
  firstListedAt: new Date("2026-09-01T08:00:00Z"),
  deliveredOrderCount: 10,
  disputeRateBp: 100,
};

class InMemoryProducts implements Pick<ProductRepository, "updateMerchantTrust"> {
  profile = START;
  async updateMerchantTrust(slug: string, patch: MerchantTrustPatch): Promise<MerchantTrustUpdate | null> {
    if (slug !== "techcorner") return null;
    const before = this.profile;
    this.profile = { ...before, ...patch };
    return { merchantId: MERCHANT_ID, before, after: this.profile };
  }
}

function setup() {
  const products = new InMemoryProducts();
  const audit: AuditEventInput[] = [];
  const auditLog: AuditLog = { append: async (event) => void audit.push(event) };
  const handler = new SetMerchantTrustHandler(products as unknown as ProductRepository, auditLog);
  return { handler, products, audit };
}

const command = (fields: Partial<ConstructorParameters<typeof SetMerchantTrustCommand>[0]> = {}) =>
  new SetMerchantTrustCommand({ merchantSlug: "techcorner", ...fields });

describe("SetMerchantTrustHandler", () => {
  it("updates only the given fields", async () => {
    const { handler, products } = setup();
    await handler.execute(command({ disputeRateBp: 2000 }));
    expect(products.profile).toEqual({ ...START, disputeRateBp: 2000 });
  });

  it("returns the derived level after the change", async () => {
    const { handler } = setup();
    expect(await handler.execute(command({ disputeRateBp: 2000 }))).toMatchObject({ before: "trusted", after: "untrusted" });
  });

  it("fails with NOT_FOUND for an unknown slug", async () => {
    const { handler, audit } = setup();
    await expect(handler.execute(new SetMerchantTrustCommand({ merchantSlug: "nobody", disputeRateBp: 1 }))).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(audit).toHaveLength(0);
  });

  it.each([
    { disputeRateBp: 10_001 },
    { disputeRateBp: -1 },
    { disputeRateBp: 1.5 },
    { deliveredOrderCount: -1 },
    { deliveredOrderCount: 2.5 },
  ])("rejects out-of-range input %j with VALIDATION_FAILED and changes nothing", async (fields) => {
    const { handler, products, audit } = setup();
    const error = await handler.execute(command(fields)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DomainError);
    expect(error).toMatchObject({ code: "VALIDATION_FAILED" });
    expect(products.profile).toEqual(START);
    expect(audit).toHaveLength(0);
  });

  it("rejects a command with no field to change", async () => {
    const { handler } = setup();
    await expect(handler.execute(command())).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  });

  it("appends merchant.trust.updated as system with the before and after profile", async () => {
    const { handler, audit } = setup();
    await handler.execute(command({ verificationStatus: "unverified", disputeRateBp: 2000 }));
    expect(audit).toEqual([
      {
        type: "merchant.trust.updated",
        actorType: "system",
        actorId: MERCHANT_ID,
        mandateId: null,
        payload: {
          merchantSlug: "techcorner",
          before: { verificationStatus: "verified", deliveredOrderCount: 10, disputeRateBp: 100, trustLevel: "trusted" },
          after: { verificationStatus: "unverified", deliveredOrderCount: 10, disputeRateBp: 2000, trustLevel: "untrusted" },
        },
      },
    ]);
  });
});
