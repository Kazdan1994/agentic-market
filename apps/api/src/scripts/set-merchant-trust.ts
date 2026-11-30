import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { CommandBus } from "@nestjs/cqrs";
import { AppModule } from "../app.module";
import {
  SetMerchantTrustCommand,
  type SetMerchantTrustResult,
} from "../catalog/application/set-merchant-trust.handler";
import { parseTrustArgs } from "../catalog/infrastructure/cli/set-merchant-trust.args";
import { loadLocalEnv } from "../shared/config/load-env";

/** Operator CLI: sets a merchant trust profile and prints the derived level before and after. */
async function main(): Promise<void> {
  const input = parseTrustArgs(process.argv.slice(2));
  loadLocalEnv();
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ["error"] });
  try {
    const result = await app.get(CommandBus).execute<SetMerchantTrustCommand, SetMerchantTrustResult>(
      new SetMerchantTrustCommand(input),
    );
    console.log(`Merchant ${input.merchantSlug}: trust level ${result.before} -> ${result.after}`);
  } finally {
    await app.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
