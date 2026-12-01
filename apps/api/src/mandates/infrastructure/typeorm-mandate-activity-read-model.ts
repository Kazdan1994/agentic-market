import { Injectable } from "@nestjs/common";
import { DataSource } from "typeorm";
import type {
  ActivityActor,
  ActivityEntryView,
  MandateActivityReadModel,
} from "../application/list-mandate-activity.handler";
import type { ActivityAction, ActivityResult } from "../domain/mandate-activity-log";

interface Row {
  id: string;
  at: Date;
  kind: "builtin" | "external";
  hint: string;
  action: ActivityAction;
  result: ActivityResult;
  code: string | null;
}

const KIND_BY_ACTOR = { builtin_agent: "builtin", outside_agent: "external" } as const;

@Injectable()
export class TypeOrmMandateActivityReadModel implements MandateActivityReadModel {
  constructor(private readonly dataSource: DataSource) {}

  async list(mandateId: string, limit: number, actor?: ActivityActor): Promise<ActivityEntryView[]> {
    const rows: Row[] = await this.dataSource.query(
      `SELECT a.id, a.at, k.kind, k.hint, a.action, a.result, a.detail ->> 'code' AS code
         FROM mandate_activity a
         JOIN mandate_keys k ON k.id = a.key_id
        WHERE a.mandate_id = $1 AND ($2::mandate_key_kind IS NULL OR k.kind = $2::mandate_key_kind)
        ORDER BY a.at DESC, a.id DESC
        LIMIT $3`,
      [mandateId, actor ? KIND_BY_ACTOR[actor] : null, limit],
    );
    return rows.map((row) => ({
      id: row.id,
      at: row.at.toISOString(),
      actor: row.kind === "builtin" ? "builtin_agent" : "outside_agent",
      keyHint: row.hint,
      action: row.action,
      result: row.result,
      code: row.code,
    }));
  }
}
