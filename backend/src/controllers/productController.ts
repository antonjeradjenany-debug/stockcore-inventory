import { Request, Response, NextFunction } from 'express';
import {
  createProductSchema,
  updateProductSchema,
} from '../validators/productValidator';
import {
  ProductError,
  ProductSortField,
  SortOrder,
  StockStatusFilter,
  createProduct,
  deleteProduct,
  getPaginatedProducts,
  getProductById,
  updateProduct,
} from '../services/productService';
import {
  createNotification,
  emitStockLevelNotifications,
} from '../services/notificationService';

// Regex to validate standard UUID v1–v5 identifiers
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const ALLOWED_STOCK_STATUSES: StockStatusFilter[] = [
  'in_stock',
  'low_stock',
  'out_of_stock',
];

const ALLOWED_SORT_FIELDS: ProductSortField[] = [
  'created_at',
  'name',
  'sku',
  'unit_price',
  'stock_quantity',
];

const SORT_FIELD_ALIASES: Record<string, ProductSortField> = {
  created_at: 'created_at',
  createdat: 'created_at',
  name: 'name',
  sku: 'sku',
  unit_price: 'unit_price',
  unitprice: 'unit_price',
  stock_quantity: 'stock_quantity',
  stockquantity: 'stock_quantity',
};

/**
 * Validates and normalizes a product UUID route parameter.
 */
function parseProductId(rawId: string | string[] | undefined): string | null {
  if (typeof rawId !== 'string') {
    return null;
  }

  const trimmed = rawId.trim();

  if (!UUID_REGEX.test(trimmed)) {
    return null;
  }

  return trimmed;
}

/**
 * GET /products
 * Lists products filtered by optional categoryId, search query, stockStatus, lowStock flag,
 * deterministic sorting, and pagination parameters.
 */
export async function listProducts(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const categoryIdRaw = req.query.categoryId;
    const searchRaw = req.query.search;
    const lowStockRaw = req.query.lowStock;
    const stockStatusRaw = req.query.stockStatus;
    const pageRaw = req.query.page;
    const limitRaw = req.query.limit;
    const sortByRaw = req.query.sortBy;
    const orderRaw = req.query.order;

    let categoryId: number | undefined;
    if (typeof categoryIdRaw === 'string' && categoryIdRaw.trim() !== '') {
      const parsedCat = Number(categoryIdRaw);

      if (!Number.isInteger(parsedCat) || parsedCat <= 0) {
        res.status(400).json({ message: 'Invalid categoryId filter' });
        return;
      }

      categoryId = parsedCat;
    }

    const search =
      typeof searchRaw === 'string' && searchRaw.trim() !== ''
        ? searchRaw.trim()
        : undefined;

    let stockStatus: StockStatusFilter | undefined;
    if (typeof stockStatusRaw === 'string' && stockStatusRaw.trim() !== '') {
      const normalizedStatus = stockStatusRaw
        .trim()
        .toLowerCase() as StockStatusFilter;

      if (!ALLOWED_STOCK_STATUSES.includes(normalizedStatus)) {
        res.status(400).json({
          message: `Invalid stockStatus filter. Allowed: ${ALLOWED_STOCK_STATUSES.join(', ')}`,
        });
        return;
      }

      stockStatus = normalizedStatus;
    }

    let page: number | undefined;
    if (typeof pageRaw === 'string' && pageRaw.trim() !== '') {
      const parsedPage = Number(pageRaw);
      if (!Number.isInteger(parsedPage) || parsedPage <= 0) {
        res.status(400).json({ message: 'Invalid page parameter' });
        return;
      }
      page = parsedPage;
    }

    let limit: number | undefined;
    if (typeof limitRaw === 'string' && limitRaw.trim() !== '') {
      const parsedLimit = Number(limitRaw);
      if (!Number.isInteger(parsedLimit) || parsedLimit <= 0 || parsedLimit > 200) {
        res.status(400).json({ message: 'Invalid limit parameter (must be 1–200)' });
        return;
      }
      limit = parsedLimit;
    }

    let sortBy: ProductSortField | undefined;
    if (typeof sortByRaw === 'string' && sortByRaw.trim() !== '') {
      const mapped = SORT_FIELD_ALIASES[sortByRaw.trim().toLowerCase()];
      if (!mapped || !ALLOWED_SORT_FIELDS.includes(mapped)) {
        res.status(400).json({
          message: `Invalid sortBy field. Allowed: ${ALLOWED_SORT_FIELDS.join(', ')}`,
        });
        return;
      }
      sortBy = mapped;
    }

    let order: SortOrder | undefined;
    if (typeof orderRaw === 'string' && orderRaw.trim() !== '') {
      const normalizedOrder = orderRaw.trim().toLowerCase();
      if (normalizedOrder !== 'asc' && normalizedOrder !== 'desc') {
        res.status(400).json({ message: 'Invalid order parameter. Allowed: asc, desc' });
        return;
      }
      order = normalizedOrder;
    }

    const lowStock =
      typeof lowStockRaw === 'string' &&
      lowStockRaw.toLowerCase() === 'true';

    const { products, pagination } = await getPaginatedProducts({
      categoryId,
      search,
      lowStock,
      stockStatus,
      page,
      limit,
      sortBy,
      order,
    });

    res.status(200).json({ products, pagination });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /products/:id
 * Retrieves a single product by its UUID.
 */
export async function getProduct(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const id = parseProductId(req.params.id);
    if (!id) {
      res.status(400).json({ message: 'Invalid product ID' });
      return;
    }

    const product = await getProductById(id);

    res.status(200).json({ product });
  } catch (err) {
    if (err instanceof ProductError) {
      res.status(err.statusCode).json({ message: err.message });
      return;
    }

    next(err);
  }
}

/**
 * POST /products
 * Validates payload, creates a product, and emits creation and stock-level notifications.
 */
export async function create(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const parsed = createProductSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        message: 'Validation failed',
        errors: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const product = await createProduct(parsed.data, req.user!.id);

    const stockQty = Number(product.stock_quantity ?? 0);
    const threshold = Number(product.low_stock_threshold ?? 0);

    await createNotification({
      type: 'PRODUCT_CREATED',
      title: `New Product: ${product.name}`,
      message: `"${product.name}" (${product.sku}) was added with ${stockQty} units.`,
      recipientScope: 'ALL_ACTIVE',
      entityType: 'PRODUCT',
      entityId: product.id,
    });

    await emitStockLevelNotifications({
      productId: product.id,
      productName: product.name,
      sku: product.sku,
      newQuantity: stockQty,
      lowStockThreshold: threshold,
    });

    res.status(201).json({
      message: 'Product created successfully',
      product,
    });
  } catch (err) {
    if (err instanceof ProductError) {
      res.status(err.statusCode).json({ message: err.message });
      return;
    }

    next(err);
  }
}

/**
 * PATCH /products/:id (or PUT /products/:id)
 * Updates product details and emits update and stock-level notifications.
 */
export async function update(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const id = parseProductId(req.params.id);
    if (!id) {
      res.status(400).json({ message: 'Invalid product ID' });
      return;
    }

    const parsed = updateProductSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        message: 'Validation failed',
        errors: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const product = await updateProduct(id, parsed.data, req.user!.id);

    const stockQty = Number(product.stock_quantity ?? 0);
    const threshold = Number(product.low_stock_threshold ?? 0);

    await createNotification({
      type: 'PRODUCT_UPDATED',
      title: `Product Updated: ${product.name}`,
      message: `Details updated for "${product.name}" (${product.sku}).`,
      recipientScope: 'ALL_ACTIVE',
      entityType: 'PRODUCT',
      entityId: product.id,
    });

    await emitStockLevelNotifications({
      productId: product.id,
      productName: product.name,
      sku: product.sku,
      newQuantity: stockQty,
      lowStockThreshold: threshold,
    });

    res.status(200).json({
      message: 'Product updated successfully',
      product,
    });
  } catch (err) {
    if (err instanceof ProductError) {
      res.status(err.statusCode).json({ message: err.message });
      return;
    }

    next(err);
  }
}

/**
 * DELETE /products/:id
 * Soft-deletes or removes a product by its UUID.
 */
export async function remove(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const id = parseProductId(req.params.id);
    if (!id) {
      res.status(400).json({ message: 'Invalid product ID' });
      return;
    }

    await deleteProduct(id, req.user!.id);

    res.status(200).json({ message: 'Product deleted successfully' });
  } catch (err) {
    if (err instanceof ProductError) {
      res.status(err.statusCode).json({ message: err.message });
      return;
    }

    next(err);
  }
}