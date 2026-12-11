-- Per-device category choice for "no account" broadcasts (empty = every category).

-- AlterTable
ALTER TABLE "PushSubscription" ADD COLUMN     "broadcastCategoryIds" TEXT[] DEFAULT ARRAY[]::TEXT[];

ALTER TABLE "PushSubscription" ADD CONSTRAINT "PushSubscription_category_count" CHECK (
  cardinality("broadcastCategoryIds") <= 30
);
