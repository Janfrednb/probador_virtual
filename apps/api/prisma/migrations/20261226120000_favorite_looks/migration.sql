-- CreateTable
CREATE TABLE "FavoriteLook" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "photoPath" TEXT NOT NULL,
    "status" "JobStatus" NOT NULL DEFAULT 'PENDING',
    "result" JSONB,
    "outfitId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FavoriteLook_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FavoriteLook_userId_createdAt_idx" ON "FavoriteLook"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "FavoriteLook" ADD CONSTRAINT "FavoriteLook_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FavoriteLook" ADD CONSTRAINT "FavoriteLook_outfitId_fkey" FOREIGN KEY ("outfitId") REFERENCES "Outfit"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- RLS activo sin políticas (solo la API accede).
ALTER TABLE "FavoriteLook" ENABLE ROW LEVEL SECURITY;
