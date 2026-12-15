-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "ClimateType" AS ENUM ('TEMPLADO_LLUVIOSO', 'CALIDO', 'FRIO', 'CALIDO_HUMEDO');

-- CreateEnum
CREATE TYPE "BodyPhotoType" AS ENUM ('BODY_FRONT', 'BODY_SIDE', 'FACE_FRONT', 'FACE_PROFILE');

-- CreateEnum
CREATE TYPE "GarmentCategory" AS ENUM ('TOP', 'BOTTOM', 'OUTERWEAR', 'SHOES', 'ACCESSORY');

-- CreateEnum
CREATE TYPE "GarmentFit" AS ENUM ('SLIM', 'REGULAR', 'RELAXED', 'BOXY', 'OVERSIZE');

-- CreateEnum
CREATE TYPE "GarmentStatus" AS ENUM ('DRAFT', 'ACTIVE', 'TO_FIX', 'TO_SELL', 'TO_GIVE', 'SOLD', 'GIVEN');

-- CreateEnum
CREATE TYPE "TagSource" AS ENUM ('NONE', 'AI', 'MANUAL');

-- CreateEnum
CREATE TYPE "JobStatus" AS ENUM ('PENDING', 'PROCESSING', 'READY', 'ERROR');

-- CreateEnum
CREATE TYPE "OutfitOrigin" AS ENUM ('AI', 'MANUAL', 'EVALUATION');

-- CreateEnum
CREATE TYPE "Occasion" AS ENUM ('ESTUDIO', 'CLIENTES', 'SALIDA', 'CASUAL', 'EVENTO', 'DEPORTE');

-- CreateEnum
CREATE TYPE "SwipeAction" AS ENUM ('LIKE', 'DISLIKE', 'SKIP');

-- CreateEnum
CREATE TYPE "EvaluationType" AS ENUM ('OUTFIT', 'PURCHASE', 'HAIR_BEARD', 'STYLE_PROFILE', 'FORGOTTEN_GARMENT');

-- CreateEnum
CREATE TYPE "ShoppingStatus" AS ENUM ('SUGGESTED', 'PLANNED', 'BOUGHT', 'DISCARDED');

-- CreateEnum
CREATE TYPE "AlertType" AS ENUM ('ROTATE_30D', 'DECIDE_90D');

-- CreateEnum
CREATE TYPE "AlertStatus" AS ENUM ('OPEN', 'SNOOZED', 'RESOLVED');

-- CreateTable
CREATE TABLE "User" (
    "id" UUID NOT NULL,
    "authId" TEXT NOT NULL,
    "displayName" TEXT,
    "heightCm" INTEGER,
    "sizes" JSONB,
    "monthlyBudgetCop" INTEGER NOT NULL DEFAULT 100000,
    "city" TEXT NOT NULL DEFAULT 'Medellín',
    "country" TEXT NOT NULL DEFAULT 'CO',
    "climate" "ClimateType" NOT NULL DEFAULT 'TEMPLADO_LLUVIOSO',
    "timezone" TEXT NOT NULL DEFAULT 'America/Bogota',
    "weeklyOccasions" JSONB,
    "stylesLiked" TEXT[],
    "stylesDisliked" TEXT[],
    "references" TEXT[],
    "preferredStores" TEXT[],
    "consents" JSONB,
    "dailyTryOnLimit" INTEGER NOT NULL DEFAULT 15,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StyleProfile" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "proportions" JSONB NOT NULL,
    "colorimetry" JSONB NOT NULL,
    "faceShape" TEXT,
    "targetStyle" TEXT NOT NULL,
    "priorities" TEXT[],
    "rules" JSONB NOT NULL,
    "learnedTastes" JSONB,
    "summary" TEXT,
    "aiVersion" TEXT,
    "editedByUser" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StyleProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BodyPhoto" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "type" "BodyPhotoType" NOT NULL,
    "storagePath" TEXT NOT NULL,
    "isPrimary" BOOLEAN NOT NULL DEFAULT false,
    "takenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BodyPhoto_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GarmentCodeCounter" (
    "userId" UUID NOT NULL,
    "prefix" TEXT NOT NULL,
    "next" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "GarmentCodeCounter_pkey" PRIMARY KEY ("userId","prefix")
);

-- CreateTable
CREATE TABLE "Garment" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "code" TEXT,
    "category" "GarmentCategory",
    "subcategory" TEXT,
    "primaryColor" TEXT,
    "colorHex" TEXT,
    "secondaryColors" TEXT[],
    "pattern" TEXT,
    "fit" "GarmentFit",
    "fabric" TEXT,
    "formality" INTEGER,
    "seasons" TEXT[],
    "usageNotes" TEXT,
    "aiTags" JSONB,
    "tagsSource" "TagSource" NOT NULL DEFAULT 'NONE',
    "tagStatus" "JobStatus" NOT NULL DEFAULT 'PENDING',
    "tagHash" TEXT,
    "brand" TEXT,
    "size" TEXT,
    "priceCop" INTEGER,
    "purchasedAt" TIMESTAMP(3),
    "photoPath" TEXT NOT NULL,
    "cutoutPath" TEXT,
    "cutoutStatus" "JobStatus" NOT NULL DEFAULT 'PENDING',
    "status" "GarmentStatus" NOT NULL DEFAULT 'DRAFT',
    "statusChangedAt" TIMESTAMP(3),
    "notes" TEXT,
    "marketplaceText" TEXT,
    "lastWornAt" TIMESTAMP(3),
    "wearCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Garment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Outfit" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "name" TEXT,
    "occasion" "Occasion",
    "weather" TEXT,
    "origin" "OutfitOrigin" NOT NULL,
    "isFavorite" BOOLEAN NOT NULL DEFAULT false,
    "explanation" TEXT,
    "signature" TEXT NOT NULL,
    "score" DOUBLE PRECISION,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Outfit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OutfitItem" (
    "outfitId" UUID NOT NULL,
    "garmentId" UUID NOT NULL,
    "layer" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "OutfitItem_pkey" PRIMARY KEY ("outfitId","garmentId")
);

-- CreateTable
CREATE TABLE "TryOnImage" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "outfitId" UUID NOT NULL,
    "bodyPhotoId" UUID,
    "kind" TEXT NOT NULL,
    "provider" TEXT,
    "status" "JobStatus" NOT NULL DEFAULT 'PENDING',
    "storagePath" TEXT,
    "errorMessage" TEXT,
    "costUsd" DECIMAL(8,4),
    "latencyMs" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "readyAt" TIMESTAMP(3),

    CONSTRAINT "TryOnImage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SwipeEvent" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "outfitId" UUID NOT NULL,
    "action" "SwipeAction" NOT NULL,
    "filters" JSONB,
    "dwellMs" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SwipeEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WearLog" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "outfitId" UUID,
    "wornOn" DATE NOT NULL,
    "photoPath" TEXT,
    "occasion" "Occasion",
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WearLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WearLogItem" (
    "wearLogId" UUID NOT NULL,
    "garmentId" UUID NOT NULL,

    CONSTRAINT "WearLogItem_pkey" PRIMARY KEY ("wearLogId","garmentId")
);

-- CreateTable
CREATE TABLE "Alert" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "garmentId" UUID NOT NULL,
    "type" "AlertType" NOT NULL,
    "status" "AlertStatus" NOT NULL DEFAULT 'OPEN',
    "snoozedTo" TIMESTAMP(3),
    "resolution" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Alert_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Evaluation" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "type" "EvaluationType" NOT NULL,
    "photoPaths" TEXT[],
    "input" JSONB,
    "result" JSONB,
    "status" "JobStatus" NOT NULL DEFAULT 'PENDING',
    "verdict" TEXT,
    "outfitId" UUID,
    "promptVersion" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Evaluation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShoppingItem" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "description" TEXT NOT NULL,
    "category" "GarmentCategory" NOT NULL,
    "priority" INTEGER NOT NULL,
    "impactScore" DOUBLE PRECISION,
    "combinesWith" TEXT[],
    "priceMinCop" INTEGER,
    "priceMaxCop" INTEGER,
    "stores" TEXT[],
    "plannedMonth" DATE,
    "status" "ShoppingStatus" NOT NULL DEFAULT 'SUGGESTED',
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShoppingItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WeeklyPlan" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "weekStart" DATE NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WeeklyPlan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WeeklyPlanDay" (
    "id" UUID NOT NULL,
    "planId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "occasion" "Occasion",
    "outfitId" UUID,

    CONSTRAINT "WeeklyPlanDay_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TagCache" (
    "tagHash" TEXT NOT NULL,
    "result" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TagCache_pkey" PRIMARY KEY ("tagHash")
);

-- CreateTable
CREATE TABLE "AiCallLog" (
    "id" UUID NOT NULL,
    "userId" UUID,
    "task" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "promptVersion" TEXT NOT NULL,
    "inputTokens" INTEGER NOT NULL,
    "cacheReadTokens" INTEGER NOT NULL DEFAULT 0,
    "cacheWriteTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL,
    "latencyMs" INTEGER NOT NULL,
    "stopReason" TEXT,
    "ok" BOOLEAN NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiCallLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_authId_key" ON "User"("authId");

-- CreateIndex
CREATE UNIQUE INDEX "StyleProfile_userId_key" ON "StyleProfile"("userId");

-- CreateIndex
CREATE INDEX "BodyPhoto_userId_type_idx" ON "BodyPhoto"("userId", "type");

-- CreateIndex
CREATE INDEX "Garment_userId_category_status_idx" ON "Garment"("userId", "category", "status");

-- CreateIndex
CREATE INDEX "Garment_userId_lastWornAt_idx" ON "Garment"("userId", "lastWornAt");

-- CreateIndex
CREATE INDEX "Garment_tagHash_idx" ON "Garment"("tagHash");

-- CreateIndex
CREATE UNIQUE INDEX "Garment_userId_code_key" ON "Garment"("userId", "code");

-- CreateIndex
CREATE INDEX "Outfit_userId_isFavorite_idx" ON "Outfit"("userId", "isFavorite");

-- CreateIndex
CREATE UNIQUE INDEX "Outfit_userId_signature_key" ON "Outfit"("userId", "signature");

-- CreateIndex
CREATE INDEX "OutfitItem_garmentId_idx" ON "OutfitItem"("garmentId");

-- CreateIndex
CREATE INDEX "TryOnImage_userId_createdAt_idx" ON "TryOnImage"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "TryOnImage_outfitId_bodyPhotoId_kind_key" ON "TryOnImage"("outfitId", "bodyPhotoId", "kind");

-- CreateIndex
CREATE INDEX "SwipeEvent_userId_createdAt_idx" ON "SwipeEvent"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "SwipeEvent_outfitId_idx" ON "SwipeEvent"("outfitId");

-- CreateIndex
CREATE INDEX "WearLog_userId_wornOn_idx" ON "WearLog"("userId", "wornOn");

-- CreateIndex
CREATE INDEX "WearLogItem_garmentId_idx" ON "WearLogItem"("garmentId");

-- CreateIndex
CREATE INDEX "Alert_garmentId_type_status_idx" ON "Alert"("garmentId", "type", "status");

-- CreateIndex
CREATE INDEX "Alert_userId_status_idx" ON "Alert"("userId", "status");

-- CreateIndex
CREATE INDEX "Evaluation_userId_type_createdAt_idx" ON "Evaluation"("userId", "type", "createdAt");

-- CreateIndex
CREATE INDEX "ShoppingItem_userId_status_priority_idx" ON "ShoppingItem"("userId", "status", "priority");

-- CreateIndex
CREATE UNIQUE INDEX "WeeklyPlan_userId_weekStart_key" ON "WeeklyPlan"("userId", "weekStart");

-- CreateIndex
CREATE UNIQUE INDEX "WeeklyPlanDay_planId_date_key" ON "WeeklyPlanDay"("planId", "date");

-- CreateIndex
CREATE INDEX "AiCallLog_userId_createdAt_idx" ON "AiCallLog"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "AiCallLog_task_createdAt_idx" ON "AiCallLog"("task", "createdAt");

-- AddForeignKey
ALTER TABLE "StyleProfile" ADD CONSTRAINT "StyleProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BodyPhoto" ADD CONSTRAINT "BodyPhoto_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GarmentCodeCounter" ADD CONSTRAINT "GarmentCodeCounter_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Garment" ADD CONSTRAINT "Garment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Outfit" ADD CONSTRAINT "Outfit_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OutfitItem" ADD CONSTRAINT "OutfitItem_outfitId_fkey" FOREIGN KEY ("outfitId") REFERENCES "Outfit"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OutfitItem" ADD CONSTRAINT "OutfitItem_garmentId_fkey" FOREIGN KEY ("garmentId") REFERENCES "Garment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TryOnImage" ADD CONSTRAINT "TryOnImage_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TryOnImage" ADD CONSTRAINT "TryOnImage_outfitId_fkey" FOREIGN KEY ("outfitId") REFERENCES "Outfit"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TryOnImage" ADD CONSTRAINT "TryOnImage_bodyPhotoId_fkey" FOREIGN KEY ("bodyPhotoId") REFERENCES "BodyPhoto"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SwipeEvent" ADD CONSTRAINT "SwipeEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SwipeEvent" ADD CONSTRAINT "SwipeEvent_outfitId_fkey" FOREIGN KEY ("outfitId") REFERENCES "Outfit"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WearLog" ADD CONSTRAINT "WearLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WearLog" ADD CONSTRAINT "WearLog_outfitId_fkey" FOREIGN KEY ("outfitId") REFERENCES "Outfit"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WearLogItem" ADD CONSTRAINT "WearLogItem_wearLogId_fkey" FOREIGN KEY ("wearLogId") REFERENCES "WearLog"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WearLogItem" ADD CONSTRAINT "WearLogItem_garmentId_fkey" FOREIGN KEY ("garmentId") REFERENCES "Garment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Alert" ADD CONSTRAINT "Alert_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Evaluation" ADD CONSTRAINT "Evaluation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Evaluation" ADD CONSTRAINT "Evaluation_outfitId_fkey" FOREIGN KEY ("outfitId") REFERENCES "Outfit"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShoppingItem" ADD CONSTRAINT "ShoppingItem_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WeeklyPlan" ADD CONSTRAINT "WeeklyPlan_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WeeklyPlanDay" ADD CONSTRAINT "WeeklyPlanDay_planId_fkey" FOREIGN KEY ("planId") REFERENCES "WeeklyPlan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WeeklyPlanDay" ADD CONSTRAINT "WeeklyPlanDay_outfitId_fkey" FOREIGN KEY ("outfitId") REFERENCES "Outfit"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiCallLog" ADD CONSTRAINT "AiCallLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- ───────────── Añadido a mano (Prisma no lo expresa en el schema) ─────────────

-- Una sola alerta OPEN por prenda y tipo.
CREATE UNIQUE INDEX "Alert_garmentId_type_open_key" ON "Alert"("garmentId", "type") WHERE "status" = 'OPEN';

-- RLS activado sin políticas: la Data API de Supabase (anon/authenticated) no ve nada.
-- Todo el acceso pasa por la API, que conecta como dueño de las tablas y no se ve afectada.
ALTER TABLE "User" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "StyleProfile" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "BodyPhoto" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "GarmentCodeCounter" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Garment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Outfit" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "OutfitItem" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "TryOnImage" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SwipeEvent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "WearLog" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "WearLogItem" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Alert" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Evaluation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ShoppingItem" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "WeeklyPlan" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "WeeklyPlanDay" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "TagCache" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AiCallLog" ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF to_regclass('public."_prisma_migrations"') IS NOT NULL THEN
    ALTER TABLE "_prisma_migrations" ENABLE ROW LEVEL SECURITY;
  END IF;
END $$;
