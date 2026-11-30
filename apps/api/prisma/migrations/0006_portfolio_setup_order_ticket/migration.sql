-- CreateEnum
CREATE TYPE "ActivationGate" AS ENUM ('MANDATE', 'RISK', 'OPERATIONS', 'ACCOUNTING');

-- CreateEnum
CREATE TYPE "ActivationGateStatus" AS ENUM ('OPEN', 'APPROVED', 'REJECTED');

-- AlterEnum
ALTER TYPE "PortfolioStatus" ADD VALUE 'SETUP';

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "broker" TEXT,
ADD COLUMN     "estFee" DECIMAL(20,2),
ADD COLUMN     "executionRoute" TEXT,
ADD COLUMN     "feePct" DECIMAL(8,4),
ADD COLUMN     "rationale" TEXT,
ADD COLUMN     "settlementCycle" TEXT;

-- AlterTable
ALTER TABLE "Portfolio" ADD COLUMN     "accountingEntity" TEXT,
ADD COLUMN     "code" TEXT,
ADD COLUMN     "investmentTeam" TEXT;

-- CreateTable
CREATE TABLE "PortfolioSetup" (
    "id" TEXT NOT NULL,
    "portfolioId" TEXT NOT NULL,
    "mandate" JSONB NOT NULL,
    "riskControls" JSONB NOT NULL,
    "operations" JSONB NOT NULL,
    "governance" JSONB NOT NULL,
    "evidenceDocumentId" TEXT,
    "activatedAt" TIMESTAMP(3),
    "activatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PortfolioSetup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PortfolioActivationGate" (
    "id" TEXT NOT NULL,
    "portfolioId" TEXT NOT NULL,
    "gate" "ActivationGate" NOT NULL,
    "status" "ActivationGateStatus" NOT NULL DEFAULT 'OPEN',
    "approverRoleKey" TEXT,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PortfolioActivationGate_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PortfolioSetup_portfolioId_key" ON "PortfolioSetup"("portfolioId");

-- CreateIndex
CREATE UNIQUE INDEX "PortfolioActivationGate_portfolioId_gate_key" ON "PortfolioActivationGate"("portfolioId", "gate");

-- CreateIndex
CREATE UNIQUE INDEX "Portfolio_code_key" ON "Portfolio"("code");

-- AddForeignKey
ALTER TABLE "PortfolioSetup" ADD CONSTRAINT "PortfolioSetup_portfolioId_fkey" FOREIGN KEY ("portfolioId") REFERENCES "Portfolio"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PortfolioActivationGate" ADD CONSTRAINT "PortfolioActivationGate_portfolioId_fkey" FOREIGN KEY ("portfolioId") REFERENCES "Portfolio"("id") ON DELETE CASCADE ON UPDATE CASCADE;

