import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module";
import { MandatesModule } from "../mandates/mandates.module";
import { McpController } from "./mcp.controller";

@Module({
  imports: [IdentityModule, MandatesModule],
  controllers: [McpController],
})
export class McpModule {}
