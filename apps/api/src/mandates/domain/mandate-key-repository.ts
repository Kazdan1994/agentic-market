import type { MandateKey } from "./mandate-key";

/** Most active outside-agent keys a mandate can hold at once. Built-in keys do not count. */
export const MAX_ACTIVE_EXTERNAL_KEYS = 5;

export interface MandateKeyRepository {
  /** External keys of the mandate, newest first. Built-in keys are never returned. */
  listExternal(mandateId: string): Promise<MandateKey[]>;
  /** Refuses with `INVALID_REQUEST` / `KEY_LIMIT_REACHED` when the mandate already has 5 active external keys. */
  createExternal(mandateId: string, key: MandateKey): Promise<void>;
  /** Idempotent: a key that is already revoked keeps its first revocation time. */
  revoke(keyId: string, at: Date): Promise<void>;
  touch(keyId: string, at: Date): Promise<void>;
}

export const MANDATE_KEY_REPOSITORY = Symbol("MandateKeyRepository");
