-- "Spotted on Amazon" picks: linked products with no price (see docs/ARCHITECTURE.md).

-- CreateEnum
CREATE TYPE "PickStatus" AS ENUM ('LIVE', 'HIDDEN');

-- AlterTable
ALTER TABLE "AffiliateLink" ADD COLUMN     "pickId" TEXT;

-- CreateTable
CREATE TABLE "Pick" (
    "id" TEXT NOT NULL,
    "retailerId" TEXT NOT NULL,
    "asin" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "note" TEXT,
    "categoryId" TEXT,
    "status" "PickStatus" NOT NULL DEFAULT 'LIVE',
    "createdById" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Pick_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Pick_status_createdAt_idx" ON "Pick"("status", "createdAt");

-- CreateIndex
CREATE INDEX "AffiliateLink_pickId_idx" ON "AffiliateLink"("pickId");

-- AddForeignKey
ALTER TABLE "AffiliateLink" ADD CONSTRAINT "AffiliateLink_pickId_fkey" FOREIGN KEY ("pickId") REFERENCES "Pick"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Pick" ADD CONSTRAINT "Pick_retailerId_fkey" FOREIGN KEY ("retailerId") REFERENCES "Retailer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Pick" ADD CONSTRAINT "Pick_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Category"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Pick" ADD CONSTRAINT "Pick_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


ALTER TABLE "Pick" ADD CONSTRAINT "Pick_fields" CHECK (
  "asin" ~ '^[A-Z0-9]{10}$'
  AND char_length("title") BETWEEN 3 AND 120
  AND ("note" IS NULL OR char_length("note") BETWEEN 1 AND 280)
);

-- One outbound link per pick, and a pick's link belongs to nothing else.
CREATE UNIQUE INDEX "AffiliateLink_pick_unique" ON "AffiliateLink"("pickId") WHERE "pickId" IS NOT NULL;
ALTER TABLE "AffiliateLink" ADD CONSTRAINT "AffiliateLink_pick_only" CHECK (
  "pickId" IS NULL OR ("productId" IS NULL AND "dealId" IS NULL)
);
