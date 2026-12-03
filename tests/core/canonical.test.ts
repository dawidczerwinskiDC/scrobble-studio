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

  it("unifies My Sweet Lord remaster variants and produces clean display titles", () => {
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
    expect(a.displayTrack).toBe("My Sweet Lord");
    expect(b.displayTrack).toBe("My Sweet Lord");
    expect(a.displayAlbum).toBe("All Things Must Pass");
    expect(a.extractedEdition).toMatch(/2014 Remaster/i);
    expect(b.extractedEdition).toMatch(/2014 Remaster/i);
  });

  it("extracts deluxe, anniversary, mono, and bonus track editions cleanly", () => {
    const res = extractEditionAndCleanTitle("Rubber Soul [Super Deluxe Edition] (Mono)");
    expect(res.cleaned).toBe("Rubber Soul");
    expect(res.edition).toContain("Super Deluxe Edition");
  });

  it("preserves non-edition titles like (With You), Clean Bandit Remix, and Stereo Love", () => {
    expect(extractEditionAndCleanTitle("Track (With You)").cleaned).toBe("Track (With You)");
    expect(extractEditionAndCleanTitle("Symphony - Clean Bandit Remix").cleaned).toBe(
      "Symphony - Clean Bandit Remix",
    );
    expect(extractEditionAndCleanTitle("Track - Stereo Love").cleaned).toBe("Track - Stereo Love");
    expect(extractEditionAndCleanTitle("Track - Mono Mix").cleaned).toBe("Track");
  });

  it("preserves Japanese NFC kana dakuten, CJK, and Polish diacritic folding accurately", () => {
    const takanaka = canonicalizeTrack("高中正義", "Pacific", "東京LOVER");
    const anri = canonicalizeTrack("杏里", "TIMELY!!", "だが、しかし");
    const zabson = canonicalizeTrack("Żabson", "Ziomalski Mixtape", "Księżniczki");
    const laki = canonicalizeTrack("Łąki Łan", "Armanda", "Jammin'");

    expect(takanaka.canonArtistKey).toBe("高中正義");
    expect(takanaka.canonTrackKey).toBe("東京lover");
    expect(anri.canonTrackKey).toBe("だが、しかし".normalize("NFC"));
    expect(anri.canonTrackKey).not.toBe("だが".normalize("NFD") + "、しかし");
    expect(zabson.canonArtistKey).toBe("zabson");
    expect(laki.canonArtistKey).toBe("laki lan");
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
    expect(res.displayTrack).toBe("Last Surprise");
  });
});
