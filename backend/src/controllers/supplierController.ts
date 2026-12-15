import { Request, Response } from 'express';
import { z } from 'zod';
import { query } from '../config/db';

const supplierSchema = z.object({
  name: z.string().trim().min(2, 'Supplier name must be at least 2 characters').max(150),
  contact_number: z.string().trim().min(7, 'Contact number is required').max(30),
  email: z.string().trim().email('Valid email is required').max(150),
  address: z.string().trim().min(4, 'Address must be at least 4 characters').max(500),
  is_active: z.boolean().optional(),
});

const statusSchema = z.object({
  is_active: z.boolean(),
});

export async function index(req: Request, res: Response): Promise<void> {
  try {
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';

    const conditions: string[] = [];
    const params: unknown[] = [];

    if (search) {
      params.push(`%${search}%`);
      conditions.push(
        `(name ILIKE $${params.length} OR email ILIKE $${params.length} OR contact_number ILIKE $${params.length})`
      );
    }

    if (status === 'active') {
      conditions.push(`is_active = TRUE`);
    } else if (status === 'inactive') {
      conditions.push(`is_active = FALSE`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const result = await query(
      `SELECT id, name, contact_number, email, address, is_active, created_at, updated_at
       FROM suppliers
       ${whereClause}
       ORDER BY created_at DESC`,
      params
    );

    res.json({ suppliers: result.rows });
  } catch (err) {
    console.error('Error fetching suppliers:', err);
    res.status(500).json({ message: 'Failed to load suppliers.' });
  }
}

export async function show(req: Request, res: Response): Promise<void> {
  try {
    const { id } = req.params;
    const result = await query(
      `SELECT id, name, contact_number, email, address, is_active, created_at, updated_at
       FROM suppliers
       WHERE id = $1`,
      [id]
    );

    if (result.rowCount === 0) {
      res.status(404).json({ message: 'Supplier not found.' });
      return;
    }

    res.json({ supplier: result.rows[0] });
  } catch (err) {
    console.error('Error fetching supplier:', err);
    res.status(500).json({ message: 'Failed to load supplier details.' });
  }
}

export async function create(req: Request, res: Response): Promise<void> {
  try {
    const parsed = supplierSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        message: parsed.error.issues[0]?.message || 'Invalid supplier details.',
      });
      return;
    }

    const { name, contact_number, email, address, is_active = true } = parsed.data;
    const result = await query(
      `INSERT INTO suppliers (name, contact_number, email, address, is_active)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, name, contact_number, email, address, is_active, created_at, updated_at`,
      [name, contact_number, email, address, is_active]
    );

    res.status(201).json({
      message: 'Supplier created successfully.',
      supplier: result.rows[0],
    });
  } catch (err) {
    console.error('Error creating supplier:', err);
    res.status(500).json({ message: 'Failed to create supplier.' });
  }
}

export async function update(req: Request, res: Response): Promise<void> {
  try {
    const { id } = req.params;
    const parsed = supplierSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        message: parsed.error.issues[0]?.message || 'Invalid supplier details.',
      });
      return;
    }

    const { name, contact_number, email, address, is_active } = parsed.data;
    const result = await query(
      `UPDATE suppliers
       SET name = $1,
           contact_number = $2,
           email = $3,
           address = $4,
           is_active = COALESCE($5, is_active),
           updated_at = NOW()
       WHERE id = $6
       RETURNING id, name, contact_number, email, address, is_active, created_at, updated_at`,
      [name, contact_number, email, address, is_active ?? null, id]
    );

    if (result.rowCount === 0) {
      res.status(404).json({ message: 'Supplier not found.' });
      return;
    }

    res.json({
      message: 'Supplier updated successfully.',
      supplier: result.rows[0],
    });
  } catch (err) {
    console.error('Error updating supplier:', err);
    res.status(500).json({ message: 'Failed to update supplier.' });
  }
}

export async function toggleActive(req: Request, res: Response): Promise<void> {
  try {
    const { id } = req.params;
    const parsed = statusSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: 'is_active boolean is required.' });
      return;
    }

    const result = await query(
      `UPDATE suppliers
       SET is_active = $1, updated_at = NOW()
       WHERE id = $2
       RETURNING id, name, contact_number, email, address, is_active, created_at, updated_at`,
      [parsed.data.is_active, id]
    );

    if (result.rowCount === 0) {
      res.status(404).json({ message: 'Supplier not found.' });
      return;
    }

    res.json({
      message: `Supplier ${parsed.data.is_active ? 'activated' : 'deactivated'} successfully.`,
      supplier: result.rows[0],
    });
  } catch (err) {
    console.error('Error updating supplier status:', err);
    res.status(500).json({ message: 'Failed to update supplier status.' });
  }
}