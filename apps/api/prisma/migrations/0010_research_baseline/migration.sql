-- Baseline for objects that already exist in the database (created outside migrations by a direct schema push on 30 Nov 2026)
-- and that no earlier migration creates. EVERY statement is guarded so this migration is a no-op where the objects exist
-- (the production database) and creates them on a fresh database built from the migration history.

-- Enum ICPackStatus
DO $$ BEGIN
  CREATE TYPE "ICPackStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'APPROVED', 'PUBLISHED', 'REJECTED');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Enum ResearchNoteKind
DO $$ BEGIN
  CREATE TYPE "ResearchNoteKind" AS ENUM ('JOURNAL', 'CATALYST', 'RISK', 'READTHROUGH');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Enum ResearchRecommendation
DO $$ BEGIN
  CREATE TYPE "ResearchRecommendation" AS ENUM ('BUY', 'ACCUMULATE', 'HOLD', 'REDUCE', 'SELL', 'REVIEW');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Table InvestmentCase
CREATE TABLE IF NOT EXISTS "InvestmentCase" (
    "id" TEXT NOT NULL,
    "securityId" TEXT NOT NULL,
    "thesis" TEXT,
    "internalTarget" DECIMAL(20,6),
    "upsidePct" DECIMAL(10,2),
    "conviction" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InvestmentCase_pkey" PRIMARY KEY ("id")
);

-- Table InvestmentCommitteePack
CREATE TABLE IF NOT EXISTS "InvestmentCommitteePack" (
    "id" TEXT NOT NULL,
    "ref" TEXT NOT NULL,
    "title" TEXT NOT NULL DEFAULT 'Investment Committee Pack',
    "reportingPeriod" TEXT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "classification" TEXT NOT NULL DEFAULT 'CLIENT_CONFIDENTIAL',
    "status" "ICPackStatus" NOT NULL DEFAULT 'DRAFT',
    "version" INTEGER NOT NULL DEFAULT 1,
    "sections" JSONB NOT NULL DEFAULT '{}',
    "agenda" JSONB NOT NULL DEFAULT '[]',
    "createdById" TEXT,
    "submittedAt" TIMESTAMP(3),
    "submittedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decidedById" TEXT,
    "decisionNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InvestmentCommitteePack_pkey" PRIMARY KEY ("id")
);

-- Table ResearchFiling
CREATE TABLE IF NOT EXISTS "ResearchFiling" (
    "id" TEXT NOT NULL,
    "securityId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "period" TEXT,
    "filedAt" DATE,
    "facts" JSONB,
    "importedById" TEXT,
    "importedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ResearchFiling_pkey" PRIMARY KEY ("id")
);

-- Table ResearchNote
CREATE TABLE IF NOT EXISTS "ResearchNote" (
    "id" TEXT NOT NULL,
    "securityId" TEXT NOT NULL,
    "filingId" TEXT,
    "kind" "ResearchNoteKind" NOT NULL DEFAULT 'JOURNAL',
    "body" TEXT NOT NULL,
    "authorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ResearchNote_pkey" PRIMARY KEY ("id")
);

-- Table ValuationModel
CREATE TABLE IF NOT EXISTS "ValuationModel" (
    "id" TEXT NOT NULL,
    "securityId" TEXT NOT NULL,
    "revenueGrowthPct" DECIMAL(10,2) NOT NULL,
    "ebitdaMarginPct" DECIMAL(10,2) NOT NULL,
    "discountRatePct" DECIMAL(10,2) NOT NULL,
    "targetPrice" DECIMAL(20,6) NOT NULL,
    "recommendation" "ResearchRecommendation" NOT NULL DEFAULT 'HOLD',
    "conviction" TEXT NOT NULL DEFAULT 'B',
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ValuationModel_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "InvestmentCase_securityId_key" ON "InvestmentCase"("securityId");
CREATE UNIQUE INDEX IF NOT EXISTS "InvestmentCommitteePack_ref_key" ON "InvestmentCommitteePack"("ref");
CREATE INDEX IF NOT EXISTS "InvestmentCommitteePack_status_createdAt_idx" ON "InvestmentCommitteePack"("status", "createdAt");
CREATE INDEX IF NOT EXISTS "ResearchFiling_securityId_filedAt_idx" ON "ResearchFiling"("securityId", "filedAt");
CREATE INDEX IF NOT EXISTS "ResearchNote_securityId_kind_createdAt_idx" ON "ResearchNote"("securityId", "kind", "createdAt");
CREATE UNIQUE INDEX IF NOT EXISTS "ValuationModel_securityId_key" ON "ValuationModel"("securityId");

DO $$ BEGIN
  ALTER TABLE "InvestmentCase" ADD CONSTRAINT "InvestmentCase_securityId_fkey" FOREIGN KEY ("securityId") REFERENCES "Security"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ResearchFiling" ADD CONSTRAINT "ResearchFiling_securityId_fkey" FOREIGN KEY ("securityId") REFERENCES "Security"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ResearchNote" ADD CONSTRAINT "ResearchNote_filingId_fkey" FOREIGN KEY ("filingId") REFERENCES "ResearchFiling"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ResearchNote" ADD CONSTRAINT "ResearchNote_securityId_fkey" FOREIGN KEY ("securityId") REFERENCES "Security"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ValuationModel" ADD CONSTRAINT "ValuationModel_securityId_fkey" FOREIGN KEY ("securityId") REFERENCES "Security"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
