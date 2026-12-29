-- AlterTable
ALTER TABLE "FavoriteLook" ADD COLUMN     "recreation" JSONB,
ADD COLUMN     "recreationStatus" "JobStatus",
ADD COLUMN     "sourceUrl" TEXT;

-- AlterTable
ALTER TABLE "Garment" ADD COLUMN     "customCategoryId" UUID;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "aiPrefs" JSONB;

-- CreateTable
CREATE TABLE "ClosetCategory" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "base" "GarmentCategory" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClosetCategory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChatMessage" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "role" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "payload" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ClosetCategory_userId_name_key" ON "ClosetCategory"("userId", "name");

-- CreateIndex
CREATE INDEX "ChatMessage_userId_createdAt_idx" ON "ChatMessage"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "Garment_customCategoryId_idx" ON "Garment"("customCategoryId");

-- AddForeignKey
ALTER TABLE "Garment" ADD CONSTRAINT "Garment_customCategoryId_fkey" FOREIGN KEY ("customCategoryId") REFERENCES "ClosetCategory"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClosetCategory" ADD CONSTRAINT "ClosetCategory_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- RLS: el cliente nunca lee estas tablas directo (todo pasa por la API).
ALTER TABLE "ClosetCategory" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ChatMessage" ENABLE ROW LEVEL SECURITY;
