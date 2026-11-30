import { Injectable } from "@nestjs/common";
import { DataSource } from "typeorm";
import { tokenize } from "../../shared/domain/text-tokens";
import { toMerchantRef } from "../domain/merchant";
import type { MerchantTrustProfile } from "../domain/merchant-trust";
import { Product } from "../domain/product";
import type {
  MerchantTrustPatch,
  MerchantTrustUpdate,
  ProductRecord,
  ProductRepository,
  ProductSearchOptions,
} from "../domain/product-repository";
import type { PriceOffer } from "../domain/price-reference";
import { rankByRelevance } from "../domain/search-scoring";
import { CategoryEntity, MerchantEntity, ProductEntity } from "./catalog.entities";

interface JoinedRow {
  product: ProductEntity;
  merchant: MerchantEntity;
  category: CategoryEntity;
}

function toRecord({ product, merchant, category }: JoinedRow): ProductRecord {
  return {
    product: Product.create({ ...product, currency: product.currency.trim() }),
    merchant: toMerchantRef(merchant),
    category: { id: category.id, slug: category.slug, name: category.name },
  };
}

function profileOf(m: MerchantEntity): MerchantTrustProfile {
  return {
    verificationStatus: m.verificationStatus,
    firstListedAt: m.firstListedAt,
    deliveredOrderCount: m.deliveredOrderCount,
    disputeRateBp: m.disputeRateBp,
  };
}

/**
 * The demo catalog holds a few dozen products, so search scores them in memory with the
 * domain ranking (research R13). A larger catalog would need full-text search in SQL.
 */
@Injectable()
export class TypeOrmProductRepository implements ProductRepository {
  constructor(private readonly dataSource: DataSource) {}

  async search(query: string, { categorySlug, limit }: ProductSearchOptions): Promise<ProductRecord[]> {
    const tokens = tokenize(query);
    if (tokens.length === 0) return [];
    const rows = await this.load(categorySlug ? { categorySlug } : {});
    const candidates = rows.map((row) => ({
      row,
      id: row.product.id,
      name: row.product.name,
      description: row.product.description,
      categoryName: row.category.name,
      priceMinor: row.product.priceMinor,
      listedAt: row.product.listedAt,
    }));
    return rankByRelevance(tokens, candidates)
      .slice(0, limit)
      .map(({ candidate }) => toRecord(candidate.row));
  }

  async findById(productId: string): Promise<ProductRecord | null> {
    const [row] = await this.load({ productId });
    return row ? toRecord(row) : null;
  }

  async offersForItems(itemRefs: readonly string[]): Promise<PriceOffer[]> {
    if (itemRefs.length === 0) return [];
    const rows: {
      id: string;
      item_ref: string;
      price_minor: number;
      stock: number;
      verification_status: MerchantTrustProfile["verificationStatus"];
      first_listed_at: Date;
      delivered_order_count: number;
      dispute_rate_bp: number;
    }[] = await this.dataSource.query(
      `SELECT p.id, p.item_ref, p.price_minor, p.stock, m.verification_status, m.first_listed_at,
              m.delivered_order_count, m.dispute_rate_bp
       FROM products p JOIN merchants m ON m.id = p.merchant_id
       WHERE p.item_ref = ANY($1)`,
      [[...itemRefs]],
    );
    return rows.map((r) => ({
      productId: r.id,
      itemRef: r.item_ref,
      priceMinor: r.price_minor,
      stock: r.stock,
      merchantTrust: {
        verificationStatus: r.verification_status,
        firstListedAt: r.first_listed_at,
        deliveredOrderCount: r.delivered_order_count,
        disputeRateBp: r.dispute_rate_bp,
      },
    }));
  }

  async updateMerchantTrust(merchantSlug: string, patch: MerchantTrustPatch): Promise<MerchantTrustUpdate | null> {
    return this.dataSource.transaction(async (manager) => {
      const row = await manager
        .createQueryBuilder(MerchantEntity, "m")
        .setLock("pessimistic_write")
        .where("m.slug = :merchantSlug", { merchantSlug })
        .getOne();
      if (!row) return null;
      const before = { ...profileOf(row) };
      await manager.update(MerchantEntity, { id: row.id }, patch);
      return { merchantId: row.id, before, after: { ...before, ...patch } };
    });
  }

  private async load(filter: { categorySlug?: string; productId?: string }): Promise<JoinedRow[]> {
    const qb = this.dataSource
      .createQueryBuilder()
      .select(["p.*", "m.id AS m_id", "m.slug AS m_slug", "m.name AS m_name", "m.verification_status AS m_verification_status", "m.first_listed_at AS m_first_listed_at", "m.delivered_order_count AS m_delivered_order_count", "m.dispute_rate_bp AS m_dispute_rate_bp", "c.id AS c_id", "c.slug AS c_slug", "c.name AS c_name"])
      .from(ProductEntity, "p")
      .innerJoin(MerchantEntity, "m", "m.id = p.merchant_id")
      .innerJoin(CategoryEntity, "c", "c.id = p.category_id");
    if (filter.categorySlug) qb.andWhere("c.slug = :slug", { slug: filter.categorySlug });
    if (filter.productId) qb.andWhere("p.id = :id", { id: filter.productId });
    const raw: Record<string, unknown>[] = await qb.getRawMany();
    return raw.map((r) => ({
      product: {
        id: r.id as string,
        merchantId: r.merchant_id as string,
        categoryId: r.category_id as string,
        itemRef: r.item_ref as string,
        name: r.name as string,
        description: r.description as string,
        priceMinor: r.price_minor as number,
        currency: r.currency as string,
        stock: r.stock as number,
        listedAt: r.listed_at as Date,
      },
      merchant: {
        id: r.m_id as string,
        slug: r.m_slug as string,
        name: r.m_name as string,
        verificationStatus: r.m_verification_status as MerchantEntity["verificationStatus"],
        firstListedAt: r.m_first_listed_at as Date,
        deliveredOrderCount: r.m_delivered_order_count as number,
        disputeRateBp: r.m_dispute_rate_bp as number,
      },
      category: { id: r.c_id as string, slug: r.c_slug as string, name: r.c_name as string },
    }));
  }
}
