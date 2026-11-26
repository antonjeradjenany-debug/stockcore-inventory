import { Request, Response, NextFunction } from 'express';
import {
  createCategorySchema,
  updateCategorySchema,
} from '../validators/categoryValidator';
import {
  CategoryError,
  createCategory,
  deleteCategory,
  getAllCategories,
  getCategoryById,
  updateCategory,
} from '../services/categoryService';

/**
 * Parses and validates a route ID parameter as a positive integer.
 */
function parseCategoryId(rawId: string | string[] | undefined): number | null {
  if (typeof rawId !== 'string') {
    return null;
  }

  const id = Number(rawId);

  if (!Number.isInteger(id) || id <= 0) {
    return null;
  }

  return id;
}

/**
 * GET /categories
 * Returns all categories.
 */
export async function listCategories(
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    // Fetch all categories from the service layer
    const categories = await getAllCategories();

    res.status(200).json({ categories });
  } catch (err) {
    // Forward unexpected errors to the Express error middleware
    next(err);
  }
}

/**
 * GET /categories/:id
 * Returns a single category by its numeric ID.
 */
export async function getCategory(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    // Validate the incoming route parameter
    const id = parseCategoryId(req.params.id);
    if (!id) {
      res.status(400).json({ message: 'Invalid category ID' });
      return;
    }

    const category = await getCategoryById(id);

    res.status(200).json({ category });
  } catch (err) {
    // Return domain-specific CategoryError responses directly
    if (err instanceof CategoryError) {
      res.status(err.statusCode).json({ message: err.message });
      return;
    }

    next(err);
  }
}

/**
 * POST /categories
 * Validates the request body and creates a new category.
 */
export async function create(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    // Validate request payload against the create schema
    const parsed = createCategorySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        message: 'Validation failed',
        errors: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    // Create the category attributed to the authenticated user
    const category = await createCategory(parsed.data, req.user!.id);

    res.status(201).json({
      message: 'Category created successfully',
      category,
    });
  } catch (err) {
    if (err instanceof CategoryError) {
      res.status(err.statusCode).json({ message: err.message });
      return;
    }

    next(err);
  }
}

/**
 * PATCH /categories/:id (or PUT /categories/:id)
 * Validates the ID and request body, then updates an existing category.
 */
export async function update(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    // Validate the category ID parameter
    const id = parseCategoryId(req.params.id);
    if (!id) {
      res.status(400).json({ message: 'Invalid category ID' });
      return;
    }

    // Validate update fields
    const parsed = updateCategorySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        message: 'Validation failed',
        errors: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const category = await updateCategory(id, parsed.data, req.user!.id);

    res.status(200).json({
      message: 'Category updated successfully',
      category,
    });
  } catch (err) {
    if (err instanceof CategoryError) {
      res.status(err.statusCode).json({ message: err.message });
      return;
    }

    next(err);
  }
}

/**
 * DELETE /categories/:id
 * Validates the category ID and deletes the matching category.
 */
export async function remove(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    // Validate the category ID parameter
    const id = parseCategoryId(req.params.id);
    if (!id) {
      res.status(400).json({ message: 'Invalid category ID' });
      return;
    }

    await deleteCategory(id, req.user!.id);

    res.status(200).json({ message: 'Category deleted successfully' });
  } catch (err) {
    if (err instanceof CategoryError) {
      res.status(err.statusCode).json({ message: err.message });
      return;
    }

    next(err);
  }
}