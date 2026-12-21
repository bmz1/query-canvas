import { Context, Effect, Layer } from 'effect';
import { ConnectionPoolManager } from '@chat-with-db/db-core';

export class ConnectionPools extends Context.Service<ConnectionPools, ConnectionPoolManager>()(
  'ConnectionPools',
) {}

export const poolsLive = Layer.effect(
  ConnectionPools,
  Effect.acquireRelease(
    Effect.sync(() => new ConnectionPoolManager()),
    (pools) => Effect.promise(() => pools.closeAll()),
  ),
);
