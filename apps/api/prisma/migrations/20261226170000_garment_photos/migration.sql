-- AlterTable
ALTER TABLE "Garment" ADD COLUMN     "designDetails" TEXT,
ADD COLUMN     "extraPhotoPaths" TEXT[] DEFAULT ARRAY[]::TEXT[];

