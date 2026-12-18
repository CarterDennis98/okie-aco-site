import { describe, expect, it } from "vitest";
import { discordProfileUrl } from "@/lib/discord/profile";

describe("discordProfileUrl", () => {
  it("links a Discord id to its profile", () => {
    expect(discordProfileUrl("720050977444724868")).toBe("https://discord.com/users/720050977444724868");
  });

  it("refuses anything that isn't a Discord id", () => {
    expect(discordProfileUrl("")).toBeNull();
    expect(discordProfileUrl("chess")).toBeNull();
    expect(discordProfileUrl("123")).toBeNull();
    expect(discordProfileUrl("720050977444724868/../../evil")).toBeNull();
    expect(discordProfileUrl(" 720050977444724868")).toBeNull();
  });
});
