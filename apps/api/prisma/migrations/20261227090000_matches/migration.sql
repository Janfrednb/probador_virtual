-- AlterTable
ALTER TABLE "WeeklyPlan" ADD COLUMN     "planError" TEXT,
ADD COLUMN     "planNote" TEXT,
ADD COLUMN     "planStatus" "JobStatus" NOT NULL DEFAULT 'PENDING',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "WeeklyPlanDay" ADD COLUMN     "why" TEXT;

-- CreateTable
CREATE TABLE "MatchCard" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "outfitId" UUID NOT NULL,
    "filterKey" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "name" TEXT,
    "explanation" TEXT,
    "protagonist" TEXT,
    "swapNote" TEXT,
    "source" TEXT NOT NULL,
    "action" "SwipeAction",
    "swipedAt" TIMESTAMP(3),
    "madeFavorite" BOOLEAN NOT NULL DEFAULT false,
    "swipeEventId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MatchCard_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MatchDeck" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "filterKey" TEXT NOT NULL,
    "status" "JobStatus" NOT NULL DEFAULT 'PENDING',
    "exhausted" BOOLEAN NOT NULL DEFAULT false,
    "error" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MatchDeck_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MatchCard_userId_filterKey_swipedAt_idx" ON "MatchCard"("userId", "filterKey", "swipedAt");

-- CreateIndex
CREATE INDEX "MatchCard_outfitId_idx" ON "MatchCard"("outfitId");

-- CreateIndex
CREATE UNIQUE INDEX "MatchDeck_userId_filterKey_key" ON "MatchDeck"("userId", "filterKey");

-- CreateIndex
CREATE INDEX "WeeklyPlanDay_outfitId_idx" ON "WeeklyPlanDay"("outfitId");

-- AddForeignKey
ALTER TABLE "MatchCard" ADD CONSTRAINT "MatchCard_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MatchCard" ADD CONSTRAINT "MatchCard_outfitId_fkey" FOREIGN KEY ("outfitId") REFERENCES "Outfit"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MatchDeck" ADD CONSTRAINT "MatchDeck_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Solo la API (rol de servicio) toca estas tablas.
ALTER TABLE "MatchCard" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "MatchDeck" ENABLE ROW LEVEL SECURITY;
