import type { DbClient } from "../types";

const publicPickSelect = {
  id: true,
  title: true,
  note: true,
  createdAt: true,
  retailer: { select: { name: true } },
  category: { select: { slug: true, name: true } },
  affiliateLinks: { where: { isActive: true }, select: { code: true }, take: 1 },
} as const;

export function createPickRepository(client: DbClient) {
  return {
    create(data: {
      retailerId: string;
      asin: string;
      title: string;
      note: string | null;
      categoryId: string | null;
      createdById: string;
      createdAt: Date;
    }) {
      return client.pick.create({ data });
    },

    createLink(data: {
      code: string;
      retailerId: string;
      pickId: string;
      destinationUrl: string;
      network: string;
    }) {
      return client.affiliateLink.create({ data: { ...data, isActive: true } });
    },

    /** Live picks, newest first, at retailers that aren't switched off. */
    listLive(take: number) {
      return client.pick.findMany({
        where: { status: "LIVE", retailer: { status: { not: "DISABLED" } } },
        select: publicPickSelect,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take,
      });
    },

    listForAdmin(take: number) {
      return client.pick.findMany({
        include: {
          retailer: { select: { name: true } },
          category: { select: { name: true } },
          affiliateLinks: { select: { code: true, _count: { select: { clicks: true } } } },
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take,
      });
    },

    findById(id: string) {
      return client.pick.findUnique({ where: { id } });
    },

    setStatus(id: string, status: "LIVE" | "HIDDEN") {
      return client.pick.update({ where: { id }, data: { status } });
    },

    delete(id: string) {
      return client.pick.delete({ where: { id } });
    },
  };
}

export type PickRepository = ReturnType<typeof createPickRepository>;
