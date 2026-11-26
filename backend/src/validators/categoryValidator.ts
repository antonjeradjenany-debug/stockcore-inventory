import { z } from 'zod';

// Payload validation schema for creating a new product category
export const createCategorySchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Category name must be at least 2 characters')
    .max(100, 'Category name must be at most 100 characters'),
  description: z.string().trim().max(500).optional().nullable(),
});

// Partial update validation schema requiring at least one mutable field
export const updateCategorySchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, 'Category name must be at least 2 characters')
      .max(100, 'Category name must be at most 100 characters')
      .optional(),
    description: z.string().trim().max(500).optional().nullable(),
  })
  .refine((data) => data.name !== undefined || data.description !== undefined, {
    message: 'At least one field (name or description) must be provided',
  });