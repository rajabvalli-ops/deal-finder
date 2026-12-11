import { describe, expect, it } from "vitest";
import { buildPickTweet, mentionsPrice } from "./picks";
import { MAX_TWEET_LENGTH, tweetLength } from "./social";

describe("mentionsPrice", () => {
  it.each([
    "Now £12.99",
    "£ 5 off",
    "Only 99p",
    "under 20 pounds",
    "10 quid",
    "12.99 GBP",
    "40% off",
    "40 % cheaper",
    "Half price today",
    "half-price",
    "1 pound",
  ])("spots %s", (text) => {
    expect(mentionsPrice(text)).toBe(true);
  });

  it.each(["55 inch 4K TV", "2-pack of AA batteries", "Lowest we've seen", "PS5 controller"])(
    "lets %s through",
    (text) => {
      expect(mentionsPrice(text)).toBe(false);
    },
  );
});

describe("buildPickTweet", () => {
  const url = "https://dealbroker.example/go/abc123?p=social";

  it("names the product, adds the note, the link and the ad label", () => {
    const text = buildPickTweet({ title: "Air fryer", note: "Lowest we've tracked" }, url);
    expect(text).toBe(
      [
        "🔎 SPOTTED ON AMAZON",
        "",
        "Air fryer",
        "",
        "Lowest we've tracked",
        "",
        "Check today's price 👇",
        url,
        "",
        "#ad",
      ].join("\n"),
    );
    expect(buildPickTweet({ title: "Air fryer", note: null }, url)).not.toContain("\n\n\n");
  });

  it("drops a long note, then shortens a long title, to fit", () => {
    const note = "x".repeat(250);
    const withoutNote = buildPickTweet({ title: "Air fryer", note }, url);
    expect(withoutNote).not.toContain("xxx");
    expect(withoutNote).toContain("Air fryer");

    const long = buildPickTweet({ title: "y".repeat(400), note }, url);
    expect(tweetLength(long)).toBeLessThanOrEqual(MAX_TWEET_LENGTH);
    expect(long).toContain("…");
    expect(long).toContain(url);
    expect(long.endsWith("#ad")).toBe(true);
  });
});
