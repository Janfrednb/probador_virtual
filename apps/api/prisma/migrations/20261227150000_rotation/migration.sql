-- AlterTable
ALTER TABLE "Garment" ADD COLUMN     "analysis" JSONB,
ADD COLUMN     "analysisStatus" "JobStatus",
ADD COLUMN     "analyzedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "alertsCheckedAt" TIMESTAMP(3);

