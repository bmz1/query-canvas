import { Data, Effect } from 'effect';
export class StorageFailure extends Data.TaggedError('StorageFailure')<{ cause: unknown }> {}

export const metadata = <T>(read: () => Promise<T>) =>
  Effect.tryPromise({ try: read, catch: (cause) => new StorageFailure({ cause }) });
