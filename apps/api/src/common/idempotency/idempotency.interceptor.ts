import {
  CallHandler,
  ConflictException,
  ExecutionContext,
  Injectable,
  NestInterceptor,
  StreamableFile,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'crypto';
import type { Request, Response } from 'express';
import { Observable, from, throwError } from 'rxjs';
import { catchError, mergeMap } from 'rxjs/operators';
import { PrismaService } from '../prisma/prisma.service';

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const PENDING_TTL_MS = 2 * 60 * 1000;
const DONE_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Honours the `Idempotency-Key` header on mutating requests (UAT NFR-004: double-click and
 * interrupted-request resilience). A repeated key from the same caller replays the first
 * response instead of executing the action twice. A key still in flight returns 409.
 * The same key with a different payload returns 422.
 * PENDING locks expire after 2 minutes (retryable), DONE rows after 24 hours (purged opportunistically).
 * Failed requests release the key so the caller can retry.
 */
@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(private readonly prisma: PrismaService) {}

  async intercept(ec: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    const req = ec.switchToHttp().getRequest<Request>();
    const res = ec.switchToHttp().getResponse<Response>();
    const key = req.headers['idempotency-key'];
    if (!MUTATING.has(req.method) || typeof key !== 'string' || key.length < 8 || key.length > 128) {
      return next.handle();
    }

    const userId = req.ctx?.userId ?? `anon:${req.ip ?? 'unknown'}`;
    const path = req.originalUrl.split('?')[0] ?? req.path;
    const requestHash = this.requestHash(req.method, path, req.body);
    const now = new Date();
    const pendingExpiresAt = new Date(now.getTime() + PENDING_TTL_MS);
    await this.prisma.idempotencyRecord.deleteMany({ where: { expiresAt: { lte: now } } }).catch(() => undefined);

    try {
      await this.prisma.idempotencyRecord.create({
        data: { key, userId, method: req.method, path, state: 'PENDING', requestHash, expiresAt: pendingExpiresAt },
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const existing = await this.prisma.idempotencyRecord.findUnique({ where: { key_userId: { key, userId } } });
        if (existing?.requestHash && existing.requestHash !== requestHash) {
          throw new UnprocessableEntityException('This Idempotency-Key was already used with a different request payload.');
        }
        if (existing?.expiresAt && existing.expiresAt <= now) {
          await this.prisma.idempotencyRecord.delete({ where: { key_userId: { key, userId } } }).catch(() => undefined);
          try {
            await this.prisma.idempotencyRecord.create({
              data: { key, userId, method: req.method, path, state: 'PENDING', requestHash, expiresAt: pendingExpiresAt },
            });
            return this.forwardAndStore(next, key, userId, res);
          } catch {
            throw new ConflictException('This request is already being processed. Please wait a moment.');
          }
        }
        if (existing?.state === 'DONE') {
          res.status(existing.statusCode ?? 200);
          res.setHeader('Idempotent-Replay', 'true');
          return from([existing.responseBody ?? null]);
        }
        throw new ConflictException('This request is already being processed. Please wait a moment.');
      }
      throw e;
    }

    return this.forwardAndStore(next, key, userId, res);
  }

  private requestHash(method: string, path: string, body: unknown): string {
    const payload = JSON.stringify(body ?? null);
    return createHash('sha256').update(`${method}\n${path}\n${payload}`).digest('hex');
  }

  private forwardAndStore(next: CallHandler, key: string, userId: string, res: Response): Observable<unknown> {
    return next.handle().pipe(
      mergeMap(async (body) => {
        // Streams (file downloads) are never stored/replayed.
        const storable = !(body instanceof StreamableFile) && !Buffer.isBuffer(body);
        await this.prisma.idempotencyRecord
          .update({
            where: { key_userId: { key, userId } },
            data: {
              state: 'DONE',
              statusCode: res.statusCode,
              responseBody: storable ? (JSON.parse(JSON.stringify(body ?? null)) as Prisma.InputJsonValue) : Prisma.JsonNull,
              expiresAt: new Date(Date.now() + DONE_TTL_MS),
            },
          })
          .catch(() => undefined);
        return body;
      }),
      catchError((err) =>
        from(this.prisma.idempotencyRecord.delete({ where: { key_userId: { key, userId } } }).catch(() => undefined)).pipe(
          mergeMap(() => throwError(() => err)),
        ),
      ),
    );
  }
}
