import type { DealLevel } from "@/generated/prisma/enums";
import type { DbClient } from "../types";

/** Failed deliveries in a row after which a subscription is dropped. */
export const MAX_PUSH_FAILURES = 5;

export function createPushSubscriptionRepository(client: DbClient) {
  return {
    /**
     * Saves a browser's subscription. With a user it becomes theirs (a browser re-used by
     * another account moves to it); without one it is an account-free device. Settings it
     * already had are kept unless given.
     */
    save(data: {
      userId: string | null;
      endpoint: string;
      p256dh: string;
      auth: string;
      userAgent: string | null;
      broadcastLevel?: DealLevel | null;
    }) {
      const { broadcastLevel, ...rest } = data;
      return client.pushSubscription.upsert({
        where: { endpoint: data.endpoint },
        create: { ...rest, broadcastLevel: broadcastLevel ?? null },
        update: {
          ...rest,
          // An account-free sign-up never detaches a device from its account.
          ...(data.userId === null ? { userId: undefined } : {}),
          ...(broadcastLevel !== undefined ? { broadcastLevel } : {}),
          failureCount: 0,
        },
      });
    },

    findByEndpoint(endpoint: string) {
      return client.pushSubscription.findUnique({ where: { endpoint } });
    },

    updateSettings(
      endpoint: string,
      settings: {
        broadcastLevel: DealLevel | null;
        quietStartHour: number | null;
        quietEndHour: number | null;
        broadcastCategoryIds: string[];
      },
    ) {
      return client.pushSubscription.update({ where: { endpoint }, data: settings });
    },

    /** The category and its ancestors, nearest first (empty for none). */
    async categoryLineage(categoryId: string | null): Promise<string[]> {
      if (!categoryId) return [];
      const rows = await client.$queryRaw<{ id: string }[]>`
        WITH RECURSIVE lineage AS (
          SELECT "id", "parentId", 0 AS depth FROM "Category" WHERE "id" = ${categoryId}
          UNION ALL
          SELECT c."id", c."parentId", l.depth + 1
          FROM "Category" c JOIN lineage l ON c."id" = l."parentId"
          WHERE l.depth < 10
        )
        SELECT "id" FROM lineage ORDER BY depth`;
      return rows.map((r) => r.id);
    },

    /** Top-level categories, in display order: what a device can choose to follow. */
    listTopLevelCategories() {
      return client.category.findMany({
        where: { parentId: null },
        orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
        select: { id: true, name: true },
      });
    },

    /** Ids of the given categories that exist and are top level. */
    async topLevelCategoryIds(ids: string[]): Promise<string[]> {
      if (ids.length === 0) return [];
      const rows = await client.category.findMany({
        where: { id: { in: ids }, parentId: null },
        select: { id: true },
      });
      return rows.map((r) => r.id);
    },

    /** Removes a device by its endpoint (account-free devices have no other owner). */
    async deleteByEndpoint(endpoint: string): Promise<boolean> {
      const { count } = await client.pushSubscription.deleteMany({ where: { endpoint } });
      return count > 0;
    },

    /** Devices following deals at one of `levels`. */
    listFollowing(levels: DealLevel[]) {
      return client.pushSubscription.findMany({
        where: { broadcastLevel: { in: levels } },
        orderBy: { createdAt: "asc" },
      });
    },

    /** Removes the user's own subscription only. */
    async deleteOwned(userId: string, endpoint: string): Promise<boolean> {
      const { count } = await client.pushSubscription.deleteMany({ where: { userId, endpoint } });
      return count > 0;
    },

    countForUser(userId: string) {
      return client.pushSubscription.count({ where: { userId } });
    },

    listForUsers(userIds: string[]) {
      return client.pushSubscription.findMany({
        where: { userId: { in: userIds } },
        orderBy: { createdAt: "asc" },
      });
    },

    /** Subscriptions of users with one of `roles` (e.g. editors, for "tap to tweet"). */
    listForRoles(roles: ("USER" | "EDITOR" | "ADMIN")[]) {
      return client.pushSubscription.findMany({
        where: { user: { role: { in: roles } } },
        orderBy: { createdAt: "asc" },
      });
    },

    markDelivered(id: string, at: Date) {
      return client.pushSubscription.update({
        where: { id },
        data: { lastSuccessAt: at, failureCount: 0 },
      });
    },

    /** Counts a failure; drops the subscription when it is gone or keeps failing. */
    async markFailed(id: string, gone: boolean): Promise<void> {
      if (gone) {
        await client.pushSubscription.deleteMany({ where: { id } });
        return;
      }
      const updated = await client.pushSubscription.update({
        where: { id },
        data: { failureCount: { increment: 1 } },
      });
      if (updated.failureCount >= MAX_PUSH_FAILURES) {
        await client.pushSubscription.deleteMany({ where: { id } });
      }
    },
  };
}

export type PushSubscriptionRepository = ReturnType<typeof createPushSubscriptionRepository>;
