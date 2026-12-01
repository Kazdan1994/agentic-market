import { Inject } from "@nestjs/common";
import { CommandHandler, type ICommandHandler } from "@nestjs/cqrs";
import { AUDIT_LOG, type AuditLog } from "../../shared/audit/audit-log";
import { DomainError } from "../../shared/errors/domain-error";
import { ErrorCode } from "../../shared/errors/error-codes";
import { deriveTrustLevel, type MerchantTrustProfile, type TrustLevel } from "../domain/merchant-trust";
import { PRODUCT_REPOSITORY, type MerchantTrustPatch, type ProductRepository } from "../domain/product-repository";

export interface SetMerchantTrustInput extends MerchantTrustPatch {
  merchantSlug: string;
}

export class SetMerchantTrustCommand {
  readonly merchantSlug: string;
  readonly patch: MerchantTrustPatch;

  constructor({ merchantSlug, ...patch }: SetMerchantTrustInput) {
    this.merchantSlug = merchantSlug;
    this.patch = Object.freeze(patch);
  }
}

export interface SetMerchantTrustResult {
  before: TrustLevel;
  after: TrustLevel;
}

function validate(patch: MerchantTrustPatch): void {
  const { deliveredOrderCount, disputeRateBp } = patch;
  const problems: string[] = [];
  if (Object.values(patch).every((value) => value === undefined)) problems.push("no field to change");
  if (deliveredOrderCount !== undefined && !(Number.isInteger(deliveredOrderCount) && deliveredOrderCount >= 0)) {
    problems.push("deliveredOrderCount must be an integer of 0 or more");
  }
  if (disputeRateBp !== undefined && !(Number.isInteger(disputeRateBp) && disputeRateBp >= 0 && disputeRateBp <= 10_000)) {
    problems.push("disputeRateBp must be an integer from 0 to 10000");
  }
  if (problems.length > 0) {
    throw new DomainError(ErrorCode.VALIDATION_FAILED, `Merchant trust update refused: ${problems.join("; ")}.`, { problems });
  }
}

function auditView(profile: MerchantTrustProfile) {
  return {
    verificationStatus: profile.verificationStatus,
    deliveredOrderCount: profile.deliveredOrderCount,
    disputeRateBp: profile.disputeRateBp,
    trustLevel: deriveTrustLevel(profile),
  };
}

/** Operator sets a merchant trust profile. Later runs and checkouts see it; placed orders do not change. */
@CommandHandler(SetMerchantTrustCommand)
export class SetMerchantTrustHandler implements ICommandHandler<SetMerchantTrustCommand, SetMerchantTrustResult> {
  constructor(
    @Inject(PRODUCT_REPOSITORY) private readonly products: ProductRepository,
    @Inject(AUDIT_LOG) private readonly auditLog: AuditLog,
  ) {}

  async execute(command: SetMerchantTrustCommand): Promise<SetMerchantTrustResult> {
    validate(command.patch);
    const update = await this.products.updateMerchantTrust(command.merchantSlug, command.patch);
    if (!update) {
      throw new DomainError(ErrorCode.NOT_FOUND, `No merchant has the slug "${command.merchantSlug}".`);
    }
    const before = auditView(update.before);
    const after = auditView(update.after);
    await this.auditLog.append({
      type: "merchant.trust.updated",
      actorType: "system",
      actorId: update.merchantId,
      mandateId: null,
      payload: { merchantSlug: command.merchantSlug, before, after },
    });
    return { before: before.trustLevel, after: after.trustLevel };
  }
}
