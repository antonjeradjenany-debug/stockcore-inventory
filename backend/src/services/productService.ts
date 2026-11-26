import { query } from '../config/db';
import { recordAuditLog } from '../utils/audit';

// Represents a product record enriched with category metadata and currency code
export interface ProductRecord {
  id: string;
  name: string;
  sku: string;
  description: string | null;
  category_id: number;
  category_name: string;
  unit_price: string;
  currency: string;
  stock_quantity: number;
  low_stock_threshold: number;
  is_deleted: boolean;
  created_by: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

// Query filter options for listing products
export interface ProductFilters {
  categoryId?: number;
  search?: string;
  lowStock?: boolean;
}

// Payload required to create a new product in the catalog
export interface CreateProductInput {
  name: string;
  sku: string;
  description?: string | null;
  categoryId: number;
  unitPrice: number;
  stockQuantity: number;
  reorderLevel: number;
}

// Partial update payload for modifying an existing product
export interface UpdateProductInput {
  name?: string;
  sku?: string;
  description?: string | null;
  categoryId?: number;
  unitPrice?: number;
  stockQuantity?: number;
  reorderLevel?: number;
}

// Domain error carrying an HTTP status code for product service failures
export class ProductError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}

// Shared SELECT projection joining products with their category name
const BASE_SELECT = `
  SELECT
    p.id,
    p.name,
    p.sku,
    p.description,
    p.category_id,
    c.name AS category_name,
    p.unit_price,
    'LKR' AS currency,
    p.stock_quantity,
    p.low_stock_threshold,
    COALESCE(p.is_deleted, false) AS is_deleted,
    p.created_by,
    p.updated_by,
    p.created_at,
    p.updated_at
  FROM products p
  INNER JOIN categories c ON c.id = p.category_id
`;

/**
 * Lists non-deleted products with optional filtering by category ID,
 * case-insensitive name/SKU search, and low-stock status.
 */
export async function getAllProducts(
  filters: ProductFilters = {}
): Promise<ProductRecord[]> {
  // Always exclude soft-deleted products from catalog queries
  const conditions: string[] = [`COALESCE(p.is_deleted, false) = false`];
  const params: unknown[] = [];

  if (filters.categoryId) {
    params.push(filters.categoryId);
    conditions.push(`p.category_id = $${params.length}`);
  }

  if (filters.search && filters.search.trim().length > 0) {
    params.push(`%${filters.search.trim()}%`);
    conditions.push(
      `(p.name ILIKE $${params.length} OR p.sku ILIKE $${params.length})`
    );
  }

  if (filters.lowStock) {
    conditions.push(`p.stock_quantity <= p.low_stock_threshold`);
  }

  const whereClause = `WHERE ${conditions.join(' AND ')}`;

  const result = await query<ProductRecord>(
    `${BASE_SELECT} ${whereClause} ORDER BY p.created_at DESC, p.id DESC`,
    params
  );

  return result.rows;
}

/**
 * Fetches a single active product by ID or throws a 404 ProductError if not found.
 */
export async function getProductById(id: string): Promise<ProductRecord> {
  const result = await query<ProductRecord>(
    `${BASE_SELECT} WHERE p.id = $1 AND COALESCE(p.is_deleted, false) = false`,
    [id]
  );

  if (!result.rows[0]) {
    throw new ProductError('Product not found', 404);
  }

  return result.rows[0];
}

/**
 * Validates category existence and SKU uniqueness, inserts a new active product,
 * and records a product creation audit entry.
 */
export async function createProduct(
  input: CreateProductInput,
  actorUserId: string
): Promise<ProductRecord> {
  // Ensure the referenced category exists before inserting the product
  const categoryRes = await query<{ id: number; name: string }>(
    `SELECT id, name FROM categories WHERE id = $1`,
    [input.categoryId]
  );

  if (!categoryRes.rows[0]) {
    throw new ProductError('Referenced category does not exist', 400);
  }

  // Enforce SKU uniqueness among non-deleted products
  const skuExists = await query<{ id: string }>(
    `SELECT id FROM products WHERE LOWER(sku) = LOWER($1) AND COALESCE(is_deleted, false) = false`,
    [input.sku]
  );

  if (skuExists.rows.length > 0) {
    throw new ProductError('A product with this SKU already exists', 409);
  }

  const inserted = await query<{ id: string }>(
    `INSERT INTO products (
      name,
      sku,
      description,
      category_id,
      unit_price,
      stock_quantity,
      low_stock_threshold,
      is_deleted,
      created_by,
      updated_by
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, false, $8, $8)
    RETURNING id`,
    [
      input.name,
      input.sku,
      input.description ?? null,
      input.categoryId,
      input.unitPrice,
      input.stockQuantity,
      input.reorderLevel,
      actorUserId,
    ]
  );

  // Re-fetch via getProductById to hydrate joined category details
  const created = await getProductById(inserted.rows[0].id);

  await recordAuditLog({
    actorUserId,
    action: 'PRODUCT_CREATED',
    entityType: 'PRODUCT',
    entityId: String(created.id),
    summary: `Created product "${created.name}" (${created.sku})`,
    metadata: {
      name: created.name,
      sku: created.sku,
      categoryId: created.category_id,
      unitPrice: created.unit_price,
      currency: created.currency,
      stockQuantity: created.stock_quantity,
      lowStockThreshold: created.low_stock_threshold,
    },
  });

  return created;
}

/**
 * Updates fields on an active product after validating category and SKU constraints,
 * and logs a before/after audit entry.
 */
export async function updateProduct(
  id: string,
  input: UpdateProductInput,
  actorUserId: string
): Promise<ProductRecord> {
  // Confirm the product exists and is not soft-deleted
  const existing = await getProductById(id);

  if (input.categoryId !== undefined) {
    const categoryRes = await query<{ id: number }>(
      `SELECT id FROM categories WHERE id = $1`,
      [input.categoryId]
    );
    if (!categoryRes.rows[0]) {
      throw new ProductError('Referenced category does not exist', 400);
    }
  }

  // Prevent SKU collisions with other active products when renaming SKU
  if (input.sku && input.sku.toLowerCase() !== existing.sku.toLowerCase()) {
    const skuDuplicate = await query<{ id: string }>(
      `SELECT id FROM products WHERE LOWER(sku) = LOWER($1) AND id <> $2 AND COALESCE(is_deleted, false) = false`,
      [input.sku, id]
    );
    if (skuDuplicate.rows.length > 0) {
      throw new ProductError('A product with this SKU already exists', 409);
    }
  }

  const nextName = input.name ?? existing.name;
  const nextSku = input.sku ?? existing.sku;
  const nextDescription =
    input.description !== undefined ? input.description : existing.description;
  const nextCategoryId = input.categoryId ?? existing.category_id;
  const nextUnitPrice =
    input.unitPrice !== undefined ? input.unitPrice : Number(existing.unit_price);
  const nextStockQuantity =
    input.stockQuantity !== undefined
      ? input.stockQuantity
      : existing.stock_quantity;
  const nextLowStockThreshold =
    input.reorderLevel !== undefined
      ? input.reorderLevel
      : existing.low_stock_threshold;

  // Persist changes and record the updating actor
  await query(
    `UPDATE products
     SET
       name = $1,
       sku = $2,
       description = $3,
       category_id = $4,
       unit_price = $5,
       stock_quantity = $6,
       low_stock_threshold = $7,
       updated_by = $8,
       updated_at = NOW()
     WHERE id = $9 AND COALESCE(is_deleted, false) = false`,
    [
      nextName,
      nextSku,
      nextDescription,
      nextCategoryId,
      nextUnitPrice,
      nextStockQuantity,
      nextLowStockThreshold,
      actorUserId,
      id,
    ]
  );

  const updated = await getProductById(id);

  await recordAuditLog({
    actorUserId,
    action: 'PRODUCT_UPDATED',
    entityType: 'PRODUCT',
    entityId: String(updated.id),
    summary: `Updated product "${updated.name}" (${updated.sku})`,
    metadata: {
      before: {
        name: existing.name,
        sku: existing.sku,
        categoryId: existing.category_id,
        unitPrice: existing.unit_price,
        stockQuantity: existing.stock_quantity,
        lowStockThreshold: existing.low_stock_threshold,
      },
      after: {
        name: updated.name,
        sku: updated.sku,
        categoryId: updated.category_id,
        unitPrice: updated.unit_price,
        stockQuantity: updated.stock_quantity,
        lowStockThreshold: updated.low_stock_threshold,
      },
    },
  });

  return updated;
}

/**
 * Soft-deletes an active product by setting `is_deleted = true` and records a
 * product deletion audit entry.
 */
export async function deleteProduct(
  id: string,
  actorUserId: string
): Promise<void> {
  const existing = await getProductById(id);

  // Mark product as soft-deleted rather than removing historical references
  await query(
    `UPDATE products
     SET is_deleted = true, updated_by = $1, updated_at = NOW()
     WHERE id = $2`,
    [actorUserId, id]
  );

  await recordAuditLog({
    actorUserId,
    action: 'PRODUCT_DELETED',
    entityType: 'PRODUCT',
    entityId: String(existing.id),
    summary: `Deleted product "${existing.name}" (${existing.sku})`,
    metadata: {
      name: existing.name,
      sku: existing.sku,
      categoryId: existing.category_id,
    },
  });
}