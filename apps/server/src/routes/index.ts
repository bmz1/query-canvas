import type { FastifyInstance } from 'fastify';
import type { ConnectionPoolManager } from '@chat-with-db/db-core';
import { registerChatRoutes } from './chat.js';
import { registerConnectionRoutes } from './connections.js';
import { registerConversationRoutes } from './conversations.js';
import { registerHealthRoutes } from './health.js';
import { registerSettingsRoutes } from './settings.js';
import { registerSurfaceRoutes } from './surfaces.js';

export interface RouteContext {
  poolManager: ConnectionPoolManager;
}

export async function registerRoutes(app: FastifyInstance, ctx: RouteContext) {
  await registerHealthRoutes(app);
  await registerSettingsRoutes(app);
  await registerConnectionRoutes(app, ctx.poolManager);
  await registerConversationRoutes(app);
  await registerChatRoutes(app, ctx.poolManager);
  await registerSurfaceRoutes(app, ctx.poolManager);
}
