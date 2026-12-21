import { Layer, ManagedRuntime } from 'effect';
import { AppConfig, env, validatedConfig } from './env.js';
import { metadataLive } from './infrastructure/metadata-db.js';
import { poolsLive } from './infrastructure/pools.js';
import { providersLive } from './llm/providers.js';
import { chatLive } from './workflows/chat.js';
import { queryLayer } from './workflows/query.js';
import { analysisStoreLive } from './repositories/surfaces.js';

export function makeRuntime(config = env) {
  const infrastructure = Layer.merge(metadataLive, poolsLive).pipe(
    Layer.provideMerge(Layer.succeed(AppConfig, validatedConfig(config))),
  );
  const services = Layer.mergeAll(queryLayer, analysisStoreLive, providersLive).pipe(
    Layer.provideMerge(infrastructure),
  );
  return ManagedRuntime.make(chatLive.pipe(Layer.provideMerge(services)));
}
export type AppRuntime = ReturnType<typeof makeRuntime>;
