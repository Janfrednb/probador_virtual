-- AlterTable
ALTER TABLE "ShoppingItem" ADD COLUMN     "boughtAt" TIMESTAMP(3),
ADD COLUMN     "color" TEXT,
ADD COLUMN     "evaluationId" UUID,
ADD COLUMN     "fabric" TEXT,
ADD COLUMN     "formality" INTEGER,
ADD COLUMN     "pattern" TEXT,
ADD COLUMN     "pricePaidCop" INTEGER,
ADD COLUMN     "source" TEXT NOT NULL DEFAULT 'AI',
ADD COLUMN     "subcategory" TEXT;

