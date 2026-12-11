import { describe, expect, it } from "vitest";
import { pickActionSchema, pickFormSchema } from "./picks";

describe("pickFormSchema", () => {
  it("reads an ASIN from a product link and tidies optional fields", () => {
    expect(
      pickFormSchema.parse({
        product: "https://www.amazon.co.uk/Some-Thing/dp/B0ABCDEF12/ref=x",
        title: "  Air fryer  ",
        note: "",
        categoryId: "",
      }),
    ).toEqual({ product: "B0ABCDEF12", title: "Air fryer", note: null, categoryId: null });
    expect(
      pickFormSchema.parse({ product: "b0abcdef12", title: "Kettle", note: "Great reviews" }),
    ).toMatchObject({ product: "B0ABCDEF12", note: "Great reviews", categoryId: null });
  });

  it("rejects links it can't read and any price in the title or note", () => {
    const base = { product: "B0ABCDEF12", title: "Air fryer" };
    expect(pickFormSchema.safeParse({ ...base, product: "https://amzn.to/xyz" }).success).toBe(
      false,
    );
    expect(pickFormSchema.safeParse({ ...base, title: "Air fryer £30" }).success).toBe(false);
    expect(pickFormSchema.safeParse({ ...base, note: "50% off!" }).success).toBe(false);
    expect(pickFormSchema.safeParse({ ...base, title: "AF" }).success).toBe(false);
  });
});

describe("pickActionSchema", () => {
  it("accepts the three actions only", () => {
    expect(pickActionSchema.parse({ pickId: "abc", action: "hide" })).toEqual({
      pickId: "abc",
      action: "hide",
    });
    expect(pickActionSchema.safeParse({ pickId: "abc", action: "boost" }).success).toBe(false);
  });
});
