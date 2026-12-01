import type { ExecutionContext } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { describe, expect, it } from "vitest";
import { FixedClock } from "../../../../test/support/fixed-clock";
import { testMandate } from "../../../../test/support/mandates";
import type { AuditEventInput } from "../../../shared/audit/audit-log";
import { MandateKey, MandateKeySecrets } from "../../domain/mandate-key";
import type { ActivityEntry } from "../../domain/mandate-activity-log";
import { AllowInactiveMandate, MandateKeyGuard, type RequestWithMandate } from "./mandate-key.guard";
import { MandateAction } from "./mandate-action.decorator";

const NOW = new Date("2026-12-01T12:00:00Z");
const MANDATE_ID = "00000000-0000-7000-8000-0000000000b1";
const KEY_ID = "00000000-0000-7000-8000-0000000000c1";

class Routes {
  @AllowInactiveMandate()
  @MandateAction("view_mandate")
  tolerant() {}

  @MandateAction("view_mandate")
  strict() {}
}

function setup(handler: () => void) {
  const material = MandateKeySecrets.generateExternal();
  const key = MandateKey.restore({
    id: KEY_ID,
    mandateId: MANDATE_ID,
    kind: "external",
    keyHash: material.keyHash,
    hint: material.hint,
    label: null,
    createdAt: NOW,
    revokedAt: null,
    lastUsedAt: null,
  });
  const mandate = testMandate({ id: MANDATE_ID, expiresAt: new Date("2026-11-30T00:00:00Z") });
  const activity: ActivityEntry[] = [];
  const audit: AuditEventInput[] = [];
  const touched: string[] = [];
  const guard = new MandateKeyGuard(
    { findByKeyHash: async () => ({ mandate, key }) } as never,
    { touch: async (id: string) => void touched.push(id) } as never,
    { append: async (entry: ActivityEntry) => void activity.push(entry) },
    { append: async (event: AuditEventInput) => void audit.push(event) },
    new FixedClock(NOW),
    new Reflector(),
  );
  const request: RequestWithMandate = { headers: { authorization: `Bearer ${material.secret}` } } as RequestWithMandate;
  const context = {
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => handler,
  } as unknown as ExecutionContext;
  return { guard, context, request, activity, audit, touched };
}

describe("MandateKeyGuard with an expired mandate", () => {
  it("refuses the key by default with MANDATE_EXPIRED, an activity row and an audit event", async () => {
    const { guard, context, activity, audit } = setup(Routes.prototype.strict);
    await expect(guard.canActivate(context)).rejects.toMatchObject({ code: "MANDATE_EXPIRED" });
    expect(activity).toHaveLength(1);
    expect(audit).toHaveLength(1);
  });

  it("authenticates the key when the route allows an inactive mandate, and records nothing itself", async () => {
    const { guard, context, request, activity, audit, touched } = setup(Routes.prototype.tolerant);
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.mandateAuth).toEqual({ mandateId: MANDATE_ID, keyId: KEY_ID, keyKind: "external" });
    expect(activity).toEqual([]);
    expect(audit).toEqual([]);
    expect(touched).toEqual([KEY_ID]);
  });
});
