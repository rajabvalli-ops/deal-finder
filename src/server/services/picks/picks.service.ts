import "server-only";
import { buildPickTweet } from "@/lib/picks";
import type { PickInput } from "@/lib/validation/picks";
import { generateLinkCode } from "@/server/affiliate";
import { hasRole } from "@/server/auth/roles";
import { createAuditLogRepository } from "@/server/db/repositories/audit-log.repository";
import { createPickRepository } from "@/server/db/repositories/pick.repository";
import { inTransaction } from "@/server/db/transaction";
import type { DbClient } from "@/server/db/types";
import { createAdapter, isAllowedUrl, type AdapterContext } from "@/server/retailers";
import { AMAZON_UK_HOST } from "@/server/retailers/adapters/amazon";
import { fail, ok, type Actor, type AdminResult } from "@/server/services/admin/result";
import { xIntentUrl } from "@/server/social/social-posting.service";

/** Picks on the public page. */
const PICKS_PAGE_SIZE = 60;

/** A pick as the public site shows it: no price and no picture, by design. */
export type PickView = {
  id: string;
  title: string;
  note: string | null;
  createdAt: Date;
  retailerName: string;
  category: { slug: string; name: string } | null;
  /** The /go/ link code; picks without an active link aren't shown. */
  linkCode: string;
};

/**
 * "Spotted on Amazon": editors link to Amazon products with the Associates tag and no price,
 * so the site can earn before the Creators API is available. Only needs AMAZON_ASSOCIATE_TAG.
 */
export function createPicksService(
  client: DbClient,
  options: { env: AdapterContext["env"]; siteUrl: string; generateCode?: () => string },
) {
  const generateCode = options.generateCode ?? (() => generateLinkCode());

  return {
    async listLive(take = PICKS_PAGE_SIZE): Promise<PickView[]> {
      const rows = await createPickRepository(client).listLive(take);
      return rows.flatMap((p) => {
        const code = p.affiliateLinks[0]?.code;
        if (!code) return [];
        return [
          {
            id: p.id,
            title: p.title,
            note: p.note,
            createdAt: p.createdAt,
            retailerName: p.retailer.name,
            category: p.category,
            linkCode: code,
          },
        ];
      });
    },

    async listForAdmin() {
      const rows = await createPickRepository(client).listForAdmin(200);
      return rows.map((p) => {
        const link = p.affiliateLinks[0];
        const url = link ? `${options.siteUrl}/go/${link.code}?p=social` : null;
        return {
          id: p.id,
          asin: p.asin,
          title: p.title,
          note: p.note,
          status: p.status,
          createdAt: p.createdAt,
          retailerName: p.retailer.name,
          categoryName: p.category?.name ?? null,
          clicks: link?._count.clicks ?? 0,
          amazonUrl: `https://${AMAZON_UK_HOST}/dp/${p.asin}`,
          tweetUrl: url ? xIntentUrl(buildPickTweet(p, url)) : null,
        };
      });
    },

    /** Adds a pick and its tagged link. EDITOR+; audited. */
    create(params: { actor: Actor; input: PickInput; now: Date }): Promise<AdminResult> {
      const { actor, input, now } = params;
      if (!hasRole(actor.role, "EDITOR")) return Promise.resolve(fail("FORBIDDEN"));
      return inTransaction(client, async (tx) => {
        const retailer = await tx.retailer.findFirst({
          where: { adapterKey: "amazon", status: { not: "DISABLED" } },
          orderBy: { createdAt: "asc" },
        });
        if (!retailer) return fail("NO_AMAZON");
        if (input.categoryId) {
          const category = await tx.category.findUnique({ where: { id: input.categoryId } });
          if (!category) return fail("NOT_FOUND");
        }
        let destinationUrl: string;
        try {
          const adapter = createAdapter(retailer, { env: options.env, now: () => now });
          destinationUrl = adapter.buildAffiliateUrl(
            `https://${AMAZON_UK_HOST}/dp/${input.product}`,
          );
          if (!isAllowedUrl(adapter, destinationUrl)) return fail("TAG_MISSING");
        } catch {
          return fail("TAG_MISSING");
        }
        const repo = createPickRepository(tx);
        const pick = await repo.create({
          retailerId: retailer.id,
          asin: input.product,
          title: input.title,
          note: input.note,
          categoryId: input.categoryId,
          createdById: actor.id,
          createdAt: now,
        });
        await repo.createLink({
          code: generateCode(),
          retailerId: retailer.id,
          pickId: pick.id,
          destinationUrl,
          network: "amazon",
        });
        await createAuditLogRepository(tx).record({
          actorId: actor.id,
          action: "pick.create",
          entityType: "Pick",
          entityId: pick.id,
          diff: { asin: input.product, title: input.title },
          createdAt: now,
        });
        return ok(undefined);
      });
    },

    /** Hide, show or delete a pick. EDITOR+; audited. */
    change(params: {
      actor: Actor;
      pickId: string;
      action: "hide" | "show" | "delete";
      now: Date;
    }): Promise<AdminResult> {
      const { actor, pickId, action, now } = params;
      if (!hasRole(actor.role, "EDITOR")) return Promise.resolve(fail("FORBIDDEN"));
      return inTransaction(client, async (tx) => {
        const repo = createPickRepository(tx);
        const pick = await repo.findById(pickId);
        if (!pick) return fail("NOT_FOUND");
        await createAuditLogRepository(tx).record({
          actorId: actor.id,
          action: `pick.${action}`,
          entityType: "Pick",
          entityId: pick.id,
          diff: { asin: pick.asin, title: pick.title },
          createdAt: now,
        });
        if (action === "delete") await repo.delete(pick.id);
        else await repo.setStatus(pick.id, action === "show" ? "LIVE" : "HIDDEN");
        return ok(undefined);
      });
    },
  };
}

export type PicksService = ReturnType<typeof createPicksService>;
