import type { FastifyInstance } from 'fastify';
import { appDb } from '../db.js';

export async function registerHealthRoutes(app: FastifyInstance) {
  app.get('/api/health', async () => {
    await appDb.query('SELECT 1');
    return { status: 'ok', timestamp: new Date().toISOString() };
  });
}
