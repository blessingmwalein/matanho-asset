-- CreateEnum
CREATE TYPE "ForecastKind" AS ENUM ('CALL', 'DISTRIBUTION', 'FEE', 'OTHER');

-- CreateEnum
CREATE TYPE "ForecastScenario" AS ENUM ('BASE', 'DOWNSIDE', 'UPSIDE');

-- CreateEnum
CREATE TYPE "ForecastStatus" AS ENUM ('FORECAST', 'ISSUED', 'REALISED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "LiquiditySourceKind" AS ENUM ('CASH', 'TBILL_MMF', 'COMMITTED_LINE', 'RESERVED');

-- CreateEnum
CREATE TYPE "LockStatus" AS ENUM ('PENDING_APPROVAL', 'LOCKED', 'REJECTED', 'SUPERSEDED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "FundType" ADD VALUE 'INFRASTRUCTURE';
ALTER TYPE "FundType" ADD VALUE 'REAL_ESTATE';
ALTER TYPE "FundType" ADD VALUE 'VENTURE';
ALTER TYPE "FundType" ADD VALUE 'DIRECT_CREDIT';
ALTER TYPE "FundType" ADD VALUE 'CO_INVESTMENT';

-- AlterTable
ALTER TABLE "Fund" ADD COLUMN     "pacingProfile" TEXT;

-- AlterTable
ALTER TABLE "Investor" ADD COLUMN     "isHouse" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Portfolio" ADD COLUMN     "benchmarkId" TEXT;

-- CreateTable
CREATE TABLE "CashflowForecastItem" (
    "id" TEXT NOT NULL,
    "fundId" TEXT,
    "portfolioId" TEXT,
    "kind" "ForecastKind" NOT NULL,
    "scenario" "ForecastScenario" NOT NULL DEFAULT 'BASE',
    "expectedDate" DATE NOT NULL,
    "amount" DECIMAL(20,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "probability" DECIMAL(5,4) NOT NULL DEFAULT 1,
    "status" "ForecastStatus" NOT NULL DEFAULT 'FORECAST',
    "label" TEXT,
    "capitalCallId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CashflowForecastItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LiquiditySource" (
    "id" TEXT NOT NULL,
    "kind" "LiquiditySourceKind" NOT NULL,
    "name" TEXT NOT NULL,
    "amount" DECIMAL(20,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "asOf" DATE NOT NULL,
    "note" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LiquiditySource_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Benchmark" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Benchmark_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BenchmarkWeight" (
    "id" TEXT NOT NULL,
    "benchmarkId" TEXT NOT NULL,
    "assetClass" "AssetClass" NOT NULL,
    "weightPct" DECIMAL(7,4) NOT NULL,
    "effectiveFrom" DATE NOT NULL,

    CONSTRAINT "BenchmarkWeight_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BenchmarkIndex" (
    "id" TEXT NOT NULL,
    "benchmarkId" TEXT NOT NULL,
    "assetClass" "AssetClass" NOT NULL,
    "asOf" DATE NOT NULL,
    "level" DECIMAL(18,6) NOT NULL,

    CONSTRAINT "BenchmarkIndex_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PerformanceLock" (
    "id" TEXT NOT NULL,
    "ref" TEXT NOT NULL,
    "portfolioId" TEXT NOT NULL,
    "periodStart" DATE NOT NULL,
    "periodEnd" DATE NOT NULL,
    "twr" DECIMAL(12,6) NOT NULL,
    "benchmarkReturn" DECIMAL(12,6),
    "activeReturn" DECIMAL(12,6),
    "checks" JSONB NOT NULL,
    "status" "LockStatus" NOT NULL DEFAULT 'PENDING_APPROVAL',
    "preparedById" TEXT NOT NULL,
    "preparedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,

    CONSTRAINT "PerformanceLock_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CashflowForecastItem_expectedDate_idx" ON "CashflowForecastItem"("expectedDate");

-- CreateIndex
CREATE INDEX "CashflowForecastItem_fundId_idx" ON "CashflowForecastItem"("fundId");

-- CreateIndex
CREATE INDEX "CashflowForecastItem_status_idx" ON "CashflowForecastItem"("status");

-- CreateIndex
CREATE INDEX "LiquiditySource_isActive_idx" ON "LiquiditySource"("isActive");

-- CreateIndex
CREATE UNIQUE INDEX "Benchmark_key_key" ON "Benchmark"("key");

-- CreateIndex
CREATE UNIQUE INDEX "BenchmarkWeight_benchmarkId_assetClass_effectiveFrom_key" ON "BenchmarkWeight"("benchmarkId", "assetClass", "effectiveFrom");

-- CreateIndex
CREATE UNIQUE INDEX "BenchmarkIndex_benchmarkId_assetClass_asOf_key" ON "BenchmarkIndex"("benchmarkId", "assetClass", "asOf");

-- CreateIndex
CREATE UNIQUE INDEX "PerformanceLock_ref_key" ON "PerformanceLock"("ref");

-- CreateIndex
CREATE INDEX "PerformanceLock_portfolioId_periodEnd_idx" ON "PerformanceLock"("portfolioId", "periodEnd");

-- CreateIndex
CREATE INDEX "PerformanceLock_status_idx" ON "PerformanceLock"("status");

-- AddForeignKey
ALTER TABLE "Portfolio" ADD CONSTRAINT "Portfolio_benchmarkId_fkey" FOREIGN KEY ("benchmarkId") REFERENCES "Benchmark"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashflowForecastItem" ADD CONSTRAINT "CashflowForecastItem_fundId_fkey" FOREIGN KEY ("fundId") REFERENCES "Fund"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashflowForecastItem" ADD CONSTRAINT "CashflowForecastItem_portfolioId_fkey" FOREIGN KEY ("portfolioId") REFERENCES "Portfolio"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BenchmarkWeight" ADD CONSTRAINT "BenchmarkWeight_benchmarkId_fkey" FOREIGN KEY ("benchmarkId") REFERENCES "Benchmark"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BenchmarkIndex" ADD CONSTRAINT "BenchmarkIndex_benchmarkId_fkey" FOREIGN KEY ("benchmarkId") REFERENCES "Benchmark"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PerformanceLock" ADD CONSTRAINT "PerformanceLock_portfolioId_fkey" FOREIGN KEY ("portfolioId") REFERENCES "Portfolio"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- One LOCKED official return per portfolio and period (Prisma cannot express partial indexes).
CREATE UNIQUE INDEX "PerformanceLock_one_locked_per_period" ON "PerformanceLock"("portfolioId", "periodStart", "periodEnd") WHERE "status" = 'LOCKED';
