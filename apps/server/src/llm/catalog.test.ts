import { expect, it } from '@effect/vitest';
import { Effect, Fiber } from 'effect';
import { TestClock } from 'effect/testing';
import { fetchCatalog, makeCatalog } from './catalog.js';
import type { ResolvedProviderKeys } from './providers.js';

const keys: ResolvedProviderKeys = {
  geminiKey: 'gem-test',
  openRouterKey: 'or-test',
  openaiKey: 'oai-test',
  anthropicKey: 'ant-test',
  defaultProvider: 'openai',
  defaultGeminiModel: 'gemini-3-flash-preview',
  defaultOpenRouterModel: 'openrouter/free',
  defaultOpenaiModel: 'gpt-5.2',
  defaultAnthropicModel: 'claude-sonnet-5-5',
  decisionProvider: 'none',
  decisionGeminiModel: 'gemini-decision-2',
  decisionOpenRouterModel: 'typesafe/jev-1.16',
};

const okOpenaiResponse = () =>
  new Response(JSON.stringify({ data: [{ id: 'gpt-5.2' }] }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });

it.effect('retries transient 503 responses up to 2 times and succeeds', () =>
  Effect.gen(function* () {
    let attempts = 0;
    const fetchFn: typeof fetch = async () => {
      attempts++;
      if (attempts < 3) return new Response(null, { status: 503 });
      return okOpenaiResponse();
    };

    const fiber = yield* fetchCatalog('openai', keys, fetchFn).pipe(Effect.forkChild);
    yield* TestClock.adjust('1 second');
    const result = yield* Fiber.join(fiber);

    expect(attempts).toBe(3);
    expect(result.source).toBe('api');
    expect(result.models[0]?.id).toBe('gpt-5.2');
  }),
);

it.effect('fails immediately without retrying on 429 and 401/403', () =>
  Effect.gen(function* () {
    for (const status of [429, 401, 403] as const) {
      let attempts = 0;
      const fetchFn: typeof fetch = async () => {
        attempts++;
        return new Response(null, { status });
      };
      const error = yield* fetchCatalog('openai', keys, fetchFn).pipe(Effect.flip);
      expect(attempts).toBe(1);
      expect(error).toMatchObject({ _tag: 'ProviderFailure', status });
    }
  }),
);

it.effect('times out slow catalog requests after 10 seconds with 504', () =>
  Effect.gen(function* () {
    let aborted = false;
    const fetchFn: typeof fetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          aborted = true;
          reject(new DOMException('Aborted', 'AbortError'));
        });
      });

    const fiber = yield* fetchCatalog('openai', keys, fetchFn).pipe(Effect.forkChild);
    yield* TestClock.adjust('10 seconds');
    const error = yield* Effect.flip(Fiber.join(fiber));
    expect(error).toMatchObject({ _tag: 'ProviderFailure', status: 504 });
    expect(aborted).toBe(true);
  }),
);

it.effect('deduplicates concurrent model-list calls and supports cache invalidation', () =>
  Effect.gen(function* () {
    let fetches = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    const fetchFn: typeof fetch = async () => {
      fetches++;
      if (fetches === 1) await gate;
      return okOpenaiResponse();
    };

    const catalog = yield* makeCatalog(Effect.succeed(keys), fetchFn);
    const f1 = yield* catalog.list('openai').pipe(Effect.forkChild);
    const f2 = yield* catalog.list('openai').pipe(Effect.forkChild);
    yield* Effect.yieldNow;
    release();
    const [r1, r2] = yield* Effect.all([Fiber.join(f1), Fiber.join(f2)]);

    expect(fetches).toBe(1);
    expect(r1.source).toBe('api');
    expect(r2.source).toBe('api');

    const cached = yield* catalog.list('openai');
    expect(fetches).toBe(1);
    expect(cached.cached).toBe(true);

    yield* catalog.invalidate;
    const fresh = yield* catalog.list('openai');
    expect(fetches).toBe(2);
    expect(fresh.cached).toBe(false);
  }),
);
