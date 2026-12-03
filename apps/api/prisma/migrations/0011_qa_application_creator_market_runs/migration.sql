-- CreateEnum
CREATE TYPE "MarketRunStatus" AS ENUM ('SUCCESS', 'PARTIAL', 'FAILED');

-- AlterTable
ALTER TABLE "InvestorApplication" ADD COLUMN     "createdById" TEXT;

-- AlterTable
ALTER TABLE "Security" ADD COLUMN     "lastSeenAt" TIMESTAMP(3),
ADD COLUMN     "missedSyncs" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "MarketSourceRun" (
    "id" TEXT NOT NULL,
    "sourceKey" TEXT NOT NULL,
    "trigger" TEXT NOT NULL,
    "status" "MarketRunStatus" NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "durationMs" INTEGER,
    "rowsRead" INTEGER NOT NULL DEFAULT 0,
    "rowsWritten" INTEGER NOT NULL DEFAULT 0,
    "securitiesCreated" INTEGER NOT NULL DEFAULT 0,
    "securitiesDeactivated" INTEGER NOT NULL DEFAULT 0,
    "message" TEXT,
    "details" JSONB,
    "triggeredById" TEXT,

    CONSTRAINT "MarketSourceRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MarketSourceRun_sourceKey_startedAt_idx" ON "MarketSourceRun"("sourceKey", "startedAt");

-- CreateIndex
CREATE INDEX "MarketSourceRun_startedAt_idx" ON "MarketSourceRun"("startedAt");

