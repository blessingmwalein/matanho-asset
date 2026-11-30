-- CreateEnum
CREATE TYPE "CashAccountStatus" AS ENUM ('ACTIVE', 'FROZEN', 'CLOSED');

-- CreateEnum
CREATE TYPE "JournalStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'POSTED', 'REJECTED', 'REVERSED');

-- CreateEnum
CREATE TYPE "JournalSource" AS ENUM ('OPENING_BALANCE', 'ORDER_SETTLEMENT', 'CLIENT_DEPOSIT', 'CLIENT_WITHDRAWAL', 'DIVIDEND', 'EXTERNAL_FEE', 'MANUAL_ADJUSTMENT', 'BANK_STATEMENT', 'REVERSAL');

-- CreateEnum
CREATE TYPE "ReservationStatus" AS ENUM ('ACTIVE', 'RELEASED', 'CONSUMED');

-- CreateEnum
CREATE TYPE "CashHoldKind" AS ENUM ('COMPLIANCE', 'LEGAL', 'OPERATIONAL');

-- CreateEnum
CREATE TYPE "WithdrawalStatus" AS ENUM ('PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "StatementLineMatch" AS ENUM ('UNMATCHED', 'SUGGESTED', 'MATCHED', 'IGNORED');

-- CreateTable
CREATE TABLE "CashAccount" (
    "id" TEXT NOT NULL,
    "ref" TEXT NOT NULL,
    "portfolioId" TEXT NOT NULL,
    "investorId" TEXT NOT NULL,
    "custodianAccountId" TEXT,
    "name" TEXT NOT NULL,
    "maskedNumber" TEXT,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "status" "CashAccountStatus" NOT NULL DEFAULT 'ACTIVE',
    "minimumBuffer" DECIMAL(20,2) NOT NULL DEFAULT 0,
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CashAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LedgerJournal" (
    "id" TEXT NOT NULL,
    "ref" TEXT NOT NULL,
    "cashAccountId" TEXT NOT NULL,
    "source" "JournalSource" NOT NULL,
    "sourceRef" TEXT,
    "transactionId" TEXT,
    "orderId" TEXT,
    "description" TEXT NOT NULL,
    "valueDate" DATE NOT NULL,
    "postedAt" TIMESTAMP(3),
    "status" "JournalStatus" NOT NULL DEFAULT 'DRAFT',
    "makerId" TEXT NOT NULL,
    "checkerId" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "evidenceRef" TEXT,
    "reversalOfId" TEXT,
    "reversedById" TEXT,
    "reconStatus" TEXT NOT NULL DEFAULT 'UNMATCHED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LedgerJournal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LedgerLine" (
    "id" TEXT NOT NULL,
    "journalId" TEXT NOT NULL,
    "cashAccountId" TEXT NOT NULL,
    "account" TEXT NOT NULL,
    "isCashLine" BOOLEAN NOT NULL DEFAULT false,
    "debit" DECIMAL(20,2) NOT NULL DEFAULT 0,
    "credit" DECIMAL(20,2) NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LedgerLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CashReservation" (
    "id" TEXT NOT NULL,
    "ref" TEXT NOT NULL,
    "cashAccountId" TEXT NOT NULL,
    "orderId" TEXT,
    "amount" DECIMAL(20,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "status" "ReservationStatus" NOT NULL DEFAULT 'ACTIVE',
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "releasedAt" TIMESTAMP(3),
    "releaseReason" TEXT,
    "consumedJournalId" TEXT,

    CONSTRAINT "CashReservation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CashHold" (
    "id" TEXT NOT NULL,
    "cashAccountId" TEXT NOT NULL,
    "kind" "CashHoldKind" NOT NULL,
    "amount" DECIMAL(20,2) NOT NULL,
    "reason" TEXT NOT NULL,
    "placedById" TEXT NOT NULL,
    "placedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "releasedById" TEXT,
    "releasedAt" TIMESTAMP(3),
    "releaseReason" TEXT,

    CONSTRAINT "CashHold_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Withdrawal" (
    "id" TEXT NOT NULL,
    "ref" TEXT NOT NULL,
    "cashAccountId" TEXT NOT NULL,
    "amount" DECIMAL(20,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "beneficiaryName" TEXT NOT NULL,
    "beneficiaryBank" TEXT NOT NULL,
    "beneficiaryAccountMasked" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "valueDate" DATE NOT NULL,
    "status" "WithdrawalStatus" NOT NULL DEFAULT 'PENDING_APPROVAL',
    "requestedById" TEXT NOT NULL,
    "approvedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "journalId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Withdrawal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BankStatementImport" (
    "id" TEXT NOT NULL,
    "ref" TEXT NOT NULL,
    "cashAccountId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "asOf" DATE NOT NULL,
    "openingBalance" DECIMAL(20,2),
    "closingBalance" DECIMAL(20,2),
    "lineCount" INTEGER NOT NULL DEFAULT 0,
    "matchedCount" INTEGER NOT NULL DEFAULT 0,
    "importedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BankStatementImport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BankStatementLine" (
    "id" TEXT NOT NULL,
    "importId" TEXT NOT NULL,
    "valueDate" DATE NOT NULL,
    "description" TEXT NOT NULL,
    "reference" TEXT,
    "amount" DECIMAL(20,2) NOT NULL,
    "matchStatus" "StatementLineMatch" NOT NULL DEFAULT 'UNMATCHED',
    "matchedJournalId" TEXT,
    "suggestionScore" DECIMAL(5,4),

    CONSTRAINT "BankStatementLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CashAccount_ref_key" ON "CashAccount"("ref");

-- CreateIndex
CREATE INDEX "CashAccount_investorId_idx" ON "CashAccount"("investorId");

-- CreateIndex
CREATE UNIQUE INDEX "CashAccount_portfolioId_currency_key" ON "CashAccount"("portfolioId", "currency");

-- CreateIndex
CREATE UNIQUE INDEX "LedgerJournal_ref_key" ON "LedgerJournal"("ref");

-- CreateIndex
CREATE UNIQUE INDEX "LedgerJournal_transactionId_key" ON "LedgerJournal"("transactionId");

-- CreateIndex
CREATE UNIQUE INDEX "LedgerJournal_reversalOfId_key" ON "LedgerJournal"("reversalOfId");

-- CreateIndex
CREATE INDEX "LedgerJournal_cashAccountId_valueDate_idx" ON "LedgerJournal"("cashAccountId", "valueDate");

-- CreateIndex
CREATE INDEX "LedgerJournal_status_idx" ON "LedgerJournal"("status");

-- CreateIndex
CREATE INDEX "LedgerJournal_orderId_idx" ON "LedgerJournal"("orderId");

-- CreateIndex
CREATE INDEX "LedgerLine_journalId_idx" ON "LedgerLine"("journalId");

-- CreateIndex
CREATE INDEX "LedgerLine_cashAccountId_isCashLine_idx" ON "LedgerLine"("cashAccountId", "isCashLine");

-- CreateIndex
CREATE UNIQUE INDEX "CashReservation_ref_key" ON "CashReservation"("ref");

-- CreateIndex
CREATE UNIQUE INDEX "CashReservation_orderId_key" ON "CashReservation"("orderId");

-- CreateIndex
CREATE INDEX "CashReservation_cashAccountId_status_idx" ON "CashReservation"("cashAccountId", "status");

-- CreateIndex
CREATE INDEX "CashHold_cashAccountId_releasedAt_idx" ON "CashHold"("cashAccountId", "releasedAt");

-- CreateIndex
CREATE UNIQUE INDEX "Withdrawal_ref_key" ON "Withdrawal"("ref");

-- CreateIndex
CREATE UNIQUE INDEX "Withdrawal_journalId_key" ON "Withdrawal"("journalId");

-- CreateIndex
CREATE INDEX "Withdrawal_cashAccountId_status_idx" ON "Withdrawal"("cashAccountId", "status");

-- CreateIndex
CREATE INDEX "Withdrawal_status_idx" ON "Withdrawal"("status");

-- CreateIndex
CREATE UNIQUE INDEX "BankStatementImport_ref_key" ON "BankStatementImport"("ref");

-- CreateIndex
CREATE INDEX "BankStatementImport_cashAccountId_asOf_idx" ON "BankStatementImport"("cashAccountId", "asOf");

-- CreateIndex
CREATE INDEX "BankStatementLine_importId_idx" ON "BankStatementLine"("importId");

-- CreateIndex
CREATE INDEX "BankStatementLine_matchStatus_idx" ON "BankStatementLine"("matchStatus");

-- AddForeignKey
ALTER TABLE "CashAccount" ADD CONSTRAINT "CashAccount_portfolioId_fkey" FOREIGN KEY ("portfolioId") REFERENCES "Portfolio"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashAccount" ADD CONSTRAINT "CashAccount_investorId_fkey" FOREIGN KEY ("investorId") REFERENCES "Investor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerJournal" ADD CONSTRAINT "LedgerJournal_cashAccountId_fkey" FOREIGN KEY ("cashAccountId") REFERENCES "CashAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerLine" ADD CONSTRAINT "LedgerLine_journalId_fkey" FOREIGN KEY ("journalId") REFERENCES "LedgerJournal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerLine" ADD CONSTRAINT "LedgerLine_cashAccountId_fkey" FOREIGN KEY ("cashAccountId") REFERENCES "CashAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashReservation" ADD CONSTRAINT "CashReservation_cashAccountId_fkey" FOREIGN KEY ("cashAccountId") REFERENCES "CashAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashHold" ADD CONSTRAINT "CashHold_cashAccountId_fkey" FOREIGN KEY ("cashAccountId") REFERENCES "CashAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Withdrawal" ADD CONSTRAINT "Withdrawal_cashAccountId_fkey" FOREIGN KEY ("cashAccountId") REFERENCES "CashAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BankStatementImport" ADD CONSTRAINT "BankStatementImport_cashAccountId_fkey" FOREIGN KEY ("cashAccountId") REFERENCES "CashAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BankStatementLine" ADD CONSTRAINT "BankStatementLine_importId_fkey" FOREIGN KEY ("importId") REFERENCES "BankStatementImport"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BankStatementLine" ADD CONSTRAINT "BankStatementLine_matchedJournalId_fkey" FOREIGN KEY ("matchedJournalId") REFERENCES "LedgerJournal"("id") ON DELETE SET NULL ON UPDATE CASCADE;

