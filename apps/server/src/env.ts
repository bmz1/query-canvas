import crypto from 'node:crypto';
import path from 'node:path';
import { Context } from 'effect';
import { z } from 'zod';
import dotenv from 'dotenv';

dotenv.config({ path: path.resolve(import.meta.dirname, '../../../.env') });

let ephemeralKey: string | null = null;

function resolveEncryptionKey(): Buffer {
  const configured = process.env.APP_ENCRYPTION_KEY?.trim();
  if (configured && /^[a-fA-F0-9]{64}$/.test(configured)) {
    return Buffer.from(configured, 'hex');
  }
  if (!ephemeralKey) {
    console.warn(
      '[env] APP_ENCRYPTION_KEY missing or invalid (expected 64 hex chars). Using ephemeral key for this process.',
    );
    ephemeralKey = crypto.randomBytes(32).toString('hex');
  }
  return Buffer.from(ephemeralKey, 'hex');
}

export const env = {
  appDatabaseUrl:
    process.env.APP_DATABASE_URL || 'postgres://chatdb:chatdb_local_dev@localhost:5452/chatdb_meta',
  samplePgPort: Number(process.env.SAMPLE_PG_PORT || '5453'),
  sampleRoPassword: process.env.SAMPLE_RO_PASSWORD || 'sample_ro_local_dev',
  serverPort: Number(process.env.SERVER_PORT || '4100'),
  serverHost: process.env.SERVER_HOST || '127.0.0.1',
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:5180',
  encryptionKey: resolveEncryptionKey(),
  geminiApiKey: process.env.GEMINI_API_KEY?.trim() || '',
  openRouterApiKey: process.env.OPENROUTER_API_KEY?.trim() || '',
  openaiApiKey: process.env.OPENAI_API_KEY?.trim() || '',
  anthropicApiKey: process.env.ANTHROPIC_API_KEY?.trim() || '',
  defaultProvider: (['gemini', 'openrouter', 'openai', 'anthropic'].includes(
    process.env.DEFAULT_PROVIDER || '',
  )
    ? process.env.DEFAULT_PROVIDER
    : 'openrouter') as 'gemini' | 'openrouter' | 'openai' | 'anthropic',
  defaultGeminiModel: process.env.DEFAULT_GEMINI_MODEL || 'gemini-3-flash-preview',
  defaultOpenRouterModel:
    process.env.DEFAULT_OPENROUTER_MODEL || 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
  defaultOpenaiModel: process.env.DEFAULT_OPENAI_MODEL || 'gpt-5.2',
  defaultAnthropicModel: process.env.DEFAULT_ANTHROPIC_MODEL || 'claude-sonnet-5-5',
  decisionProvider: (['auto', 'gemini', 'openrouter', 'none'].includes(
    process.env.DECISION_PROVIDER || '',
  )
    ? process.env.DECISION_PROVIDER
    : 'auto') as 'auto' | 'gemini' | 'openrouter' | 'none',
  decisionGeminiModel: process.env.DECISION_GEMINI_MODEL || 'gemini-decision-2',
  decisionOpenRouterModel: process.env.DECISION_OPENROUTER_MODEL || 'typesafe/jev-1.16',
  sqlStatementTimeoutMs: Number(process.env.SQL_STATEMENT_TIMEOUT_MS || '10000'),
  sqlMaxRows: Number(process.env.SQL_MAX_ROWS || '1000'),
};

export class AppConfig extends Context.Service<AppConfig, typeof env>()('AppConfig') {}

const port = z.number().int().min(1).max(65535);
const ConfigSchema = z.object({
  serverPort: port,
  samplePgPort: port,
  sqlStatementTimeoutMs: z.number().int().positive(),
  sqlMaxRows: z.number().int().min(1).max(5000),
});
export function validatedConfig(config: typeof env) {
  ConfigSchema.parse(config);
  return config;
}
