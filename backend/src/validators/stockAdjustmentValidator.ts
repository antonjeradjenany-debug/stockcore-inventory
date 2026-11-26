import { z } from 'zod';

// Allowed inventory adjustment reason codes across stock movement operations
export const ADJUSTMENT_TYPES = [
  'INITIAL_STOCK',
  'RESTOCK',
  'SALE_DEDUCTION',
  'DAMAGE_LOSS',
  'MANUAL_CORRECTION',
] as const;

// Union type of valid stock adjustment categories
export type AdjustmentType = (typeof ADJUSTMENT_TYPES)[number];

// UUID v1-v5 pattern used to validate product identifiers in adjustment payloads
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Request body validation schema for creating a stock adjustment entry
export const createStockAdjustmentSchema = z.object({
  productId: z
    .string({ message: 'productId is required' })
    .trim()
    .regex(UUID_REGEX, 'productId must be a valid UUID'),
  adjustmentType: z.enum(ADJUSTMENT_TYPES, {
    message: `adjustmentType must be one of: ${ADJUSTMENT_TYPES.join(', ')}`,
  }),
  quantity: z
    .number({ message: 'quantity must be a number' })
    .int('quantity must be an integer')
    .refine((val) => val !== 0, {
      message: 'quantity cannot be 0',
    }),
  reason: z
    .string({ message: 'reason is required' })
    .trim()
    .min(3, 'reason must be at least 3 characters')
    .max(255, 'reason must be at most 255 characters'),
});

// Strongly typed input inferred from the stock adjustment creation schema
export type CreateStockAdjustmentInput = z.infer<
  typeof createStockAdjustmentSchema
>;