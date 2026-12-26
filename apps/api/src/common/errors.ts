import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import type { Response } from 'express';
import { ZodSerializationException, ZodValidationException } from 'nestjs-zod';
import type { ZodError } from 'zod';

/** An expected failure. `code` is translated by the web app; `params` fill placeholders in the translation. */
export class AppError extends HttpException {
  constructor(public readonly code: string, status = 400, public readonly params: Record<string, string | number> = {}) {
    super({ code, params }, status);
  }
}
export const notFound = () => new AppError('NOT_FOUND', 404);

/** node-postgres and the embedded driver both expose the PostgreSQL error, sometimes wrapped by drizzle. */
function pgCode(e: unknown): { code?: string; constraint?: string } {
  let x = e as { code?: string; constraint?: string; cause?: unknown } | undefined;
  for (let i = 0; x && i < 4; i++) {
    if (typeof x.code === 'string' && /^[0-9A-Z]{5}$/.test(x.code)) return x;
    x = x.cause as typeof x;
  }
  return {};
}
export const isUniqueViolation = (e: unknown, constraint?: string) => {
  const p = pgCode(e);
  return p.code === '23505' && (!constraint || p.constraint === constraint);
};

@Catch()
export class ErrorFilter implements ExceptionFilter {
  private log = new Logger('Error');
  catch(e: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    if (res.headersSent) return;
    if (e instanceof AppError) return res.status(e.getStatus()).json({ code: e.code, params: e.params });
    if (e instanceof ZodValidationException) {
      const issues = (e.getZodError() as ZodError).issues;
      const fields = issues.map((i) => ({ path: i.path.join('.'), code: /^[A-Z_]+$/.test(i.message) ? i.message : 'INVALID' }));
      return res.status(400).json({ code: 'VALIDATION', fields });
    }
    if (e instanceof HttpException && !(e instanceof ZodSerializationException)) {
      const s = e.getStatus();
      const code = s === 404 ? 'NOT_FOUND' : s === 429 ? 'TOO_MANY_REQUESTS' : s === 413 ? 'FILE_TOO_LARGE' : s === 401 ? 'SIGNED_OUT' : s === 403 ? 'FORBIDDEN' : 'BAD_REQUEST';
      return res.status(s).json({ code });
    }
    if (isUniqueViolation(e)) return res.status(409).json({ code: 'ALREADY_EXISTS' });
    // Numbers too large for the column, or characters PostgreSQL cannot store.
    if (['22003', '22021', '22P05', '22008'].includes(pgCode(e).code ?? '')) return res.status(400).json({ code: 'BAD_REQUEST' });
    if (pgCode(e).code === '23503') return res.status(409).json({ code: 'IN_USE' });
    this.log.error(e instanceof Error ? `${e.stack}${e.cause ? `\ncause: ${(e.cause as Error).stack ?? e.cause}` : ''}` : String(e));
    return res.status(500).json({ code: 'SERVER_ERROR' });
  }
}
