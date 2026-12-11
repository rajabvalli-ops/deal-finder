import { describe, expect, it, vi } from "vitest";
import { runSeed } from "../../prisma/seed/run-seed";
import { createMemoryRateLimiter } from "@/server/rate-limit/rate-limiter";
import { createOutboundService } from "@/server/services/affiliate/outbound.service";
import { createPicksService } from "@/server/services/picks/picks.service";
import { createUser } from "./factories";
import { testDb } from "./setup";

const NOW = new Date(Date.UTC(2026, 11, 11, 12));
const TAG = { AMAZON_ASSOCIATE_TAG: "dealbroker-21" };
const input = {
  product: "B0ABCDEF12",
  title: "Dual-zone air fryer",
  note: "Lightning deal on now",
  categoryId: null,
};

async function setup(env: Record<string, string> = TAG) {
  await runSeed(testDb, { includeDevelopmentData: false });
  const amazon = await testDb.retailer.findUniqueOrThrow({ where: { slug: "amazon-uk" } });
  const editor = await createUser(`editor-${Math.random()}@example.test`, "EDITOR");
  let n = 0;
  const service = createPicksService(testDb, {
    env,
    siteUrl: "https://dealbroker.example",
    generateCode: () => `pickcode${String(++n).padStart(2, "0")}`,
  });
  return { amazon, actor: { id: editor.id, role: editor.role }, service };
}

const outbound = () =>
  createOutboundService(testDb, {
    hashSecret: "integration-test-hash-secret",
    rateLimiter: createMemoryRateLimiter({ limit: 100, windowMs: 60_000 }),
    env: TAG,
    logger: { warn: vi.fn(), error: vi.fn() },
  });

describe("Spotted on Amazon picks", () => {
  it("adds a pick with a tagged link that works while Amazon is paused", async () => {
    const { amazon, actor, service } = await setup();
    expect(amazon.status).toBe("PAUSED");
    expect(await service.create({ actor, input, now: NOW })).toEqual({
      ok: true,
      value: undefined,
    });

    const link = await testDb.affiliateLink.findFirstOrThrow({ where: { pickId: { not: null } } });
    expect(link).toMatchObject({
      code: "pickcode01",
      destinationUrl: "https://www.amazon.co.uk/dp/B0ABCDEF12?tag=dealbroker-21",
      productId: null,
      dealId: null,
    });
    expect(await service.listLive()).toEqual([
      expect.objectContaining({
        title: "Dual-zone air fryer",
        note: "Lightning deal on now",
        retailerName: "Amazon UK",
        linkCode: "pickcode01",
      }),
    ]);

    const resolved = await outbound().resolve("pickcode01", { ip: "203.0.113.9" }, NOW);
    expect(resolved).toMatchObject({
      kind: "redirect",
      target: { destinationUrl: "https://www.amazon.co.uk/dp/B0ABCDEF12?tag=dealbroker-21" },
    });

    const [row] = await service.listForAdmin();
    expect(row).toMatchObject({ status: "LIVE", clicks: 0, amazonUrl: expect.any(String) });
    expect(decodeURIComponent(row!.tweetUrl!)).toContain(
      "https://dealbroker.example/go/pickcode01?p=social",
    );
    expect(await testDb.auditLog.count({ where: { action: "pick.create" } })).toBe(1);
  });

  it("stops the link when the pick is hidden or Amazon is switched off", async () => {
    const { amazon, actor, service } = await setup();
    await service.create({ actor, input, now: NOW });
    const pick = await testDb.pick.findFirstOrThrow();

    expect(
      await service.change({ actor, pickId: pick.id, action: "hide", now: NOW }),
    ).toMatchObject({ ok: true });
    expect(await service.listLive()).toEqual([]);
    expect(await outbound().resolve("pickcode01", { ip: null }, NOW)).toEqual({
      kind: "not-found",
    });

    await service.change({ actor, pickId: pick.id, action: "show", now: NOW });
    await testDb.retailer.update({ where: { id: amazon.id }, data: { status: "DISABLED" } });
    expect(await service.listLive()).toEqual([]);
    expect(await outbound().resolve("pickcode01", { ip: null }, NOW)).toEqual({
      kind: "not-found",
    });

    await service.change({ actor, pickId: pick.id, action: "delete", now: NOW });
    expect(await testDb.pick.count()).toBe(0);
    expect(await testDb.affiliateLink.count({ where: { code: "pickcode01" } })).toBe(0);
    expect(await service.change({ actor, pickId: pick.id, action: "hide", now: NOW })).toEqual({
      ok: false,
      error: "NOT_FOUND",
    });
  });

  it("needs the Associates tag, an editor, Amazon and a real category", async () => {
    const untagged = await setup({});
    expect(await untagged.service.create({ actor: untagged.actor, input, now: NOW })).toEqual({
      ok: false,
      error: "TAG_MISSING",
    });

    const { amazon, actor, service } = await setup();
    const user = await createUser("reader@example.test");
    expect(await service.create({ actor: { id: user.id, role: "USER" }, input, now: NOW })).toEqual(
      { ok: false, error: "FORBIDDEN" },
    );
    expect(
      await service.change({
        actor: { id: user.id, role: "USER" },
        pickId: "x",
        action: "hide",
        now: NOW,
      }),
    ).toEqual({ ok: false, error: "FORBIDDEN" });
    expect(
      await service.create({ actor, input: { ...input, categoryId: "nosuch" }, now: NOW }),
    ).toEqual({ ok: false, error: "NOT_FOUND" });

    await testDb.retailer.update({ where: { id: amazon.id }, data: { status: "DISABLED" } });
    expect(await service.create({ actor, input, now: NOW })).toEqual({
      ok: false,
      error: "NO_AMAZON",
    });
    expect(await testDb.pick.count()).toBe(0);
  });

  it("enforces well-formed picks and one link per pick in the database", async () => {
    const { amazon } = await setup();
    const base = { retailerId: amazon.id, asin: "B0ABCDEF12", title: "Kettle" };
    await expect(testDb.pick.create({ data: { ...base, asin: "short" } })).rejects.toThrow();
    await expect(testDb.pick.create({ data: { ...base, title: "K" } })).rejects.toThrow();
    await expect(testDb.pick.create({ data: { ...base, note: "" } })).rejects.toThrow();
    const pick = await testDb.pick.create({ data: base });
    const link = {
      retailerId: amazon.id,
      pickId: pick.id,
      destinationUrl: "https://www.amazon.co.uk/dp/B0ABCDEF12?tag=x",
    };
    await testDb.affiliateLink.create({ data: { ...link, code: "linkone001" } });
    await expect(
      testDb.affiliateLink.create({ data: { ...link, code: "linktwo002" } }),
    ).rejects.toThrow();
  });
});
