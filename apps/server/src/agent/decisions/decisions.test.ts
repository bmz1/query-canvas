import { expect, it } from '@effect/vitest';
import { Effect, Fiber } from 'effect';
import { TestClock } from 'effect/testing';
import { evaluateDecision } from './index.js';
import { checkDecisionResponse } from './types.js';

it.effect('bounds gateway retries and respects rate limits and provider delays', () =>
  Effect.gen(function* () {
    for (const [status, headers, expected] of [
      [503, {}, 2],
      [503, { 'retry-after': '30' }, 1],
      [429, {}, 1],
      [401, {}, 1],
    ] as const) {
      let attempts = 0;
      const fiber = yield* evaluateDecision(async () => {
        attempts++;
        checkDecisionResponse(new Response(null, { status, headers }));
        return null;
      }).pipe(Effect.forkChild);
      yield* TestClock.adjust(500);
      expect(yield* Fiber.join(fiber)).toBeNull();
      expect(attempts).toBe(expected);
    }
  }),
);
it.effect('aborts a slow decision provider and falls back within its deadline', () =>
  Effect.gen(function* () {
    let stopped = false;
    const fiber = yield* evaluateDecision(
      (signal) =>
        new Promise(() => {
          signal.addEventListener('abort', () => {
            stopped = true;
          });
        }),
    ).pipe(Effect.forkChild);
    yield* TestClock.adjust(3501);
    expect(yield* Fiber.join(fiber)).toBeNull();
    expect(stopped).toBe(true);
  }),
);
