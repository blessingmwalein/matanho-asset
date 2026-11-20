import { BadRequestException, PipeTransform } from '@nestjs/common';
import { z } from 'zod';
import { flattenZodError } from '../../common/zod/zod.pipe';

/**
 * Validates a PATCH body with a `.partial()` schema but keeps only the keys the caller actually sent. Zod 4 re-applies the defaults
 * of a partial schema (so `{ amount: 5 }` would come back with `currency: 'USD'`, `probability: 1`, `scenario: 'BASE'`), which would
 * silently overwrite stored values on a partial update.
 */
export class PresentKeysPipe<T extends z.ZodType> implements PipeTransform<unknown, Partial<z.output<T>>> {
  constructor(private readonly schema: T) {}
  transform(value: unknown): Partial<z.output<T>> {
    const raw = (value ?? {}) as Record<string, unknown>;
    const result = this.schema.safeParse(raw);
    if (!result.success) throw new BadRequestException({ statusCode: 400, message: 'Validation failed', errors: flattenZodError(result.error) });
    const parsed = result.data as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(parsed)) if (k in raw && raw[k] !== undefined) out[k] = parsed[k];
    return out as Partial<z.output<T>>;
  }
}
