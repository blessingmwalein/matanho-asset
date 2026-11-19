-- CreateEnum
CREATE TYPE "OrderType" AS ENUM ('MARKET', 'LIMIT');

-- CreateEnum
CREATE TYPE "OrderTif" AS ENUM ('DAY', 'GTC');

-- CreateEnum
CREATE TYPE "OrderStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'PARTIALLY_FILLED', 'FILLED', 'REJECTED', 'CANCELLED');

-- AlterTable
ALTER TABLE "Security" ADD COLUMN     "sector" TEXT;

-- CreateTable
CREATE TABLE "SecurityPrice" (
    "id" TEXT NOT NULL,
    "securityId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "open" DECIMAL(20,6) NOT NULL,
    "high" DECIMAL(20,6) NOT NULL,
    "low" DECIMAL(20,6) NOT NULL,
    "close" DECIMAL(20,6) NOT NULL,
    "volume" DECIMAL(24,2) NOT NULL DEFAULT 0,
    "source" TEXT NOT NULL DEFAULT 'CSV import',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SecurityPrice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Order" (
    "id" TEXT NOT NULL,
    "ref" TEXT NOT NULL,
    "portfolioId" TEXT NOT NULL,
    "securityId" TEXT NOT NULL,
    "side" "Side" NOT NULL,
    "orderType" "OrderType" NOT NULL DEFAULT 'MARKET',
    "quantity" DECIMAL(24,6) NOT NULL,
    "limitPrice" DECIMAL(20,6),
    "tif" "OrderTif" NOT NULL DEFAULT 'DAY',
    "status" "OrderStatus" NOT NULL DEFAULT 'DRAFT',
    "estPrice" DECIMAL(20,6),
    "limitOutcome" TEXT,
    "limitChecks" JSONB,
    "note" TEXT,
    "filledQuantity" DECIMAL(24,6) NOT NULL DEFAULT 0,
    "avgFillPrice" DECIMAL(20,6),
    "createdById" TEXT NOT NULL,
    "submittedById" TEXT,
    "submittedAt" TIMESTAMP(3),
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Order_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrderFill" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "quantity" DECIMAL(24,6) NOT NULL,
    "price" DECIMAL(20,6) NOT NULL,
    "executedAt" TIMESTAMP(3) NOT NULL,
    "transactionId" TEXT,
    "recordedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OrderFill_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StressScenario" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "params" JSONB NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StressScenario_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StressRun" (
    "id" TEXT NOT NULL,
    "scenarioId" TEXT,
    "portfolioId" TEXT,
    "label" TEXT NOT NULL,
    "params" JSONB NOT NULL,
    "results" JSONB NOT NULL,
    "runById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StressRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SecurityPrice_date_idx" ON "SecurityPrice"("date");

-- CreateIndex
CREATE UNIQUE INDEX "SecurityPrice_securityId_date_key" ON "SecurityPrice"("securityId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "Order_ref_key" ON "Order"("ref");

-- CreateIndex
CREATE INDEX "Order_portfolioId_status_idx" ON "Order"("portfolioId", "status");

-- CreateIndex
CREATE INDEX "Order_status_idx" ON "Order"("status");

-- CreateIndex
CREATE INDEX "Order_securityId_idx" ON "Order"("securityId");

-- CreateIndex
CREATE UNIQUE INDEX "OrderFill_transactionId_key" ON "OrderFill"("transactionId");

-- CreateIndex
CREATE INDEX "OrderFill_orderId_idx" ON "OrderFill"("orderId");

-- CreateIndex
CREATE UNIQUE INDEX "StressScenario_name_key" ON "StressScenario"("name");

-- CreateIndex
CREATE INDEX "StressRun_createdAt_idx" ON "StressRun"("createdAt");

-- CreateIndex
CREATE INDEX "StressRun_portfolioId_idx" ON "StressRun"("portfolioId");

-- AddForeignKey
ALTER TABLE "SecurityPrice" ADD CONSTRAINT "SecurityPrice_securityId_fkey" FOREIGN KEY ("securityId") REFERENCES "Security"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_portfolioId_fkey" FOREIGN KEY ("portfolioId") REFERENCES "Portfolio"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_securityId_fkey" FOREIGN KEY ("securityId") REFERENCES "Security"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderFill" ADD CONSTRAINT "OrderFill_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderFill" ADD CONSTRAINT "OrderFill_transactionId_fkey" FOREIGN KEY ("transactionId") REFERENCES "InvestmentTransaction"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StressRun" ADD CONSTRAINT "StressRun_scenarioId_fkey" FOREIGN KEY ("scenarioId") REFERENCES "StressScenario"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StressRun" ADD CONSTRAINT "StressRun_portfolioId_fkey" FOREIGN KEY ("portfolioId") REFERENCES "Portfolio"("id") ON DELETE SET NULL ON UPDATE CASCADE;

