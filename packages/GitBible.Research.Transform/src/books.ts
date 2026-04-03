const OLD_TESTAMENT_ALIASES: Record<string, string> = {
  genesis: "GEN",
  gen: "GEN",
  ge: "GEN",
  exodus: "EXO",
  exo: "EXO",
  ex: "EXO",
  leviticus: "LEV",
  lev: "LEV",
  le: "LEV",
  numbers: "NUM",
  num: "NUM",
  nu: "NUM",
  deuteronomy: "DEU",
  deut: "DEU",
  de: "DEU",
  joshua: "JOS",
  josh: "JOS",
  js: "JOS",
  judges: "JDG",
  jdgs: "JDG",
  jg: "JDG",
  ruth: "RUT",
  ru: "RUT",
  "1 samuel": "1SA",
  "1 sa": "1SA",
  "2 samuel": "2SA",
  "2 sa": "2SA",
  psalm: "PSA",
  psalms: "PSA",
  psa: "PSA",
  ps: "PSA",
  proverbs: "PRO",
  prov: "PRO",
  pr: "PRO",
  isaiah: "ISA",
  isa: "ISA",
  is: "ISA",
  jeremiah: "JER",
  jer: "JER",
  je: "JER",
  ezekiel: "EZK",
  ezek: "EZK",
  ez: "EZK",
  daniel: "DAN",
  dan: "DAN",
  da: "DAN",
};

const NEW_TESTAMENT_ALIASES: Record<string, string> = {
  matthew: "MAT",
  matt: "MAT",
  mt: "MAT",
  mark: "MRK",
  mk: "MRK",
  luke: "LUK",
  lk: "LUK",
  john: "JHN",
  jn: "JHN",
  acts: "ACT",
  ac: "ACT",
  romans: "ROM",
  rom: "ROM",
  ro: "ROM",
  "1 corinthians": "1CO",
  "1 cor": "1CO",
  "1 co": "1CO",
  "2 corinthians": "2CO",
  "2 cor": "2CO",
  "2 co": "2CO",
  galatians: "GAL",
  gal: "GAL",
  ga: "GAL",
  ephesians: "EPH",
  eph: "EPH",
  ep: "EPH",
  philippians: "PHP",
  phil: "PHP",
  ph: "PHP",
  colossians: "COL",
  col: "COL",
  cl: "COL",
  "1 thessalonians": "1TH",
  "1 th": "1TH",
  "2 thessalonians": "2TH",
  "2 th": "2TH",
  "1 timothy": "1TI",
  "1 ti": "1TI",
  "2 timothy": "2TI",
  "2 ti": "2TI",
  titus: "TIT",
  tt: "TIT",
  philemon: "PHM",
  pm: "PHM",
  hebrews: "HEB",
  heb: "HEB",
  he: "HEB",
  james: "JAS",
  jas: "JAS",
  ja: "JAS",
  "1 peter": "1PE",
  "1 pe": "1PE",
  "2 peter": "2PE",
  "2 pe": "2PE",
  "1 john": "1JN",
  "1 jn": "1JN",
  "2 john": "2JN",
  "2 jn": "2JN",
  "3 john": "3JN",
  "3 jn": "3JN",
  jude: "JUD",
  ju: "JUD",
  revelation: "REV",
  rev: "REV",
  re: "REV",
};

const BASE_BOOK_ALIASES: Record<string, string> = {
  ...OLD_TESTAMENT_ALIASES,
  ...NEW_TESTAMENT_ALIASES,
};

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

export function getBookAliasPattern(): string {
  return Object.keys(BOOK_ALIASES)
    .sort((a, b) => b.length - a.length)
    .map((name) => name.replace(/\s+/g, "\\s+"))
    .join("|");
}
