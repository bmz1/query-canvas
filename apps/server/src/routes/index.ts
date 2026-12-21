import type { AppRuntime } from '../runtime.js';
import type { FastifyInstance } from 'fastify';
import { registerChatRoutes } from './chat.js';
import { registerConnectionRoutes } from './connections.js';
import { registerConversationRoutes } from './conversations.js';
import { registerHealthRoutes } from './health.js';
import { registerMetricRoutes } from './metrics.js';
import { registerRpcRoutes } from './rpc.js';
import { registerSettingsRoutes } from './settings.js';
import { registerSurfaceRoutes } from './surfaces.js';

export interface RouteContext {
  runtime: AppRuntime;
}

export async function registerRoutes(app: FastifyInstance, ctx: RouteContext) {
  await registerHealthRoutes(app, ctx.runtime);
  await registerSettingsRoutes(app, ctx.runtime);
  await registerConnectionRoutes(app, ctx.runtime);
  await registerMetricRoutes(app, ctx.runtime);
  await registerConversationRoutes(app, ctx.runtime);
  await registerChatRoutes(app, ctx.runtime);
  await registerSurfaceRoutes(app, ctx.runtime);
  await registerRpcRoutes(app, ctx.runtime);
}
