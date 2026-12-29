-- AlterTable
ALTER TABLE "User" ADD COLUMN     "tryOnEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "tryOnEnabledAt" TIMESTAMP(3);

