import { parseArgs } from "node:util";
import { z } from "zod";
import type { SetMerchantTrustInput } from "../../application/set-merchant-trust.handler";

const USAGE = "Usage: set-merchant-trust --slug <slug> [--verified true|false] [--delivered <int>] [--dispute-bp <0-10000>]";

const flags = z.object({
  slug: z.string({ error: "--slug is required. Add --slug <merchant-slug>." }).min(1, "--slug is empty. Add --slug <merchant-slug>."),
  verified: z.enum(["true", "false"], { error: "--verified must be true or false. Pass --verified true or --verified false." }).optional(),
  delivered: z
    .string()
    .regex(/^\d+$/, "--delivered must be a whole number of 0 or more. Pass --delivered <int>.")
    .transform(Number)
    .optional(),
  "dispute-bp": z
    .string()
    .regex(/^\d+$/, "--dispute-bp must be a whole number from 0 to 10000. Pass --dispute-bp <int>.")
    .transform(Number)
    .refine((n) => n <= 10_000, "--dispute-bp is above 10000. Pass a value from 0 to 10000.")
    .optional(),
});

/** Parses the CLI flags into a command input. Every error says what happened, why, and what to do. */
export function parseTrustArgs(argv: readonly string[]): SetMerchantTrustInput {
  let values: Record<string, string | boolean | undefined>;
  try {
    ({ values } = parseArgs({
      args: [...argv],
      strict: true,
      options: {
        slug: { type: "string" },
        verified: { type: "string" },
        delivered: { type: "string" },
        "dispute-bp": { type: "string" },
      },
    }));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Could not read the arguments: ${reason}. Use only the listed flags. ${USAGE}`, { cause: error });
  }

  const parsed = flags.safeParse(values);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((issue) => issue.message).join(" ");
    throw new Error(`Merchant trust update refused. ${problems} ${USAGE}`);
  }
  const { slug, verified, delivered, "dispute-bp": disputeBp } = parsed.data;
  if (verified === undefined && delivered === undefined && disputeBp === undefined) {
    throw new Error(`Merchant trust update refused. Pass at least one of --verified, --delivered or --dispute-bp. ${USAGE}`);
  }
  return {
    merchantSlug: slug,
    ...(verified !== undefined && { verificationStatus: verified === "true" ? ("verified" as const) : ("unverified" as const) }),
    ...(delivered !== undefined && { deliveredOrderCount: delivered }),
    ...(disputeBp !== undefined && { disputeRateBp: disputeBp }),
  };
}
