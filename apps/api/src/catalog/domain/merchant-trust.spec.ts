import { describe, expect, it } from "vitest";
import { deriveTrustLevel, meetsRequirement, type MerchantTrustProfile } from "./merchant-trust";

const profile = (overrides: Partial<MerchantTrustProfile> = {}): MerchantTrustProfile => ({
  verificationStatus: "verified",
  firstListedAt: new Date("2026-01-01T00:00:00Z"),
  deliveredOrderCount: 0,
  disputeRateBp: 0,
  ...overrides,
});

describe("deriveTrustLevel", () => {
  it.each([
    ["verified, 500 bp", { disputeRateBp: 500 }, "trusted"],
    ["verified, 501 bp", { disputeRateBp: 501 }, "limited"],
    ["verified, 1500 bp", { disputeRateBp: 1500 }, "limited"],
    ["verified, 1501 bp", { disputeRateBp: 1501 }, "untrusted"],
    [
      "unverified, 20 delivered, 500 bp",
      { verificationStatus: "unverified", deliveredOrderCount: 20, disputeRateBp: 500 },
      "limited",
    ],
    [
      "unverified, 19 delivered",
      { verificationStatus: "unverified", deliveredOrderCount: 19 },
      "untrusted",
    ],
    [
      "unverified, 20 delivered, 501 bp",
      { verificationStatus: "unverified", deliveredOrderCount: 20, disputeRateBp: 501 },
      "untrusted",
    ],
    ["verified, no orders yet", { deliveredOrderCount: 0 }, "trusted"],
  ] as const)("%s -> %s", (_label, overrides, expected) => {
    expect(deriveTrustLevel(profile(overrides))).toBe(expected);
  });
});

describe("meetsRequirement", () => {
  it.each([
    ["trusted", "trusted", true],
    ["trusted", "limited", true],
    ["limited", "limited", true],
    ["limited", "trusted", false],
    ["untrusted", "limited", false],
    ["untrusted", "trusted", false],
  ] as const)("%s vs minimum %s -> %s", (level, min, expected) => {
    expect(meetsRequirement(level, min)).toBe(expected);
  });
});
