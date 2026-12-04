-- CreateEnum
CREATE TYPE "AssetCollection" AS ENUM ('SUBRACE', 'AEVARYN', 'VAEL_UNAR');

-- CreateEnum
CREATE TYPE "AssetVersionStatus" AS ENUM ('GENERATED', 'IN_REVIEW', 'APPROVED', 'REJECTED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "AssetSource" AS ENUM ('GENERATED', 'UPLOADED');

-- CreateEnum
CREATE TYPE "BatchStatus" AS ENUM ('AWAITING_APPROVAL', 'APPROVED', 'RUNNING', 'DONE', 'CANCELLED');

-- CreateEnum
CREATE TYPE "JobStatus" AS ENUM ('QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELLED');

-- CreateTable
CREATE TABLE "Asset" (
    "id" TEXT NOT NULL,
    "collection" "AssetCollection" NOT NULL DEFAULT 'SUBRACE',
    "scopeKey" TEXT NOT NULL,
    "kingdomId" TEXT,
    "group" TEXT NOT NULL,
    "slot" TEXT NOT NULL,
    "tier" INTEGER NOT NULL DEFAULT 0,
    "view" TEXT NOT NULL DEFAULT 'master',
    "name" TEXT NOT NULL,
    "description" TEXT,
    "visibility" "Visibility" NOT NULL DEFAULT 'PUBLIC',
    "publishedVersionId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Asset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AssetVersion" (
    "id" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "status" "AssetVersionStatus" NOT NULL DEFAULT 'IN_REVIEW',
    "source" "AssetSource" NOT NULL,
    "provider" TEXT,
    "model" TEXT,
    "seed" BIGINT,
    "prompt" TEXT,
    "negativePrompt" TEXT,
    "promptHash" TEXT,
    "engineVersion" TEXT,
    "referenceImages" TEXT[],
    "storageKey" TEXT NOT NULL,
    "format" TEXT NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "background" TEXT NOT NULL,
    "fileBytes" INTEGER NOT NULL,
    "perceptualHash" TEXT,
    "rarity" TEXT,
    "animationState" TEXT,
    "footprint" JSONB,
    "gameplayScale" DOUBLE PRECISION,
    "costCents" INTEGER NOT NULL DEFAULT 0,
    "checks" JSONB,
    "reviewNotes" TEXT,
    "createdById" TEXT,
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AssetVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AssetEntityLink" (
    "assetId" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'primary',

    CONSTRAINT "AssetEntityLink_pkey" PRIMARY KEY ("assetId","entityType","entityId","role")
);

-- CreateTable
CREATE TABLE "GenerationBatch" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "status" "BatchStatus" NOT NULL DEFAULT 'AWAITING_APPROVAL',
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "estimatedCostCents" INTEGER NOT NULL,
    "maxCostCents" INTEGER NOT NULL,
    "spentCostCents" INTEGER NOT NULL DEFAULT 0,
    "concurrency" INTEGER NOT NULL DEFAULT 2,
    "requestedById" TEXT NOT NULL,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GenerationBatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GenerationJob" (
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "status" "JobStatus" NOT NULL DEFAULT 'QUEUED',
    "request" JSONB NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "costCents" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "resultVersionId" TEXT,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GenerationJob_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Asset_publishedVersionId_key" ON "Asset"("publishedVersionId");

-- CreateIndex
CREATE INDEX "Asset_kingdomId_group_idx" ON "Asset"("kingdomId", "group");

-- CreateIndex
CREATE INDEX "Asset_collection_visibility_idx" ON "Asset"("collection", "visibility");

-- CreateIndex
CREATE UNIQUE INDEX "Asset_scopeKey_group_slot_tier_view_key" ON "Asset"("scopeKey", "group", "slot", "tier", "view");

-- CreateIndex
CREATE UNIQUE INDEX "AssetVersion_storageKey_key" ON "AssetVersion"("storageKey");

-- CreateIndex
CREATE INDEX "AssetVersion_status_createdAt_idx" ON "AssetVersion"("status", "createdAt");

-- CreateIndex
CREATE INDEX "AssetVersion_perceptualHash_idx" ON "AssetVersion"("perceptualHash");

-- CreateIndex
CREATE UNIQUE INDEX "AssetVersion_assetId_version_key" ON "AssetVersion"("assetId", "version");

-- CreateIndex
CREATE INDEX "AssetEntityLink_entityType_entityId_idx" ON "AssetEntityLink"("entityType", "entityId");

-- CreateIndex
CREATE INDEX "GenerationBatch_status_createdAt_idx" ON "GenerationBatch"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "GenerationJob_idempotencyKey_key" ON "GenerationJob"("idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "GenerationJob_resultVersionId_key" ON "GenerationJob"("resultVersionId");

-- CreateIndex
CREATE INDEX "GenerationJob_batchId_status_idx" ON "GenerationJob"("batchId", "status");

-- CreateIndex
CREATE INDEX "GenerationJob_assetId_idx" ON "GenerationJob"("assetId");

-- AddForeignKey
ALTER TABLE "Asset" ADD CONSTRAINT "Asset_kingdomId_fkey" FOREIGN KEY ("kingdomId") REFERENCES "Kingdom"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Asset" ADD CONSTRAINT "Asset_publishedVersionId_fkey" FOREIGN KEY ("publishedVersionId") REFERENCES "AssetVersion"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssetVersion" ADD CONSTRAINT "AssetVersion_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "Asset"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssetVersion" ADD CONSTRAINT "AssetVersion_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssetVersion" ADD CONSTRAINT "AssetVersion_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssetEntityLink" ADD CONSTRAINT "AssetEntityLink_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "Asset"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GenerationBatch" ADD CONSTRAINT "GenerationBatch_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GenerationBatch" ADD CONSTRAINT "GenerationBatch_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GenerationJob" ADD CONSTRAINT "GenerationJob_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "GenerationBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GenerationJob" ADD CONSTRAINT "GenerationJob_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "Asset"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GenerationJob" ADD CONSTRAINT "GenerationJob_resultVersionId_fkey" FOREIGN KEY ("resultVersionId") REFERENCES "AssetVersion"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Integrity rules not expressible in Prisma schema
ALTER TABLE "Asset" ADD CONSTRAINT "Asset_tier_range" CHECK ("tier" BETWEEN 0 AND 5);
ALTER TABLE "Asset" ADD CONSTRAINT "Asset_subrace_has_kingdom" CHECK ("collection" <> 'SUBRACE' OR "kingdomId" IS NOT NULL);
ALTER TABLE "AssetVersion" ADD CONSTRAINT "AssetVersion_positive" CHECK ("version" >= 1 AND "width" > 0 AND "height" > 0 AND "fileBytes" > 0 AND "costCents" >= 0);
ALTER TABLE "GenerationBatch" ADD CONSTRAINT "GenerationBatch_spend" CHECK ("estimatedCostCents" >= 0 AND "maxCostCents" >= 0 AND "spentCostCents" BETWEEN 0 AND "maxCostCents" AND "concurrency" BETWEEN 1 AND 16);
ALTER TABLE "GenerationJob" ADD CONSTRAINT "GenerationJob_cost" CHECK ("costCents" >= 0 AND "attempts" >= 0);
