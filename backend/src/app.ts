import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { env } from './config/env';
import { testDatabaseConnection } from './config/db';
import { attachRequestId } from './middleware/requestContext';
import { requestLogger } from './middleware/requestLogger';
import { logJson } from './utils/logger';
import authRoutes from './routes/authRoutes';
import categoryRoutes from './routes/categoryRoutes';
import productRoutes from './routes/productRoutes';
import stockAdjustmentRoutes from './routes/stockAdjustmentRoutes';
import auditLogRoutes from './routes/auditLogRoutes';
import reportRoutes from './routes/reportRoutes';
import inventoryRoutes from './routes/inventoryRoutes';
import governanceRoutes from './routes/governanceRoutes';
import notificationRoutes from './routes/notificationRoutes';
import profileRoutes from './routes/profileRoutes';

const app = express();

// Attach X-Request-ID early so every response (including 404/500) includes it
app.use(attachRequestId);

// Apply security headers, credentialed CORS policy, body parsing, and cookie middleware
app.use(helmet());
app.use(
  cors({
    origin: env.corsOrigin,
    credentials: true,
  })
);
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());
app.use(requestLogger);

app.get('/api/health', async (_req: Request, res: Response) => {
  try {
    await testDatabaseConnection();
    res.status(200).json({
      status: 'ok',
      database: 'connected',
      timestamp: new Date().toISOString(),
    });
  } catch {
    res.status(503).json({
      status: 'error',
      database: 'unavailable',
    });
  }
});

// Mount domain route modules under /api
app.use('/api/auth', authRoutes);
app.use('/api/categories', categoryRoutes);
app.use('/api/products', productRoutes);
app.use('/api/stock-adjustments', stockAdjustmentRoutes);
app.use('/api/audit-logs', auditLogRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/inventory', inventoryRoutes);
app.use('/api/governance', governanceRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/profile', profileRoutes);

// Catch-all 404 handler for unmatched routes
app.use((_req: Request, res: Response) => {
  res.status(404).json({ message: 'Route not found' });
});

// Centralized error fallback for unhandled exceptions
app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
  logJson('error', 'unhandled_error', {
    requestId: req.requestId,
    message: err instanceof Error ? err.message : 'Unknown error',
    stack: err instanceof Error ? err.stack : undefined,
  });
  res.status(500).json({ message: 'Internal server error' });
});

export default app;