import { describe, expect, it } from "vitest";
import { discordConfigFromEnv, shareSettingsFromEnv, socialConfigFromEnv } from "./config";

const keys = {
  X_API_KEY: "k",
  X_API_SECRET: "s",
  X_ACCESS_TOKEN: "t",
  X_ACCESS_TOKEN_SECRET: "ts",
};

describe("socialConfigFromEnv", () => {
  it("is off until all four X keys are set", () => {
    expect(socialConfigFromEnv({})).toBeNull();
    expect(socialConfigFromEnv({ ...keys, X_ACCESS_TOKEN_SECRET: " " })).toBeNull();
  });

  it("defaults to 10 posts a day of big drops and price errors, linking to our deal page", () => {
    expect(socialConfigFromEnv(keys)).toEqual({
      credentials: { apiKey: "k", apiSecret: "s", accessToken: "t", accessTokenSecret: "ts" },
      dailyLimit: 10,
      minLevel: "BIG_DROP",
      links: "deal-page",
      siteUrl: "http://localhost:3000",
      delayMinutes: 30,
    });
  });

  it("reads the optional settings, ignoring invalid ones", () => {
    expect(
      socialConfigFromEnv({
        ...keys,
        X_DAILY_POST_LIMIT: "3",
        X_POST_MIN_LEVEL: "price-error",
        X_POST_LINKS: "none",
        NEXT_PUBLIC_SITE_URL: "https://dealbroker.example/",
      }),
    ).toMatchObject({
      dailyLimit: 3,
      minLevel: "PRICE_ERROR",
      links: "none",
      siteUrl: "https://dealbroker.example",
    });
    expect(
      socialConfigFromEnv({ ...keys, X_DAILY_POST_LIMIT: "9999", X_POST_MIN_LEVEL: "huge" }),
    ).toMatchObject({ dailyLimit: 10, minLevel: "BIG_DROP" });
    expect(socialConfigFromEnv({ ...keys, X_DAILY_POST_LIMIT: "0" })?.dailyLimit).toBe(0);
  });
});

describe("shareSettingsFromEnv", () => {
  it("works without X keys and reads the retailer link mode", () => {
    expect(shareSettingsFromEnv({})).toEqual({
      dailyLimit: 10,
      minLevel: "BIG_DROP",
      links: "deal-page",
      siteUrl: "http://localhost:3000",
      delayMinutes: 30,
    });
    expect(shareSettingsFromEnv({ X_POST_DELAY_MINUTES: "0" }).delayMinutes).toBe(0);
    expect(shareSettingsFromEnv({ X_POST_DELAY_MINUTES: "90" }).delayMinutes).toBe(90);
    expect(shareSettingsFromEnv({ X_POST_DELAY_MINUTES: "-5" }).delayMinutes).toBe(30);
    expect(shareSettingsFromEnv({ X_POST_DELAY_MINUTES: "2000" }).delayMinutes).toBe(30);
    expect(shareSettingsFromEnv({ X_POST_DELAY_MINUTES: "soon" }).delayMinutes).toBe(30);
    expect(shareSettingsFromEnv({ X_POST_LINKS: "retailer" }).links).toBe("retailer");
    expect(shareSettingsFromEnv({ X_POST_LINKS: "Amazon" }).links).toBe("retailer");
    expect(shareSettingsFromEnv({ X_POST_LINKS: "elsewhere" }).links).toBe("deal-page");
    expect(
      shareSettingsFromEnv({ VERCEL_PROJECT_PRODUCTION_URL: "deal-broker.vercel.app" }).siteUrl,
    ).toBe("https://deal-broker.vercel.app");
  });
});

describe("discordConfigFromEnv", () => {
  const WEBHOOK = "https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz";
  const valid = (url: string) => url === WEBHOOK;

  it("is off without a valid webhook URL", () => {
    expect(discordConfigFromEnv({}, valid)).toBeNull();
    expect(discordConfigFromEnv({ DISCORD_WEBHOOK_URL: "https://evil.example" }, valid)).toBeNull();
  });

  it("follows the X link and delay settings, with its own level and a higher daily limit", () => {
    expect(
      discordConfigFromEnv(
        { DISCORD_WEBHOOK_URL: ` ${WEBHOOK} `, X_POST_DELAY_MINUTES: "0" },
        valid,
      ),
    ).toEqual({
      webhookUrl: WEBHOOK,
      dailyLimit: 100,
      minLevel: "BIG_DROP",
      links: "deal-page",
      siteUrl: "http://localhost:3000",
      delayMinutes: 0,
    });
    const custom = discordConfigFromEnv(
      {
        DISCORD_WEBHOOK_URL: WEBHOOK,
        DISCORD_POST_MIN_LEVEL: "normal",
        DISCORD_DAILY_POST_LIMIT: "25",
      },
      valid,
    );
    expect(custom).toMatchObject({ minLevel: "NORMAL", dailyLimit: 25 });
    expect(
      discordConfigFromEnv(
        {
          DISCORD_WEBHOOK_URL: WEBHOOK,
          DISCORD_POST_MIN_LEVEL: "loud",
          DISCORD_DAILY_POST_LIMIT: "-1",
        },
        valid,
      ),
    ).toMatchObject({ minLevel: "BIG_DROP", dailyLimit: 100 });
  });
});
