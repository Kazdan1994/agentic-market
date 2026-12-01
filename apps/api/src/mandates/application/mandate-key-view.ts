import type { MandateKey } from "../domain/mandate-key";

export interface MandateKeyView {
  id: string;
  hint: string;
  label: string | null;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

/** The secret exists only in the response to the create call. */
export interface CreatedMandateKeyView extends MandateKeyView {
  secret: string;
}

export function toMandateKeyView(key: MandateKey): MandateKeyView {
  return {
    id: key.id,
    hint: key.hint,
    label: key.label,
    createdAt: key.createdAt.toISOString(),
    lastUsedAt: key.lastUsedAt?.toISOString() ?? null,
    revokedAt: key.revokedAt?.toISOString() ?? null,
  };
}
