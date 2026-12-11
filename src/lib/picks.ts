import { MAX_TWEET_LENGTH, tweetLength } from "./social";

// "Spotted on Amazon" picks: products linked with the Associates tag but shown without a
// price or picture. Amazon's Associates rules only allow prices (and product images) that
// come from its API, so editors' own words must never state one.

/**
 * Whether text states a price or a discount: "£12", "12.99 GBP", "99p", "40% off", "half
 * price". Used to keep prices out of picks; plain numbers ("55 inch", "4K", "2-pack") pass.
 */
export function mentionsPrice(text: string): boolean {
  return (
    /£\s*\d/.test(text) ||
    /\d\s*(?:p|pence|quid|pounds?|gbp)\b/i.test(text) ||
    /\d\s*%/.test(text) ||
    /\bhalf[\s-]price\b/i.test(text)
  );
}

/** The post for a pick on X: what it is, the editor's note, the link, and the ad label. */
export function buildPickTweet(pick: { title: string; note: string | null }, url: string): string {
  const compose = (title: string, note: string | null) =>
    [
      "🔎 SPOTTED ON AMAZON",
      "",
      title,
      ...(note ? ["", note] : []),
      "",
      "Check today's price 👇",
      url,
      "",
      "#ad",
    ].join("\n");
  const full = compose(pick.title, pick.note);
  if (tweetLength(full) <= MAX_TWEET_LENGTH) return full;
  // Too long: drop the note first, then shorten the title.
  const withoutNote = compose(pick.title, null);
  if (tweetLength(withoutNote) <= MAX_TWEET_LENGTH) return withoutNote;
  const spare = MAX_TWEET_LENGTH - tweetLength(compose("…", null));
  let title = "";
  for (const char of pick.title) {
    if (tweetLength(`${title}${char}`) > spare) break;
    title += char;
  }
  return compose(`${title.trimEnd()}…`, null);
}
