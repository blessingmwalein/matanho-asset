-- AlterTable
ALTER TABLE "Document" ADD COLUMN     "approvedVersionNo" INTEGER;

-- AlterTable
ALTER TABLE "ReconciliationException" ADD COLUMN     "proposedAt" TIMESTAMP(3),
ADD COLUMN     "proposedById" TEXT,
ADD COLUMN     "proposedByName" TEXT,
ADD COLUMN     "proposedCode" TEXT,
ADD COLUMN     "proposedEvidenceRef" TEXT,
ADD COLUMN     "proposedNote" TEXT,
ADD COLUMN     "reopenCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "reopenedAt" TIMESTAMP(3),
ADD COLUMN     "resolutionCode" TEXT;

