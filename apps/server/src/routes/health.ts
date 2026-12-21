import type { FastifyInstance } from 'fastify';
import { Effect } from 'effect';
import { query } from '../db.js';
import type { AppRuntime } from '../runtime.js';
import { runJson } from './run-request.js';

export async function registerHealthRoutes(app: FastifyInstance, runtime: AppRuntime) {
  app.get('/api/health', (_req, reply) =>
    runJson(
      reply,
      runtime,
      query('SELECT 1').pipe(
        Effect.map(() => ({ status: 'ok', timestamp: new Date().toISOString() })),
      ),
    ),
  );
}
