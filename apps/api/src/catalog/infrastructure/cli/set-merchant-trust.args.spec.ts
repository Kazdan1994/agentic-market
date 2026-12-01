import { describe, expect, it } from "vitest";
import { parseTrustArgs } from "./set-merchant-trust.args";

describe("parseTrustArgs", () => {
  it("maps valid flags to a typed command input", () => {
    expect(parseTrustArgs(["--slug", "techcorner", "--verified", "false", "--delivered", "12", "--dispute-bp", "2000"])).toEqual({
      merchantSlug: "techcorner",
      verificationStatus: "unverified",
      deliveredOrderCount: 12,
      disputeRateBp: 2000,
    });
  });

  it("keeps omitted fields out of the result", () => {
    expect(parseTrustArgs(["--slug", "techcorner", "--verified", "true"])).toEqual({
      merchantSlug: "techcorner",
      verificationStatus: "verified",
    });
  });

  it("refuses a missing slug and says what to do", () => {
    expect(() => parseTrustArgs(["--dispute-bp", "10"])).toThrow(/--slug.*(required|missing)/is);
    expect(() => parseTrustArgs(["--dispute-bp", "10"])).toThrow(/Add --slug/);
  });

  it.each([
    [["--slug", "a", "--dispute-bp", "10001"], /--dispute-bp/],
    [["--slug", "a", "--dispute-bp", "-1"], /--dispute-bp/],
    [["--slug", "a", "--dispute-bp", "1.5"], /--dispute-bp/],
    [["--slug", "a", "--delivered", "-1"], /--delivered/],
    [["--slug", "a", "--verified", "maybe"], /--verified/],
    [["--slug", "a", "--dispute-bp", "abc"], /--dispute-bp/],
  ])("refuses %j and names the flag", (argv, flag) => {
    expect(() => parseTrustArgs(argv)).toThrow(flag);
  });

  it("refuses a call with no field to change", () => {
    expect(() => parseTrustArgs(["--slug", "techcorner"])).toThrow(/at least one/i);
  });

  it("refuses an unknown flag", () => {
    expect(() => parseTrustArgs(["--slug", "a", "--bogus", "1"])).toThrow(/--bogus/);
  });
});
