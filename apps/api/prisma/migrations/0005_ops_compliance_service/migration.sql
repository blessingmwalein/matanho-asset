-- CreateEnum
CREATE TYPE "OpsPriority" AS ENUM ('LOW', 'NORMAL', 'HIGH', 'URGENT');

-- CreateEnum
CREATE TYPE "OpsCategory" AS ENUM ('RECONCILIATION', 'SETTLEMENT', 'CORPORATE_ACTION', 'CAPITAL_CALL', 'REPORTING', 'KYC', 'ACCOUNTING', 'OTHER');

-- CreateEnum
CREATE TYPE "OpsTaskStatus" AS ENUM ('OPEN', 'IN_PROGRESS', 'BLOCKED', 'DONE', 'CANCELLED');

-- CreateEnum
CREATE TYPE "SettlementStatus" AS ENUM ('PENDING', 'INSTRUCTED', 'SETTLED', 'FAILED');

-- CreateEnum
CREATE TYPE "CorporateActionType" AS ENUM ('DIVIDEND', 'SPLIT', 'RIGHTS', 'MERGER', 'OTHER');

-- CreateEnum
CREATE TYPE "CorporateActionStatus" AS ENUM ('ANNOUNCED', 'PROCESSED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "EntitlementStatus" AS ENUM ('PENDING', 'PAID', 'CANCELLED');

-- CreateEnum
CREATE TYPE "CaseType" AS ENUM ('LIMIT_BREACH', 'KYC_EXPIRY', 'AML_ALERT', 'COMPLAINT', 'OTHER');

-- CreateEnum
CREATE TYPE "CaseSeverity" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL');

-- CreateEnum
CREATE TYPE "CaseStatus" AS ENUM ('OPEN', 'IN_REVIEW', 'ESCALATED', 'CLOSED');

-- CreateEnum
CREATE TYPE "ServiceRequestStatus" AS ENUM ('OPEN', 'IN_PROGRESS', 'WAITING_CLIENT', 'RESOLVED', 'CLOSED');

-- CreateEnum
CREATE TYPE "SignatureStatus" AS ENUM ('PENDING', 'SIGNED', 'DECLINED', 'EXPIRED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ScheduleFrequency" AS ENUM ('WEEKLY', 'MONTHLY', 'QUARTERLY');

-- CreateEnum
CREATE TYPE "ReportRunStatus" AS ENUM ('SUCCEEDED', 'FAILED', 'SKIPPED');

-- CreateTable
CREATE TABLE "OperationsTask" (
    "id" TEXT NOT NULL,
    "ref" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "category" "OpsCategory" NOT NULL DEFAULT 'OTHER',
    "priority" "OpsPriority" NOT NULL DEFAULT 'NORMAL',
    "status" "OpsTaskStatus" NOT NULL DEFAULT 'OPEN',
    "dueAt" TIMESTAMP(3),
    "ownerId" TEXT,
    "dependsOnId" TEXT,
    "sourceType" TEXT,
    "sourceId" TEXT,
    "sourceKey" TEXT,
    "completedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OperationsTask_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Settlement" (
    "id" TEXT NOT NULL,
    "transactionId" TEXT NOT NULL,
    "portfolioId" TEXT NOT NULL,
    "securityId" TEXT,
    "side" "Side",
    "tradeDate" DATE NOT NULL,
    "settlementDate" DATE NOT NULL,
    "amount" DECIMAL(20,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "status" "SettlementStatus" NOT NULL DEFAULT 'PENDING',
    "counterparty" TEXT,
    "failReason" TEXT,
    "instructedAt" TIMESTAMP(3),
    "settledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Settlement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CorporateAction" (
    "id" TEXT NOT NULL,
    "ref" TEXT NOT NULL,
    "securityId" TEXT NOT NULL,
    "type" "CorporateActionType" NOT NULL DEFAULT 'DIVIDEND',
    "status" "CorporateActionStatus" NOT NULL DEFAULT 'ANNOUNCED',
    "exDate" DATE,
    "recordDate" DATE,
    "payDate" DATE,
    "ratePerShare" DECIMAL(20,6),
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "description" TEXT,
    "processedAt" TIMESTAMP(3),
    "processedById" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CorporateAction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CorporateActionEntitlement" (
    "id" TEXT NOT NULL,
    "actionId" TEXT NOT NULL,
    "portfolioId" TEXT NOT NULL,
    "quantity" DECIMAL(24,6) NOT NULL,
    "amount" DECIMAL(20,2) NOT NULL,
    "status" "EntitlementStatus" NOT NULL DEFAULT 'PENDING',
    "transactionId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CorporateActionEntitlement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ComplianceCase" (
    "id" TEXT NOT NULL,
    "ref" TEXT NOT NULL,
    "type" "CaseType" NOT NULL DEFAULT 'OTHER',
    "severity" "CaseSeverity" NOT NULL DEFAULT 'MEDIUM',
    "status" "CaseStatus" NOT NULL DEFAULT 'OPEN',
    "subject" TEXT NOT NULL,
    "detail" TEXT,
    "ownerId" TEXT,
    "dueAt" TIMESTAMP(3),
    "resolution" TEXT,
    "closedAt" TIMESTAMP(3),
    "closedById" TEXT,
    "sourceKey" TEXT,
    "entityType" TEXT,
    "entityId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ComplianceCase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ServiceRequest" (
    "id" TEXT NOT NULL,
    "ref" TEXT NOT NULL,
    "investorId" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "category" TEXT,
    "priority" "OpsPriority" NOT NULL DEFAULT 'NORMAL',
    "status" "ServiceRequestStatus" NOT NULL DEFAULT 'OPEN',
    "ownerId" TEXT,
    "slaDueAt" TIMESTAMP(3),
    "resolvedAt" TIMESTAMP(3),
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ServiceRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ServiceMessage" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "authorUserId" TEXT NOT NULL,
    "authorType" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "internal" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ServiceMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SignatureRequest" (
    "id" TEXT NOT NULL,
    "ref" TEXT NOT NULL,
    "investorId" TEXT NOT NULL,
    "documentId" TEXT,
    "title" TEXT NOT NULL,
    "instructions" TEXT,
    "status" "SignatureStatus" NOT NULL DEFAULT 'PENDING',
    "requestedById" TEXT NOT NULL,
    "dueAt" TIMESTAMP(3),
    "signedByUserId" TEXT,
    "signedName" TEXT,
    "signedAt" TIMESTAMP(3),
    "declinedReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SignatureRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReportSchedule" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "frequency" "ScheduleFrequency" NOT NULL DEFAULT 'MONTHLY',
    "dayOfWeek" INTEGER,
    "dayOfMonth" INTEGER,
    "portfolioId" TEXT,
    "investorId" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "nextRunAt" TIMESTAMP(3),
    "lastRunAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReportSchedule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReportRun" (
    "id" TEXT NOT NULL,
    "scheduleId" TEXT NOT NULL,
    "runDate" DATE NOT NULL,
    "status" "ReportRunStatus" NOT NULL,
    "documentId" TEXT,
    "message" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReportRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "OperationsTask_ref_key" ON "OperationsTask"("ref");

-- CreateIndex
CREATE UNIQUE INDEX "OperationsTask_sourceKey_key" ON "OperationsTask"("sourceKey");

-- CreateIndex
CREATE INDEX "OperationsTask_status_dueAt_idx" ON "OperationsTask"("status", "dueAt");

-- CreateIndex
CREATE INDEX "OperationsTask_ownerId_idx" ON "OperationsTask"("ownerId");

-- CreateIndex
CREATE UNIQUE INDEX "Settlement_transactionId_key" ON "Settlement"("transactionId");

-- CreateIndex
CREATE INDEX "Settlement_status_settlementDate_idx" ON "Settlement"("status", "settlementDate");

-- CreateIndex
CREATE INDEX "Settlement_portfolioId_idx" ON "Settlement"("portfolioId");

-- CreateIndex
CREATE UNIQUE INDEX "CorporateAction_ref_key" ON "CorporateAction"("ref");

-- CreateIndex
CREATE INDEX "CorporateAction_status_payDate_idx" ON "CorporateAction"("status", "payDate");

-- CreateIndex
CREATE INDEX "CorporateAction_securityId_idx" ON "CorporateAction"("securityId");

-- CreateIndex
CREATE UNIQUE INDEX "CorporateActionEntitlement_transactionId_key" ON "CorporateActionEntitlement"("transactionId");

-- CreateIndex
CREATE UNIQUE INDEX "CorporateActionEntitlement_actionId_portfolioId_key" ON "CorporateActionEntitlement"("actionId", "portfolioId");

-- CreateIndex
CREATE UNIQUE INDEX "ComplianceCase_ref_key" ON "ComplianceCase"("ref");

-- CreateIndex
CREATE UNIQUE INDEX "ComplianceCase_sourceKey_key" ON "ComplianceCase"("sourceKey");

-- CreateIndex
CREATE INDEX "ComplianceCase_status_severity_idx" ON "ComplianceCase"("status", "severity");

-- CreateIndex
CREATE INDEX "ComplianceCase_ownerId_idx" ON "ComplianceCase"("ownerId");

-- CreateIndex
CREATE UNIQUE INDEX "ServiceRequest_ref_key" ON "ServiceRequest"("ref");

-- CreateIndex
CREATE INDEX "ServiceRequest_investorId_status_idx" ON "ServiceRequest"("investorId", "status");

-- CreateIndex
CREATE INDEX "ServiceRequest_status_slaDueAt_idx" ON "ServiceRequest"("status", "slaDueAt");

-- CreateIndex
CREATE INDEX "ServiceMessage_requestId_createdAt_idx" ON "ServiceMessage"("requestId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "SignatureRequest_ref_key" ON "SignatureRequest"("ref");

-- CreateIndex
CREATE INDEX "SignatureRequest_investorId_status_idx" ON "SignatureRequest"("investorId", "status");

-- CreateIndex
CREATE INDEX "ReportSchedule_isActive_nextRunAt_idx" ON "ReportSchedule"("isActive", "nextRunAt");

-- CreateIndex
CREATE UNIQUE INDEX "ReportRun_scheduleId_runDate_key" ON "ReportRun"("scheduleId", "runDate");

-- AddForeignKey
ALTER TABLE "OperationsTask" ADD CONSTRAINT "OperationsTask_dependsOnId_fkey" FOREIGN KEY ("dependsOnId") REFERENCES "OperationsTask"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Settlement" ADD CONSTRAINT "Settlement_transactionId_fkey" FOREIGN KEY ("transactionId") REFERENCES "InvestmentTransaction"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Settlement" ADD CONSTRAINT "Settlement_portfolioId_fkey" FOREIGN KEY ("portfolioId") REFERENCES "Portfolio"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CorporateAction" ADD CONSTRAINT "CorporateAction_securityId_fkey" FOREIGN KEY ("securityId") REFERENCES "Security"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CorporateActionEntitlement" ADD CONSTRAINT "CorporateActionEntitlement_actionId_fkey" FOREIGN KEY ("actionId") REFERENCES "CorporateAction"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CorporateActionEntitlement" ADD CONSTRAINT "CorporateActionEntitlement_portfolioId_fkey" FOREIGN KEY ("portfolioId") REFERENCES "Portfolio"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CorporateActionEntitlement" ADD CONSTRAINT "CorporateActionEntitlement_transactionId_fkey" FOREIGN KEY ("transactionId") REFERENCES "InvestmentTransaction"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceRequest" ADD CONSTRAINT "ServiceRequest_investorId_fkey" FOREIGN KEY ("investorId") REFERENCES "Investor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceMessage" ADD CONSTRAINT "ServiceMessage_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "ServiceRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SignatureRequest" ADD CONSTRAINT "SignatureRequest_investorId_fkey" FOREIGN KEY ("investorId") REFERENCES "Investor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportRun" ADD CONSTRAINT "ReportRun_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "ReportSchedule"("id") ON DELETE CASCADE ON UPDATE CASCADE;

