import type { FastifyInstance } from 'fastify';
import type { AppRuntime } from '../runtime.js';
import * as connections from '../workflows/connections.js';
import { runJson } from './run-request.js';
import {
  ConnectionInputSchema,
  ExecuteQuerySchema,
  IdParamSchema,
  ParseUriSchema,
  PreviewTableSchema,
  SchemaCurationSchema,
  TestConnectionSchema,
  UpdateConnectionSchema,
} from '../schemas.js';

export async function registerConnectionRoutes(app: FastifyInstance, runtime: AppRuntime) {
  const id = (params: unknown) => IdParamSchema.parse(params).id;

  app.post('/api/connections/parse-uri', (req, reply) =>
    runJson(reply, runtime, connections.parseUri(ParseUriSchema.parse(req.body).uri)),
  );
  app.post('/api/connections/test', (req, reply) =>
    runJson(reply, runtime, connections.testConnection(TestConnectionSchema.parse(req.body))),
  );
  app.get('/api/connections', (_, reply) => runJson(reply, runtime, connections.listConnections));
  app.post('/api/connections', (req, reply) =>
    runJson(reply, runtime, connections.register(ConnectionInputSchema.parse(req.body))),
  );
  app.post('/api/connections/sample', (_, reply) =>
    runJson(reply, runtime, connections.registerSample()),
  );
  app.patch('/api/connections/:id', (req, reply) =>
    runJson(
      reply,
      runtime,
      connections.updateConnection(id(req.params), UpdateConnectionSchema.parse(req.body)),
    ),
  );
  app.delete('/api/connections/:id', (req, reply) =>
    runJson(reply, runtime, connections.removeConnection(id(req.params))),
  );
  app.get('/api/connections/:id/schema', (req, reply) =>
    runJson(reply, runtime, connections.schemaFor(id(req.params))),
  );
  app.put('/api/connections/:id/schema/curation', (req, reply) =>
    runJson(
      reply,
      runtime,
      connections.curate(id(req.params), SchemaCurationSchema.parse(req.body)),
    ),
  );
  app.post('/api/connections/:id/sync', (req, reply) =>
    runJson(reply, runtime, connections.sync(id(req.params))),
  );
  app.post('/api/connections/:id/preview', (req, reply) =>
    runJson(
      reply,
      runtime,
      connections.preview(id(req.params), PreviewTableSchema.parse(req.body)),
    ),
  );
  app.get('/api/connections/:id/starters', (req, reply) =>
    runJson(reply, runtime, connections.starters(id(req.params))),
  );
  app.post('/api/query/execute', (req, reply) =>
    runJson(reply, runtime, connections.executeManual(ExecuteQuerySchema.parse(req.body))),
  );
}
