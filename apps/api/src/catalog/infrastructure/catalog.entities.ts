import { Column, Entity, PrimaryColumn } from "typeorm";

@Entity({ name: "merchants" })
export class MerchantEntity {
  @PrimaryColumn("uuid")
  id!: string;

  @Column({ type: "text", unique: true })
  slug!: string;

  @Column({ type: "text" })
  name!: string;

  @Column({ name: "verification_status", type: "enum", enum: ["verified", "unverified"], enumName: "merchant_verification" })
  verificationStatus!: "verified" | "unverified";

  @Column({ name: "first_listed_at", type: "timestamptz" })
  firstListedAt!: Date;

  @Column({ name: "delivered_order_count", type: "integer" })
  deliveredOrderCount!: number;

  @Column({ name: "dispute_rate_bp", type: "integer" })
  disputeRateBp!: number;
}

@Entity({ name: "categories" })
export class CategoryEntity {
  @PrimaryColumn("uuid")
  id!: string;

  @Column({ type: "text", unique: true })
  slug!: string;

  @Column({ type: "text" })
  name!: string;
}

@Entity({ name: "products" })
export class ProductEntity {
  @PrimaryColumn("uuid")
  id!: string;

  @Column({ name: "merchant_id", type: "uuid" })
  merchantId!: string;

  @Column({ name: "category_id", type: "uuid" })
  categoryId!: string;

  @Column({ name: "item_ref", type: "text" })
  itemRef!: string;

  @Column({ type: "text" })
  name!: string;

  @Column({ type: "text" })
  description!: string;

  @Column({ name: "price_minor", type: "integer" })
  priceMinor!: number;

  @Column({ type: "char", length: 3 })
  currency!: string;

  @Column({ type: "integer" })
  stock!: number;

  @Column({ name: "listed_at", type: "timestamptz" })
  listedAt!: Date;
}
