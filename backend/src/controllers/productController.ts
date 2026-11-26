import { Request, Response, NextFunction } from 'express';
import {
  createProductSchema,
  updateProductSchema,
} from '../validators/productValidator';
import {
  ProductError,
  createProduct,
  deleteProduct,
  getAllProducts,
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
 * Lists products filtered by optional categoryId, search query, and lowStock flag.
 */
export async function listProducts(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    // Read raw query parameters for filtering
    const categoryIdRaw = req.query.categoryId;
    const searchRaw = req.query.search;
    const lowStockRaw = req.query.lowStock;

    // Validate categoryId as a positive integer if provided
    let categoryId: number | undefined;
    if (typeof categoryIdRaw === 'string' && categoryIdRaw.trim() !== '') {
      const parsedCat = Number(categoryIdRaw);

      if (!Number.isInteger(parsedCat) || parsedCat <= 0) {
        res.status(400).json({ message: 'Invalid categoryId filter' });
        return;
      }

      categoryId = parsedCat;
    }

    // Extract optional trimmed search keyword
    const search =
      typeof searchRaw === 'string' && searchRaw.trim() !== ''
        ? searchRaw.trim()
        : undefined;

    // Parse boolean lowStock filter flag
    const lowStock =
      typeof lowStockRaw === 'string' &&
      lowStockRaw.toLowerCase() === 'true';

    const products = await getAllProducts({ categoryId, search, lowStock });

    res.status(200).json({ products });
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
    // Validate product ID format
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
    // Validate incoming product creation data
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

    // Emit general creation notification and stock-threshold alerts if applicable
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
    // Validate product ID format
    const id = parseProductId(req.params.id);
    if (!id) {
      res.status(400).json({ message: 'Invalid product ID' });
      return;
    }

    // Validate incoming update fields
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

    // Notify active users of product updates and check updated stock thresholds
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
    // Validate product ID format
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