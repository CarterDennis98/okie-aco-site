import { describe, expect, it } from "vitest";
import { listNames } from "@/lib/format";

describe("listNames", () => {
  it("reads as a person would say it", () => {
    expect(listNames(["carter"])).toBe("carter");
    expect(listNames(["carter", "carter - 2"])).toBe("carter and carter - 2");
    expect(listNames(["carter", "carter - 2", "carter - 3"])).toBe(
      "carter, carter - 2 and carter - 3",
    );
  });

  it("says nothing of nobody", () => {
    expect(listNames([])).toBe("");
  });
});
