import { lazy, Suspense, type ComponentProps } from 'react';
import { A2uiSurfaceSkeleton } from './SurfaceToolbar';

const Renderer = lazy(() =>
  import('./A2uiSurfaceRenderer').then((module) => ({ default: module.A2uiSurfaceView })),
);

// Keep chart code out of text-only conversations and the schema and SQL drawers.
export function A2uiSurfaceView(
  props: ComponentProps<typeof import('./A2uiSurfaceRenderer').A2uiSurfaceView>,
) {
  return (
    <Suspense fallback={<A2uiSurfaceSkeleton />}>
      <Renderer {...props} />
    </Suspense>
  );
}
