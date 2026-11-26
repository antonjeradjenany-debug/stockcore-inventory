import app from '../src/app';
import { env } from './config/env';
import { testDatabaseConnection } from './config/db';

async function startServer() {
  try {
    await testDatabaseConnection();
    app.listen(env.port, () => {
      console.log(`Server running on http://localhost:${env.port}`);
    });
  } catch (error) {
    console.error('Failed to start server due to database error:', error);
    process.exit(1);
  }
}

startServer();