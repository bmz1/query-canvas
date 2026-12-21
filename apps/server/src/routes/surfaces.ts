import type { FastifyInstance } from 'fastify';
import type { AppRuntime } from '../runtime.js';
import { refreshAnalysis } from '../workflows/refresh.js';
import { runJson } from './run-request.js';
import { Effect } from 'effect';
import { listArtifacts, pinSurface } from '../repositories/surfaces.js';
import { z } from 'zod';
import { getSetting, setSetting } from '../db.js';
import { PinSurfaceSchema, SurfaceIdParamSchema } from '../schemas.js';

const GalleryLayoutSchema = z.object({
  viewMode: z.enum(['grid', 'canvas']).default('grid'),
  order: z.array(z.string()).default([]),
  spans: z.record(z.string(), z.union([z.literal(1), z.literal(2)])).default({}),
  dateRange: z.enum(['all', '30d', '90d', '12m', 'ytd']).default('all'),
});

const DEFAULT_GALLERY_LAYOUT = {
  viewMode: 'grid' as const,
  order: [] as string[],
  spans: {} as Record<string, 1 | 2>,
  dateRange: 'all' as const,
};

export async function registerSurfaceRoutes(app: FastifyInstance, runtime: AppRuntime) {
  app.get('/api/artifacts', (_req, reply) => runJson(reply, runtime, listArtifacts()));
  app.get('/api/gallery/layout', (_req, reply) =>
    runJson(
      reply,
      runtime,
      getSetting<Partial<typeof DEFAULT_GALLERY_LAYOUT>>('gallery_layout').pipe(
        Effect.map((saved) => ({ layout: { ...DEFAULT_GALLERY_LAYOUT, ...saved } })),
      ),
    ),
  );
  app.put('/api/gallery/layout', (req, reply) => {
    const layout = GalleryLayoutSchema.parse(req.body);
    return runJson(
      reply,
      runtime,
      setSetting('gallery_layout', layout).pipe(Effect.as({ ok: true, layout })),
    );
  });
  app.patch('/api/surfaces/:surfaceId/pin', (req, reply) => {
    const { surfaceId } = SurfaceIdParamSchema.parse(req.params);
    return runJson(
      reply,
      runtime,
      pinSurface(surfaceId, PinSurfaceSchema.parse(req.body).isPinned),
    );
  });
  app.post('/api/surfaces/:surfaceId/refresh', (req, reply) =>
    runJson(reply, runtime, refreshAnalysis(SurfaceIdParamSchema.parse(req.params).surfaceId)),
  );
}
