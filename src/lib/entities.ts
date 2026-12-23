/**
 * HTML character codes back to the characters they stand for: "Pok&#233;mon" to "Pokémon".
 * For the emails we read and the product names retailers send.
 *
 * The bot has the same function in okie-aco-mirror/src/pas/entities.js, because product names
 * have to read the same in both. See the note at the top of normalize.ts.
 */
const ENTITIES = new Map<string, string>([
  ["nbsp", " "],
  ["amp", "&"],
  ["lt", "<"],
  ["gt", ">"],
  ["quot", '"'],
  ["apos", "'"],
  ["rsquo", "’"],
  ["lsquo", "‘"],
  ["rdquo", "”"],
  ["ldquo", "“"],
  ["ndash", "–"],
  ["mdash", "—"],
  ["hellip", "…"],
  ["trade", "™"],
  ["reg", "®"],
  ["copy", "©"],
  ["bull", "•"],
  ["middot", "·"],
  ["eacute", "é"],
  ["zwnj", ""],
  ["zwj", ""],
  ["shy", ""],
]);

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (whole, name: string) => {
    if (name.startsWith("#")) {
      const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000
        ? String.fromCodePoint(code)
        : whole;
    }
    return ENTITIES.get(name.toLowerCase()) ?? whole;
  });
}
