import type { UserNormalizationRule } from "@/core/domain/ledger";

const EDITION_KEYWORDS =
  "(?:(?:\\d{4}\\s+)?remaster(?:ed)?|remaster(?:ed)?\\s+\\d{4}|(?:super\\s+)?deluxe(?:\\s+edition)?|expanded(?:\\s+edition)?|anniversary(?:\\s+edition)?|collector'?s?\\s+edition|special\\s+edition|bonus\\s+track(?:\\s+version)?|mono|stereo|single\\s+version|radio\\s+edit|explicit|clean)";

const PAREN_EDITION_RE = new RegExp(`\\s*[\\(\\[]\\s*(${EDITION_KEYWORDS}[^\\)\\]]*)\\s*[\\)\\]]`, "gi");
// Strict end-anchored dash edition suffixes so titles like "Track - Clean Bandit Remix" or "Track - Stereo Love" are never truncated
const DASH_EDITION_RE =
  /\s+[-–—:]\s*((?:\d{4}\s+)?remaster(?:ed)?(?:\s+\d{4})?(?:\s+(?:version|edition|mix))?|(?:super\s+)?deluxe(?:\s+edition)?|expanded(?:\s+edition)?|anniversary(?:\s+edition)?|collector'?s?\s+edition|special(?:\s+edition)?|bonus\s+track(?:\s+version)?|(?:mono|stereo)(?:\s+(?:mix|version|remaster(?:ed)?))?|single\s+version|radio\s+edit|explicit(?:\s+version)?|clean(?:\s+version)?)$/i;
const FEAT_PAREN_RE = /\s*[\(\[]\s*(?:feat\.?|ft\.?|featuring)\s+[^\)\]]+[\)\]]/gi;
const FEAT_INLINE_RE = /\s+(?:feat\.?|ft\.?|featuring)\s+.+$/i;

export function normalizeUnicode(input: string): string {
  return input
    .normalize("NFKC")
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

export function extractEditionAndCleanTitle(rawTitle: string): {
  cleaned: string;
  edition?: string;
} {
  let working = normalizeUnicode(rawTitle);
  const extracted: string[] = [];

  working = working.replace(PAREN_EDITION_RE, (_m, inner: string) => {
    extracted.push(inner.trim());
    return "";
  });

  const dashMatch = working.match(DASH_EDITION_RE);
  if (dashMatch?.[1]) {
    extracted.push(dashMatch[1].trim());
    working = working.slice(0, dashMatch.index).trim();
  }

  // Normalize featuring tags for canonical grouping while keeping base title intact
  working = working.replace(FEAT_PAREN_RE, "").replace(FEAT_INLINE_RE, "");
  working = working.replace(/\s+/g, " ").trim();

  if (!working) {
    working = normalizeUnicode(rawTitle);
  }

  return {
    cleaned: working,
    edition: extracted.length > 0 ? extracted.join(" / ") : undefined,
  };
}

/**
 * Produces a canonical lookup key:
 * - NFKC normalized
 * - Latin diacritics folded (NFD combining marks stripped)
 * - Recomposed back to NFC so Japanese kana dakuten and Hangul remain intact
 * - Lowercased and punctuation-collapsed
 */
export function toCombinedLookup(input: string): string {
  const folded = normalizeUnicode(input)
    .replace(/\u0141/g, "L")
    .replace(/\u0142/g, "l")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .normalize("NFC")
    .toLowerCase();

  const cleaned = folded
    .replace(/['"`.,!?;:~@#$%^&*+=/\\|<>(){}\[\]_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  return cleaned || normalizeUnicode(input).normalize("NFC").toLowerCase();
}

export function applyUserRules(
  value: string,
  scope: UserNormalizationRule["scope"],
  rules: UserNormalizationRule[],
): string {
  let current = value;
  for (const rule of rules) {
    if (!rule.enabled || rule.scope !== scope) continue;
    if (rule.matchType === "exact") {
      if (current.toLowerCase() === rule.pattern.trim().toLowerCase()) {
        current = rule.replacement;
      }
    } else {
      try {
        const re = new RegExp(rule.pattern, "gi");
        current = current.replace(re, rule.replacement).trim();
      } catch {
        // Ignore invalid user-supplied regex cleanly
      }
    }
  }
  return current;
}

export interface CanonicalizedTrack {
  displayArtist: string;
  displayAlbum: string;
  displayTrack: string;
  canonArtistKey: string;
  canonAlbumKey: string;
  canonTrackKey: string;
  extractedEdition?: string;
}

export function canonicalizeTrack(
  artist: string,
  album: string,
  track: string,
  rules: UserNormalizationRule[] = [],
): CanonicalizedTrack {
  const ruledArtist = applyUserRules(normalizeUnicode(artist), "artist", rules);
  const ruledAlbum = applyUserRules(normalizeUnicode(album), "album", rules);
  const ruledTrack = applyUserRules(normalizeUnicode(track), "track", rules);

  const albumClean = extractEditionAndCleanTitle(ruledAlbum);
  const trackClean = extractEditionAndCleanTitle(ruledTrack);

  const editionParts = [trackClean.edition, albumClean.edition].filter(
    (v, i, arr): v is string => Boolean(v) && arr.indexOf(v) === i,
  );

  return {
    displayArtist: ruledArtist,
    displayAlbum: albumClean.cleaned,
    displayTrack: trackClean.cleaned,
    canonArtistKey: toCombinedLookup(ruledArtist),
    canonAlbumKey: ruledAlbum ? toCombinedLookup(albumClean.cleaned) : "",
    canonTrackKey: toCombinedLookup(trackClean.cleaned),
    extractedEdition: editionParts.length > 0 ? editionParts.join(" | ") : undefined,
  };
}
