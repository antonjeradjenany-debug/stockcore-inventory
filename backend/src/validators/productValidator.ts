import { z } from 'zod';

// Payload validation schema for creating a new product, normalizing SKU casing and coercing numeric inputs
export const createProductSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Product name must be at least 2 characters')
    .max(150, 'Product name must be at most 150 characters'),
  sku: z
    .string()
    .trim()
    .min(2, 'SKU must be at least 2 characters')
    .max(60, 'SKU must be at most 60 characters')
    .transform((val) => val.toUpperCase()),
  description: z.string().trim().max(1000).optional().nullable(),
  categoryId: z.coerce
    .number()
    .int('Category ID must be an integer')
    .positive('Category ID must be a positive number'),
  unitPrice: z.coerce
    .number()
    .nonnegative('Unit price cannot be negative'),
  stockQuantity: z.coerce
    .number()
    .int('Stock quantity must be an integer')
    .nonnegative('Stock quantity cannot be negative')
    .default(0),
  reorderLevel: z.coerce
    .number()
    .int('Reorder level must be an integer')
    .nonnegative('Reorder level cannot be negative')
    .default(10),
});

// Partial update validation schema requiring at least one provided field
export const updateProductSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, 'Product name must be at least 2 characters')
      .max(150, 'Product name must be at most 150 characters')
      .optional(),
    sku: z
      .string()
      .trim()
      .min(2, 'SKU must be at least 2 characters')
      .max(60, 'SKU must be at most 60 characters')
      .transform((val) => val.toUpperCase())
      .optional(),
    description: z.string().trim().max(1000).optional().nullable(),
    categoryId: z.coerce
      .number()
      .int('Category ID must be an integer')
      .positive('Category ID must be a positive number')
      .optional(),
    unitPrice: z.coerce
      .number()
      .nonnegative('Unit price cannot be negative')
      .optional(),
    stockQuantity: z.coerce
      .number()
      .int('Stock quantity must be an integer')
      .nonnegative('Stock quantity cannot be negative')
      .optional(),
    reorderLevel: z.coerce
      .number()
      .int('Reorder level must be an integer')
      .nonnegative('Reorder level cannot be negative')
      .optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided to update',
  });