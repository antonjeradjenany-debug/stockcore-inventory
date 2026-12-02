// src/tests/helpers/globalTeardown.ts
import { closeTestPool } from './dbHelper';

export default async function globalTeardown(): Promise<void> {
  await closeTestPool();
}