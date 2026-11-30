import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Request, Response } from 'express';
import { AuditService } from '../audit/audit.service';
import { RateLimitedLog } from './rate-limited-log';

/**
 * Uniform JSON error shape: { statusCode, message, errors? }.
 *
 * 403 (an authenticated caller who is not allowed) is recorded as an ACCESS_DENIED audit event (UAT AUD-003: denials are recorded).
 * 401 (no token, an invalid or expired one, a revoked session) is NOT: anyone on the internet can produce those at will, so they
 * would flood the append-only audit table. They go to the application log, at most one line per caller, method and path per minute.
 * Failed sign-ins that name a known user are audited by AuthService (LOGIN_FAILED), not here.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly log = new Logger('Http');
  private readonly unauthenticatedLog = new RateLimitedLog(this.log);
  constructor(private readonly audit: AuditService) {}

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<Request>();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let message: string | string[] = 'Internal server error';
    let errors: Record<string, string> | undefined;

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const body = exception.getResponse();
      if (typeof body === 'string') message = body;
      else {
        const b = body as { message?: string | string[]; errors?: Record<string, string> };
        message = b.message ?? exception.message;
        errors = b.errors;
      }
    } else if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      if (exception.code === 'P2002') {
        status = HttpStatus.CONFLICT;
        message = 'A record with these details already exists.';
      } else if (exception.code === 'P2025') {
        status = HttpStatus.NOT_FOUND;
        message = 'Record not found.';
      } else if (exception.code === 'P2003') {
        status = HttpStatus.CONFLICT;
        message = 'This record is referenced by other records.';
      } else {
        this.log.error(`${req.method} ${req.url} → Prisma ${exception.code}: ${exception.message}`);
      }
    } else {
      this.log.error(`${req.method} ${req.url} → ${(exception as Error)?.stack ?? exception}`);
    }

    const path = req.originalUrl?.split('?')[0];
    const reason = Array.isArray(message) ? message.join('; ') : message;
    if (status === HttpStatus.FORBIDDEN) {
      // best effort by design (see AuditService): the caller is being refused anyway, and a failed audit write must not turn the 403 into a 500.
      // Never awaited: the response does not wait for the audit round trip.
      void this.audit.recordBestEffort({
        ctx: req.ctx ?? null,
        entityType: 'Access',
        action: 'ACCESS_DENIED',
        metadata: { method: req.method, path, reason },
        ip: req.ip,
      });
    } else if (status === HttpStatus.UNAUTHORIZED) {
      this.unauthenticatedLog.warn(`401|${req.ip}|${req.method}|${path}`, `401 ${req.method} ${path} from ${req.ip ?? 'unknown ip'}: ${reason}`);
    }

    res.status(status).json({ statusCode: status, message, ...(errors ? { errors } : {}) });
  }
}
