const OLD_TESTAMENT_ALIASES: Record<string, readonly string[]> = {
  GEN: ["genesis", "gen", "ge", "gn"],
  EXO: ["exodus", "exo", "exod", "ex"],
  LEV: ["leviticus", "lev", "le", "lv"],
  NUM: ["numbers", "num", "nu", "nm", "nb"],
  DEU: ["deuteronomy", "deut", "deu", "de", "dt"],
  JOS: ["joshua", "josh", "jos", "js"],
  JDG: ["judges", "judg", "jdgs", "jdg", "jg"],
  RUT: ["ruth", "ru"],
  "1SA": ["1 samuel", "1 sam", "1 sa", "first samuel", "1st samuel"],
  "2SA": ["2 samuel", "2 sam", "2 sa", "second samuel", "2nd samuel"],
  "1KI": ["1 kings", "1 ki", "1 kgs", "first kings", "1st kings"],
  "2KI": ["2 kings", "2 ki", "2 kgs", "second kings", "2nd kings"],
  "1CH": ["1 chronicles", "1 chr", "1 ch", "first chronicles", "1st chronicles"],
  "2CH": ["2 chronicles", "2 chr", "2 ch", "second chronicles", "2nd chronicles"],
  EZR: ["ezra", "ezr"],
  NEH: ["nehemiah", "neh", "ne"],
  EST: ["esther", "est", "es"],
  JOB: ["job", "jb"],
  PSA: ["psalms", "psalm", "psa", "ps", "psm", "pslm"],
  PRO: ["proverbs", "prov", "pr", "prv"],
  ECC: ["ecclesiastes", "eccl", "ecc", "ec"],
  SNG: ["song of solomon", "song of songs", "song", "sos", "canticles", "cant"],
  ISA: ["isaiah", "isa", "is"],
  JER: ["jeremiah", "jer", "je"],
  LAM: ["lamentations", "lam", "la"],
  EZK: ["ezekiel", "ezek", "eze", "ez"],
  DAN: ["daniel", "dan", "da", "dn"],
  HOS: ["hosea", "hos", "ho"],
  JOL: ["joel", "jl"],
  AMO: ["amos", "am"],
  OBA: ["obadiah", "obad", "ob"],
  JON: ["jonah", "jon", "jh"],
  MIC: ["micah", "mic", "mi"],
  NAM: ["nahum", "nah", "na"],
  HAB: ["habakkuk", "hab", "hb"],
  ZEP: ["zephaniah", "zeph", "zep", "zp"],
  HAG: ["haggai", "hag", "hg"],
  ZEC: ["zechariah", "zech", "zec", "zc"],
  MAL: ["malachi", "mal", "ml"],
};

const NEW_TESTAMENT_ALIASES: Record<string, readonly string[]> = {
  MAT: ["matthew", "matt", "mat", "mt"],
  MRK: ["mark", "mrk", "mk"],
  LUK: ["luke", "luk", "lk"],
  JHN: ["john", "jhn", "jn"],
  ACT: ["acts", "ac"],
  ROM: ["romans", "rom", "ro", "rm"],
  "1CO": ["1 corinthians", "1 cor", "1 co", "first corinthians", "1st corinthians"],
  "2CO": ["2 corinthians", "2 cor", "2 co", "second corinthians", "2nd corinthians"],
  GAL: ["galatians", "gal", "ga"],
  EPH: ["ephesians", "eph", "ep"],
  PHP: ["philippians", "phil", "php", "ph"],
  COL: ["colossians", "col", "cl", "co"],
  "1TH": ["1 thessalonians", "1 thes", "1 th", "first thessalonians", "1st thessalonians"],
  "2TH": ["2 thessalonians", "2 thes", "2 th", "second thessalonians", "2nd thessalonians"],
  "1TI": ["1 timothy", "1 tim", "1 ti", "first timothy", "1st timothy"],
  "2TI": ["2 timothy", "2 tim", "2 ti", "second timothy", "2nd timothy"],
  TIT: ["titus", "tit", "tt", "ti"],
  PHM: ["philemon", "philem", "phile", "phm", "pm"],
  HEB: ["hebrews", "heb", "he"],
  JAS: ["james", "jas", "ja", "jm"],
  "1PE": ["1 peter", "1 pet", "1 pe", "first peter", "1st peter"],
  "2PE": ["2 peter", "2 pet", "2 pe", "second peter", "2nd peter"],
  "1JN": ["1 john", "1 jn", "1 jo", "first john", "1st john"],
  "2JN": ["2 john", "2 jn", "2 jo", "second john", "2nd john"],
  "3JN": ["3 john", "3 jn", "3 jo", "third john", "3rd john"],
  JUD: ["jude", "jud", "ju"],
  REV: ["revelation", "revelations", "rev", "re", "apocalypse"],
};

export const BOOK_CODES: readonly string[] = [
  ...Object.keys(OLD_TESTAMENT_ALIASES),
  ...Object.keys(NEW_TESTAMENT_ALIASES),
];

const BASE_BOOK_ALIASES: Record<string, string> = Object.fromEntries(
  Object.entries({ ...OLD_TESTAMENT_ALIASES, ...NEW_TESTAMENT_ALIASES }).flatMap(([bookCode, aliases]) =>
    aliases.map((alias) => [alias, bookCode]),
  ),
);

const BOOK_ALIASES = expandBookAliases(BASE_BOOK_ALIASES);

function expandBookAliases(aliases: Record<string, string>): Record<string, string> {
  const expanded = { ...aliases };

  for (const [alias, bookCode] of Object.entries(aliases)) {
    const match = alias.match(/^(\d+)\s+(.+)$/);
    if (!match) {
      continue;
    }

    const arabic = Number.parseInt(match[1] ?? "", 10);
    const rest = match[2] ?? "";
    const roman = toRomanNumeral(arabic);
    const compactRest = rest.replace(/\s+/g, "");

    // Support compact numeric forms like 3jn in addition to 3 jn.
    expanded[`${arabic}${compactRest}`] = bookCode;

    if (!roman) {
      continue;
    }

    // Mirror numeric aliases into roman forms for i/ii/iii inputs.
    expanded[`${roman} ${rest}`] = bookCode;

    // Also support compact roman forms like iiijn.
    expanded[`${roman}${compactRest}`] = bookCode;
  }

  return expanded;
}

function toRomanNumeral(value: number): string | null {
  switch (value) {
    case 1:
      return "i";
    case 2:
      return "ii";
    case 3:
      return "iii";
    default:
      return null;
  }
}

export function normalizeBookName(input: string): string | null {
  const key = input.trim().toLowerCase().replace(/\s+/g, " ");
  return BOOK_ALIASES[key] ?? null;
}

export function getBookAliasKeys(): string[] {
  return Object.keys(BOOK_ALIASES);
}

export function getBookAliasPattern(): string {
  return Object.keys(BOOK_ALIASES)
    .sort((a, b) => b.length - a.length)
    .map((name) => name.replace(/\s+/g, "\\s+"))
    .join("|");
}
