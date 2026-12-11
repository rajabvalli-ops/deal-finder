// Posts to a Discord channel through a channel webhook (Server Settings → Integrations →
// Webhooks → Copy Webhook URL). Free, no bot needed. The URL is a secret: anyone with it can
// post to the channel.

const WEBHOOK_PATH = /^\/api\/webhooks\/\d{5,30}\/[A-Za-z0-9_-]{20,120}$/;
const WEBHOOK_HOSTS = new Set([
  "discord.com",
  "discordapp.com",
  "canary.discord.com",
  "ptb.discord.com",
]);

/** Whether `value` is a Discord channel webhook URL (never any other address). */
export function isDiscordWebhookUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      url.port === "" &&
      url.search === "" &&
      url.hash === "" &&
      WEBHOOK_HOSTS.has(url.hostname) &&
      WEBHOOK_PATH.test(url.pathname)
    );
  } catch {
    return false;
  }
}

export class DiscordApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "DiscordApiError";
  }

  /** The webhook is gone or the message was refused: retrying won't help. */
  get permanent(): boolean {
    return this.status === 400 || this.status === 401 || this.status === 403 || this.status === 404;
  }
}

/** Discord's limit on a message's text. */
export const DISCORD_MAX_LENGTH = 2000;

export function createDiscordClient(
  webhookUrl: string,
  fetchImpl: typeof fetch = (...args) => fetch(...args),
) {
  if (!isDiscordWebhookUrl(webhookUrl)) throw new Error("Not a Discord webhook URL");
  return {
    /** Posts `content`; returns Discord's message id. */
    async post(content: string): Promise<{ id: string | null }> {
      const response = await fetchImpl(`${webhookUrl}?wait=true`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          content: content.slice(0, DISCORD_MAX_LENGTH),
          // Deal titles come from retailers: never let them ping @everyone or roles.
          allowed_mentions: { parse: [] },
        }),
        signal: AbortSignal.timeout(15_000),
        redirect: "error",
      });
      if (!response.ok) {
        throw new DiscordApiError(
          `Discord refused the post (HTTP ${response.status})`,
          response.status,
        );
      }
      const body = (await response.json().catch(() => null)) as { id?: unknown } | null;
      return { id: typeof body?.id === "string" ? body.id : null };
    },
  };
}
