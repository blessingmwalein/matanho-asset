-- CreateEnum
CREATE TYPE "LimitScope" AS ENUM ('HOUSE', 'PORTFOLIO');

-- CreateEnum
CREATE TYPE "LimitMetric" AS ENUM ('SINGLE_ISSUER', 'ASSET_CLASS_MAX', 'USD_EXPOSURE', 'ILLIQUID', 'LIQUIDITY_COVER_MIN');

-- CreateEnum
CREATE TYPE "LimitAction" AS ENUM ('WARN', 'APPROVAL', 'BLOCK');

-- CreateEnum
CREATE TYPE "LimitStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'ACTIVE', 'RETIRED');

-- CreateEnum
CREATE TYPE "SavedItemKind" AS ENUM ('VIEW', 'SCENARIO');

-- CreateEnum
CREATE TYPE "AlertDirection" AS ENUM ('ABOVE', 'BELOW');

-- CreateEnum
CREATE TYPE "AlertStatus" AS ENUM ('ACTIVE', 'TRIGGERED', 'CANCELLED');

-- CreateTable
CREATE TABLE "LimitDefinition" (
    "id" TEXT NOT NULL,
    "ref" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "scope" "LimitScope" NOT NULL DEFAULT 'HOUSE',
    "portfolioId" TEXT,
    "metric" "LimitMetric" NOT NULL,
    "assetClass" "AssetClass",
    "threshold" DECIMAL(14,4) NOT NULL,
    "warnFraction" DECIMAL(5,4) NOT NULL DEFAULT 0.85,
    "action" "LimitAction" NOT NULL DEFAULT 'WARN',
    "status" "LimitStatus" NOT NULL DEFAULT 'DRAFT',
    "version" INTEGER NOT NULL DEFAULT 1,
    "supersedesId" TEXT,
    "effectiveFrom" DATE NOT NULL,
    "note" TEXT,
    "createdById" TEXT,
    "submittedById" TEXT,
    "submittedAt" TIMESTAMP(3),
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "retiredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LimitDefinition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SystemSetting" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SystemSetting_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "SavedItem" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" "SavedItemKind" NOT NULL,
    "scope" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SavedItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PriceAlert" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "securityId" TEXT NOT NULL,
    "direction" "AlertDirection" NOT NULL,
    "price" DECIMAL(20,6) NOT NULL,
    "status" "AlertStatus" NOT NULL DEFAULT 'ACTIVE',
    "note" TEXT,
    "triggeredAt" TIMESTAMP(3),
    "triggeredPrice" DECIMAL(20,6),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PriceAlert_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LimitDefinition_ref_key" ON "LimitDefinition"("ref");

-- CreateIndex
CREATE INDEX "LimitDefinition_status_scope_idx" ON "LimitDefinition"("status", "scope");

-- CreateIndex
CREATE INDEX "LimitDefinition_portfolioId_idx" ON "LimitDefinition"("portfolioId");

-- CreateIndex
CREATE INDEX "SavedItem_userId_kind_scope_idx" ON "SavedItem"("userId", "kind", "scope");

-- CreateIndex
CREATE UNIQUE INDEX "SavedItem_userId_kind_scope_name_key" ON "SavedItem"("userId", "kind", "scope", "name");

-- CreateIndex
CREATE INDEX "PriceAlert_securityId_status_idx" ON "PriceAlert"("securityId", "status");

-- CreateIndex
CREATE INDEX "PriceAlert_userId_status_idx" ON "PriceAlert"("userId", "status");

-- AddForeignKey
ALTER TABLE "LimitDefinition" ADD CONSTRAINT "LimitDefinition_portfolioId_fkey" FOREIGN KEY ("portfolioId") REFERENCES "Portfolio"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SavedItem" ADD CONSTRAINT "SavedItem_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PriceAlert" ADD CONSTRAINT "PriceAlert_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PriceAlert" ADD CONSTRAINT "PriceAlert_securityId_fkey" FOREIGN KEY ("securityId") REFERENCES "Security"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ─────────────────────────────────────────────────────────────────────────────
-- At most one ACTIVE limit per scope + portfolio + metric (+ asset class when set).
-- Two partial indexes: an enum->text cast is not IMMUTABLE, so NULL asset classes are handled separately.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE UNIQUE INDEX "LimitDefinition_one_active_no_class"
  ON "LimitDefinition" ("scope", COALESCE("portfolioId", ''), "metric")
  WHERE "status" = 'ACTIVE' AND "assetClass" IS NULL;

CREATE UNIQUE INDEX "LimitDefinition_one_active_with_class"
  ON "LimitDefinition" ("scope", COALESCE("portfolioId", ''), "metric", "assetClass")
  WHERE "status" = 'ACTIVE' AND "assetClass" IS NOT NULL;
