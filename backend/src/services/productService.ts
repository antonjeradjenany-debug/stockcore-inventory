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

// Allowed stock status filter values for catalog queries
export type StockStatusFilter = 'in_stock' | 'low_stock' | 'out_of_stock';

// Allowed sort columns for catalog queries
export type ProductSortField =
  | 'created_at'
  | 'name'
  | 'sku'
  | 'unit_price'
  | 'stock_quantity';

export type SortOrder = 'asc' | 'desc';

// Query filter and pagination options for listing products
export interface ProductFilters {
  categoryId?: number;
  search?: string;
  lowStock?: boolean;
  stockStatus?: StockStatusFilter;
  page?: number;
  limit?: number;
  sortBy?: ProductSortField;
  order?: SortOrder;
}

// Paginated product query response
export interface PaginatedProductsResult {
  products: ProductRecord[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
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

// Detects PostgreSQL unique_violation (SQLSTATE 23505) on direct or wrapped errors
function isPgUniqueViolation(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return false;
  }

  const pgErr = err as { code?: string; cause?: { code?: string } };
  return pgErr.code === '23505' || pgErr.cause?.code === '23505';
}

// Extracts SQLSTATE error code from direct or wrapped PostgreSQL errors
function getPgErrorCode(err: unknown): string | undefined {
  if (!err || typeof err !== 'object') {
    return undefined;
  }

  const pgErr = err as { code?: string; cause?: { code?: string } };
  return pgErr.code ?? pgErr.cause?.code;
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

const SORT_COLUMN_MAP: Record<ProductSortField, string> = {
  created_at: 'p.created_at',
  name: 'LOWER(p.name)',
  sku: 'LOWER(p.sku)',
  unit_price: 'p.unit_price',
  stock_quantity: 'p.stock_quantity',
};

function buildWhereClause(filters: ProductFilters): {
  whereClause: string;
  params: unknown[];
} {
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

  if (filters.stockStatus === 'out_of_stock') {
    conditions.push(`p.stock_quantity = 0`);
  } else if (filters.stockStatus === 'low_stock') {
    conditions.push(
      `p.stock_quantity > 0 AND p.stock_quantity <= p.low_stock_threshold`
    );
  } else if (filters.stockStatus === 'in_stock') {
    conditions.push(`p.stock_quantity > p.low_stock_threshold`);
  } else if (filters.lowStock) {
    conditions.push(`p.stock_quantity <= p.low_stock_threshold`);
  }

  return {
    whereClause: `WHERE ${conditions.join(' AND ')}`,
    params,
  };
}

function buildOrderByClause(filters: ProductFilters): string {
  const sortColumn = filters.sortBy
    ? SORT_COLUMN_MAP[filters.sortBy]
    : 'p.created_at';
  const direction = filters.order === 'asc' ? 'ASC' : 'DESC';
  // Always include p.id as a deterministic tie-breaker so rows never shift across pages
  return `ORDER BY ${sortColumn} ${direction}, p.id ${direction}`;
}

/**
 * Lists non-deleted products with deterministic sorting and optional pagination.
 */
export async function getAllProducts(
  filters: ProductFilters = {}
): Promise<ProductRecord[]> {
  const { whereClause, params } = buildWhereClause(filters);
  const orderByClause = buildOrderByClause(filters);

  let paginationSql = '';
  if (filters.page !== undefined || filters.limit !== undefined) {
    const page = filters.page && filters.page > 0 ? filters.page : 1;
    const limit = filters.limit && filters.limit > 0 ? filters.limit : 20;
    const offset = (page - 1) * limit;

    params.push(limit);
    const limitIdx = params.length;
    params.push(offset);
    const offsetIdx = params.length;
    paginationSql = `LIMIT $${limitIdx} OFFSET $${offsetIdx}`;
  }

  const result = await query<ProductRecord>(
    `${BASE_SELECT} ${whereClause} ${orderByClause} ${paginationSql}`,
    params
  );

  return result.rows;
}

/**
 * Lists non-deleted products along with deterministic pagination totals.
 */
export async function getPaginatedProducts(
  filters: ProductFilters = {}
): Promise<PaginatedProductsResult> {
  const { whereClause, params } = buildWhereClause(filters);
  const orderByClause = buildOrderByClause(filters);

  const countResult = await query<{ total: string }>(
    `SELECT COUNT(*)::text AS total
     FROM products p
     INNER JOIN categories c ON c.id = p.category_id
     ${whereClause}`,
    params
  );

  const total = Number(countResult.rows[0]?.total ?? 0);
  const hasExplicitPagination =
    filters.page !== undefined || filters.limit !== undefined;
  const page = filters.page && filters.page > 0 ? filters.page : 1;
  const limit = hasExplicitPagination
    ? filters.limit && filters.limit > 0
      ? filters.limit
      : 20
    : Math.max(total, 1);

  const queryParams = [...params];
  let paginationSql = '';

  if (hasExplicitPagination) {
    const offset = (page - 1) * limit;
    queryParams.push(limit);
    const limitIdx = queryParams.length;
    queryParams.push(offset);
    const offsetIdx = queryParams.length;
    paginationSql = `LIMIT $${limitIdx} OFFSET $${offsetIdx}`;
  }

  const rowsResult = await query<ProductRecord>(
    `${BASE_SELECT} ${whereClause} ${orderByClause} ${paginationSql}`,
    queryParams
  );

  const totalPages = total === 0 ? 0 : Math.ceil(total / limit);

  return {
    products: rowsResult.rows,
    pagination: {
      page,
      limit: hasExplicitPagination ? limit : rowsResult.rows.length,
      total,
      totalPages,
    },
  };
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
  const categoryRes = await query<{ id: number; name: string }>(
    `SELECT id, name FROM categories WHERE id = $1`,
    [input.categoryId]
  );

  if (!categoryRes.rows[0]) {
    throw new ProductError('Referenced category does not exist', 400);
  }

  const normalizedName = input.name.trim();
  const normalizedSku = input.sku.trim();

  const skuExists = await query<{ id: string }>(
    `SELECT id FROM products WHERE LOWER(sku) = LOWER($1) AND COALESCE(is_deleted, false) = false`,
    [normalizedSku]
  );

  if (skuExists.rows.length > 0) {
    throw new ProductError('A product with this SKU already exists', 409);
  }

  let insertedId: string;

  try {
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
        normalizedName,
        normalizedSku,
        input.description ?? null,
        input.categoryId,
        input.unitPrice,
        input.stockQuantity,
        input.reorderLevel,
        actorUserId,
      ]
    );

    insertedId = inserted.rows[0].id;
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      throw new ProductError('A product with this SKU already exists', 409);
    }
    throw err;
  }

  const created = await getProductById(insertedId);

  try {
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
  } catch (auditErr) {
    console.error('Failed to write PRODUCT_CREATED audit log:', auditErr);
  }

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

  const nextName =
    input.name !== undefined && input.name.trim().length > 0
      ? input.name.trim()
      : existing.name;
  const nextSku =
    input.sku !== undefined && input.sku.trim().length > 0
      ? input.sku.trim()
      : existing.sku;

  if (nextSku.toLowerCase() !== existing.sku.toLowerCase()) {
    const skuDuplicate = await query<{ id: string }>(
      `SELECT id FROM products WHERE LOWER(sku) = LOWER($1) AND id <> $2 AND COALESCE(is_deleted, false) = false`,
      [nextSku, id]
    );
    if (skuDuplicate.rows.length > 0) {
      throw new ProductError('A product with this SKU already exists', 409);
    }
  }

  const nextDescription =
    input.description !== undefined ? input.description : existing.description;
  const nextCategoryId = input.categoryId ?? existing.category_id;

  const rawUnitPrice =
    input.unitPrice !== undefined ? input.unitPrice : Number(existing.unit_price);
  if (!Number.isFinite(rawUnitPrice) || rawUnitPrice < 0) {
    throw new ProductError('Invalid unitPrice value', 400);
  }
  const nextUnitPrice = rawUnitPrice;

  const rawStockQuantity =
    input.stockQuantity !== undefined
      ? input.stockQuantity
      : Number(existing.stock_quantity);
  if (!Number.isInteger(rawStockQuantity) || rawStockQuantity < 0) {
    throw new ProductError('Invalid stockQuantity value', 400);
  }
  const nextStockQuantity = rawStockQuantity;

  const rawLowStockThreshold =
    input.reorderLevel !== undefined
      ? input.reorderLevel
      : Number(existing.low_stock_threshold);
  if (!Number.isInteger(rawLowStockThreshold) || rawLowStockThreshold < 0) {
    throw new ProductError('Invalid reorderLevel value', 400);
  }
  const nextLowStockThreshold = rawLowStockThreshold;

  const safeActorId =
    typeof actorUserId === 'string' && actorUserId.trim().length > 0
      ? actorUserId.trim()
      : existing.updated_by ?? existing.created_by ?? null;

  try {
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
         updated_by = COALESCE($8::uuid, updated_by),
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
        safeActorId,
        id,
      ]
    );
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      throw new ProductError('A product with this SKU already exists', 409);
    }
    const pgCode = getPgErrorCode(err);
    if (pgCode === '22P02' || pgCode === '23503') {
      throw new ProductError('Invalid product update reference or value', 400);
    }
    throw err;
  }

  const updated = await getProductById(id);

  try {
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
  } catch (auditErr) {
    console.error('Failed to write PRODUCT_UPDATED audit log:', auditErr);
  }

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

  await query(
    `UPDATE products
     SET is_deleted = true, updated_by = $1, updated_at = NOW()
     WHERE id = $2`,
    [actorUserId, id]
  );

  try {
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
  } catch (auditErr) {
    console.error('Failed to write PRODUCT_DELETED audit log:', auditErr);
  }
}