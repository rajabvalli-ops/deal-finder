import { describe, expect, it, vi } from "vitest";
import { createDiscordClient, DiscordApiError, isDiscordWebhookUrl } from "./discord-client";

const URL_OK =
  "https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz_ABC-123";

describe("isDiscordWebhookUrl", () => {
  it("accepts channel webhook URLs", () => {
    expect(isDiscordWebhookUrl(URL_OK)).toBe(true);
    expect(isDiscordWebhookUrl(URL_OK.replace("discord.com", "discordapp.com"))).toBe(true);
  });

  it.each([
    URL_OK.replace("https:", "http:"),
    URL_OK.replace("discord.com", "discord.com.evil.example"),
    `${URL_OK}?wait=true`,
    URL_OK.replace("discord.com", "discord.com:8443"),
    "https://discord.com/api/webhooks/123/short",
    "https://evil.example/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz",
    "not a url",
  ])("rejects %s", (url) => {
    expect(isDiscordWebhookUrl(url)).toBe(false);
  });
});

describe("createDiscordClient", () => {
  it("refuses anything but a webhook URL", () => {
    expect(() => createDiscordClient("https://evil.example/")).toThrow();
  });

  it("posts the text without pings and returns the message id", async () => {
    const fetchImpl = vi.fn(async () => Response.json({ id: "999" }));
    const client = createDiscordClient(URL_OK, fetchImpl as unknown as typeof fetch);
    expect(await client.post("🚨 PRICE ERROR? @everyone " + "x".repeat(3000))).toEqual({
      id: "999",
    });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${URL_OK}?wait=true`);
    const body = JSON.parse(init.body as string);
    expect(body.allowed_mentions).toEqual({ parse: [] });
    expect(body.content).toHaveLength(2000);
    expect(init.redirect).toBe("error");
  });

  it("copes with a reply without an id", async () => {
    const client = createDiscordClient(
      URL_OK,
      (async () => new Response("not json", { status: 200 })) as unknown as typeof fetch,
    );
    expect(await client.post("hi")).toEqual({ id: null });
  });

  it("reports refusals, marking the ones a retry can't fix", async () => {
    const refuse = (status: number) =>
      createDiscordClient(
        URL_OK,
        (async () => new Response("no", { status })) as unknown as typeof fetch,
      ).post("hi");
    const gone = await refuse(404).catch((e: unknown) => e);
    expect(gone).toBeInstanceOf(DiscordApiError);
    expect(gone).toMatchObject({ status: 404, permanent: true });
    expect(await refuse(429).catch((e: DiscordApiError) => e.permanent)).toBe(false);
    expect(await refuse(500).catch((e: DiscordApiError) => e.permanent)).toBe(false);
  });
});
