import { DomainError } from "../../shared/errors/domain-error";
import { ErrorCode } from "../../shared/errors/error-codes";
import type { Mandate } from "../domain/mandate";
import type { MandateRepository } from "../domain/mandate-repository";

/** Another user's mandate is reported as missing, so ids cannot be probed. */
export async function loadOwnedMandate(
  mandates: MandateRepository,
  userId: string,
  mandateId: string,
): Promise<Mandate> {
  const mandate = await mandates.findById(mandateId);
  if (!mandate || mandate.userId !== userId) throw new DomainError(ErrorCode.NOT_FOUND, "Mandate not found.");
  return mandate;
}
