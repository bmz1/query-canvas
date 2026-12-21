import type { FastifyError, FastifyInstance } from 'fastify';
import { ZodError } from 'zod';

/**
 * Global Fastify error handler:
 * - Returns 400 with readable issues for Zod validation failures.
 * - Preserves explicit 4xx HTTP errors (e.g. malformed JSON body).
 * - Logs full uncaught/5xx errors server-side and returns a safe generic 500 response.
 */
export function registerErrorHandler(app: FastifyInstance) {
  app.setErrorHandler((err: FastifyError, req, reply) => {
    if (err instanceof ZodError) {
      req.log.warn({ err, method: req.method, url: req.url }, 'Request validation failed');
      if (reply.sent) return;
      return reply.code(400).send({
        error: err.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '),
        issues: err.issues,
      });
    }

    const statusCode =
      typeof err.statusCode === 'number' && err.statusCode >= 400 && err.statusCode < 500
        ? err.statusCode
        : 500;

    if (statusCode < 500) {
      req.log.warn({ err, method: req.method, url: req.url, statusCode }, 'Client request error');
      if (reply.sent) return;
      return reply.code(statusCode).send({ error: err.message || 'Bad request' });
    }

    req.log.error(
      { err, method: req.method, url: req.url, reqId: req.id },
      'Uncaught server error',
    );
    if (reply.sent) return;
    return reply.code(500).send({ error: 'Internal server error' });
  });
}
