import { randomUUID } from 'node:crypto';
import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ASSET_CLASSES, ASSET_CLASS_LABELS, BENCHMARK_INDEX_CSV_COLUMNS, type AssetClass, type BenchmarkIndexImportInput, type BenchmarkInput } from '@nexus/shared';
import { AuditService } from '../../common/audit/audit.service';
import type { RequestContext } from '../../common/auth/request-context';
import { D, dateOnly, todayUtc, toISODate } from '../../common/decimal';
import { PrismaService } from '../../common/prisma/prisma.service';
import { splitCsvLine } from '../market-data/price-provider';

export interface BenchmarkIndexImportResult {
  dryRun: boolean;
  rowsRead: number;
  accepted: number;
  inserted: number;
  updated: number;
  unchanged: number;
  rejected: Array<{ line: number; reason: string; raw: string }>;
  benchmarks: string[];
  from: string | null;
  to: string | null;
}

export const BENCHMARK_INDEX_CSV_TEMPLATE = `${BENCHMARK_INDEX_CSV_COLUMNS.join(',')}\nBALANCED,EQUITY,2026-10-31,1204.5300\nBALANCED,FIXED_INCOME,2026-10-31,1081.2200\n`;

const CHUNK = 400;
const labelOf = (c: string): string => ASSET_CLASS_LABELS[c as AssetClass] ?? c;

/** Benchmarks (asset-class weights + index levels), their assignment to portfolios and the CSV import of index levels. */
@Injectable()
export class BenchmarksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private async view(ids?: string[]) {
    const [rows, assigned, coverage] = await Promise.all([
      this.prisma.benchmark.findMany({ where: ids ? { id: { in: ids } } : undefined, orderBy: { key: 'asc' }, include: { weights: true } }),
      this.prisma.portfolio.findMany({ where: { benchmarkId: ids ? { in: ids } : { not: null } }, select: { id: true, ref: true, name: true, benchmarkId: true }, orderBy: { ref: 'asc' } }),
      this.prisma.benchmarkIndex.groupBy({ by: ['benchmarkId', 'assetClass'], where: ids ? { benchmarkId: { in: ids } } : undefined, _count: { _all: true }, _min: { asOf: true }, _max: { asOf: true } }),
    ]);
    const today = toISODate(todayUtc());
    return rows.map((b) => {
      const dates = Array.from(new Set(b.weights.map((w) => toISODate(w.effectiveFrom)))).sort();
      const inForce = [...dates].reverse().find((d) => d <= today) ?? dates[0];
      return {
        id: b.id,
        key: b.key,
        name: b.name,
        description: b.description,
        currency: b.currency,
        isActive: b.isActive,
        weightsEffectiveFrom: inForce ?? null,
        weightSets: dates.length,
        weights: b.weights
          .filter((w) => toISODate(w.effectiveFrom) === inForce)
          .map((w) => ({ assetClass: w.assetClass, label: labelOf(w.assetClass), weightPct: w.weightPct.toNumber() }))
          .sort((x, y) => y.weightPct - x.weightPct),
        coverage: coverage
          .filter((c) => c.benchmarkId === b.id)
          .map((c) => ({ assetClass: c.assetClass, label: labelOf(c.assetClass), from: c._min.asOf ? toISODate(c._min.asOf) : null, to: c._max.asOf ? toISODate(c._max.asOf) : null, levels: c._count._all }))
          .sort((x, y) => x.assetClass.localeCompare(y.assetClass)),
        portfolios: assigned.filter((p) => p.benchmarkId === b.id).map((p) => ({ id: p.id, ref: p.ref, name: p.name })),
        createdAt: b.createdAt,
      };
    });
  }

  async list() {
    return { data: await this.view() };
  }

  async create(ctx: RequestContext, input: BenchmarkInput) {
    const key = input.key.trim().toUpperCase();
    if (await this.prisma.benchmark.findUnique({ where: { key }, select: { id: true } })) throw new ConflictException(`A benchmark with the key ${key} already exists.`);
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const b = await tx.benchmark.create({
          data: {
            key,
            name: input.name,
            description: input.description ?? null,
            currency: input.currency,
            weights: { create: input.weights.filter((w) => w.weightPct > 0).map((w) => ({ assetClass: w.assetClass, weightPct: w.weightPct, effectiveFrom: dateOnly(input.effectiveFrom) })) },
          },
        });
        await this.audit.record({ ctx, entityType: 'Benchmark', entityId: b.id, action: 'BENCHMARK_CREATED', after: { key, name: b.name, currency: b.currency, effectiveFrom: input.effectiveFrom, weights: input.weights } }, tx);
        return b;
      });
      return (await this.view([row.id]))[0];
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException(`A benchmark with the key ${key} already exists.`);
      throw e;
    }
  }

  /** Point a portfolio at a benchmark (or clear it with null). The free-text mandate label (Portfolio.benchmark) is left as it is. */
  async assign(ctx: RequestContext, portfolioId: string, benchmarkId: string | null) {
    const p = await this.prisma.portfolio.findUnique({ where: { id: portfolioId }, select: { id: true, ref: true, name: true, benchmark: true, benchmarkId: true } });
    if (!p) throw new NotFoundException('Portfolio not found');
    const b = benchmarkId ? await this.prisma.benchmark.findUnique({ where: { id: benchmarkId }, select: { id: true, key: true, name: true, isActive: true } }) : null;
    if (benchmarkId && !b) throw new NotFoundException('Benchmark not found');
    if (b && !b.isActive) throw new ConflictException(`${b.name} is inactive and cannot be assigned.`);
    await this.prisma.$transaction(async (tx) => {
      await tx.portfolio.update({ where: { id: p.id }, data: { benchmarkId: b?.id ?? null } });
      await this.audit.record(
        {
          ctx,
          entityType: 'Portfolio',
          entityId: p.id,
          action: 'PORTFOLIO_BENCHMARK_ASSIGNED',
          before: { benchmarkId: p.benchmarkId },
          after: { benchmarkId: b?.id ?? null, benchmarkKey: b?.key ?? null },
          metadata: { portfolio: p.ref, mandateLabel: p.benchmark },
        },
        tx,
      );
    });
    return { portfolioId: p.id, ref: p.ref, benchmark: b ? (await this.view([b.id]))[0] : null };
  }

  /**
   * CSV `benchmark,assetClass,date,level` (header required). Rows are validated one by one (unknown benchmark, an asset class the
   * benchmark does not weight, bad date, future date, non-positive level, duplicates in the file); accepted rows are upserted on
   * (benchmark, asset class, date), so re-importing a file changes nothing. `dryRun` reports the outcome and writes nothing.
   */
  async importIndex(ctx: RequestContext, input: BenchmarkIndexImportInput): Promise<BenchmarkIndexImportResult> {
    const lines = input.csv.replace(/^﻿/, '').split(/\r\n|\n|\r/);
    const headerAt = lines.findIndex((l) => l.trim() !== '');
    if (headerAt < 0) throw new UnprocessableEntityException(`The CSV is empty. Expected a header row: ${BENCHMARK_INDEX_CSV_COLUMNS.join(',')}`);
    const header = splitCsvLine(lines[headerAt]!).map((h) => h.toLowerCase());
    const col = new Map<string, number>();
    header.forEach((h, i) => {
      if (!col.has(h)) col.set(h, i);
    });
    const missing = BENCHMARK_INDEX_CSV_COLUMNS.filter((c) => !col.has(c.toLowerCase()));
    if (missing.length) throw new UnprocessableEntityException(`The first row must be a header with these columns: ${BENCHMARK_INDEX_CSV_COLUMNS.join(',')}. Missing: ${missing.join(', ')}.`);

    const benchmarks = await this.prisma.benchmark.findMany({ select: { id: true, key: true, weights: { select: { assetClass: true } } } });
    const byKey = new Map(benchmarks.map((b) => [b.key.toUpperCase(), { id: b.id, key: b.key, classes: new Set<string>(b.weights.map((w) => w.assetClass)) }]));
    const today = toISODate(todayUtc());

    const rejected: BenchmarkIndexImportResult['rejected'] = [];
    const accepted: Array<{ line: number; benchmarkId: string; key: string; assetClass: AssetClass; date: string; level: Prisma.Decimal }> = [];
    const seen = new Map<string, number>();
    let rowsRead = 0;
    for (let i = headerAt + 1; i < lines.length; i++) {
      const raw = lines[i]!;
      if (raw.trim() === '') continue;
      rowsRead += 1;
      const line = i + 1;
      const cells = splitCsvLine(raw);
      const reject = (reason: string) => rejected.push({ line, reason, raw: raw.slice(0, 200) });
      if (cells.length < header.length) {
        reject(`Expected ${header.length} columns, found ${cells.length}`);
        continue;
      }
      const at = (c: string) => cells[col.get(c.toLowerCase())!] ?? '';
      const bm = byKey.get(at('benchmark').trim().toUpperCase());
      if (!bm) {
        reject(`Unknown benchmark "${at('benchmark')}"`);
        continue;
      }
      const cls = at('assetClass').trim().toUpperCase();
      if (!(ASSET_CLASSES as readonly string[]).includes(cls)) {
        reject(`Unknown asset class "${at('assetClass')}" (use ${ASSET_CLASSES.join(', ')})`);
        continue;
      }
      if (!bm.classes.has(cls)) {
        reject(`${bm.key} has no weight in ${cls}, so its index levels are not used`);
        continue;
      }
      const date = at('date').trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`)) || toISODate(dateOnly(date)) !== date) {
        reject(`Invalid date "${date}" (use YYYY-MM-DD)`);
        continue;
      }
      if (date > today) {
        reject(`Date ${date} is in the future`);
        continue;
      }
      const levelText = at('level').trim();
      if (!/^\d+(\.\d+)?$/.test(levelText)) {
        reject(`Invalid level "${levelText}" (use a positive number)`);
        continue;
      }
      const level = D(levelText).toDecimalPlaces(6, Prisma.Decimal.ROUND_HALF_UP);
      if (!level.gt(0) || level.gte(new Prisma.Decimal('1e11'))) {
        reject('The level must be greater than zero and below 100,000,000,000');
        continue;
      }
      const dupKey = `${bm.id}|${cls}|${date}`;
      const dup = seen.get(dupKey);
      if (dup) {
        reject(`Duplicate of line ${dup} (same benchmark, asset class and date)`);
        continue;
      }
      seen.set(dupKey, line);
      accepted.push({ line, benchmarkId: bm.id, key: bm.key, assetClass: cls as AssetClass, date, level });
    }

    // what would change
    const ids = Array.from(new Set(accepted.map((r) => r.benchmarkId)));
    const existing = ids.length ? await this.prisma.benchmarkIndex.findMany({ where: { benchmarkId: { in: ids } }, select: { benchmarkId: true, assetClass: true, asOf: true, level: true } }) : [];
    const current = new Map(existing.map((e) => [`${e.benchmarkId}|${e.assetClass}|${toISODate(e.asOf)}`, D(e.level)]));
    const todo: typeof accepted = [];
    let inserted = 0;
    let updated = 0;
    let unchanged = 0;
    for (const r of accepted) {
      const have = current.get(`${r.benchmarkId}|${r.assetClass}|${r.date}`);
      if (!have) {
        inserted += 1;
        todo.push(r);
      } else if (!have.eq(r.level)) {
        updated += 1;
        todo.push(r);
      } else unchanged += 1;
    }
    const dates = accepted.map((r) => r.date).sort();
    const result: BenchmarkIndexImportResult = {
      dryRun: input.dryRun,
      rowsRead,
      accepted: accepted.length,
      inserted,
      updated,
      unchanged,
      rejected,
      benchmarks: Array.from(new Set(accepted.map((r) => r.key))).sort(),
      from: dates[0] ?? null,
      to: dates[dates.length - 1] ?? null,
    };
    if (input.dryRun || !todo.length) {
      if (!input.dryRun) await this.audit.record({ ctx, entityType: 'Benchmark', action: 'BENCHMARK_INDEX_IMPORTED', after: { rowsRead, accepted: accepted.length, inserted, updated, unchanged, rejected: rejected.length } });
      return result;
    }

    await this.prisma.$transaction(
      async (tx) => {
        for (let i = 0; i < todo.length; i += CHUNK) {
          const part = todo.slice(i, i + CHUNK);
          await tx.$executeRaw(Prisma.sql`
            INSERT INTO "BenchmarkIndex" ("id", "benchmarkId", "assetClass", "asOf", "level")
            VALUES ${Prisma.join(part.map((r) => Prisma.sql`(${randomUUID()}, ${r.benchmarkId}, ${r.assetClass}::"AssetClass", ${r.date}::date, ${r.level.toFixed(6)}::numeric)`))}
            ON CONFLICT ("benchmarkId", "assetClass", "asOf") DO UPDATE SET "level" = EXCLUDED."level"`);
        }
        await this.audit.record(
          {
            ctx,
            entityType: 'Benchmark',
            entityId: result.benchmarks.length === 1 ? ids[0]! : null,
            action: 'BENCHMARK_INDEX_IMPORTED',
            after: { rowsRead, accepted: accepted.length, inserted, updated, unchanged, rejected: rejected.length, benchmarks: result.benchmarks, from: result.from, to: result.to },
          },
          tx,
        );
      },
      { maxWait: 10_000, timeout: 60_000 },
    );
    return result;
  }
}
