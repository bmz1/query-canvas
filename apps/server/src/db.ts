// Shared persistence exports. Repository modules depend only on the infrastructure layer.
export { MetadataDb, query, transaction } from './infrastructure/metadata-db.js';
export { runMigrations } from './infrastructure/migrations.js';
export { StorageFailure } from './workflows/metadata.js';
export * from './repositories/schema.js';
export * from './repositories/settings.js';
export * from './repositories/semantic-metrics.js';
export * from './repositories/conversations.js';
export * from './repositories/messages.js';
