import { z } from 'zod';

export const PO_STATUSES = [
  'DRAFT',
  'SUBMITTED',
  'PARTIALLY_RECEIVED',
  'RECEIVED',
  'CANCELLED',
] as const;

export type PurchaseOrderStatus = (typeof PO_STATUSES)[number];

export const createPurchaseOrderSchema = z.object({
  supplierId: z.string().uuid('Valid supplierId is required'),
  expectedDeliveryDate: z
    .string()
    .refine((val) => !Number.isNaN(Date.parse(val)), {
      message: 'Valid expectedDeliveryDate is required',
    })
    .optional()
    .nullable(),
  notes: z.string().trim().max(500).optional().nullable(),
  items: z
    .array(
      z.object({
        productId: z.string().uuid('Valid productId is required'),
        orderedQuantity: z
          .number()
          .int('Ordered quantity must be a whole number')
          .positive('Ordered quantity must be greater than 0'),
        unitPrice: z
          .number()
          .nonnegative('Unit price cannot be negative'),
      })
    )
    .min(1, 'At least one item is required in a purchase order'),
});

export const updatePurchaseOrderStatusSchema = z.object({
  status: z.enum(PO_STATUSES),
});

export const receivePurchaseOrderSchema = z.object({
  notes: z.string().trim().max(500).optional().nullable(),
  items: z
    .array(
      z.object({
        productId: z.string().uuid('Valid productId is required'),
        receiveQuantity: z
          .number()
          .int('Receive quantity must be a whole number')
          .nonnegative('Receive quantity cannot be negative'),
      })
    )
    .min(1, 'At least one item must be provided for receiving'),
});

export type CreatePurchaseOrderInput = z.infer<typeof createPurchaseOrderSchema>;
export type ReceivePurchaseOrderInput = z.infer<typeof receivePurchaseOrderSchema>;