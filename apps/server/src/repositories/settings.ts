import { Effect } from 'effect';
import { query } from '../infrastructure/metadata-db.js';
export function getSetting<T>(key: string) {
  return query<{ value_json: T }>('SELECT value_json FROM app_settings WHERE key = $1', [key]).pipe(
    Effect.map((res) => res.rows[0]?.value_json ?? null),
  );
}

export const setSetting = Effect.fn('Settings.save')(function* (key: string, value: unknown) {
  yield* query(
    `INSERT INTO app_settings (key, value_json, updated_at)
     VALUES ($1, $2::jsonb, NOW())
     ON CONFLICT (key) DO UPDATE SET value_json = EXCLUDED.value_json, updated_at = NOW()`,
    [key, JSON.stringify(value)],
  );
});
