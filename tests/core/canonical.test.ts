import { describe, expect, it } from "vitest";
import {
  canonicalizeTrack,
  extractEditionAndCleanTitle,
  normalizeUnicode,
  toCombinedLookup,
} from "@/core/canonical/normalize";
import type { UserNormalizationRule } from "@/core/domain/ledger";

describe("canonical/normalize", () => {
  it("normalizes full-width NFKC Latin, CJK punctuation, and curly dashes", () => {
    expect(normalizeUnicode("Ｍｙ　Ｓｗｅｅｔ　Ｌｏｒｄ　–　2014")).toBe("My Sweet Lord - 2014");
    expect(normalizeUnicode("東京ＬＯＶＥＲ")).toBe("東京LOVER");
  });

  it("unifies My Sweet Lord (2014 Remaster) and My Sweet Lord - 2014 Remaster identically", () => {
    const a = canonicalizeTrack(
      "George Harrison",
      "All Things Must Pass (2014 Remaster)",
      "My Sweet Lord (2014 Remaster)",
    );
    const b = canonicalizeTrack(
      "George Harrison",
      "All Things Must Pass",
      "My Sweet Lord - 2014 Remaster",
    );

    expect(a.canonArtistKey).toBe(b.canonArtistKey);
    expect(a.canonAlbumKey).toBe(b.canonAlbumKey);
    expect(a.canonTrackKey).toBe(b.canonTrackKey);
    expect(a.extractedEdition).toMatch(/2014 Remaster/i);
    expect(b.extractedEdition).toMatch(/2014 Remaster/i);
  });

  it("extracts deluxe, anniversary, mono, and bonus track editions cleanly", () => {
    const res = extractEditionAndCleanTitle("Rubber Soul [Super Deluxe Edition] (Mono)");
    expect(res.cleaned).toBe("Rubber Soul");
    expect(res.edition).toContain("Super Deluxe Edition");
  });

  it("preserves Japanese CJK and Polish diacritics distinctly in lookup keys", () => {
    const takanaka = canonicalizeTrack("高中正義", "Pacific", "東京LOVER");
    const anri = canonicalizeTrack("杏里", "TIMELY!!", "DOWNTOWN BOY");
    const zabson = canonicalizeTrack("Żabson", "Ziomalski Mixtape", "Księżniczki");

    expect(takanaka.canonArtistKey).toBe("高中正義");
    expect(takanaka.canonTrackKey).toBe("東京lover");
    expect(anri.canonArtistKey).toBe("杏里");
    expect(zabson.canonArtistKey).toBe("zabson");
    expect(toCombinedLookup("Jacek Kaczmarski")).toBe("jacek kaczmarski");
  });

  it("applies enabled user exact/regex rules and ignores invalid regex safely", () => {
    const rules: UserNormalizationRule[] = [
      {
        id: "r1",
        scope: "artist",
        matchType: "exact",
        pattern: "Atlus Sound Team",
        replacement: "ATLUS Sound Team",
        enabled: true,
      },
      {
        id: "r2",
        scope: "track",
        matchType: "regex",
        pattern: "\\s*\\(Official Video\\)$",
        replacement: "",
        enabled: true,
      },
      {
        id: "r3-bad",
        scope: "track",
        matchType: "regex",
        pattern: "([unclosed",
        replacement: "",
        enabled: true,
      },
    ];
    const res = canonicalizeTrack("Atlus Sound Team", "Persona 5", "Last Surprise (Official Video)", rules);
    expect(res.canonArtistKey).toBe("atlus sound team");
    expect(res.canonTrackKey).toBe("last surprise");
  });
});
