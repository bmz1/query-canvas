import { Data } from 'effect';

export class HttpFailure extends Data.TaggedError('HttpFailure')<{
  status: number;
  body: Record<string, unknown>;
}> {}
export class NotFound extends Data.TaggedError('NotFound')<{ message: string }> {}
export class ConnectionNotFound extends Data.TaggedError('ConnectionNotFound')<{ id: string }> {}
export class ConversationNotFound extends Data.TaggedError('ConversationNotFound')<{
  id: string;
}> {}
export class SurfaceNotFound extends Data.TaggedError('SurfaceNotFound')<{ id: string }> {}
export class ProviderRateLimited extends Data.TaggedError('ProviderRateLimited')<{
  provider: string;
  message: string;
  retryAfterMs?: number;
}> {}
export class ProviderUnavailable extends Data.TaggedError('ProviderUnavailable')<{
  provider: string;
  message: string;
}> {}
