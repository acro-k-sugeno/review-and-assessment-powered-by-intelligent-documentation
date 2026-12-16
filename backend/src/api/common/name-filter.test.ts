import { describe, expect, it } from "vitest";
import { nameFilter } from "./name-filter";

describe("nameFilter", () => {
  it("omits the condition without a search term", () => {
    expect(nameFilter()).toEqual({});
    expect(nameFilter("")).toEqual({});
  });

  it("matches a literal substring including LIKE wildcards", () => {
    expect(nameFilter("申請_50%\\A")).toEqual({
      name: { contains: "申請\\_50\\%\\\\A" },
    });
  });
});
