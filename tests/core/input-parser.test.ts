import { describe, expect, it } from "vitest";
import { parseUserInput } from "@/core/ingestion/input-parser";

describe("ingestion/input-parser", () => {
  it("parses raw Last.fm username", () => {
    expect(parseUserInput("rj")).toEqual({
      ok: true,
      provider: "lastfm",
      username: "rj",
    });
  });

  it("parses full Last.fm profile and library URLs", () => {
    expect(parseUserInput("https://www.last.fm/user/rj")).toEqual({
      ok: true,
      provider: "lastfm",
      username: "rj",
    });
    expect(parseUserInput("http://last.fm/user/rj/library?date_preset=ALL")).toEqual({
      ok: true,
      provider: "lastfm",
      username: "rj",
    });
    expect(parseUserInput("last.fm/user/rj/")).toEqual({
      ok: true,
      provider: "lastfm",
      username: "rj",
    });
  });

  it("parses ListenBrainz URLs and lb: shorthand", () => {
    expect(parseUserInput("https://listenbrainz.org/user/demo_listener/")).toEqual({
      ok: true,
      provider: "listenbrainz",
      username: "demo_listener",
    });
    expect(parseUserInput("lb:demo_listener")).toEqual({
      ok: true,
      provider: "listenbrainz",
      username: "demo_listener",
    });
  });

  it("rejects empty or invalid inputs", () => {
    expect(parseUserInput("   ").ok).toBe(false);
    expect(parseUserInput("https://open.spotify.com/user/1198987680").ok).toBe(false);
  });
});
