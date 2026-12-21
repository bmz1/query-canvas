import Fastify from 'fastify';
import cors from '@fastify/cors';
import { ConnectionPoolManager } from '@chat-with-db/db-core';
import { appDb, runMigrations } from './db.js';
import { env } from './env.js';
import { registerErrorHandler } from './error-handler.js';
import { registerRoutes } from './routes/index.js';

async function main() {
  await runMigrations();

  const poolManager = new ConnectionPoolManager();
  const app = Fastify({ logger: { level: 'info' } });

  await app.register(cors, {
    origin: [env.corsOrigin, 'http://127.0.0.1:5180', 'http://localhost:5173'],
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  });

  registerErrorHandler(app);
  await registerRoutes(app, { poolManager });

  const close = async () => {
    await app.close();
    await poolManager.closeAll();
    await appDb.end();
    process.exit(0);
  };
  process.on('SIGINT', close);
  process.on('SIGTERM', close);

  await app.listen({ port: env.serverPort, host: env.serverHost });
}

main().catch((err) => {
  console.error('[server] fatal startup error:', err);
  process.exit(1);
});
