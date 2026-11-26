import { Request, Response, NextFunction } from 'express';
import { getDashboardSummary } from '../services/reportService';

export async function summary(
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const data = await getDashboardSummary();
    res.status(200).json(data);
  } catch (err) {
    next(err);
  }
}