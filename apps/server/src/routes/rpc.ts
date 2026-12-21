import type { FastifyInstance } from 'fastify';
import { A2uiRpcRequestSchema } from '@chat-with-db/a2ui-catalog';
import { SurfaceIdParamSchema } from '../schemas.js';
import type { AppRuntime } from '../runtime.js';
import { executeRpc } from '../workflows/surface-rpc.js';
import { runJson } from './run-request.js';

export function registerRpcRoutes(app: FastifyInstance, runtime: AppRuntime) {
  app.post('/api/surfaces/:surfaceId/rpc', (req, reply) => {
    const { surfaceId } = SurfaceIdParamSchema.parse(req.params);
    return runJson(reply, runtime, executeRpc(surfaceId, A2uiRpcRequestSchema.parse(req.body)));
  });
}
