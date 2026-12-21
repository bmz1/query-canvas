import Fastify from 'fastify';
import cors from '@fastify/cors';
import { makeRuntime } from './runtime.js';
import { runMigrations } from './db.js';
import { AppConfig } from './env.js';
import { registerErrorHandler } from './error-handler.js';
import { registerRoutes } from './routes/index.js';

async function main() {
  const runtime = makeRuntime();
  const app = Fastify({ logger: { level: 'info' } });
  try {
    const config = await runtime.runPromise(AppConfig);
    await runtime.runPromise(runMigrations());
    await app.register(cors, {
      origin: [config.corsOrigin, 'http://127.0.0.1:5180', 'http://localhost:5173'],
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    });
    registerErrorHandler(app);
    await registerRoutes(app, { runtime });
    app.addHook('onClose', async () => runtime.dispose());
    await app.listen({ port: config.serverPort, host: config.serverHost });
  } catch (error) {
    await runtime.dispose();
    throw error;
  }
  const close = () => {
    process.off('SIGINT', close);
    process.off('SIGTERM', close);
    void app.close().catch((error) => {
      app.log.error(error, 'Shutdown failed');
      process.exitCode = 1;
    });
  };
  process.once('SIGINT', close);
  process.once('SIGTERM', close);
}

main().catch((err) => {
  console.error('[server] fatal startup error:', err);
  process.exitCode = 1;
});
