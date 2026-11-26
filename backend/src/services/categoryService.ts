import { query } from '../config/db';
import { recordAuditLog } from '../utils/audit';

// Represents a persisted product category row
export interface CategoryRecord {
  id: number;
  name: string;
  description: string | null;
  created_at: string;
  updated_at: string;
}

// Domain error carrying an HTTP status code for category service failures
export class CategoryError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}

/**
 * Retrieves all categories ordered alphabetically by name.
 */
export async function getAllCategories(): Promise<CategoryRecord[]> {
  const result = await query<CategoryRecord>(
    `SELECT id, name, description, created_at, updated_at
     FROM categories
     ORDER BY name ASC`
  );
  return result.rows;
}

/**
 * Fetches a single category by ID or throws a 404 CategoryError if not found.
 */
export async function getCategoryById(id: number): Promise<CategoryRecord> {
  const result = await query<CategoryRecord>(
    `SELECT id, name, description, created_at, updated_at
     FROM categories
     WHERE id = $1`,
    [id]
  );

  if (!result.rows[0]) {
    throw new CategoryError('Category not found', 404);
  }

  return result.rows[0];
}

/**
 * Creates a new category after verifying case-insensitive name uniqueness,
 * and records a category creation audit entry.
 */
export async function createCategory(
  input: { name: string; description?: string | null },
  actorUserId: string
): Promise<CategoryRecord> {
  // Reject duplicate category names regardless of casing
  const existing = await query<{ id: number }>(
    `SELECT id FROM categories WHERE LOWER(name) = LOWER($1)`,
    [input.name]
  );

  if (existing.rows.length > 0) {
    throw new CategoryError('A category with this name already exists', 409);
  }

  // Insert the new category record
  const result = await query<CategoryRecord>(
    `INSERT INTO categories (name, description)
     VALUES ($1, $2)
     RETURNING id, name, description, created_at, updated_at`,
    [input.name, input.description ?? null]
  );

  const created = result.rows[0];

  await recordAuditLog({
    actorUserId,
    action: 'CATEGORY_CREATED',
    entityType: 'CATEGORY',
    entityId: String(created.id),
    summary: `Created category "${created.name}"`,
    metadata: { name: created.name, description: created.description },
  });

  return created;
}

/**
 * Updates an existing category's name or description, enforces uniqueness when renaming,
 * and logs a before/after audit entry.
 */
export async function updateCategory(
  id: number,
  input: { name?: string; description?: string | null },
  actorUserId: string
): Promise<CategoryRecord> {
  // Confirm the target category exists before applying updates
  const existingRes = await query<CategoryRecord>(
    `SELECT id, name, description, created_at, updated_at
     FROM categories
     WHERE id = $1`,
    [id]
  );

  const existing = existingRes.rows[0];
  if (!existing) {
    throw new CategoryError('Category not found', 404);
  }

  // Check for name collisions against other categories when changing name
  if (input.name && input.name.toLowerCase() !== existing.name.toLowerCase()) {
    const duplicate = await query<{ id: number }>(
      `SELECT id FROM categories WHERE LOWER(name) = LOWER($1) AND id <> $2`,
      [input.name, id]
    );
    if (duplicate.rows.length > 0) {
      throw new CategoryError('A category with this name already exists', 409);
    }
  }

  const nextName = input.name ?? existing.name;
  const nextDescription =
    input.description !== undefined ? input.description : existing.description;

  // Persist updated fields and refresh timestamp
  const updatedRes = await query<CategoryRecord>(
    `UPDATE categories
     SET name = $1, description = $2, updated_at = NOW()
     WHERE id = $3
     RETURNING id, name, description, created_at, updated_at`,
    [nextName, nextDescription, id]
  );

  const updated = updatedRes.rows[0];

  await recordAuditLog({
    actorUserId,
    action: 'CATEGORY_UPDATED',
    entityType: 'CATEGORY',
    entityId: String(updated.id),
    summary: `Updated category "${existing.name}" -> "${updated.name}"`,
    metadata: {
      before: { name: existing.name, description: existing.description },
      after: { name: updated.name, description: updated.description },
    },
  });

  return updated;
}

/**
 * Deletes a category when no products reference it and records a deletion audit log.
 */
export async function deleteCategory(
  id: number,
  actorUserId: string
): Promise<void> {
  // Verify the category exists before checking product dependencies
  const existingRes = await query<CategoryRecord>(
    `SELECT id, name, description, created_at, updated_at
     FROM categories
     WHERE id = $1`,
    [id]
  );

  const existing = existingRes.rows[0];
  if (!existing) {
    throw new CategoryError('Category not found', 404);
  }

  // Prevent deletion while products remain assigned to this category
  const linkedProducts = await query<{ count: string }>(
    `SELECT COUNT(*) AS count FROM products WHERE category_id = $1`,
    [id]
  );

  if (Number(linkedProducts.rows[0].count) > 0) {
    throw new CategoryError(
      'Cannot delete category because products are still assigned to it',
      409
    );
  }

  await query(`DELETE FROM categories WHERE id = $1`, [id]);

  await recordAuditLog({
    actorUserId,
    action: 'CATEGORY_DELETED',
    entityType: 'CATEGORY',
    entityId: String(existing.id),
    summary: `Deleted category "${existing.name}"`,
    metadata: { name: existing.name },
  });
}