-- CreateTable
CREATE TABLE "ProfileGeneration" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "status" "JobStatus" NOT NULL DEFAULT 'PENDING',
    "result" JSONB,
    "error" TEXT,
    "aiVersion" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProfileGeneration_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ProfileGeneration_userId_key" ON "ProfileGeneration"("userId");

-- AddForeignKey
ALTER TABLE "ProfileGeneration" ADD CONSTRAINT "ProfileGeneration_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- RLS activo sin políticas (solo la API accede).
ALTER TABLE "ProfileGeneration" ENABLE ROW LEVEL SECURITY;
