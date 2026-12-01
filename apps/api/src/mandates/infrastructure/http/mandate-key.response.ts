import { ApiProperty } from "@nestjs/swagger";
import type { CreatedMandateKeyView, MandateKeyView } from "../../application/mandate-key-view";

export class MandateKeyResponse implements MandateKeyView {
  @ApiProperty({ format: "uuid" })
  id!: string;
  @ApiProperty({ description: "Last 4 characters of the key" })
  hint!: string;
  @ApiProperty({ type: String, nullable: true })
  label!: string | null;
  @ApiProperty({ format: "date-time" })
  createdAt!: string;
  @ApiProperty({ type: String, format: "date-time", nullable: true })
  lastUsedAt!: string | null;
  @ApiProperty({ type: String, format: "date-time", nullable: true })
  revokedAt!: string | null;
}

export class CreatedMandateKeyResponse extends MandateKeyResponse implements CreatedMandateKeyView {
  @ApiProperty({ description: "Shown exactly once", example: "amk_..." })
  secret!: string;
}
