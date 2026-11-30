-- CreateEnum
CREATE TYPE "NavRunStatus" AS ENUM ('DRAFT', 'IN_REVIEW', 'RELEASED', 'SUPERSEDED', 'INVALIDATED');

-- CreateEnum
CREATE TYPE "NavExceptionType" AS ENUM ('STALE_PRICE', 'MISSING_PRICE', 'PRIVATE_VALUATION_DIFFERENCE', 'CASH_NOT_RECONCILED', 'FEE_POLICY_NOT_APPROVED', 'NEGATIVE_NAV', 'UNITS_NOT_POSITIVE', 'FX_RATE_MISSING');

-- CreateEnum
CREATE TYPE "NavExceptionSeverity" AS ENUM ('MATERIAL', 'WARN');

-- CreateEnum
CREATE TYPE "NavExceptionStatus" AS ENUM ('OPEN', 'RESOLVED', 'OVERRIDDEN');

-- CreateEnum
CREATE TYPE "NavOverrideStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "NavFeePolicyStatus" AS ENUM ('DRAFT', 'APPROVED', 'REJECTED', 'SUPERSEDED');

-- CreateEnum
CREATE TYPE "NavUnitEventKind" AS ENUM ('OPENING_ISSUE', 'SUBSCRIPTION', 'REDEMPTION');

-- CreateEnum
CREATE TYPE "NavUnitEventStatus" AS ENUM ('PROPOSED', 'APPLIED', 'VOID');

-- AlterTable
ALTER TABLE "IdempotencyRecord" ADD COLUMN     "expiresAt" TIMESTAMP(3),
ADD COLUMN     "requestHash" TEXT;

-- AlterTable
ALTER TABLE "PortfolioValuation" ADD COLUMN     "navPerUnit" DECIMAL(20,6),
ADD COLUMN     "navRunId" TEXT,
ADD COLUMN     "official" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "units" DECIMAL(24,6);

-- CreateTable
CREATE TABLE "NavRun" (
    "id" TEXT NOT NULL,
    "ref" TEXT NOT NULL,
    "portfolioId" TEXT NOT NULL,
    "valuationDate" DATE NOT NULL,
    "version" INTEGER NOT NULL,
    "status" "NavRunStatus" NOT NULL DEFAULT 'DRAFT',
    "mode" TEXT NOT NULL DEFAULT 'LIVE',
    "calcVersion" TEXT NOT NULL DEFAULT 'NAV-CALC-v1',
    "currency" TEXT NOT NULL,
    "cutoffAt" TIMESTAMP(3) NOT NULL,
    "securitiesValue" DECIMAL(20,2) NOT NULL,
    "cashValue" DECIMAL(20,2) NOT NULL,
    "grossAssets" DECIMAL(20,2) NOT NULL,
    "accruedFees" DECIMAL(20,2) NOT NULL,
    "nav" DECIMAL(20,2) NOT NULL,
    "openingUnits" DECIMAL(24,6) NOT NULL,
    "unitsIssued" DECIMAL(24,6) NOT NULL DEFAULT 0,
    "unitsRedeemed" DECIMAL(24,6) NOT NULL DEFAULT 0,
    "unitsOutstanding" DECIMAL(24,6) NOT NULL,
    "navPerUnit" DECIMAL(20,6),
    "previousNavPerUnit" DECIMAL(20,6),
    "priceCoveragePct" DECIMAL(9,4) NOT NULL,
    "positionCount" INTEGER NOT NULL DEFAULT 0,
    "feePolicyId" TEXT,
    "openingAccruedFees" DECIMAL(20,2) NOT NULL DEFAULT 0,
    "periodAccrual" DECIMAL(20,2) NOT NULL DEFAULT 0,
    "feesPaid" DECIMAL(20,2) NOT NULL DEFAULT 0,
    "feesSettled" DECIMAL(20,2) NOT NULL DEFAULT 0,
    "previousNav" DECIMAL(20,2),
    "previousNavDate" DATE,
    "previousNavSource" TEXT,
    "previousRunId" TEXT,
    "marketMovement" DECIMAL(20,2) NOT NULL DEFAULT 0,
    "netFlows" DECIMAL(20,2) NOT NULL DEFAULT 0,
    "feesAndAccruals" DECIMAL(20,2) NOT NULL DEFAULT 0,
    "inputs" JSONB NOT NULL,
    "inputsHash" TEXT NOT NULL,
    "preparedById" TEXT NOT NULL,
    "preparedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "submittedById" TEXT,
    "submittedAt" TIMESTAMP(3),
    "returnedById" TEXT,
    "returnedAt" TIMESTAMP(3),
    "returnNote" TEXT,
    "releasedById" TEXT,
    "releasedAt" TIMESTAMP(3),
    "releaseNote" TEXT,
    "supersedesRunId" TEXT,
    "supersededById" TEXT,
    "correctionReason" TEXT,
    "invalidatedAt" TIMESTAMP(3),
    "invalidatedReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NavRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NavException" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "type" "NavExceptionType" NOT NULL,
    "severity" "NavExceptionSeverity" NOT NULL,
    "status" "NavExceptionStatus" NOT NULL DEFAULT 'OPEN',
    "subjectId" TEXT,
    "title" TEXT NOT NULL,
    "detail" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "currentValue" DECIMAL(20,2),
    "currentLabel" TEXT,
    "referenceValue" DECIMAL(20,2),
    "referenceLabel" TEXT,
    "difference" DECIMAL(20,2),
    "differencePct" DECIMAL(9,4),
    "evidenceDocumentId" TEXT,
    "evidenceRef" TEXT,
    "resolutionNote" TEXT,
    "resolvedById" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "carriedFromId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NavException_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NavPriceOverride" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "securityId" TEXT NOT NULL,
    "originalPrice" DECIMAL(20,6),
    "originalPriceDate" DATE,
    "originalSource" TEXT,
    "overridePrice" DECIMAL(20,6) NOT NULL,
    "currency" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "evidenceRef" TEXT NOT NULL,
    "status" "NavOverrideStatus" NOT NULL DEFAULT 'PENDING',
    "requestedById" TEXT NOT NULL,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "carriedFromId" TEXT,

    CONSTRAINT "NavPriceOverride_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NavFeePolicy" (
    "id" TEXT NOT NULL,
    "portfolioId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "status" "NavFeePolicyStatus" NOT NULL DEFAULT 'DRAFT',
    "managementFeePct" DECIMAL(9,4) NOT NULL,
    "performanceFeePct" DECIMAL(9,4) NOT NULL DEFAULT 0,
    "basis" TEXT NOT NULL DEFAULT 'PRIOR_NAV',
    "dayCount" TEXT NOT NULL DEFAULT 'ACT_365',
    "effectiveFrom" DATE NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'MANUAL',
    "note" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,

    CONSTRAINT "NavFeePolicy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NavFeeAccrual" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "accrualDate" DATE NOT NULL,
    "basisNav" DECIMAL(20,2) NOT NULL,
    "ratePct" DECIMAL(9,4) NOT NULL,
    "amount" DECIMAL(20,2) NOT NULL,

    CONSTRAINT "NavFeeAccrual_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NavUnitRegister" (
    "id" TEXT NOT NULL,
    "portfolioId" TEXT NOT NULL,
    "unitsOutstanding" DECIMAL(24,6) NOT NULL DEFAULT 0,
    "lastRunId" TEXT,
    "lastValuationDate" DATE,
    "lastNavPerUnit" DECIMAL(20,6),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NavUnitRegister_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NavUnitEvent" (
    "id" TEXT NOT NULL,
    "portfolioId" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "kind" "NavUnitEventKind" NOT NULL,
    "status" "NavUnitEventStatus" NOT NULL DEFAULT 'PROPOSED',
    "valueDate" DATE NOT NULL,
    "units" DECIMAL(24,6) NOT NULL,
    "amount" DECIMAL(20,2) NOT NULL,
    "navPerUnit" DECIMAL(20,6) NOT NULL,
    "transactionId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "appliedAt" TIMESTAMP(3),

    CONSTRAINT "NavUnitEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NavRestatement" (
    "id" TEXT NOT NULL,
    "ref" TEXT NOT NULL,
    "portfolioId" TEXT NOT NULL,
    "valuationDate" DATE NOT NULL,
    "runId" TEXT NOT NULL,
    "supersededRunId" TEXT NOT NULL,
    "oldNav" DECIMAL(20,2) NOT NULL,
    "newNav" DECIMAL(20,2) NOT NULL,
    "delta" DECIMAL(20,2) NOT NULL,
    "oldNavPerUnit" DECIMAL(20,6),
    "newNavPerUnit" DECIMAL(20,6),
    "reason" TEXT NOT NULL,
    "affected" JSONB NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NavRestatement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Session" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "revokedReason" TEXT,
    "ip" TEXT,
    "userAgent" TEXT,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "NavRun_portfolioId_valuationDate_idx" ON "NavRun"("portfolioId", "valuationDate");

-- CreateIndex
CREATE INDEX "NavRun_status_idx" ON "NavRun"("status");

-- CreateIndex
CREATE UNIQUE INDEX "NavRun_portfolioId_valuationDate_version_key" ON "NavRun"("portfolioId", "valuationDate", "version");

-- CreateIndex
CREATE UNIQUE INDEX "NavRun_portfolioId_ref_key" ON "NavRun"("portfolioId", "ref");

-- CreateIndex
CREATE INDEX "NavException_runId_status_idx" ON "NavException"("runId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "NavException_runId_fingerprint_key" ON "NavException"("runId", "fingerprint");

-- CreateIndex
CREATE INDEX "NavPriceOverride_runId_status_idx" ON "NavPriceOverride"("runId", "status");

-- CreateIndex
CREATE INDEX "NavPriceOverride_securityId_idx" ON "NavPriceOverride"("securityId");

-- CreateIndex
CREATE INDEX "NavFeePolicy_portfolioId_status_idx" ON "NavFeePolicy"("portfolioId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "NavFeePolicy_portfolioId_version_key" ON "NavFeePolicy"("portfolioId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "NavFeeAccrual_runId_accrualDate_key" ON "NavFeeAccrual"("runId", "accrualDate");

-- CreateIndex
CREATE UNIQUE INDEX "NavUnitRegister_portfolioId_key" ON "NavUnitRegister"("portfolioId");

-- CreateIndex
CREATE INDEX "NavUnitEvent_portfolioId_status_idx" ON "NavUnitEvent"("portfolioId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "NavUnitEvent_runId_transactionId_key" ON "NavUnitEvent"("runId", "transactionId");

-- CreateIndex
CREATE UNIQUE INDEX "NavRestatement_ref_key" ON "NavRestatement"("ref");

-- CreateIndex
CREATE UNIQUE INDEX "NavRestatement_runId_key" ON "NavRestatement"("runId");

-- CreateIndex
CREATE INDEX "NavRestatement_portfolioId_valuationDate_idx" ON "NavRestatement"("portfolioId", "valuationDate");

-- CreateIndex
CREATE INDEX "Session_userId_revokedAt_idx" ON "Session"("userId", "revokedAt");

-- CreateIndex
CREATE INDEX "Session_expiresAt_idx" ON "Session"("expiresAt");

-- CreateIndex
CREATE INDEX "IdempotencyRecord_expiresAt_idx" ON "IdempotencyRecord"("expiresAt");

-- CreateIndex
CREATE INDEX "PortfolioValuation_portfolioId_official_idx" ON "PortfolioValuation"("portfolioId", "official");

-- AddForeignKey
ALTER TABLE "NavRun" ADD CONSTRAINT "NavRun_portfolioId_fkey" FOREIGN KEY ("portfolioId") REFERENCES "Portfolio"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NavException" ADD CONSTRAINT "NavException_runId_fkey" FOREIGN KEY ("runId") REFERENCES "NavRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NavPriceOverride" ADD CONSTRAINT "NavPriceOverride_runId_fkey" FOREIGN KEY ("runId") REFERENCES "NavRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NavFeePolicy" ADD CONSTRAINT "NavFeePolicy_portfolioId_fkey" FOREIGN KEY ("portfolioId") REFERENCES "Portfolio"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NavFeeAccrual" ADD CONSTRAINT "NavFeeAccrual_runId_fkey" FOREIGN KEY ("runId") REFERENCES "NavRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NavUnitRegister" ADD CONSTRAINT "NavUnitRegister_portfolioId_fkey" FOREIGN KEY ("portfolioId") REFERENCES "Portfolio"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NavUnitEvent" ADD CONSTRAINT "NavUnitEvent_runId_fkey" FOREIGN KEY ("runId") REFERENCES "NavRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Safety nets Prisma cannot express (partial unique indexes; same technique as "PerformanceLock_one_locked_per_period" in 0004).
-- At most one open run (DRAFT or IN_REVIEW) and at most one RELEASED run per portfolio and valuation date.
CREATE UNIQUE INDEX "NavRun_one_open_per_date" ON "NavRun"("portfolioId", "valuationDate") WHERE "status" IN ('DRAFT', 'IN_REVIEW');

CREATE UNIQUE INDEX "NavRun_one_released_per_date" ON "NavRun"("portfolioId", "valuationDate") WHERE "status" = 'RELEASED';

-- A transaction is dealt in units at most once (an APPLIED unit event per transaction).
CREATE UNIQUE INDEX "NavUnitEvent_one_applied_per_transaction" ON "NavUnitEvent"("transactionId") WHERE "status" = 'APPLIED' AND "transactionId" IS NOT NULL;
