import { describe, expect, it } from "vitest";
import { followsDealCategory } from "./device-categories";

describe("followsDealCategory", () => {
  it("follows every deal when no categories are chosen", () => {
    expect(followsDealCategory([], ["phones", "tech"])).toBe(true);
    expect(followsDealCategory([], [])).toBe(true);
  });

  it("matches a deal in a chosen category or below it", () => {
    expect(followsDealCategory(["tech"], ["tech"])).toBe(true);
    expect(followsDealCategory(["tech", "home"], ["phones", "tech"])).toBe(true);
  });

  it("skips deals in other categories, or with none", () => {
    expect(followsDealCategory(["home"], ["phones", "tech"])).toBe(false);
    expect(followsDealCategory(["home"], [])).toBe(false);
  });
});
